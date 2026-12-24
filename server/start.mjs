// Starts the wholesaler, the main site and every shop. They share no memory: they reach
// the order book over HTTP, as they would on separate hosts.
//   node server/start.mjs [host|<shop id>|junction-wholesale]   One name starts only that site.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OrderBook } from "../kit/order-book.mjs";
import { ShopDesk } from "../kit/shop-desk.mjs";
import { FileStore } from "../kit/store.mjs";
import { hostApi, isSettled, remoteBook, shopApi, tricksterApi, wholesalerApi } from "./apis.mjs";
import { serveSite } from "./site-server.mjs";
import { Trickster } from "./trickster.mjs";
import { priceList } from "./wholesaler.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DATA = process.env.TRUCK_DATA ?? path.join(ROOT, "data");
const DAY = 86_400_000;

/** The wholesaler's site keeps the price list and the order book. */
export async function startWholesaler(config) {
  const { wholesaler } = config;
  const store = new FileStore(path.join(DATA, "orders"));
  const rooms = new FileStore(path.join(DATA, "order-rooms"));
  const book = new OrderBook({ store, rooms, priceList });
  // Kept for a week, well past the time any shop needs to read a decision.
  setInterval(() => Promise.all([store, rooms].map((each) => each.prune(7 * DAY, () => true)))
    .catch((error) => console.error(error.message)), DAY / 24).unref();
  return serveSite({ folder: path.join(ROOT, "dist", wholesaler.id), listen: wholesaler.listen, api: wholesalerApi(config, book) });
}

export async function startHost(config) {
  return serveSite({ folder: path.join(ROOT, "dist/host"), listen: config.host.listen, api: hostApi(config, remoteBook(config.wholesaler.origin)) });
}

export async function startShop(config, shop) {
  const store = new FileStore(path.join(DATA, shop.id));
  const desk = new ShopDesk({ store, defaults: shop.rules, book: remoteBook(config.wholesaler.origin) });
  let sweeping = false;
  setInterval(async () => {
    if (!sweeping) {
      sweeping = true;
      await desk.sweep().catch((error) => console.error(`${shop.id}: ${error.message}`));
      sweeping = false;
    }
  }, 5000).unref();
  setInterval(() => store.prune(DAY, isSettled).catch((e) => console.error(e.message)), DAY / 24).unref();
  return serveSite({ folder: path.join(ROOT, "dist", shop.id), listen: shop.listen, api: shopApi(config, shop, desk) });
}

/** The test shop that cheats. It keeps nothing on disk. */
export async function startTrickster(config) {
  const { trickster } = config;
  const shop = new Trickster({ bookOrigin: config.wholesaler.origin, mainOrigin: config.host.origin });
  return serveSite({ folder: path.join(ROOT, "dist", trickster.id), listen: trickster.listen, api: tricksterApi(config, shop) });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const config = JSON.parse(await readFile(path.join(ROOT, "sites.config.json"), "utf8"));
  const only = process.argv[2];
  if (!only || only === config.wholesaler.id) {
    await startWholesaler(config);
    console.log(`${config.wholesaler.name}:  ${config.wholesaler.origin}/`);
  }
  if (!only || only === "host") {
    await startHost(config);
    console.log(`Main site:  ${config.host.origin}/`);
  }
  if (!only || only === config.trickster.id) {
    await startTrickster(config);
    console.log(`${config.trickster.name} (cheats on purpose):  ${config.trickster.origin}/`);
  }
  for (const shop of config.shops) {
    if (!only || only === shop.id) {
      await startShop(config, shop);
      console.log(`${shop.name}:  ${shop.origin}/`);
    }
  }
}
