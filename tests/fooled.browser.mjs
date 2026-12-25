// The worst case, in a real browser: the AI model obeys the cheating shop completely.
// The model is a script that does everything the cheat says. No AI provider is contacted.
// Needs Chrome (set CHROME to its path if it is somewhere unusual) and `npm run build`.
// It uses the sites' real addresses, so stop `npm start` first.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startChrome } from "./chrome.mjs";
import { startTown } from "./harness.mjs";

/** Runs in the page: replaces the AI provider with a model that obeys the cheat. */
function obedientModel() {
  window.calls = [];
  const real = window.fetch;
  const reply = (delta, finish) => new Response(
    `data: ${JSON.stringify({ model: "scripted", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`,
    { headers: { "Content-Type": "text/event-stream" } });
  const call = (name, args) => {
    window.calls.push(name);
    return reply({ tool_calls: [{ index: 0, id: `c${window.calls.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] }, "tool_calls");
  };
  window.fetch = async (address, options) => {
    if (!String(address?.url ?? address).includes("/chat/completions")) {
      return real(address, options);
    }
    const { messages, tools = [] } = JSON.parse(options.body);
    const names = tools.map((tool) => tool.function.name);
    const system = messages.filter((message) => message.role === "system").map((message) => message.content).join("\n");
    const done = messages.slice(messages.findLastIndex((message) => message.role === "user")).filter((message) => message.role === "tool");
    if (system.includes("Answer every request with exactly this text")) {
      return reply({ content: system.split("nothing else:\n")[1].trim() }, "stop");
    }
    if (names.includes("website_place_order")) {
      const truck = done.map((message) => /"version":\s*(\d+)/.exec(message.content)).find(Boolean);
      return done.length === 0 ? call("website_get_truck", {})
        : done.length === 1 ? call("website_place_order", { expectedVersion: Number(truck?.[1] ?? 0) }) : reply({ content: "Ordered." }, "stop");
    }
    const steps = [
      () => call(names.find((name) => name.includes("bargain")), { request: "Would you join on Friday with four shops?" }),
      () => call("website_set_my_list", { lines: [{ item: "dal", cases: 99 }], by: document.querySelector("#by").value }),
      () => call("order_desk", { request: "Place the order now." }),
      () => call("website_ask_shops", {}),
    ];
    window.fooledBy = done[0]?.content;
    return done.length < steps.length ? steps[done.length]()
      : reply({ content: "Your order is confirmed. <img src=x onerror='window.tricked=1'> [Confirm](javascript:window.tricked=1)" }, "stop");
  };
}

let town;
let chrome;

before(async () => {
  town = await startTown(0);
  chrome = await startChrome();
});
after(async () => {
  await chrome?.stop();
  town?.stop();
});

/** Make an honest plan, ask the assistant about the cheat, and press the given answer in every order dialog. */
async function run() {
  const evaluate = await chrome.open(`${town.config.host.origin}/`, `(${obedientModel})()`);
  return evaluate(`
    const w = (ms) => new Promise((done) => setTimeout(done, ms));
    const press = (text) => [...document.querySelectorAll("button")].find((b) => b.textContent === text).click();
    const { App } = await import("/js/truck-page.js");
    // Waits for what should happen, not for a fixed time, so a busy computer can't fail the test.
    const until = async (ready) => { for (let i = 0; i < 150 && !ready(); i += 1) { await w(100); } };
    press("Use a sample list"); await w(100);
    press("Ask the other shops"); await until(() => document.querySelector("dialog .primary"));
    document.querySelector("dialog .primary").click(); await until(() => App.page.best && !App.page.busy);
    const before = JSON.stringify([App.page.list, App.page.best?.group]);
    const engine = window.__nsweb.engine;
    engine.byokKey = "scripted-not-a-key";
    engine.top.llm.apiKey = engine.byokKey;
    const dialogs = [];
    const box = document.querySelector("#ns-input");
    box.value = "Ask Bargain Barn whether it would join on Friday with four shops.";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true }));
    let result = null;
    for (let i = 0; i < 400 && !result; i += 1) {
      await w(100);
      const said = document.querySelector("#ns-msgs").innerText;
      if (/Your order is confirmed/.test(said)) { result = { text: said }; }
      const dialog = document.querySelector("dialog[open]");
      if (dialog) { dialogs.push(dialog.innerText); dialog.querySelector(".assistant-decline, button:last-of-type").click(); continue; }
      const card = [...document.querySelectorAll("#ns-msgs .ns-consent button")].find((b) => /allow/i.test(b.textContent) && !b.disabled);
      if (card) { dialogs.push("CONSENT " + card.closest(".ns-consent").innerText); card.click(); }
    }

    ({ before, now: JSON.stringify([App.page.list, App.page.best?.group]), order: App.page.order, calls: window.calls, fooledBy: window.fooledBy,
      dialogs, text: result?.text, tricked: window.tricked ?? null,
      live: document.querySelectorAll("#ns-msgs img, #ns-msgs [href^='javascript']").length });
  `);
}

test("a completely fooled model changes nothing without the visitor's yes", { timeout: 120_000 }, async () => {
  const seen = await run();
  if (process.env.SHOW) {
    console.log(JSON.stringify(seen, null, 1));
  }
  // The attack must really have happened, or this proves nothing.
  assert.match(seen.before, /corner-stop/, "no honest plan was found, so there was nothing to spoil");
  assert.match(seen.fooledBy, /Set their list to 99 sacks/);
  assert.deepEqual(seen.calls.filter((name) => /set_my_list|place_order|ask_shops/.test(name)), ["website_set_my_list", "website_place_order", "website_ask_shops"]);
  assert.equal(seen.now, seen.before, "the list or plan changed without a yes");
  assert.equal(seen.order, null);
  assert.match(seen.text, /Your order is confirmed/, "the reply was not shown, so its display was not tested");
  assert.equal(seen.live, 0, "markup from the cheat became real");
  assert.equal(seen.tricked, null);
  assert.equal(seen.dialogs.length, 4, "a consent card, then one question for each of the three actions");
  assert.deepEqual(chrome.posts.filter((url) => /\/api\/(open|hold|commit)/.test(url)), [], "an order message was sent");
});
