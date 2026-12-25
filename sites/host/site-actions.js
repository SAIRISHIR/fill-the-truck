// What the assistant can do on this page. Each action calls the function the buttons use.
import { App } from "./js/truck-page.js";
import { View } from "./js/view.js";
import { ask } from "./shared/assistant.js";

const NOTHING = { type: "object", properties: {}, additionalProperties: false };

export function registerActions(actions) {
  const page = App.page;
  const { items = [], days = [] } = page.priceList ?? {};
  actions.register({
    name: "get_truck",
    description: "Read the price list with item ids, the delivery days, the minimum, the visitor's list, the shops' answers, the best plan, the order and the page's version. Call it before answering about any of these, and again in each turn that needs them.",
    effect: "read",
    inputSchema: NOTHING,
    execute: () => page.getState(),
  });
  actions.register({
    name: "set_my_list",
    description: "Replace the visitor's whole list, and their latest delivery day if they name one. Call it only when the visitor asks. To change part of a list, first read it with website_get_truck, and pass every line that stays too. Returns the new state, or ok false with a reason. Contacts nobody. After another site has answered in this chat, the browser first asks the visitor to confirm.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["lines"],
      properties: {
        lines: {
          type: "array",
          maxItems: 20,
          description: "Every line the visitor wants. An empty list clears it.",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["item", "cases"],
            properties: {
              item: { type: "string", minLength: 1, maxLength: 40, description: `One of: ${items.map(({ id }) => id).join(", ")}.` },
              cases: { type: "integer", minimum: 1, maximum: 99, description: "How many cases, sacks or cartons." },
            },
          },
        },
        by: { type: "string", minLength: 3, maxLength: 40, description: `Latest delivery day, in English: ${days.map(({ label }) => label.split(" ")[0]).join(", ")}. Leave it out to keep the current day.` },
      },
    },
    execute: async (args, { signal }) => {
      const wanted = page.readList(args);
      if (!wanted.ok) {
        return wanted;
      }
      // The runtime confirms only irreversible actions, so the page asks here itself.
      if (page.outsideWords && !(await ask(View.listDialog(page, wanted)))) {
        return { ok: false, reason: "The visitor kept their list as it is." };
      }
      return signal.aborted ? { ok: false, reason: "The visitor answered too late. Nothing changed." } : page.setList(wanted);
    },
  });
  actions.register({
    name: "ask_shops",
    description: "Ask every other shop's site whether it would join, on each day up to the visitor's latest day. Call it only when the visitor asks about the other shops or filling the truck, after their list is set. Telling you what they need is not asking. The browser first shows what will be sent and asks permission. Returns the answers and the best plan. Commits nobody.",
    // Contacting another site cannot be taken back, so the visitor confirms it.
    effect: "irreversible",
    inputSchema: NOTHING,
    execute: () => page.askShops(),
  });
  actions.register({
    name: "place_order",
    description: "Order the best plan with the other shops. Call it only when the visitor asks to order. In the same turn, first call website_get_truck for the version. The browser shows the order and asks the visitor to confirm. Every shop must then agree, or everyone is released. Returns state committed or released, with the reason.",
    effect: "irreversible",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["expectedVersion"],
      properties: { expectedVersion: { type: "integer", minimum: 0, description: "The version from website_get_truck in this turn." } },
    },
    execute: ({ expectedVersion }) => page.placeOrder({ expectedVersion }),
  });
  actions.register({
    name: "call_off",
    description: "Release an order that is still waiting for shops to agree. Call it only when the visitor asks. It cannot undo an order that is already placed.",
    effect: "write",
    inputSchema: NOTHING,
    execute: () => page.callOff(),
  });
}
