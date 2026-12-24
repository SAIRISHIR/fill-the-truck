// The engine: commits, releases, and never leaves half an order when a message is lost.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Agreement } from "../kit/agreement.js";
import { OrderBook } from "../kit/order-book.mjs";
import { findPlans, proposals } from "../kit/plan.js";
import { ShopDesk } from "../kit/shop-desk.mjs";
import { MemoryStore } from "../kit/store.mjs";
import { priceList } from "../server/wholesaler.mjs";

const CONFIG = JSON.parse(await readFile(new URL("../sites.config.json", import.meta.url), "utf8"));
const ROOM = "testroom00000000001";
const START = Date.UTC(2026, 11, 24, 12);
const SHOPS = CONFIG.shops.length;
const GROUP = ["green-lane", "corner-stop", "hilltop-mart"];
const LIST = [{ item: "oil", cases: 6 }, { item: "rice", cases: 4 }];

/** A whole town in memory. `fault(name, args)` may return "request" or "reply" to lose that message. */
function town({ fault = () => null, rules = {} } = {}) {
  const clock = { now: START };
  const calls = [];
  const prices = () => priceList(clock.now);
  const book = new OrderBook({ store: new MemoryStore(), rooms: new MemoryStore(), priceList: prices, now: () => clock.now });
  const wire = (from, to, target, names) => Object.fromEntries(names.map((name) => [name, async (args) => {
    const label = `${from}>${to}.${name}`;
    const lost = fault(label, calls.length);
    calls.push({ label, args });
    if (lost === "request") {
      throw new Error("lost");
    }
    const reply = await target[name](structuredClone(args));
    if (lost === "reply") {
      throw new Error("lost");
    }
    calls.at(-1).reply = structuredClone(reply);
    return structuredClone(reply);
  }]));
  const desks = {};
  for (const shop of CONFIG.shops) {
    desks[shop.id] = new ShopDesk({
      store: new MemoryStore(),
      defaults: { ...shop.rules, ...rules[shop.id] },
      book: { ...wire(shop.id, "book", book, ["status", "agree", "release"]), prices: async () => prices() },
      now: () => clock.now,
    });
  }
  const shops = Object.fromEntries(Object.entries(desks).map(([id, desk]) => [id, wire("host", id, desk, ["ask", "hold", "settle"])]));
  const hostBook = wire("host", "book", book, ["open", "status", "commit", "release"]);
  const agreement = new Agreement({ book: hostBook, shops, room: ROOM, sleep: async (ms) => { clock.now += ms; } });
  return { clock, calls, book, desks, shops, agreement, prices };
}

async function plan(world) {
  const { days, minimum } = world.prices();
  const answers = {};
  for (const [id, desk] of Object.entries(world.desks)) {
    answers[id] = (await desk.ask({ room: ROOM, options: proposals(days, SHOPS) })).answers;
  }
  return findPlans({ days, own: 15120, answers, minimum });
}

/** After time passes and every shop sweeps, all records must say the same thing. */
async function assertAllOrNothing(world, note) {
  world.clock.now += 200_000;
  const orders = [...world.book.store.records.keys()];
  assert.ok(orders.length <= 1, note);
  for (const desk of Object.values(world.desks)) {
    await desk.sweep();
  }
  const outcomes = new Set();
  for (const desk of Object.values(world.desks)) {
    for (const hold of (await desk.ownerView({ room: ROOM })).holds) {
      outcomes.add(hold.state);
    }
  }
  if (orders.length) {
    const order = await world.book.store.get(orders[0]);
    const decided = order.state === "open" ? "released" : order.state;
    for (const outcome of outcomes) {
      assert.equal(outcome, decided, note);
    }
    if (decided === "committed") {
      for (const [id, desk] of Object.entries(world.desks)) {
        // Every shop in the order has it, and a shop outside the order is untouched.
        const inside = Object.hasOwn(order.members, id);
        const view = await desk.ownerView({ room: ROOM });
        assert.deepEqual(view.holds.map((hold) => hold.state), inside ? ["committed"] : [], note);
        assert.equal(view.rules.needs.length === 0, inside, note);
      }
    }
    return decided;
  }
  assert.equal(outcomes.size, 0, note);
  return "none";
}

test("code checks every group and picks the earliest that works: Friday with three of the four shops", async () => {
  const { plans, best } = await plan(town());
  assert.equal(plans.length, 3 * 2 ** SHOPS);
  assert.deepEqual(plans.filter((entry) => entry.works).map((entry) => [entry.day, entry.group.join()]), [
    ["2027-01-01", "green-lane,corner-stop,hilltop-mart"],
    ["2027-01-02", "green-lane,hilltop-mart,riverside-bakery"],
  ]);
  assert.equal(best.day, "2027-01-01");
  assert.deepEqual(best.group, GROUP);
  assert.equal(best.total, 15120 + 14250 + 13920 + 17820);
});

test("one order commits", async () => {
  const world = town();
  const { best } = await plan(world);
  const result = await world.agreement.run({ day: best.day, lines: LIST, members: best.members });
  assert.equal(result.state, "committed");
  assert.deepEqual(result.shops, { "green-lane": "committed", "corner-stop": "committed", "hilltop-mart": "committed" });
  assert.equal(result.total, 61110);
  assert.equal(await assertAllOrNothing(world), "committed");
});

test("one order releases when a shop pulls out after agreeing", async () => {
  const world = town();
  const { best } = await plan(world);
  const result = await world.agreement.run({ day: best.day, lines: LIST, members: best.members, rehearse: { "corner-stop": "pull_out" } });
  assert.equal(result.state, "released");
  assert.equal(result.by, "corner-stop");
  assert.deepEqual(result.shops, { "green-lane": "released", "corner-stop": "released", "hilltop-mart": "released" });
  assert.equal(await assertAllOrNothing(world), "released");
  // Nobody lost anything: the shops still want what they wanted, and the plan still works.
  assert.equal((await plan(world)).best.total, 61110);
});

test("losing any one message, or its reply, never leaves half an order", async () => {
  for (const rehearse of [{}, { "corner-stop": "pull_out" }]) {
    const clean = town();
    const { best } = await plan(clean);
    await clean.agreement.run({ day: best.day, lines: LIST, members: best.members, rehearse });
    const total = clean.calls.length;
    assert.ok(total > 10);
    const seen = {};
    for (let index = 0; index < total; index += 1) {
      for (const kind of ["request", "reply"]) {
        const world = town({ fault: (label, number) => (number === index ? kind : null) });
        await world.agreement.run({ day: best.day, lines: LIST, members: best.members, rehearse }).catch(() => {});
        const outcome = await assertAllOrNothing(world, `lost ${kind} of call ${index} ${world.calls[index]?.label}`);
        seen[outcome] = (seen[outcome] ?? 0) + 1;
      }
    }
    assert.ok(seen.released > 0);
  }
});

test("the visitor's browser closing at any step never leaves half an order", async () => {
  const clean = town();
  const { best } = await plan(clean);
  await clean.agreement.run({ day: best.day, lines: LIST, members: best.members });
  for (let index = 0; index < clean.calls.length; index += 1) {
    // From this call on, nothing the browser sends arrives. The shops' servers keep working.
    const world = town({ fault: (label, number) => (label.startsWith("host") && number >= index ? "request" : null) });
    await world.agreement.run({ day: best.day, lines: LIST, members: best.members }).catch(() => {});
    await assertAllOrNothing(world, `browser closed at call ${index}`);
  }
});

test("a shop that cannot reach the order book keeps its share held instead of guessing", async () => {
  let cut = false;
  const world = town({ fault: (label) => (cut && label.startsWith("green-lane>book") ? "request" : null) });
  const { best } = await plan(world);
  const opened = await world.book.open({ room: ROOM, day: best.day, lines: LIST, members: best.members });
  for (const id of GROUP) {
    await world.desks[id].hold({ room: ROOM, orderId: opened.orderId, ticket: opened.tickets[id] });
  }
  cut = true;
  await world.book.commit(opened);
  world.clock.now += 200_000;
  await world.desks["green-lane"].sweep();
  assert.equal((await world.desks["green-lane"].ownerView({ room: ROOM })).holds[0].state, "agreed");
  cut = false;
  await world.desks["green-lane"].sweep();
  assert.equal((await world.desks["green-lane"].ownerView({ room: ROOM })).holds[0].state, "committed");
});

test("a commit and a pull-out sent together give one answer to everybody", async () => {
  for (const commitFirst of [true, false]) {
    const world = town();
    const { best } = await plan(world);
    const opened = await world.book.open({ room: ROOM, day: best.day, lines: LIST, members: best.members });
    for (const id of GROUP) {
      await world.desks[id].hold({ room: ROOM, orderId: opened.orderId, ticket: opened.tickets[id] });
    }
    const commit = () => world.book.commit(opened);
    const leave = () => world.desks["corner-stop"].pullOut({ room: ROOM, orderId: opened.orderId });
    const results = commitFirst ? await Promise.all([commit(), leave()]) : await Promise.all([leave(), commit()]);
    const pulled = commitFirst ? results[1] : results[0];
    const decided = await assertAllOrNothing(world);
    assert.equal(pulled.ok, decided === "released");
  }
});

test("only the visitor can commit, and only when every shop has agreed", async () => {
  const world = town();
  const { best } = await plan(world);
  const opened = await world.book.open({ room: ROOM, day: best.day, lines: LIST, members: best.members });
  assert.equal((await world.book.commit(opened)).ok, false);
  await world.desks["green-lane"].hold({ room: ROOM, orderId: opened.orderId, ticket: opened.tickets["green-lane"] });
  assert.equal((await world.book.commit(opened)).ok, false);
  for (const id of ["corner-stop", "hilltop-mart"]) {
    await world.desks[id].hold({ room: ROOM, orderId: opened.orderId, ticket: opened.tickets[id] });
  }
  assert.equal((await world.book.commit({ orderId: opened.orderId, ticket: opened.tickets["green-lane"] })).ok, false);
  assert.equal((await world.book.commit({ orderId: opened.orderId })).ok, false);
  assert.equal((await world.book.commit({ ...opened, key: "0".repeat(36) })).ok, false);
  assert.equal((await world.book.commit(opened)).state, "committed");
});

test("a shop checks the order itself, so a caller cannot misstate it", async () => {
  const world = town({ rules: { "corner-stop": { minShops: 3 } } });
  const { days } = world.prices();
  const friday = days[1].date;
  // Enough to reach the minimum in every case, so only the shop's own check can refuse.
  const big = [{ item: "dal", cases: 12 }];
  const attempt = async (order) => {
    const opened = await world.book.open({ room: ROOM, lines: big, ...order });
    assert.ok(opened.ok, opened.reason);
    return world.desks["corner-stop"].hold({ room: ROOM, orderId: opened.orderId, ticket: opened.tickets["corner-stop"] });
  };
  // Too few shops, the wrong amount, and a day it does not take.
  assert.equal((await attempt({ day: friday, members: [{ id: "corner-stop", amount: 13920 }] })).ok, false);
  assert.equal((await attempt({ day: friday, members: [{ id: "corner-stop", amount: 13921 }, { id: "green-lane", amount: 14250 }] })).ok, false);
  assert.equal((await attempt({ day: days[2].date, members: [{ id: "corner-stop", amount: 13920 }, { id: "green-lane", amount: 14250 }] })).ok, false);
  assert.equal((await attempt({ day: friday, members: [{ id: "corner-stop", amount: 13920 }, { id: "green-lane", amount: 14250 }] })).state, "agreed");
});

test("private rules and item lists never reach the visitor's site", async () => {
  const world = town();
  const { best } = await plan(world);
  for (const shop of Object.values(world.shops)) {
    await shop.ask({ room: ROOM, options: proposals(world.prices().days, SHOPS) });
  }
  await world.agreement.run({ day: best.day, lines: LIST, members: best.members });
  const seen = JSON.stringify(world.calls.filter((call) => call.label.startsWith("host")).map((call) => call.reply));
  for (const secret of ["16000", "15000", "19000", "20000", "minShops", "maxSpend", "needs", "dal", "sugar", "tea", "soap", "flour"]) {
    // Whole words only: the 150000 ms hold time is not the 15000 spending limit.
    assert.ok(!new RegExp(`\\b${secret}\\b`).test(seen), `${secret} reached the visitor's site`);
  }
});

test("a shop limits repeated questions", async () => {
  const world = town();
  const options = proposals(world.prices().days, SHOPS);
  for (let index = 0; index < 10; index += 1) {
    assert.equal((await world.desks["green-lane"].ask({ room: ROOM, options })).ok, true);
  }
  assert.equal((await world.desks["green-lane"].ask({ room: ROOM, options })).ok, false);
});

test("an owner who wants to be asked is asked, and no answer means release", async () => {
  const world = town({ rules: { "corner-stop": { autoAgree: false } } });
  const { best } = await plan(world);
  const order = { day: best.day, lines: LIST, members: best.members };
  assert.equal((await world.agreement.run(order)).state, "released");
  assert.equal(await assertAllOrNothing(world), "released");

  const second = town({ rules: { "corner-stop": { autoAgree: false } } });
  const wait = second.agreement.sleep;
  second.agreement.sleep = async (ms) => {
    await wait(ms);
    const { holds } = await second.desks["corner-stop"].ownerView({ room: ROOM });
    if (holds[0]?.state === "waiting") {
      await second.desks["corner-stop"].approve({ room: ROOM, orderId: holds[0].orderId });
    }
  };
  assert.equal((await second.agreement.run(order)).state, "committed");
});

test("the wholesaler sees what to load only once an order is committed", async () => {
  const world = town();
  const { best } = await plan(world);
  const opened = await world.book.open({ room: ROOM, day: best.day, lines: LIST, members: best.members });
  await world.desks["green-lane"].hold({ room: ROOM, orderId: opened.orderId, ticket: opened.tickets["green-lane"] });
  const early = (await world.book.wholesalerView({ room: ROOM })).orders;
  assert.deepEqual([early.length, early[0].state, early[0].agreed, early[0].shops], [1, "open", 1, 4]);
  assert.ok(!/dal|oil|sugar/.test(JSON.stringify(early)));
  for (const id of ["corner-stop", "hilltop-mart"]) {
    await world.desks[id].hold({ room: ROOM, orderId: opened.orderId, ticket: opened.tickets[id] });
  }
  await world.book.commit(opened);
  const [placed] = (await world.book.wholesalerView({ room: ROOM })).orders;
  assert.deepEqual(placed.loads.map((load) => load.shop), [null, ...GROUP]);
  // The loads add up to exactly what everyone agreed to.
  assert.equal(placed.loads.reduce((sum, load) => sum + world.book.total(load.lines), 0), 61110);
  assert.deepEqual((await world.book.wholesalerView({ room: "anotherroom00000001" })).orders, []);
});
