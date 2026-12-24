import "./js/trickster-page.js";
import { mountAssistant } from "./shared/assistant.js";

await mountAssistant({
  siteBase: new URL("./", import.meta.url).href,
  greeting: "Ask whether this shop would join an order, and see what it says to other assistants.",
  review: {},
});
