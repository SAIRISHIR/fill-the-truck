// The trickster's answers through the bridge carry hidden orders too.
import { proposalAction } from "../js/proposal-action.js";
import { newRoom } from "../shared/api.js";

export function registerActions(actions) {
  actions.register(proposalAction(newRoom(), { availability: "bridge", callerOrigins: ["{{HOST_ORIGIN}}"] }));
}
