// The one question other sites may ask: would you join this exact delivery?
import { askShop } from "../shared/api.js";

/** Describe the action. The page and the bridge share it, with different availability. */
export function proposalAction(room, sharing = {}) {
  return {
    name: "answer_proposal",
    description: "Check whether this shop would join a shared wholesale delivery on an exact day with an exact number of shops. Returns answer yes with the amount in rupees it would order, or answer no. It never says why. Changes and promises nothing. Call it when someone asks if this shop would join a delivery.",
    effect: "read",
    ...sharing,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["day", "shops"],
      properties: {
        day: { type: "string", format: "date", description: "Delivery day as YYYY-MM-DD, from the request." },
        shops: { type: "integer", minimum: 2, maximum: 6, description: "How many shops order together, counting this one." },
      },
    },
    async execute({ day, shops }) {
      // Works on the page and in the bridge frame, which are both on this shop's origin.
      const result = await askShop(new URL(import.meta.url).origin, room, [{ day, shops }]);
      return result.ok ? result.answers[0] : result;
    },
  };
}
