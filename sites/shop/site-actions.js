// The owner's assistant on this shop's own page.
import { App } from "./js/shop-page.js";
import { proposalAction } from "./js/proposal-action.js";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export function registerActions(actions) {
  actions.register(proposalAction(App.page.room));
  actions.register({
    name: "get_rules",
    description: "Read this shop's current rules, the wholesaler's price list with item ids, and its shared orders. Call it before you answer about them and before save_rules.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => App.page.getRules(),
  });
  actions.register({
    name: "save_rules",
    description: "Replace this shop's rules. Call it only when the owner asks for a change. First call website_get_rules, then pass every rule: the ones the owner changed, and the others exactly as they are. The browser shows the owner the new rules and asks them to confirm. Returns the saved rules, or ok false with a reason.",
    // The next question from another shop is answered by these rules, so the owner confirms.
    effect: "irreversible",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["needs", "days", "maxSpend", "minShops", "autoAgree"],
      properties: {
        needs: {
          type: "array",
          maxItems: 20,
          description: "What the shop needs. Leave an item out if it is not needed.",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["item", "cases"],
            properties: {
              item: { type: "string", minLength: 1, maxLength: 20, description: "Item id from website_get_rules." },
              cases: { type: "integer", minimum: 1, maximum: 99, description: "Packs of that item." },
            },
          },
        },
        days: { type: "array", maxItems: 7, items: { type: "string", enum: DAYS }, description: "Days the shop can take a delivery." },
        maxSpend: { type: "integer", minimum: 0, maximum: 1000000, description: "The most it will spend, in rupees." },
        minShops: { type: "integer", minimum: 2, maximum: 6, description: "The fewest shops, counting this one, it will order with." },
        autoAgree: { type: "boolean", description: "True if the site may agree for the owner when an order fits the rules." },
      },
    },
    execute: (rules) => App.page.saveRules(rules),
  });
}
