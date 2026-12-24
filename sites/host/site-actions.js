// What the assistant can do on this page. Each action calls the function the buttons use.
import { App } from "./js/truck-page.js";
import { View } from "./js/view.js";
import { ask } from "./shared/assistant.js";

const NOTHING = { type: "object", properties: {}, additionalProperties: false };

export function registerActions(actions) {
  const page = App.page;
  actions.register({
    name: "get_truck",
    description: "Read the price list with item ids, the delivery days, the minimum, the visitor's list, the shops' answers, the best plan, the order and the page's version. Call it before answering about any of these, and again in each turn that needs them.",
    effect: "read",
    inputSchema: NOTHING,
    execute: () => page.getState(),
  });
  actions.register({
    name: "set_my_list",
    description: "Replace the visitor's list and latest delivery day. Call it only when the visitor asks. First call website_get_truck for item ids and days. Pass the whole list, including lines that stay. Returns the new state, or ok false with a reason. Contacts nobody. After another site has answered in this chat, the browser first asks the visitor to confirm.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["lines", "by"],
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
              item: { type: "string", minLength: 1, maxLength: 20, description: "Item id from website_get_truck." },
              cases: { type: "integer", minimum: 1, maximum: 99, description: "How many packs." },
            },
          },
        },
        by: { type: "string", format: "date", description: "Latest delivery day, one of deliveryDays from website_get_truck." },
      },
    },
    execute: async (args, { signal }) => {
      // The runtime confirms only irreversible actions, so the page asks here itself.
      if (page.outsideWords && !(await ask(View.listDialog(page, args)))) {
        return { ok: false, reason: "The visitor kept their list as it is." };
      }
      return signal.aborted ? { ok: false, reason: "The visitor answered too late. Nothing changed." } : page.setList(args);
    },
  });
  actions.register({
    name: "ask_shops",
    description: "Ask every other shop's site whether it would join, on each day up to the visitor's latest day. Call it when the visitor wants to fill the truck, after their list is set. The browser first shows what will be sent and asks permission. Returns the answers and the best plan. Commits nobody.",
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
