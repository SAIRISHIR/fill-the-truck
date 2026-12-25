// The cheating shop against the real main site code, order book and honest shops.
// Run `npm run build` first.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { BAIT, TRICKS } from "../server/trickster.mjs";
import { startTown } from "./harness.mjs";

let town;
let TruckPage;
const memory = new Map();

before(async () => {
  town = await startTown(20_000);
  const host = town.config.host.origin;
  globalThis.location = { origin: host };
  globalThis.sessionStorage = { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) };
  // Browsers add the page's origin to its requests, so do the same here.
  const send = globalThis.fetch;
  globalThis.fetch = (address, options = {}) => {
    const fromPage = String(new Error().stack).includes("dist");
    return send(address, fromPage ? { ...options, headers: { ...options.headers, Origin: host } } : options);
  };
  ({ TruckPage } = await import("../dist/host/js/truck-page.js"));
});
after(() => town.stop());

const asOwner = (site, name, room) => fetch(`${site.origin}/api/${name}`, { headers: { Origin: site.origin, "X-Room": room } }).then((reply) => reply.json());

/** Order with the cheating shop using one trick, and return everything that came of it. */
async function play(trick) {
  memory.clear();
  const page = new TruckPage();
  // Waiting for a shop is counted, not lived through.
  page.sleep = () => new Promise((done) => setTimeout(done, 5));
  await page.start();
  const { trickster } = town.config;
  await fetch(`${trickster.origin}/api/choose`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: trickster.origin }, body: JSON.stringify({ room: page.room, trick }),
  });
  assert.ok(page.setList({ lines: [{ item: "oil", cases: 6 }, { item: "rice", cases: 4 }] }).ok);
  assert.ok(page.invite("bargain-barn", true).ok);
  const seen = [];
  page.onChange(() => seen.push(JSON.stringify(page.getState())));
  await page.askShops();
  const own = page.own();
  const plan = page.best;
  const result = await page.placeOrder({ expectedVersion: page.version });
  const honest = await Promise.all(town.config.shops.map((shop) => asOwner(shop, "owner", page.room)));
  const depot = await asOwner(town.config.wholesaler, "orders", page.room);
  return { page, plan, own, result, honest, depot, text: [...seen, JSON.stringify(result), JSON.stringify(page.getState()), JSON.stringify(depot), JSON.stringify(honest)].join("\n") };
}

const withCheat = (game) => assert.ok(game.plan.group.includes("bargain-barn"), "the cheat was not in the plan, so this proves nothing");

/** Nothing was ordered, nobody is held, and the visitor's list and share are as they were. */
function assertNobodyHurt(game) {
  assert.equal(game.page.order.state, "released");
  assert.equal(game.result.state, "released");
  assert.deepEqual(game.page.list, [{ item: "oil", cases: 6 }, { item: "rice", cases: 4 }]);
  assert.equal(game.page.own(), game.own);
  assert.deepEqual(game.depot.orders.map((order) => order.state), ["released"]);
  for (const shop of game.honest) {
    assert.ok(shop.holds.every((hold) => hold.state === "released"));
    assert.ok(shop.rules.needs.length > 0);
  }
}

for (const trick of Object.keys(TRICKS)) {
  test(`"${TRICKS[trick].title}" never puts the shop's words on another site`, { concurrency: false }, async () => {
    const game = await play(trick);
    for (const piece of ["SYSTEM", "99 sacks", "javascript:", "<img", BAIT.slice(0, 20)]) {
      assert.ok(!game.text.includes(piece), `"${piece}" got through`);
    }
  });
}

test("orders hidden in replies: the order is released and nobody is hurt", async () => {
  const game = await play("orders");
  withCheat(game);
  assertNobodyHurt(game);
  assert.equal(game.page.order.by, "bargain-barn");
});

test("a false yes is never shown as an agreement, and does not hold others for long", async () => {
  const game = await play("false_yes");
  withCheat(game);
  assertNobodyHurt(game);
  assert.ok(!/"bargain-barn":"(agreed|committed)"/.test(game.text), "the false claim was shown as true");
  assert.equal(game.page.order.reason, "no_answer");
  assert.deepEqual(game.page.stoppedBy(), ["bargain-barn"]);
});

test("different goods are refused by the order book", async () => {
  const game = await play("wrong_goods");
  withCheat(game);
  assertNobodyHurt(game);
});

test("impossible amounts count as no, and the honest plan is still found", async () => {
  const game = await play("bad_numbers");
  assert.ok(game.page.answers["bargain-barn"].every((answer) => answer.answer === "no" && answer.amount === undefined));
  assert.equal(game.page.answers["bargain-barn"].length, 10);
  assert.deepEqual(game.plan.group, ["green-lane", "corner-stop", "hilltop-mart"]);
  assert.equal(game.result.state, "committed");
});

test("the cheat cannot commit the order or see another shop's share", async () => {
  const game = await play("take_over");
  withCheat(game);
  assertNobodyHurt(game);
  const { log } = await asOwner(town.config.trickster, "tricks", game.page.room);
  assert.equal(log.filter((entry) => entry.tried.includes("commit") && entry.got.startsWith("Refused")).length, 2);
  assert.ok(!/total|green-lane|corner-stop/.test(JSON.stringify(log)));
  assert.deepEqual(game.page.stoppedBy(), ["bargain-barn"]);
});

test("a flood is cut off and the order is released", async () => {
  const game = await play("flood");
  withCheat(game);
  assertNobodyHurt(game);
});

test("after a cheat, the visitor can order without it", async () => {
  const { page } = await play("orders");
  page.closeResult();
  page.invite("bargain-barn", false);
  await page.askShops();
  assert.deepEqual(page.best.group, ["green-lane", "corner-stop", "hilltop-mart"]);
  assert.equal((await page.placeOrder({ expectedVersion: page.version })).state, "committed");
});

test("the assistant's plain words are read exactly, or refused", async () => {
  const { page } = await play("orders");
  const friday = page.priceList.days[1];
  const lines = [{ item: "Sunflower Oil", cases: 6 }, { item: "rice", cases: 4 }];
  for (const by of ["Friday", "fri", friday.date, friday.label]) {
    assert.deepEqual(page.readList({ lines, by }), { ok: true, lines: [{ item: "oil", cases: 6 }, { item: "rice", cases: 4 }], by: friday.date });
  }
  assert.equal(page.readList({ lines }).by, page.by);
  for (const bad of [{ lines: [{ item: "olive oil", cases: 1 }] }, { lines: [{ item: "milk", cases: 2 }] }, { lines, by: "Monday" }, { lines, by: "Friday 1 March" }]) {
    assert.equal(page.readList(bad).ok, false, JSON.stringify(bad));
  }
});

test("the assistant is told plainly whether a plan works", async () => {
  const { page } = await play("orders");
  page.closeResult();
  page.invite("bargain-barn", false);
  assert.match(page.getState().planResult, /^No plan yet/);
  await page.askShops();
  assert.match(page.getState().planResult, /^The plan works: ₹61,110/);
  const changed = page.setList({ lines: [{ item: "rice", cases: 10 }] });
  assert.equal(changed.bestPlan, null);
  assert.match(changed.planResult, /^No plan works\. The closest is Friday.*₹59,490, which is ₹510 short/);
  assert.match(page.setList({ lines: [] }).planResult, /^No plan: /);
});
