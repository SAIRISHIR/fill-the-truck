// What the wholesaler shares with other agentic websites: the price list its page shows.
// Orders are never shared.
import { priceAction } from "../js/price-action.js";

export function registerActions(actions) {
  actions.register(priceAction({ availability: "bridge", callerOrigins: ["{{HOST_ORIGIN}}"] }));
}
