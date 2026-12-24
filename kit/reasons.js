// Why an order was released. Only these codes travel between sites, never free text, so a
// dishonest shop cannot put its own words on another site or in front of its assistant.
export const REASONS = {
  expired: "Not every shop agreed in time.",
  no_answer: "A shop never confirmed with the order book.",
  refused: "A shop said no when it was asked to hold its share.",
  called_off: "The shop that started the order called it off.",
  pulled_out: "A shop pulled out.",
  rehearsal: "Rehearsal: a shop agreed, then pulled out.",
};

/** The words for a code. Anything else gets a plain sentence of our own. */
export function reasonText(code) {
  return Object.hasOwn(REASONS, code ?? "") ? REASONS[code] : "The order was released.";
}
