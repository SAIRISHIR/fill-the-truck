// The order book makes the one decision that everybody follows.
//
// An order is open, committed or released. The first decision written is final. A shop
// that has agreed cannot leave on its own: it asks for a release here, and if the order
// was already committed, it is told so. That is why half an order can never exist.
import { randomBytes } from "node:crypto";
import { REASONS } from "./reasons.js";
import { KeyedLock } from "./lock.mjs";

const token = () => randomBytes(18).toString("hex");
const refuse = (reason) => ({ ok: false, reason });

export class OrderBook {
  /**
   * :param store: Where orders are kept.
   * :param rooms: Where the list of each practice room's orders is kept.
   * :param priceList: A function that returns {items, minimum, days} for today.
   * :param now: The clock. Only this clock decides when an order expires.
   * :param holdMs: How long shops hold their share.
   */
  constructor({ store, rooms, priceList, now = Date.now, holdMs = 150_000 }) {
    Object.assign(this, { store, rooms, priceList, now, holdMs, lock: new KeyedLock() });
  }

  /** Add up lines at list prices, or return null if a line is not valid. */
  total(lines) {
    if (!Array.isArray(lines) || lines.length === 0 || lines.length > 20) {
      return null;
    }
    const { items } = this.priceList();
    const seen = new Set();
    let sum = 0;
    for (const line of lines) {
      const item = items.find((entry) => entry.id === line?.item);
      if (!item || seen.has(item.id) || !Number.isInteger(line.cases) || line.cases < 1 || line.cases > 99) {
        return null;
      }
      seen.add(item.id);
      sum += item.price * line.cases;
    }
    return sum;
  }

  /** Open an order. Nobody is committed yet. */
  async open({ room, day, lines, members }) {
    if (typeof room !== "string" || !/^[a-z0-9]{16,40}$/.test(room)) {
      return refuse("That practice room is not valid.");
    }
    const list = this.priceList();
    const own = this.total(lines);
    if (own === null) {
      return refuse("Your list has an item or quantity the wholesaler does not sell.");
    }
    if (!list.days.some((entry) => entry.date === day)) {
      return refuse("The wholesaler does not deliver on that day.");
    }
    const valid = Array.isArray(members) && members.length > 0 && members.length <= 5
      && new Set(members.map((m) => m?.id)).size === members.length
      && members.every((m) => /^[a-z][a-z0-9-]{1,30}$/.test(m?.id) && Number.isInteger(m.amount) && m.amount > 0);
    if (!valid) {
      return refuse("The list of shops is not valid.");
    }
    const total = members.reduce((sum, member) => sum + member.amount, own);
    if (total < list.minimum) {
      return refuse("The order is below the wholesaler's minimum.");
    }
    const id = token();
    const order = {
      id,
      key: token(),
      day,
      lines,
      total,
      members: Object.fromEntries(members.map((m) => [m.id, { amount: m.amount, ticket: token(), lines: null }])),
      state: "open",
      reason: null,
      by: null,
      expiresAt: this.now() + this.holdMs,
    };
    await this.store.put(id, order);
    await this.lock.run(`room ${room}`, async () => {
      const list = await this.rooms.get(room) ?? { orders: [] };
      await this.rooms.put(room, { orders: [...list.orders, id].slice(-20) });
    });
    return {
      ok: true,
      orderId: id,
      key: order.key,
      tickets: Object.fromEntries(Object.entries(order.members).map(([name, m]) => [name, m.ticket])),
      expiresAt: order.expiresAt,
      holdMs: this.holdMs,
    };
  }

  /** Run work on one order as whoever holds this key or ticket. */
  async withOrder({ orderId, key, ticket }, work) {
    if (typeof orderId !== "string" || !/^[a-f0-9]{36}$/.test(orderId)) {
      return refuse("No such order.");
    }
    return this.lock.run(orderId, async () => {
      const order = await this.store.get(orderId);
      if (!order) {
        return refuse("No such order.");
      }
      const member = Object.keys(order.members).find((name) => order.members[name].ticket === ticket) ?? null;
      const host = key !== undefined && key === order.key;
      if (!host && !member) {
        return refuse("No such order.");
      }
      await this.expire(order);
      return work(order, host ? null : member);
    });
  }

  async expire(order) {
    if (order.state === "open" && this.now() >= order.expiresAt) {
      await this.decide(order, "released", "expired", null);
    }
  }

  /** Write the decision. Called only inside the lock, on an open order. */
  async decide(order, state, reason, by) {
    Object.assign(order, { state, reason, by, decidedAt: this.now() });
    await this.store.put(order.id, order);
  }

  /** What one party may see: its own share, never another shop's items. */
  view(order, member) {
    const shared = {
      ok: true,
      state: order.state,
      reason: order.reason,
      by: order.by,
      day: order.day,
      shops: Object.keys(order.members).length + 1,
      expiresAt: order.expiresAt,
    };
    if (member) {
      return { ...shared, amount: order.members[member].amount, agreed: order.members[member].lines !== null };
    }
    return {
      ...shared,
      total: order.total,
      agreed: Object.keys(order.members).filter((name) => order.members[name].lines !== null),
    };
  }

  /**
   * What the wholesaler sees: one practice room's orders, newest first. Items appear only
   * once an order is committed. Never send this to another site.
   */
  async wholesalerView({ room }) {
    if (typeof room !== "string" || !/^[a-z0-9]{16,40}$/.test(room)) {
      return refuse("That practice room is not valid.");
    }
    const { orders } = await this.rooms.get(room) ?? { orders: [] };
    const views = [];
    for (const id of orders.toReversed()) {
      const view = await this.lock.run(id, async () => {
        const order = await this.store.get(id);
        if (!order) {
          return null;
        }
        await this.expire(order);
        const shares = Object.entries(order.members);
        return {
          state: order.state, day: order.day, total: order.total, reason: order.reason,
          shops: shares.length + 1, agreed: shares.filter(([, share]) => share.lines !== null).length,
          loads: order.state === "committed"
            ? [{ shop: null, lines: order.lines }, ...shares.map(([shop, share]) => ({ shop, lines: share.lines }))] : [],
        };
      });
      if (view) {
        views.push(view);
      }
    }
    return { ok: true, orders: views };
  }

  /** Read the order. Reading is always safe to repeat. */
  async status(who) {
    return this.withOrder(who, async (order, member) => this.view(order, member));
  }

  /** A shop agrees, and says what its share is made of. Repeating it changes nothing. */
  async agree({ orderId, ticket, lines }) {
    return this.withOrder({ orderId, ticket }, async (order, member) => {
      if (order.state !== "open") {
        return { ...this.view(order, member), ok: false };
      }
      const share = order.members[member];
      if (share.lines === null) {
        if (this.total(lines) !== share.amount) {
          return refuse("The items do not add up to the amount this shop offered.");
        }
        share.lines = lines;
        await this.store.put(order.id, order);
      }
      return this.view(order, member);
    });
  }

  /** The person who opened the order commits it. Works only when every shop has agreed. */
  async commit({ orderId, key }) {
    return this.withOrder({ orderId, key: key ?? "" }, async (order) => {
      if (order.state === "open") {
        if (Object.values(order.members).some((share) => share.lines === null)) {
          return refuse("Not every shop has agreed yet.");
        }
        await this.decide(order, "committed", null, null);
      }
      return this.view(order, null);
    });
  }

  /** Anyone in the order can release it until it is committed. */
  async release({ orderId, key, ticket, reason }) {
    return this.withOrder({ orderId, key, ticket }, async (order, member) => {
      if (order.state === "open") {
        // A reason is one of our own codes. Whatever else a shop sends is dropped.
        const known = typeof reason === "string" && Object.hasOwn(REASONS, reason);
        await this.decide(order, "released", known ? reason : member ? "pulled_out" : "called_off", member);
      }
      return this.view(order, member);
    });
  }
}
