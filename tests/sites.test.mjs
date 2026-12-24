// All six sites over real HTTP, on their own ports and with their own data folder.
// Run `npm run build` first.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { Agreement } from "../kit/agreement.js";
import { findPlans, proposals } from "../kit/plan.js";

const DATA = mkdtempSync(path.join(tmpdir(), "truck-test-"));
process.env.TRUCK_DATA = DATA;
const { startHost, startShop, startWholesaler } = await import("../server/start.mjs");
const config = JSON.parse(await readFile(new URL("../sites.config.json", import.meta.url), "utf8"));
// The same sites on ports 10,000 higher, so the tests run beside a running copy.
for (const site of [config.host, config.wholesaler, ...config.shops]) {
  site.listen.port += 10_000;
  site.origin = site.origin.replace(/\d+$/, site.listen.port);
}
const HOST = config.host.origin;
const DEPOT = config.wholesaler.origin;
const LIST = [{ item: "oil", cases: 6 }, { item: "rice", cases: 4 }];
const servers = {};

before(async () => {
  servers.depot = await startWholesaler(config);
  servers.host = await startHost(config);
  for (const shop of config.shops) {
    servers[shop.id] = await startShop(config, shop);
  }
});
after(() => {
  for (const server of Object.values(servers)) {
    server.closeAllConnections();
    server.close();
  }
  rmSync(DATA, { recursive: true, force: true });
});

const post = async (origin, name, body, from = HOST) => {
  const response = await fetch(`${origin}/api/${name}`, {
    method: "POST", headers: { "Content-Type": "application/json", ...(from && { Origin: from }) }, body: JSON.stringify(body),
  });
  return { status: response.status, ...(await response.json()) };
};
const get = async (origin, name, room, from = HOST) => {
  const response = await fetch(`${origin}/api/${name}`, { headers: { ...(room && { "X-Room": room }), ...(from && { Origin: from }) } });
  return { status: response.status, ...(await response.json()) };
};
const owner = (shop, room) => get(shop.origin, "owner", room, shop.origin);

function agreement(room, options = {}) {
  const book = Object.fromEntries(["open", "status", "commit", "release"].map((name) => [name, (body) => post(DEPOT, name, body)]));
  const shops = Object.fromEntries(config.shops.map((shop) => [shop.id, { hold: (b) => post(shop.origin, "hold", b), settle: (b) => post(shop.origin, "settle", b) }]));
  return new Agreement({ book, shops, room, sleep: () => new Promise((done) => setTimeout(done, 50)), ...options });
}

async function bestPlan(room) {
  const { days, minimum } = await get(HOST, "prices");
  const answers = {};
  for (const shop of config.shops) {
    const query = proposals(days, config.shops.length).map((p) => `p=${p.day}x${p.shops}`).join("&");
    answers[shop.id] = (await get(shop.origin, `ask?${query}`, room)).answers;
  }
  return findPlans({ days, own: 15120, answers, minimum }).best;
}

test("one order commits and one releases, over HTTP", async () => {
  for (const [room, rehearse, expected] of [["roomcommit0000001", {}, "committed"], ["roomrelease000001", { "hilltop-mart": "pull_out" }, "released"]]) {
    const best = await bestPlan(room);
    const result = await agreement(room).run({ day: best.day, lines: LIST, members: best.members, rehearse });
    assert.equal(result.state, expected);
    for (const shop of config.shops) {
      const inside = best.group.includes(shop.id);
      assert.deepEqual((await owner(shop, room)).holds.map((hold) => hold.state), inside ? [expected] : []);
    }
    const { orders } = await get(DEPOT, "orders", room, DEPOT);
    assert.deepEqual(orders.map((order) => [order.state, order.loads.length]), [[expected, expected === "committed" ? 4 : 0]]);
  }
});

test("another site cannot read a shop's rules or act as its owner", async () => {
  const [shop] = config.shops;
  const room = "roomprivate000001";
  for (const from of [HOST, "https://evil.example", null]) {
    assert.equal((await get(shop.origin, "owner", room, from)).status, 403);
    for (const name of ["rules", "approve", "pullout"]) {
      assert.equal((await post(shop.origin, name, { room }, from)).status, 403);
    }
  }
  assert.equal((await get(shop.origin, "ask?p=2027-01-01x3", room, "https://evil.example")).status, 403);
  assert.equal((await post(DEPOT, "commit", {}, shop.origin)).status, 403);
  for (const from of [HOST, shop.origin, null]) {
    assert.equal((await get(DEPOT, "orders", room, from)).status, 403);
  }
  assert.equal((await owner(shop, room)).status, 200);
});

test("odd requests are refused, and files outside the site are not served", async () => {
  const [shop] = config.shops;
  assert.equal((await post(DEPOT, "constructor", {})).status, 404);
  assert.equal((await get(shop.origin, "ask?p=nonsense", "roomodd0000000001")).ok, false);
  assert.equal((await get(shop.origin, "owner", "../../x", shop.origin)).ok, false);
  assert.equal((await fetch(`${HOST}/%2e%2e%2f%2e%2e%2fsites.config.json`)).status, 404);
  assert.equal((await fetch(`${DEPOT}/api/open`, { method: "POST", headers: { Origin: HOST, "Content-Type": "application/json" }, body: "x".repeat(20000) }).catch(() => ({ status: 400 }))).status, 400);
});

test("an order survives the shop's server restarting while its owner decides", async () => {
  const shop = config.shops[1];
  const room = "roomrestart000001";
  const { rules } = await owner(shop, room);
  assert.ok((await post(shop.origin, "rules", { room, rules: { ...rules, autoAgree: false } }, shop.origin)).ok);
  const best = await bestPlan(room);
  let orderId;
  const running = agreement(room, { onChange: (order) => { orderId = order.orderId; } }).run({ day: best.day, lines: LIST, members: best.members });
  while ((await owner(shop, room)).holds[0]?.state !== "waiting") {
    await new Promise((done) => setTimeout(done, 30));
  }
  servers[shop.id].closeAllConnections();
  await new Promise((done) => servers[shop.id].close(done));
  servers[shop.id] = await startShop(config, shop);
  assert.equal((await post(shop.origin, "approve", { room, orderId }, shop.origin)).ok, true);
  assert.equal((await running).state, "committed");
  assert.equal((await owner(shop, room)).holds[0].state, "committed");
});

test("the built files hold no private rules", () => {
  const dist = path.resolve(import.meta.dirname, "../dist");
  for (const file of readdirSync(dist, { recursive: true })) {
    if (/\.(js|json|html|hocon)$/.test(file) && !file.includes("runtime")) {
      assert.ok(!/"?maxSpend"?: ?(1[569]|20)000/.test(readFileSync(path.join(dist, file), "utf8")), file);
    }
  }
});
