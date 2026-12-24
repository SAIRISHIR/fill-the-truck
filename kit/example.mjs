// Three parties, no website and no network: one order commits, one releases.
//   node kit/example.mjs
import { Agreement } from "./agreement.js";
import { OrderBook } from "./order-book.mjs";
import { ShopDesk } from "./shop-desk.mjs";
import { MemoryStore } from "./store.mjs";

const day = "2027-01-15"; // A Friday.
const priceList = () => ({ items: [{ id: "rice", price: 1000 }], minimum: 9000, days: [{ date: day }] });
const book = new OrderBook({ store: new MemoryStore(), rooms: new MemoryStore(), priceList });

// Each party's own rules. Nobody else ever sees these.
const party = (cases) => new ShopDesk({
  store: new MemoryStore(),
  defaults: { needs: [{ item: "rice", cases }], days: ["fri"], maxSpend: 5000, minShops: 3, autoAgree: true },
  book: { status: (b) => book.status(b), agree: (b) => book.agree(b), release: (b) => book.release(b), prices: async () => priceList() },
});
const shops = { asha: party(3), ben: party(4) };

for (const [room, rehearse] of [["practiceroom00001", {}], ["practiceroom00002", { ben: "pull_out" }]]) {
  const members = [];
  for (const [id, desk] of Object.entries(shops)) {
    const { answers } = await desk.ask({ room, options: [{ day, shops: 3 }] });
    members.push({ id, amount: answers[0].amount });
  }
  const result = await new Agreement({ book, shops, room }).run({ day, lines: [{ item: "rice", cases: 2 }], members, rehearse });
  console.log(`${Object.keys(rehearse).length ? "Ben pulls out" : "Everyone agrees"}: ${result.state}`);
}
