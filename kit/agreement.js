// Runs one all-or-nothing order from the visitor's browser: open, hold, commit or release.
// It has no page code, so tests can run it with any message lost.
//
// It believes the order book, never a shop's own claim about what was agreed or decided.

/** How long to wait for a shop that says it agrees, but has not told the order book. */
const CONFIRM_WITHIN = 15_000;

export class Agreement {
  /**
   * :param book: The order book: open, status, commit and release, each async.
   * :param shops: One object per shop id, each with async hold and settle.
   * :param room: The practice room.
   * :param onChange: Called with a plain snapshot after every step.
   * :param sleep: Waits this many milliseconds.
   */
  constructor({ book, shops, room, onChange = () => {}, sleep = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
    Object.assign(this, { book, shops, room, onChange, sleep });
    this.order = null;
  }

  snapshot() {
    return this.order && structuredClone(this.order);
  }

  update(change) {
    Object.assign(this.order, change);
    this.onChange(this.snapshot());
  }

  updateShop(id, state) {
    this.order.shops[id] = state;
    this.onChange(this.snapshot());
  }

  /** Read without giving up at the first lost reply. Reads are safe to repeat. */
  async read(work, tries = 5) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await work();
      } catch (error) {
        if (attempt >= tries) {
          throw error;
        }
        await this.sleep(400 * attempt);
      }
    }
  }

  /** Run the whole agreement and return the final snapshot. */
  async run({ day, lines, members, rehearse = {} }) {
    const opened = await this.book.open({ room: this.room, day, lines, members });
    if (!opened.ok) {
      return { state: "refused", reason: opened.reason };
    }
    this.order = {
      orderId: opened.orderId,
      key: opened.key,
      tickets: opened.tickets,
      day,
      state: "open",
      reason: null,
      by: null,
      expiresAt: opened.expiresAt,
      total: null,
      agreed: [],
      refusedBy: null,
      shops: Object.fromEntries(members.map((member) => [member.id, "asked"])),
    };
    this.onChange(this.snapshot());
    const refusals = await Promise.all(members.map(({ id }) => this.requestHold(id, rehearse[id])));
    const refusedBy = refusals.find(Boolean);
    if (refusedBy) {
      this.update({ refusedBy });
      await this.release("refused");
    }
    return this.finish();
  }

  /** Ask one shop to hold. Returns its id if it refused, or null. */
  async requestHold(id, rehearse) {
    try {
      const reply = await this.shops[id].hold({
        room: this.room, orderId: this.order.orderId, ticket: this.order.tickets[id], rehearse,
      });
      // Its own words are never kept. A claim to have agreed is only "agreeing" for now.
      this.updateShop(id, reply?.ok !== true ? "refused" : reply.state === "waiting" ? "waiting" : "agreeing");
      return reply?.ok === true ? null : id;
    } catch {
      // It may have agreed. finish() reads the order book, and never asks twice.
      this.updateShop(id, "unknown");
      return null;
    }
  }

  /** Ask for a release. The order book may answer that it was already committed. */
  async release(reason) {
    try {
      await this.book.release({ orderId: this.order.orderId, key: this.order.key, reason });
    } catch {
      // Unknown outcome: finish() reads the decision.
    }
  }

  /** Commit once every shop has agreed, then wait for the decision and pass it on. */
  async finish() {
    const who = { orderId: this.order.orderId, key: this.order.key };
    let commitSent = false;
    let waited = 0;
    for (;;) {
      const status = await this.read(() => this.book.status(who));
      if (!status.ok) {
        throw new Error(status.reason);
      }
      for (const id of status.agreed) {
        this.order.shops[id] = "agreed";
      }
      this.update({ state: status.state, reason: status.reason, by: status.by, total: status.total, agreed: status.agreed });
      if (status.state !== "open") {
        break;
      }
      if (!commitSent && status.agreed.length === Object.keys(this.order.shops).length) {
        commitSent = true;
        try {
          await this.book.commit(who);
        } catch {
          // Unknown outcome: the next read tells. Never send it again.
        }
      } else {
        // An owner may take the whole time to decide. A shop that claims it has already
        // agreed, or went silent, may not keep everyone else waiting.
        const unproven = Object.keys(this.order.shops).some((id) => !status.agreed.includes(id) && this.order.shops[id] !== "waiting");
        if (unproven && waited >= CONFIRM_WITHIN) {
          await this.release("no_answer");
        }
        waited += 1000;
        await this.sleep(1000);
      }
    }
    await Promise.all(Object.keys(this.order.shops).map(async (id) => {
      try {
        // This lets the shop's site catch up at once. What it replies is not evidence.
        await this.shops[id].settle({ room: this.room, orderId: this.order.orderId });
        this.updateShop(id, this.order.shops[id] === "refused" ? "refused" : this.order.state);
      } catch {
        // The shop's own server settles it when the hold runs out.
        this.updateShop(id, "unconfirmed");
      }
    }));
    return this.snapshot();
  }

  /** Pick up an order after the page was reloaded. */
  async resume(order) {
    this.order = structuredClone(order);
    return this.finish();
  }
}
