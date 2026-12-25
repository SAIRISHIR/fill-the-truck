// The shop's page, for its owner. The page's buttons and the assistant use the same functions.
import { reasonText } from "../kit/reasons.js";
import { el, get, money, newRoom, post } from "../shared/api.js";
import { picture } from "../shared/truck.js";

const DAYS = [["mon", "Monday"], ["tue", "Tuesday"], ["wed", "Wednesday"], ["thu", "Thursday"], ["fri", "Friday"], ["sat", "Saturday"], ["sun", "Sunday"]];
const STATES = {
  waiting: "Waiting for your answer",
  agreeing: "Sending your agreement",
  agreed: "You agreed. Your share is held until every shop agrees",
  committed: "Order placed. Every shop agreed",
  released: "Nothing ordered. Your share was released",
};
const $ = (selector) => document.querySelector(selector);

class ShopPage {
  constructor() {
    // The main site passes its room after "#", which browsers never send to a server.
    const given = /^#room=([a-z0-9]{16,40})$/.exec(location.hash)?.[1];
    this.linked = Boolean(given);
    this.room = given ?? newRoom();
    this.items = [];
    this.rules = null;
    this.holds = [];
  }

  call(name, body = {}) {
    return post(location.origin, name, { room: this.room, ...body });
  }

  async start() {
    $("#room-note").textContent = this.linked
      ? "You are looking at the owner's side of the practice order you started on Fill the Truck."
      : "This is a fresh practice copy of the shop. Open it from Fill the Truck to see the order you started there.";
    try {
      const prices = await get(location.origin, "prices");
      this.items = prices.items;
      await this.refresh();
      this.fillForm(this.rules);
    } catch {
      this.say("#orders-message", "This shop's server did not answer. Reload the page to try again.", true);
      return;
    }
    $("#rules-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const result = await this.saveRules(this.readForm()).catch(() => ({ ok: false, reason: "The server did not answer. Reload to see which rules are saved." }));
      this.say("#rules-message", result.ok ? "Rules saved." : result.reason, !result.ok);
    });
    setInterval(() => document.visibilityState === "visible" && this.refresh().catch(() => {}), 1500);
  }

  say(target, text, bad = false) {
    $(target).textContent = text;
    $(target).classList.toggle("bad", bad);
  }

  async refresh() {
    const view = await get(location.origin, "owner", this.room);
    if (!view.ok) {
      throw new Error(view.reason);
    }
    this.rules = view.rules;
    const shown = JSON.stringify(view.holds);
    if (shown !== this.shown) {
      this.shown = shown;
      this.holds = view.holds;
      this.renderOrders();
    }
  }

  itemName(id) {
    return this.items.find((item) => item.id === id)?.name ?? id;
  }

  list(lines) {
    return lines.map((line) => `${line.cases} × ${this.itemName(line.item)}`).join(", ");
  }

  day(date) {
    return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  }

  renderOrders() {
    if (!this.holds.length) {
      $("#orders").replaceChildren(el("p", {}, "No shared delivery is asking for this shop right now."));
      return;
    }
    $("#orders").replaceChildren(...this.holds.map((hold) => el("article", { class: `order ${hold.state}` },
      el("h3", {}, STATES[hold.state]),
      el("p", {}, `${this.day(hold.day)}, ${hold.shops} shops. Your share: ${this.list(hold.lines)}, ${money(hold.amount)}.`),
      hold.reason ? el("p", { class: "note" }, reasonText(hold.reason)) : null,
      el("div", { class: "buttons" },
        hold.state === "waiting" ? el("button", { type: "button", class: "primary", onclick: () => this.answer("approve", hold.orderId) }, "Agree to this order") : null,
        ["waiting", "agreeing", "agreed"].includes(hold.state)
          ? el("button", { type: "button", onclick: () => this.answer("pullout", hold.orderId) }, hold.state === "waiting" ? "Not this time" : "Pull out") : null))));
  }

  async answer(name, orderId) {
    try {
      const result = await this.call(name, { orderId });
      this.say("#orders-message", result.ok ? "" : result.reason, !result.ok);
    } catch {
      this.say("#orders-message", "The server did not answer. This list shows what was recorded.", true);
    }
    await this.refresh().catch(() => {});
  }

  fillForm(rules) {
    $("#needs").replaceChildren(...this.items.map((item) => el("label", {},
      picture(item.id) ?? el("span"),
      el("span", {}, item.name, el("small", {}, `${item.pack}, ${money(item.price)}`)),
      el("input", { type: "number", min: "0", max: "99", value: String(rules.needs.find((need) => need.item === item.id)?.cases ?? 0), "data-item": item.id }))));
    $("#days").replaceChildren(...DAYS.map(([id, name]) => el("label", {}, el("input", { type: "checkbox", value: id, checked: rules.days.includes(id) }), ` ${name}`)));
    $("#max-spend").value = rules.maxSpend;
    $("#min-shops").value = rules.minShops;
    $("#auto-agree").checked = rules.autoAgree;
  }

  readForm() {
    return {
      needs: [...document.querySelectorAll("#needs input")].map((input) => ({ item: input.dataset.item, cases: Number(input.value) })).filter((need) => need.cases !== 0),
      days: [...document.querySelectorAll("#days input:checked")].map((input) => input.value),
      maxSpend: Number($("#max-spend").value),
      minShops: Number($("#min-shops").value),
      autoAgree: $("#auto-agree").checked,
    };
  }

  /** What the assistant reads on the owner's own page. */
  getRules() {
    return { shop: "{{SHOP_NAME}}", rules: this.rules, priceList: this.items, orders: this.holds.map(({ orderId, reason, ...hold }) => ({ ...hold, reason: reason && reasonText(reason) })) };
  }

  /** The dialog's details for new rules, in the owner's words. */
  describeRules(rules) {
    return {
      "You need": rules.needs.length ? this.list(rules.needs) : "Nothing",
      "Delivery days": DAYS.filter(([id]) => rules.days.includes(id)).map(([, name]) => name).join(", ") || "None",
      "Spend at most": money(rules.maxSpend),
      "Fewest shops": rules.minShops,
      "When an order fits": rules.autoAgree ? "Agree for you" : "Ask you first",
    };
  }

  async saveRules(rules) {
    const result = await this.call("rules", { rules });
    if (result.ok) {
      this.rules = result.rules;
      this.fillForm(result.rules);
    }
    return result;
  }
}

export class App {
  static page = new ShopPage();
}
