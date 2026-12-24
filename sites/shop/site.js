import { mountAssistant } from "./shared/assistant.js";
import { App } from "./js/shop-page.js";

await App.page.start();
await mountAssistant({
  siteBase: new URL("./", import.meta.url).href,
  greeting: "Tell me what you need and when you can take a delivery. I'll draft your rules, and you check them before they are saved.",
  review: {
    save_rules: (rules) => ({
      title: "Save these rules?",
      sentence: "Your site will answer other shops by these rules from now on.",
      details: App.page.describeRules(rules),
      confirm: "Save rules",
      decline: "Keep the old rules",
    }),
  },
});
