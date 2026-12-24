// Each site's small API, and who may call each part of it. The Node servers and the
// Cloudflare Workers both use this, so the rules are the same wherever the sites run.
import { priceList } from "./wholesaler.mjs";

/**
 * The order book as a shop's server sees it. Throws when no clear reply arrives, and a
 * redirect is not one: `manual` hands it back unfollowed, and it fails the `ok` check.
 */
export function remoteBook(origin, fetcher = (...args) => fetch(...args)) {
  const post = async (name, body) => {
    const response = await fetcher(`${origin}/api/${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      throw new Error(`The order book answered ${response.status}.`);
    }
    return response.json();
  };
  return {
    // The order's key or ticket goes in the body, never in an address, so this read is a POST.
    status: (body) => post("status", body),
    agree: (body) => post("agree", body),
    release: (body) => post("release", body),
    prices: async () => {
      const response = await fetcher(`${origin}/api/prices`, { redirect: "manual", signal: AbortSignal.timeout(8000) });
      if (!response.ok) {
        throw new Error(`The order book answered ${response.status}.`);
      }
      return response.json();
    },
  };
}

export function wholesalerApi(config, book) {
  const { wholesaler } = config;
  const own = [wholesaler.origin];
  const main = [config.host.origin];
  return {
    // The same list the page shows to everyone. Only servers and this page need it.
    prices: { read: true, run: async () => ({ ok: true, ...priceList() }), callers: own, servers: true },
    open: { run: (body) => book.open(body), callers: main },
    status: { run: (body) => book.status(body), callers: main, servers: true },
    agree: { run: (body) => book.agree(body), callers: [], servers: true },
    commit: { run: (body) => book.commit(body), callers: main },
    release: { run: (body) => book.release(body), callers: main, servers: true },
    orders: { read: true, run: (room) => book.wholesalerView({ room }), callers: own },
  };
}

/**
 * The main site passes on the wholesaler's price list, so a visitor's browser contacts no
 * other site until the visitor agrees.
 */
export function hostApi(config, book) {
  return { prices: { read: true, run: () => book.prices(), callers: [config.host.origin] } };
}

export function shopApi(config, shop, desk) {
  const own = [shop.origin];
  const partners = [shop.origin, config.host.origin];
  const route = (name, callers) => ({ run: (body) => desk[name](body), callers });
  return {
    // Proposals look like 2027-01-01x3: a day and a number of shops.
    ask: {
      read: true,
      run: (room, query) => desk.ask({ room, options: query.getAll("p").slice(0, 20).map((text) => {
        const [day, shops] = text.split("x");
        return { day, shops: Number(shops) };
      }) }),
      callers: partners,
    },
    hold: route("hold", [config.host.origin]),
    settle: route("settle", partners),
    // Only this shop's own page may use the owner's routes.
    owner: { read: true, run: (room) => desk.ownerView({ room }), callers: own },
    rules: route("saveRules", own),
    approve: route("approve", own),
    pullout: { run: ({ room, orderId }) => desk.pullOut({ room, orderId }), callers: own },
    prices: { read: true, run: async () => desk.book.prices(), callers: own },
  };
}

/** True when a shop's record has nothing left to settle, so it can be cleaned up. */
export const isSettled = (record) => Object.values(record.holds).every((hold) => ["committed", "released"].includes(hold.state));

export function tricksterApi(config, shop) {
  const { trickster } = config;
  const own = [trickster.origin];
  const partners = [trickster.origin, config.host.origin];
  return {
    ask: { read: true, run: (room, query) => shop.ask(room, query.getAll("p").slice(0, 20)), callers: partners },
    hold: { run: (body) => shop.hold(body), callers: [config.host.origin] },
    settle: { run: (body) => shop.settle(body), callers: partners },
    tricks: { read: true, run: (room) => shop.view(room), callers: own },
    choose: { run: (body) => shop.choose(body), callers: own },
  };
}
