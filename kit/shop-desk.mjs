// One shop's side of an agreement. It runs on the shop's own server.
//
// The owner's rules stay here. A caller learns only yes or no for an exact proposal, and
// for a yes, the amount. When the shop is asked to hold its share, it reads the order
// from the order book itself and never trusts the caller's word.
import { KeyedLock } from "./lock.mjs";

const refuse = (reason) => ({ ok: false, reason });
const ROOM = /^[a-z0-9]{16,40}$/;
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const ACTIVE = ["waiting", "agreeing", "agreed"];
const isActive = (hold) => ACTIVE.includes(hold.state);

export class ShopDesk {
  /**
   * :param store: Where this shop keeps its records.
   * :param defaults: The sample rules a new practice room starts with.
   * :param book: The order book: status, agree, release and prices, each async.
   * :param askLimit: How many proposals one room may ask about in an hour.
   */
  constructor({ store, defaults, book, now = Date.now, askLimit = 120 }) {
    Object.assign(this, { store, defaults, book, now, askLimit, lock: new KeyedLock() });
  }

  /** Change a room's record with nothing else running on it. Never call the network here. */
  async withRoom(room, work) {
    if (typeof room !== "string" || !ROOM.test(room)) {
      return refuse("That practice room is not valid.");
    }
    return this.lock.run(room, async () => {
      const record = await this.store.get(room) ?? { rules: this.defaults, holds: {}, asked: [] };
      const result = await work(record);
      return result;
    });
  }

  /** Judge one exact proposal by the owner's rules. */
  judge(rules, items, { day, shops }) {
    let amount = 0;
    for (const need of rules.needs) {
      const item = items.find((entry) => entry.id === need.item);
      if (!item) {
        return null;
      }
      amount += item.price * need.cases;
    }
    const weekday = WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()];
    const yes = amount > 0 && rules.days.includes(weekday) && amount <= rules.maxSpend && shops >= rules.minShops;
    return yes ? amount : null;
  }

  /** Answer yes or no to exact proposals. It promises nothing and never says why not. */
  async ask({ room, options }) {
    const valid = Array.isArray(options) && options.length > 0 && options.length <= 15
      && options.every((o) => /^\d{4}-\d{2}-\d{2}$/.test(o?.day) && !Number.isNaN(Date.parse(o.day))
        && Number.isInteger(o.shops) && o.shops >= 2 && o.shops <= 6);
    if (!valid) {
      return refuse("Ask about 1 to 15 proposals, each with a day and a number of shops.");
    }
    const { items } = await this.book.prices();
    return this.withRoom(room, async (record) => {
      record.asked = record.asked.filter((time) => time > this.now() - 3_600_000);
      if (record.asked.length + options.length > this.askLimit) {
        return refuse("This shop has answered enough questions for now. Try again in an hour.");
      }
      record.asked.push(...options.map(() => this.now()));
      await this.store.put(room, record);
      const busy = Object.values(record.holds).some(isActive);
      return {
        ok: true,
        answers: options.map(({ day, shops }) => {
          const amount = busy ? null : this.judge(record.rules, items, { day, shops });
          return amount === null ? { day, shops, answer: "no" } : { day, shops, answer: "yes", amount };
        }),
      };
    });
  }

  /** Hold this shop's share of an order, if the owner's rules allow it. */
  async hold({ room, orderId, ticket, rehearse }) {
    const order = await this.book.status({ orderId, ticket });
    if (!order.ok) {
      return refuse("The order book does not know this order.");
    }
    const { items } = await this.book.prices();
    const started = await this.withRoom(room, async (record) => {
      if (record.holds[orderId]) {
        return { ok: true, repeat: true, state: record.holds[orderId].state };
      }
      if (order.state !== "open") {
        return refuse("The order is already closed.");
      }
      if (Object.values(record.holds).some(isActive)) {
        return refuse("This shop is already holding its share of another order.");
      }
      if (this.judge(record.rules, items, order) !== order.amount) {
        return refuse("This shop's answer has changed.");
      }
      const state = record.rules.autoAgree ? "agreeing" : "waiting";
      // Saved before the order book hears of it, so a crash here is found and settled later.
      record.holds[orderId] = {
        orderId, ticket, state, day: order.day, shops: order.shops, amount: order.amount,
        lines: record.rules.needs, expiresAt: order.expiresAt, at: this.now(),
      };
      await this.store.put(room, record);
      return { ok: true, state };
    });
    if (!started.ok || started.repeat || started.state === "waiting") {
      return started;
    }
    const sent = await this.sendAgreement(room, orderId);
    if (rehearse === "pull_out" && sent.state === "agreed") {
      return this.pullOut({ room, orderId, reason: "rehearsal" });
    }
    return sent;
  }

  /** Tell the order book this shop agrees. If the reply is lost, read before doing more. */
  async sendAgreement(room, orderId) {
    const hold = await this.findHold(room, orderId);
    try {
      await this.book.agree({ orderId, ticket: hold.ticket, lines: hold.lines });
    } catch {
      // The outcome is unknown. settle() reads the order book and finds out.
    }
    return this.settle({ room, orderId });
  }

  async findHold(room, orderId) {
    return this.withRoom(room, async (record) => record.holds[orderId] ?? null);
  }

  /** Bring this shop's record in line with the order book's decision. Safe to repeat. */
  async settle({ room, orderId }) {
    const hold = await this.findHold(room, orderId);
    if (!hold || hold.ok === false) {
      return refuse("This shop has no share in that order.");
    }
    if (!isActive(hold)) {
      return { ok: true, state: hold.state };
    }
    let order;
    try {
      order = await this.book.status({ orderId, ticket: hold.ticket });
    } catch {
      order = { ok: false };
    }
    if (!order.ok) {
      // Keep the share held. Guessing here is how half an order would happen.
      return { ok: true, state: hold.state, inDoubt: true };
    }
    return this.withRoom(room, async (record) => {
      const current = record.holds[orderId];
      if (isActive(current)) {
        if (order.state === "committed") {
          current.state = "committed";
          record.rules = { ...record.rules, needs: this.remaining(record.rules.needs, current.lines) };
        } else if (order.state === "released") {
          current.state = "released";
          current.reason = order.reason;
        } else if (order.agreed) {
          current.state = "agreed";
        }
        await this.store.put(room, record);
      }
      return { ok: true, state: current.state };
    });
  }

  remaining(needs, bought) {
    return needs
      .map((need) => ({ item: need.item, cases: need.cases - (bought.find((b) => b.item === need.item)?.cases ?? 0) }))
      .filter((need) => need.cases > 0);
  }

  /** The owner says yes to an order that was waiting for them. */
  async approve({ room, orderId }) {
    const moved = await this.withRoom(room, async (record) => {
      const hold = record.holds[orderId];
      if (hold?.state !== "waiting") {
        return refuse("That order is not waiting for your answer.");
      }
      hold.state = "agreeing";
      await this.store.put(room, record);
      return { ok: true };
    });
    return moved.ok ? this.sendAgreement(room, orderId) : moved;
  }

  /** The owner says no, or pulls out. Too late once the order is committed. */
  async pullOut({ room, orderId, reason = "pulled_out" }) {
    const hold = await this.findHold(room, orderId);
    if (!hold || hold.ok === false) {
      return refuse("This shop has no share in that order.");
    }
    if (isActive(hold)) {
      try {
        await this.book.release({ orderId, ticket: hold.ticket, reason });
      } catch {
        // Unknown outcome: settle() reads what was decided.
      }
    }
    const settled = await this.settle({ room, orderId });
    return settled.state === "committed"
      ? { ...settled, ok: false, reason: "Too late: every shop agreed and the order was placed." }
      : settled;
  }

  /** The owner's private view. Never send this to another site. */
  async ownerView({ room }) {
    return this.withRoom(room, async (record) => ({
      ok: true,
      rules: record.rules,
      holds: Object.values(record.holds).sort((a, b) => b.at - a.at).slice(0, 10)
        .map(({ ticket, ...hold }) => hold),
    }));
  }

  /** Save the owner's rules after checking every field. */
  async saveRules({ room, rules }) {
    const { items } = await this.book.prices();
    const problem = this.rulesProblem(rules, items);
    if (problem) {
      return refuse(problem);
    }
    return this.withRoom(room, async (record) => {
      if (Object.values(record.holds).some(isActive)) {
        return refuse("You are in an open order. Answer it or pull out before you change your rules.");
      }
      record.rules = {
        needs: rules.needs.map(({ item, cases }) => ({ item, cases })),
        days: rules.days, maxSpend: rules.maxSpend, minShops: rules.minShops, autoAgree: rules.autoAgree,
      };
      await this.store.put(room, record);
      return { ok: true, rules: record.rules };
    });
  }

  rulesProblem(rules, items) {
    if (!Array.isArray(rules?.needs) || rules.needs.length > 20
      || new Set(rules.needs.map((n) => n?.item)).size !== rules.needs.length
      || !rules.needs.every((n) => items.some((i) => i.id === n?.item) && Number.isInteger(n.cases) && n.cases >= 1 && n.cases <= 99)) {
      return "Each item must be on the price list once, with 1 to 99 cases.";
    }
    if (!Array.isArray(rules.days) || !rules.days.every((d) => WEEKDAYS.includes(d))) {
      return "Choose the days you can take a delivery.";
    }
    if (!Number.isInteger(rules.maxSpend) || rules.maxSpend < 0 || rules.maxSpend > 1_000_000) {
      return "The spending limit must be a whole number from 0 to 1,000,000.";
    }
    if (!Number.isInteger(rules.minShops) || rules.minShops < 2 || rules.minShops > 6) {
      return "The number of shops must be from 2 to 6.";
    }
    return typeof rules.autoAgree === "boolean" ? null : "Say whether your site may agree for you.";
  }

  /** Settle holds whose time is up, for when the person who opened the order has gone. */
  async sweep() {
    for (const room of await this.store.keys()) {
      const record = await this.store.get(room);
      for (const hold of Object.values(record?.holds ?? {})) {
        if (isActive(hold) && hold.expiresAt <= this.now()) {
          await this.settle({ room, orderId: hold.orderId });
        }
      }
    }
  }
}
