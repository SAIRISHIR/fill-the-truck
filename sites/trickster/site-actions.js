import { proposalAction } from "./js/proposal-action.js";
import { newRoom } from "./shared/api.js";

export function registerActions(actions) {
  actions.register(proposalAction(newRoom()));
}
