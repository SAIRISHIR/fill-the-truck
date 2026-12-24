// What this shop shares with other agentic websites: yes or no to an exact proposal.
// Its rules and its orders are never shared.
import { proposalAction } from "../js/proposal-action.js";
import { newRoom } from "../shared/api.js";

export function registerActions(actions) {
  // The frame cannot see any visitor's practice room, so it answers by the sample rules.
  actions.register(proposalAction(newRoom(), { availability: "bridge", callerOrigins: ["{{HOST_ORIGIN}}"] }));
}
