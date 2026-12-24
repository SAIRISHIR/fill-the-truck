// Mounts the official browser runtime, with this site's own confirmation dialog.
// Adapted from templates/site.js in the agentify-website skill (Apache 2.0).
import { el } from "./api.js";

/** Ask a question in a dialog. Resolves to true only for the confirm button. */
export function ask({ title, sentence, details = {}, exact, confirm, decline }) {
  return new Promise((resolve) => {
    // Focus starts on the title, which Enter cannot activate, so a stray Enter confirms nothing.
    const heading = el("h2", { id: "review-title", tabindex: "-1", autofocus: true }, title);
    const dialog = el("dialog", { class: "assistant-review", "aria-labelledby": "review-title" },
      heading,
      el("p", {}, sentence),
      el("dl", {}, Object.entries(details).flatMap(([label, value]) => [el("dt", {}, label), el("dd", {}, String(value))])),
      exact ? el("details", {}, el("summary", {}, "Technical details"), el("pre", {}, exact)) : null,
      el("div", { class: "review-buttons" },
        el("button", { type: "button", class: "primary", onclick: () => dialog.close("confirm") }, confirm),
        el("button", { type: "button", class: "assistant-decline", onclick: () => dialog.close("decline") }, decline)));
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "confirm");
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

function keepFocusInChat() {
  if (document.activeElement === document.body || document.activeElement === null) {
    document.querySelector("#ns-input")?.focus();
  }
}

/** A model can finish without a word. Say so, instead of leaving the visitor waiting. */
function noteEmptyAnswers() {
  const bar = document.querySelector("#agent-app .ns-inputbar");
  const messages = document.querySelector("#ns-msgs");
  new MutationObserver(() => {
    if (bar.dataset.turnActive === "false" && messages.lastElementChild?.matches(".ns-msg.user")) {
      messages.append(el("div", { class: "ns-msg bot", role: "status" }, "The assistant finished without an answer. Check the page for what changed, then ask again."));
    }
  }).observe(bar, { attributeFilter: ["data-turn-active"] });
}

/**
 * Start the assistant. The page keeps working if this fails.
 *
 * :param siteBase: The folder that holds agent-manifest.json.
 * :param greeting: The first chat message once there is a key.
 * :param review: Per action name, a function from its arguments to the dialog's content,
 *   or to {refusal} when the site would refuse the call.
 * :param onPartner: Called when the visitor lets another site's assistant answer in this chat.
 */
export async function mountAssistant({ siteBase, greeting, review, onPartner }) {
  const status = document.querySelector("#assistant-status");
  try {
    const { boot } = await import(new URL("runtime/index.js", siteBase).href);
    const { engine } = await boot("#agent-app", {
      originUrl: siteBase,
      sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
    });
    noteEmptyAnswers();
    const defaultReview = engine.onActionConfirm;
    engine.onActionConfirm = async (items) => {
      const isOwn = (item) => item.origin === location.origin && Object.hasOwn(review, item.action);
      if (items.length > 1 && items.some(isOwn)) {
        throw new Error("Nothing ran. That action needs its own confirmation, so ask the assistant to do it on its own.");
      }
      let confirmed;
      if (items.length === 1 && isOwn(items[0])) {
        const [item] = items;
        const content = review[item.action](item.arguments);
        if (content.refusal) {
          throw new Error(content.refusal);
        }
        confirmed = await ask({ ...content, exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}` });
      } else {
        confirmed = await defaultReview(items);
      }
      keepFocusInChat();
      return confirmed;
    };
    const defaultConsent = engine.onConsent;
    engine.onConsent = async (info) => {
      const answer = defaultConsent(info);
      const card = [...document.querySelectorAll("#ns-msgs .ns-consent")].at(-1);
      const title = card?.querySelector(".ns-consent-title");
      if (title) {
        card.setAttribute("role", "group");
        card.setAttribute("aria-label", title.textContent);
        const active = document.activeElement;
        if (!active || active === document.body || active.closest("#agent-app")) {
          title.tabIndex = -1;
          title.focus();
        }
      }
      const decision = await answer;
      if (decision !== "decline") {
        onPartner?.();
      }
      keepFocusInChat();
      return decision;
    };
    const needsKey = !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
    status.textContent = needsKey
      ? "The assistant needs your AI provider key. Add it in AI model settings below. Everything else on this page works without one."
      : "Assistant connected to this page.";
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (!needsKey && first) {
      first.textContent = greeting;
    }
  } catch (error) {
    status.textContent = "The assistant could not load. You can still use the page directly.";
    console.error("Assistant startup failed", error);
  }
}
