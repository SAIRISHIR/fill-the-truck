import { App } from "./js/depot-page.js";
import { priceAction } from "./js/price-action.js";

export function registerActions(actions) {
  actions.register(priceAction());
  actions.register({
    name: "get_orders",
    description: "Read this practice room's shared orders: state, day, total, and for a placed order what to load for each shop. Changes nothing. Call it before answering about orders.",
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => App.page.getOrders(),
  });
}
