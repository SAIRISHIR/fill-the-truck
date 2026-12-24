import { publicPrices } from "./depot-page.js";

/** Describe the price list read. The page and the bridge share it. */
export function priceAction(sharing = {}) {
  return {
    name: "get_price_list",
    description: "Read the wholesaler's items, packs and prices, its minimum order, and its next delivery days. Changes nothing. Call it before answering about any of these.",
    effect: "read",
    ...sharing,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => publicPrices(new URL(import.meta.url).origin),
  };
}
