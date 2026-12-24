// Draws the page from its state, and connects the buttons.
import { reasonText } from "../kit/reasons.js";
import { ask } from "../shared/assistant.js";
import { el, money } from "../shared/api.js";

const listed = new Intl.ListFormat("en-GB");
const either = new Intl.ListFormat("en-GB", { type: "disjunction" });

const $ = (selector) => document.querySelector(selector);
const SHOP_STATES = {
  asked: "Asked to hold its share",
  waiting: "Waiting for its owner to answer",
  agreeing: "Says it agrees. Checking with the order book",
  agreed: "Agreed. Its share is held",
  committed: "Ordered",
  released: "Released. Owes nothing",
  refused: "Said no",
  unknown: "No reply yet. Checking the order book",
  unconfirmed: "Will hear the result from the order book",
};

export class View {
  constructor(page) {
    this.page = page;
    this.rehearse = false;
  }

  start() {
    const { page } = this;
    $("#pitch").textContent = `The wholesaler won't drive out for less than ${money(page.priceList.minimum)}. Order with the shops nearby: either everyone agrees, or nobody owes anything.`;
    $("#items").replaceChildren(...page.priceList.items.map((item) => el("label", {},
      el("span", {}, item.name, el("small", {}, `${item.pack}, ${money(item.price)}`)),
      el("input", { type: "number", min: "0", max: "99", "data-item": item.id }))));
    $("#by").replaceChildren(...page.priceList.days.map((day) => el("option", { value: day.date }, day.label)));
    $("#list-form").addEventListener("submit", (event) => event.preventDefault());
    $("#list-form").addEventListener("change", () => this.saveList());
    page.onChange(() => this.render());
    this.render();
  }

  say(text = "", bad = false) {
    $("#message").textContent = text;
    $("#message").classList.toggle("bad", bad);
  }

  saveList() {
    const lines = [...document.querySelectorAll("#items input")]
      .filter((input) => input.value !== "" && Number(input.value) !== 0)
      .map((input) => ({ item: input.dataset.item, cases: Number(input.value) }));
    const result = this.page.setList({ lines, by: $("#by").value });
    this.say(result.ok ? "" : result.reason, !result.ok);
    if (!result.ok) {
      this.fillList();
    }
  }

  fillList() {
    for (const input of document.querySelectorAll("#items input")) {
      const cases = this.page.list.find((line) => line.item === input.dataset.item)?.cases ?? 0;
      if (Number(input.value) !== cases || input.value === "") {
        input.value = cases;
      }
    }
    $("#by").value = this.page.by;
    const locked = Boolean(this.page.busy || this.page.order);
    document.querySelectorAll("#list-form input, #list-form select").forEach((control) => {
      control.disabled = locked;
    });
  }

  render() {
    this.fillList();
    this.renderTruck();
    this.renderShops();
    this.renderNext();
    this.renderPlans();
  }

  renderTruck() {
    const { page } = this;
    const { order, best } = page;
    const released = order?.state === "released";
    const own = order ? order.own : page.own();
    const parts = [{ id: "you", name: "Your shop", color: "#22409a", amount: own, firm: true }];
    const others = released ? {} : order ? order.amounts : Object.fromEntries((best?.members ?? []).map((m) => [m.id, m.amount]));
    for (const shop of page.shops) {
      if (others?.[shop.id]) {
        parts.push({ ...shop, amount: others[shop.id], firm: ["agreed", "committed"].includes(order?.shops[shop.id]) });
      }
    }
    const { minimum } = page.priceList;
    const total = parts.reduce((sum, part) => sum + part.amount, 0);
    const scale = Math.max(minimum * 1.12, total * 1.02);
    const load = $("#load");
    for (const part of [...load.children]) {
      if (!parts.some((entry) => entry.id === part.dataset.id)) {
        part.remove();
      }
    }
    for (const part of parts) {
      let crates = load.querySelector(`[data-id="${part.id}"]`);
      if (!crates) {
        crates = el("div", { "data-id": part.id, style: `--shop:${part.color};width:0` });
        load.append(crates);
        crates.getBoundingClientRect();
      }
      crates.className = part.firm ? "crates" : "crates offered";
      crates.style.width = `${(part.amount / scale) * 100}%`;
      crates.style.borderRightWidth = part.amount ? "" : "0";
    }
    $("#minimum").style.left = `${(minimum / scale) * 100}%`;
    $("#minimum-text").textContent = `Minimum ${money(minimum)}`;
    const full = Math.floor((total / minimum) * 100);
    $("#load-text").textContent = order?.state === "committed" ? `Full and ordered: ${money(order.total)} for ${page.dayLabel(order.day)}`
      : released ? "Nothing was ordered. Nobody owes anything"
        : total === 0 ? "The truck is empty. Add what your shop needs"
          : total < minimum ? `${money(total)} on board, ${full}% of the minimum. ${money(minimum - total)} short`
            : `${money(total)} on board. That's enough to send the truck`;
    $("#legend").replaceChildren(...parts.filter((part) => part.amount).map((part) => el("li", { style: `--shop:${part.color}` },
      `${part.name}, ${money(part.amount)}${part.firm ? "" : " offered"}`)));
    $("#truck").classList.toggle("left", order?.state === "committed");
  }

  shopState(shop) {
    const { page } = this;
    if (!page.invited.includes(shop.id)) {
      return "Left out";
    }
    if (page.order?.shops[shop.id]) {
      return SHOP_STATES[page.order.shops[shop.id]];
    }
    if (page.failed[shop.id]) {
      return page.failed[shop.id];
    }
    const answers = page.answers[shop.id];
    if (!answers) {
      return page.busy ? "Asking" : "Not asked yet";
    }
    const yes = answers.filter((answer) => answer.answer === "yes");
    if (!yes.length) {
      return "No, not on these days";
    }
    const days = [...new Set(yes.map((answer) => page.dayLabel(answer.day)))];
    const fewest = Math.min(...yes.map((answer) => answer.shops));
    return `Would join on ${either.format(days)}, for ${money(yes[0].amount)}${fewest > 2 ? `, if at least ${fewest} shops order` : ""}`;
  }

  renderShops() {
    const { page } = this;
    const focused = document.activeElement?.dataset.shop;
    $("#shops").replaceChildren(...page.shops.map((shop) => el("div", { class: "shop", style: `--shop:${shop.color}` },
      el("h3", {}, shop.name),
      shop.cheats ? el("p", {}, "A test shop that cheats on purpose. Ask it to see what happens.") : null,
      el("p", { class: "state" }, this.shopState(shop)),
      el("p", { class: "note" }, this.link(shop.origin, shop.cheats ? "Choose its trick" : "Open its site as the owner")),
      el("label", { class: "ask-it" }, el("input", {
        type: "checkbox", checked: page.invited.includes(shop.id), disabled: Boolean(page.busy || page.order), "data-shop": shop.id,
        onchange: (event) => page.invite(shop.id, event.target.checked),
      }), " Ask this shop"))));
    if (focused) {
      $(`#shops [data-shop="${focused}"]`)?.focus();
    }
    $("#depot").replaceChildren(`The order book is on ${this.page.wholesaler.name}'s own site. `, this.link(this.page.wholesaler.origin, "See what it sees"));
  }

  /** Open another site in this practice room. What follows "#" is never sent to a server. */
  link(origin, text) {
    return el("a", { href: `${origin}/#room=${this.page.room}`, target: "_blank", rel: "noopener noreferrer" }, text);
  }

  button(label, onclick, options = {}) {
    return el("button", { type: "button", onclick, ...options }, label);
  }

  renderNext() {
    const { page } = this;
    const { order, best } = page;
    // A redraw replaces the buttons, so keep keyboard focus on the one that had it.
    const focused = $("#next").contains(document.activeElement) ? document.activeElement.textContent : null;
    let parts;
    if (order?.state === "open") {
      parts = [
        el("p", { class: "result" }, "Waiting for every shop to agree"),
        el("p", {}, "The order is placed the moment they all have. If one drops out, everyone is released."),
        this.button("Call it off", () => this.callOff()),
      ];
    } else if (order?.state === "committed") {
      parts = [
        el("p", { class: "result" }, "Every shop agreed, so the order is placed"),
        el("p", {}, `Your share is ${money(order.own)}, arriving ${page.dayLabel(order.day)}.`),
        this.button("Start over", () => this.startOver(), { class: "primary" }),
      ];
    } else if (order?.state === "released") {
      const stopped = page.stoppedBy();
      const who = listed.format(stopped.map((id) => page.shopName(id)));
      const again = (without) => {
        page.closeResult();
        without.forEach((id) => page.invite(id, false));
        this.askShops();
      };
      parts = [
        el("p", { class: "result" }, who ? `${who} did not see it through, so nobody is committed` : "Nobody is committed"),
        el("p", {}, reasonText(order.reason)),
        el("div", { class: "buttons" }, this.button("Ask the shops again", () => again([]), { class: "primary" }),
          stopped.length && stopped.length < page.invited.length ? this.button(`Ask without ${who}`, () => again(stopped)) : "", this.button("Change my list", () => page.closeResult())),
      ];
    } else if (order?.state === "unknown") {
      parts = [
        el("p", { class: "result" }, "The order book stopped answering"),
        el("p", {}, "The order may or may not be placed. Every shop will follow what the order book recorded."),
        this.button("Check again", () => page.closeResult(), { class: "primary" }),
      ];
    } else if (best) {
      const names = listed.format(best.group.map((id) => page.shopName(id)));
      const last = page.shopName(best.group.at(-1));
      parts = [
        el("p", { class: "result" }, `${page.dayLabel(best.day)} works with ${names}`),
        el("p", {}, `Together you order ${money(best.total)}. Your share stays ${money(page.own())}.`),
        el("label", {}, el("input", { type: "checkbox", id: "rehearse", checked: this.rehearse, onchange: (event) => { this.rehearse = event.target.checked; } }),
          ` Rehearse a dropout: ${last} agrees, then pulls out`),
        this.button("Order together", () => this.placeOrder(), { class: "primary", disabled: Boolean(page.busy) }),
      ];
    } else {
      const answered = Object.keys(page.answers).length > 0;
      parts = [
        answered && !page.busy ? el("p", { class: "result" }, "No group of shops reaches the minimum") : null,
        answered && !page.busy ? el("p", {}, "Allow a later day or add to your list, then ask again.") : null,
        this.button(page.busy ? "Asking the shops" : answered ? "Ask again" : "Ask the other shops", () => this.askShops(), { class: "primary", disabled: Boolean(page.busy) || !page.list.length }),
        !page.list.length ? this.button("Use a sample list", () => page.setList({ lines: [{ item: "oil", cases: 6 }, { item: "rice", cases: 4 }] }), { class: "plain" }) : null,
      ];
    }
    $("#next").replaceChildren(...parts.filter(Boolean));
    if (focused) {
      ([...$("#next").querySelectorAll("button")].find((button) => button.textContent === focused) ?? $("#next button"))?.focus();
    }
  }

  renderPlans() {
    const { page } = this;
    const show = Object.keys(page.answers).length > 0 && !page.busy;
    $("#checked").hidden = !show;
    if (!show) {
      return;
    }
    const working = page.plans.filter((plan) => plan.works);
    $("#checked-summary").textContent = `${working.length} of ${page.plans.length} combinations work. See them all`;
    $("#plans").replaceChildren(...[...working, ...page.plans.filter((plan) => !plan.works)].map((plan) => el("tr", { class: plan.works ? "works" : null },
      el("td", {}, page.dayLabel(plan.day)),
      el("td", {}, ["You", ...plan.group.map((id) => page.shopName(id))].join(", ")),
      el("td", {}, plan.works ? `Works, ${money(plan.total)}`
        : plan.refused.length ? `${listed.format(plan.refused.map((id) => page.shopName(id)))} said no`
          : `${money(plan.short)} short`))));
  }

  /** Show exactly what would be sent, then ask. The assistant uses the same dialog text. */
  static askDialog(check) {
    return {
      title: "Ask the other shops?",
      sentence: "Your browser contacts each shop's own site. This only asks. Nobody is committed.",
      details: check.details,
      confirm: "Ask them",
      decline: "Don't ask",
    };
  }

  static placeDialog(check) {
    return {
      title: "Order together?",
      sentence: "Each shop is asked to hold its share. If they all agree, the order is placed and can't be undone. If one doesn't, nobody is committed.",
      details: check.details,
      confirm: "Order together",
      decline: "Don't order",
    };
  }

  /** For a list change the assistant wants after another site has spoken in the chat. */
  static listDialog(page, { lines, by }) {
    const known = lines.filter((line) => page.item(line.item));
    return {
      title: "Change your list?",
      sentence: "Another site has answered in this chat, and its words could mislead the assistant. Check that you asked for this.",
      details: {
        "New list": known.map((line) => `${line.cases} × ${page.item(line.item).name}`).join(", ") || "Empty",
        "You would pay": money(known.reduce((sum, line) => sum + line.cases * page.item(line.item).price, 0)),
        "Deliver by": page.dayLabel(by),
      },
      confirm: "Change my list",
      decline: "Keep my list",
    };
  }

  async askShops() {
    this.say();
    const check = this.page.checkAsk();
    if (!check.ok) {
      this.say(check.reason, true);
    } else if (await ask(View.askDialog(check))) {
      const result = await this.page.askShops();
      this.say(result.ok ? "" : result.reason, !result.ok);
    }
  }

  async placeOrder() {
    this.say();
    const expectedVersion = this.page.version;
    const check = this.page.checkPlace({ expectedVersion });
    if (!check.ok) {
      this.say(check.reason, true);
    } else if (await ask(View.placeDialog(check))) {
      const rehearse = this.rehearse ? { [this.page.best.group.at(-1)]: "pull_out" } : {};
      this.rehearse = false;
      const result = await this.page.placeOrder({ expectedVersion, rehearse });
      this.say(result.ok ? "" : result.reason, !result.ok);
    }
  }

  async callOff() {
    try {
      const result = await this.page.callOff();
      this.say(result.ok ? "" : "Too late: every shop had already agreed.", !result.ok);
    } catch {
      this.say("The order book did not answer. The result will show here.", true);
    }
  }

  startOver() {
    this.say();
    this.page.startOver();
  }
}
