// Runs any one of the sites as a Cloudflare Worker. scripts/live.mjs sets which one.
//
// Everything a site remembers sits in one Durable Object: a single instance with its own
// saved storage. One instance matters, because the engine's locks live in memory.
import { DurableObject } from "cloudflare:workers";
import { OrderBook } from "../kit/order-book.mjs";
import { ShopDesk } from "../kit/shop-desk.mjs";
import { hostApi, isSettled, remoteBook, shopApi, tricksterApi, wholesalerApi } from "./apis.mjs";
import { answerApi, fileHeaders } from "./http.mjs";
import { Trickster } from "./trickster.mjs";
import { priceList } from "./wholesaler.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The engine's store, kept in a Durable Object's storage. */
class ObjectStore {
  constructor(storage, prefix) {
    Object.assign(this, { storage, prefix: `${prefix}:` });
  }

  async get(key) {
    return (await this.storage.get(this.prefix + key))?.value ?? null;
  }

  async put(key, value) {
    await this.storage.put(this.prefix + key, { at: Date.now(), value });
  }

  async keys() {
    return [...(await this.storage.list({ prefix: this.prefix })).keys()].map((key) => key.slice(this.prefix.length));
  }

  /** Delete records untouched for maxAge ms that `done` says are finished. */
  async prune(maxAge, done) {
    for (const [key, { at, value }] of await this.storage.list({ prefix: this.prefix })) {
      if (Date.now() - at > maxAge && done(value)) {
        await this.storage.delete(key);
      }
    }
  }
}

/** Reach the order book over the private link between the two Workers. */
const linkedFetch = (env) => (address, options) => env.BOOK.fetch(address, options);

async function answer(api, request) {
  const url = new URL(request.url);
  const header = (name) => request.headers.get(name) ?? undefined;
  try {
    const { status, headers, body } = await answerApi(api, { method: request.method, url: url.href, header, chunks: request.body ?? [] }, url.pathname.slice(5));
    return new Response(body, { status, headers });
  } catch (error) {
    console.error("Request failed:", error.message);
    return Response.json({ ok: false, reason: "The server had a problem." }, { status: 500 });
  }
}

export class SiteMemory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const config = env.CONFIG;
    const { storage } = ctx;
    const store = (name) => new ObjectStore(storage, name);
    if (env.SITE === config.wholesaler.id) {
      const [orders, rooms] = [store("orders"), store("rooms")];
      this.api = wholesalerApi(config, new OrderBook({ store: orders, rooms, priceList }));
      this.upkeep = async () => {
        await orders.prune(7 * DAY, () => true);
        await rooms.prune(7 * DAY, () => true);
        return 6 * HOUR;
      };
    } else if (env.SITE === config.trickster.id) {
      this.shop = new Trickster({ bookOrigin: config.wholesaler.origin, mainOrigin: config.host.origin, fetcher: linkedFetch(env) });
      this.rooms = store("rooms");
      this.api = tricksterApi(config, this.shop);
      this.upkeep = async () => {
        await this.rooms.prune(DAY, () => true);
        return 6 * HOUR;
      };
    } else {
      const shop = config.shops.find(({ id }) => id === env.SITE);
      const rooms = store("rooms");
      const desk = new ShopDesk({ store: rooms, defaults: shop.rules, book: remoteBook(config.wholesaler.origin, linkedFetch(env)) });
      this.api = shopApi(config, shop, desk);
      this.upkeep = async () => {
        await desk.sweep();
        await rooms.prune(DAY, isSettled);
        const records = await Promise.all((await rooms.keys()).map((key) => rooms.get(key)));
        return records.every((record) => !record || isSettled(record)) ? 6 * HOUR : 20_000;
      };
    }
  }

  async fetch(request) {
    // Wake up later even if nobody calls again, so an abandoned order is always settled.
    if (request.method === "POST") {
      const soon = Date.now() + 20_000;
      const next = await this.ctx.storage.getAlarm();
      if (next === null || next > soon) {
        await this.ctx.storage.setAlarm(soon);
      }
    }
    return this.shop ? this.answerAsTrickster(request) : answer(this.api, request);
  }

  /** The trickster keeps its rooms in memory, which is lost when this object sleeps. */
  async answerAsTrickster(request) {
    for (const key of this.shop.rooms.size ? [] : await this.rooms.keys()) {
      this.shop.rooms.set(key, await this.rooms.get(key));
    }
    const response = await answer(this.api, request);
    if (request.method === "POST") {
      for (const [key, room] of this.shop.rooms) {
        const text = JSON.stringify(room);
        if (JSON.stringify(await this.rooms.get(key)) !== text) {
          await this.rooms.put(key, room);
        }
      }
    }
    return response;
  }

  async alarm() {
    let wait = 20_000;
    try {
      wait = await this.upkeep();
    } catch (error) {
      console.error("Upkeep failed:", error.message);
    }
    if ((await this.ctx.storage.list({ limit: 1 })).size > 0) {
      await this.ctx.storage.setAlarm(Date.now() + wait);
    }
  }
}

async function answerFile(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const url = new URL(request.url);
  const page = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
  const found = await env.FILES.fetch(new Request(new URL(page, url), request));
  if (!found.ok && found.status !== 304) {
    return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const response = new Response(found.body, found);
  for (const [name, value] of Object.entries(fileHeaders(url.pathname))) {
    response.headers.set(name, value);
  }
  return response;
}

export default {
  async fetch(request, env) {
    if (!new URL(request.url).pathname.startsWith("/api/")) {
      return answerFile(request, env);
    }
    if (env.SITE === "host") {
      return answer(hostApi(env.CONFIG, remoteBook(env.CONFIG.wholesaler.origin, linkedFetch(env))), request);
    }
    return env.MEMORY.get(env.MEMORY.idFromName("site")).fetch(request);
  },
};
