import { mountAssistant } from "./shared/assistant.js";
import { App } from "./js/depot-page.js";

await App.page.start();
await mountAssistant({
  siteBase: new URL("./", import.meta.url).href,
  greeting: "Ask me about prices, delivery days, the minimum order, or what to load for a shared order.",
  review: {},
});
