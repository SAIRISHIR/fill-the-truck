import { mountAssistant } from "./shared/assistant.js";
import { App } from "./js/truck-page.js";
import { View } from "./js/view.js";

try {
  await App.page.start();
  new View(App.page).start();
} catch (error) {
  console.error("The page could not start", error);
  document.querySelector("#load-text").textContent = "The price list did not load. Reload the page to try again.";
}
await mountAssistant({
  siteBase: new URL("./", import.meta.url).href,
  greeting: "Tell me what your shop needs and by when. I'll fill in your list, and with your permission ask the other shops.",
  // From here on, another site's words may be steering the assistant.
  onPartner: () => { App.page.outsideWords = true; },
  review: {
    ask_shops: () => {
      const check = App.page.checkAsk();
      return check.ok ? View.askDialog(check) : { refusal: check.reason };
    },
    place_order: (args) => {
      const check = App.page.checkPlace(args);
      return check.ok ? View.placeDialog(check) : { refusal: check.reason };
    },
  },
});
