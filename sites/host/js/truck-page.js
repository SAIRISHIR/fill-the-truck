// The page's state and operations. The buttons and the assistant call the same ones.
import { Agreement } from "../kit/agreement.js";
import { findPlans, proposals } from "../kit/plan.js";
import { reasonText } from "../kit/reasons.js";
import { askShop, get, money, newRoom, post } from "../shared/api.js";
import { SHOPS, WHOLESALER } from "./config.js";

const SAVED = "fill-the-truck";
const refuse = (reason) => ({ ok: false, reason });
const HERE = globalThis.location?.origin;
const DEPOT = WHOLESALER.origin;
const listed = new Intl.ListFormat("en-GB");
const either = new Intl.ListFormat("en-GB", { type: "disjunction" });

export class TruckPage {
  constructor() {
    this.shops = SHOPS;
    this.wholesaler = WHOLESALER;
    this.listeners = [];
    this.version = 0;
    this.busy = null;
    this.priceList = null;
    this.reset(newRoom());
  }

  /** Begin again with fresh copies of the sample shops. */
  reset(room) {
    this.room = room;
    this.list = [];
    // Whether another site's assistant has spoken in this chat.
    this.outsideWords = false;
    this.invited = this.shops.filter((shop) => !shop.cheats).map((shop) => shop.id);
    this.by = this.priceList?.days[1].date ?? null;
    this.answers = {};
    this.failed = {};
    this.plans = [];
    this.best = null;
    this.order = null;
  }

  onChange(listener) {
    this.listeners.push(listener);
  }

  changed() {
    this.version += 1;
    try {
      sessionStorage.setItem(SAVED, JSON.stringify({ room: this.room, list: this.list, by: this.by, invited: this.invited, answers: this.answers, order: this.order }));
    } catch {
      // Without storage, a reload starts over. The shops' holds still run out by themselves.
    }
    this.listeners.forEach((listener) => listener());
  }

  async start() {
    this.priceList = await get(HERE, "prices");
    this.by = this.priceList.days[1].date;
    this.restore();
    this.replan();
    this.changed();
    if (this.order?.state === "open") {
      this.resume();
    }
  }

  /** Take up where a reload left off. */
  restore() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(SAVED));
      if (saved && this.priceList.days.some((day) => day.date === saved.by)) {
        const { room, list, by, invited, answers, order } = saved;
        Object.assign(this, { room, list, by, invited: invited ?? this.invited, answers, order });
      }
    } catch {
      // Start fresh.
    }
  }

  item(id) {
    return this.priceList.items.find((item) => item.id === id);
  }

  own() {
    return this.list.reduce((sum, line) => sum + this.item(line.item).price * line.cases, 0);
  }

  days() {
    return this.priceList.days.filter((day) => day.date <= this.by);
  }

  dayLabel(date) {
    return this.priceList.days.find((day) => day.date === date)?.label ?? date;
  }

  shopName(id) {
    return this.shops.find((shop) => shop.id === id)?.name ?? id;
  }

  replan() {
    // Always in the same order, so a tie never depends on which shop answered first.
    const answers = Object.fromEntries(SHOPS.filter((shop) => this.answers[shop.id]).map((shop) => [shop.id, this.answers[shop.id]]));
    const result = findPlans({ days: this.days(), own: this.own(), answers, minimum: this.priceList.minimum });
    Object.assign(this, result);
  }

  locked() {
    if (this.busy) {
      return refuse(this.busy);
    }
    if (this.order) {
      return refuse(this.order.state === "committed" ? "This order is placed. Start over to make a new list." : "Close this order's result before you change anything.");
    }
    return null;
  }

  /**
   * Turn an assistant's words into this page's own ids: "Rice" or "rice", "Friday" or its
   * date. Only exact names count, so "olive oil" is never taken for sunflower oil.
   */
  readList({ lines, by }) {
    const plain = (text) => text.trim().toLowerCase();
    const { items, days } = this.priceList;
    const day = by === undefined ? { date: this.by } : days.find(({ date, label }) => {
      const weekday = plain(label).split(" ")[0];
      return [date, plain(label), weekday, weekday.slice(0, 3)].includes(plain(by));
    });
    if (!day) {
      return refuse(`"${by}" is not a delivery day. The wholesaler delivers on ${days.map(({ label }) => label).join(", ")}.`);
    }
    const read = [];
    for (const { item: said, cases } of lines) {
      const item = items.find(({ id, name }) => [id, plain(name)].includes(plain(said)));
      if (!item) {
        return refuse(`The wholesaler does not sell "${said}". It sells ${items.map(({ name }) => name).join(", ")}. Nothing changed.`);
      }
      read.push({ item: item.id, cases });
    }
    return { ok: true, lines: read, by: day.date };
  }

  /** The plan search's result in a sentence. An assistant can miss what an empty bestPlan means. */
  planResult() {
    const { minimum } = this.priceList;
    if (!this.list.length) {
      return "No plan: the visitor's list is empty.";
    }
    if (!Object.keys(this.answers).length) {
      return "No plan yet: the other shops have not been asked.";
    }
    if (this.best) {
      return `The plan works: ${money(this.best.total)}, and the minimum is ${money(minimum)}.`;
    }
    const closest = this.plans.filter((plan) => plan.group.length && plan.total !== null).sort((a, b) => b.total - a.total)[0];
    return closest
      ? `No plan works. The closest is ${this.dayLabel(closest.day)} with ${listed.format(closest.group.map((id) => this.shopName(id)))}: ${money(closest.total)}, which is ${money(closest.short)} short of the minimum.`
      : "No plan works. No group of shops said yes to the same day.";
  }

  /** Replace the visitor's list and latest day. */
  setList({ lines, by = this.by }) {
    const locked = this.locked();
    if (locked) {
      return locked;
    }
    if (!this.priceList.days.some((day) => day.date === by)) {
      return refuse(`The wholesaler delivers on ${this.priceList.days.map((day) => day.label).join(", ")}.`);
    }
    for (const line of lines) {
      if (!this.item(line.item)) {
        return refuse(`The wholesaler does not sell "${line.item}".`);
      }
      if (!Number.isInteger(line.cases) || line.cases < 1 || line.cases > 99) {
        return refuse(`Order 1 to 99 packs of ${this.item(line.item).name}.`);
      }
    }
    if (new Set(lines.map((line) => line.item)).size !== lines.length) {
      return refuse("List each item once.");
    }
    if (by !== this.by) {
      // The shops were asked about other days.
      this.answers = {};
    }
    this.list = lines.map(({ item, cases }) => ({ item, cases }));
    this.by = by;
    this.replan();
    this.changed();
    return { ok: true, ...this.getState() };
  }

  /** The shops the visitor wants to ask. */
  guests() {
    return this.shops.filter((shop) => this.invited.includes(shop.id));
  }

  /** Ask a shop, or leave it out. */
  invite(id, wanted) {
    const locked = this.locked();
    if (locked) {
      return locked;
    }
    this.invited = this.shops.map((shop) => shop.id).filter((shop) => (shop === id ? wanted : this.invited.includes(shop)));
    delete this.failed[id];
    if (wanted) {
      // A larger group is possible now, and nobody was asked about that.
      this.answers = {};
    } else {
      delete this.answers[id];
    }
    this.replan();
    this.changed();
    return { ok: true };
  }

  /** Whether the shops can be asked now, and exactly what they would be told. */
  checkAsk() {
    const locked = this.locked();
    if (locked) {
      return locked;
    }
    if (!this.list.length) {
      return refuse("Add something to your list first.");
    }
    const guests = this.guests();
    if (!guests.length) {
      return refuse("Choose at least one shop to ask.");
    }
    return {
      ok: true,
      details: {
        "Who is asked": listed.format(guests.map((shop) => shop.name)),
        "What they are asked": `Would you join on ${either.format(this.days().map((day) => day.label))}, with ${either.format(guests.map((_, index) => String(index + 2)))} shops ordering?`,
        "What they are not told": "What you need, how much you spend, or your shop's name",
      },
    };
  }

  /** Put every exact proposal to each shop's own site. */
  async askShops() {
    const check = this.checkAsk();
    if (!check.ok) {
      return check;
    }
    this.busy = "The shops are being asked. Wait for their answers.";
    this.answers = {};
    this.failed = {};
    this.changed();
    const options = proposals(this.days(), this.guests().length);
    await Promise.all(this.guests().map(async (shop) => {
      try {
        const reply = await askShop(shop.origin, this.room, options);
        const answers = reply.ok ? this.cleanAnswers(reply.answers, options) : null;
        if (answers) {
          this.answers[shop.id] = answers;
        } else {
          this.failed[shop.id] = reply.ok ? "Its answer could not be read" : "It is not answering more questions for now";
        }
      } catch {
        this.failed[shop.id] = "Its site did not answer";
      }
      this.changed();
    }));
    this.busy = null;
    this.replan();
    this.changed();
    return { ok: true, ...this.getState() };
  }

  /** Keep only what was asked for, in the expected form. Any text a shop adds is dropped. */
  cleanAnswers(answers, options) {
    if (!Array.isArray(answers)) {
      return null;
    }
    return options.map(({ day, shops }) => {
      const answer = answers.find((entry) => entry?.day === day && entry.shops === shops);
      const yes = answer?.answer === "yes" && Number.isInteger(answer.amount) && answer.amount > 0 && answer.amount < 10_000_000;
      return yes ? { day, shops, answer: "yes", amount: answer.amount } : { day, shops, answer: "no" };
    });
  }

  /** Whether the best plan can be ordered now, with the details to confirm. */
  checkPlace({ expectedVersion }) {
    const locked = this.locked();
    if (locked) {
      return locked;
    }
    if (!this.best) {
      return refuse("There is no plan that reaches the minimum yet.");
    }
    if (expectedVersion !== this.version) {
      return refuse("The page changed since you looked. Read it again and check the plan.");
    }
    return {
      ok: true,
      details: {
        Delivery: this.dayLabel(this.best.day),
        "You pay": `${money(this.own())} for ${this.list.map((line) => `${line.cases} × ${this.item(line.item).name}`).join(", ")}`,
        "Your order goes to": `${this.wholesaler.name}, which keeps the order book`,
        "Ordering with you": this.best.members.map((member) => `${this.shopName(member.id)} (${money(member.amount)})`).join(", "),
        "Whole truck": `${money(this.best.total)}, minimum ${money(this.priceList.minimum)}`,
      },
    };
  }

  agreement() {
    const book = Object.fromEntries(["open", "status", "commit", "release"].map((name) => [name, (body) => post(DEPOT, name, body)]));
    const shops = Object.fromEntries(this.shops.map((shop) => [shop.id, {
      hold: (body) => post(shop.origin, "hold", body),
      settle: (body) => post(shop.origin, "settle", body),
    }]));
    return new Agreement({
      book,
      shops,
      sleep: this.sleep,
      room: this.room,
      onChange: (order) => {
        this.order = { ...order, amounts: this.order?.amounts ?? this.amounts, own: this.order?.own ?? this.own() };
        this.changed();
      },
    });
  }

  /** Ask every shop to hold its share, then commit if all agree. The visitor has confirmed. */
  async placeOrder({ expectedVersion, rehearse = {} }) {
    const check = this.checkPlace({ expectedVersion });
    if (!check.ok) {
      return check;
    }
    const plan = this.best;
    this.amounts = Object.fromEntries(plan.members.map((member) => [member.id, member.amount]));
    this.busy = "An order is being agreed. Wait for the result or call it off.";
    try {
      const result = await this.agreement().run({ day: plan.day, lines: this.list, members: plan.members, rehearse });
      return result.state === "refused" ? refuse(result.reason) : this.result();
    } catch {
      return this.unknown();
    } finally {
      this.busy = null;
      this.changed();
    }
  }

  async resume() {
    this.busy = "An order is being agreed. Wait for the result or call it off.";
    try {
      await this.agreement().resume(this.order);
    } catch {
      this.unknown();
    } finally {
      this.busy = null;
      this.changed();
    }
  }

  /** The order book stopped answering, so nobody here knows the decision. */
  unknown() {
    if (!this.order) {
      return refuse("The order could not be opened, so no shop was asked and nothing is ordered.");
    }
    this.order.state = "unknown";
    return refuse("The order book stopped answering. The order may or may not be placed. Check again in a moment.");
  }

  result() {
    const { state, reason, day, total } = this.order;
    return state === "committed"
      ? { ok: true, state, day: this.dayLabel(day), total: money(total), yourShare: money(this.order.own) }
      : { ok: true, state, reason: reasonText(reason), stoppedBy: this.stoppedBy().map((id) => this.shopName(id)), note: "Nobody is committed and nothing is ordered." };
  }

  /** Which shops stopped the last order, as far as the order book shows. */
  stoppedBy() {
    const { state, reason, by, refusedBy, shops, agreed } = this.order ?? {};
    if (state !== "released" || reason === "called_off") {
      return [];
    }
    return by ? [by] : refusedBy ? [refusedBy] : Object.keys(shops).filter((id) => !agreed.includes(id));
  }

  /** Release an order that is still being agreed. */
  async callOff() {
    if (this.order?.state !== "open") {
      return refuse("There is no open order to call off.");
    }
    const { orderId, key } = this.order;
    const reply = await post(DEPOT, "release", { orderId, key, reason: "called_off" });
    return { ok: reply.state === "released", state: reply.state };
  }

  /** Put a released order away and keep the list. The answers may be old, so drop them. */
  closeResult() {
    if (this.busy || !["released", "unknown"].includes(this.order?.state)) {
      return;
    }
    if (this.order.state === "unknown") {
      this.order.state = "open";
      this.resume();
      return;
    }
    this.order = null;
    this.answers = {};
    this.replan();
    this.changed();
  }

  startOver() {
    if (!this.busy) {
      this.reset(newRoom());
      this.replan();
      this.changed();
    }
  }

  /** What the assistant reads. */
  getState() {
    const own = this.own();
    const { minimum, items, days, wholesaler } = this.priceList;
    return {
      version: this.version,
      wholesaler: { name: wholesaler, page: `${DEPOT}/` },
      minimum: money(minimum),
      deliveryDays: days,
      priceList: items.map((item) => ({ id: item.id, name: item.name, pack: item.pack, price: money(item.price) })),
      yourList: this.list,
      deliverBy: this.by,
      yourTotal: money(own),
      stillMissing: money(Math.max(0, minimum - own)),
      otherShops: this.shops.map((shop) => ({
        name: shop.name,
        page: `${shop.origin}/`,
        asked: this.invited.includes(shop.id),
        answers: this.answers[shop.id]?.map((a) => ({ ...a, amount: a.amount && money(a.amount) })) ?? this.failed[shop.id] ?? "Not asked yet",
      })),
      bestPlan: this.best && {
        day: this.dayLabel(this.best.day),
        with: this.best.group.map((id) => this.shopName(id)),
        total: money(this.best.total),
      },
      planResult: this.planResult(),
      plansChecked: this.plans.length,
      order: this.order && { state: this.order.state, day: this.dayLabel(this.order.day), reason: this.order.reason && reasonText(this.order.reason), shops: this.order.shops },
    };
  }
}

export class App {
  static page = new TruckPage();
}
