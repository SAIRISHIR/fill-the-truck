// The wholesaler's page: its public price list, and this practice room's shared orders.
import { reasonText } from "../kit/reasons.js";
import { el, get, money, newRoom } from "../shared/api.js";
import { fillTruck, picture } from "../shared/truck.js";

const SHOP_NAMES = {{SHOP_NAMES_JSON}};
const SHOP_COLORS = {{SHOP_COLORS_JSON}};
const $ = (selector) => document.querySelector(selector);

/** The facts anybody may have. The page's assistant and the bridge both use this. */
export async function publicPrices(origin) {
  const { wholesaler, minimum, items, days } = await get(origin, "prices");
  return {
    wholesaler,
    minimumOrder: money(minimum),
    deliveryDays: days,
    items: items.map((item) => ({ name: item.name, pack: item.pack, price: money(item.price), rupees: item.price })),
  };
}

class DepotPage {
  constructor() {
    const given = /^#room=([a-z0-9]{16,40})$/.exec(location.hash)?.[1];
    this.linked = Boolean(given);
    this.room = given ?? newRoom();
    this.orders = [];
  }

  async start() {
    $("#room-note").textContent = this.linked
      ? "These are the orders from the practice room you started on Fill the Truck."
      : "Open this site from Fill the Truck to see the order you started there.";
    try {
      this.list = await get(location.origin, "prices");
      this.renderPrices();
      await this.refresh();
    } catch {
      $("#orders-message").textContent = "This site's server did not answer. Reload the page to try again.";
      return;
    }
    setInterval(() => document.visibilityState === "visible" && this.refresh().catch(() => {}), 1500);
  }

  renderPrices() {
    const { minimum, days, items } = this.list;
    $("#terms").textContent = `Next runs: ${days.map((day) => day.label).join(", ")}. We load the truck once the whole order comes to ${money(minimum)}.`;
    $("#prices").replaceChildren(...items.map((item) => el("tr", {}, el("td", {}, picture(item.id), " ", item.name), el("td", {}, item.pack), el("td", {}, money(item.price)))));
  }

  async refresh() {
    const view = await get(location.origin, "orders", this.room);
    if (!view.ok) {
      throw new Error(view.reason);
    }
    const shown = JSON.stringify(view.orders);
    if (shown !== this.shown) {
      this.shown = shown;
      this.orders = view.orders;
      this.renderOrders();
    }
  }

  itemName(id) {
    return this.list.items.find((item) => item.id === id)?.name ?? id;
  }

  /** The loaded truck, with every shop's goods in it. The wholesaler is the one site that knows them all. */
  drawTruck(order) {
    const price = (id) => this.list.items.find((item) => item.id === id)?.price ?? 0;
    const load = el("div", { class: "load" });
    const parts = order.loads.map(({ shop, lines }) => ({
      id: shop ?? "first", color: SHOP_COLORS[shop] ?? "#22409a", firm: true, lines, amount: lines.reduce((sum, line) => sum + line.cases * price(line.item), 0),
    }));
    // It is drawn once it is on the page and has a size, and again when that size changes.
    new ResizeObserver(() => fillTruck(load, parts, order.total * 1.02)).observe(load);
    return el("div", { class: "truck", "aria-hidden": "true" }, el("div", { class: "bed" }, load),
      el("div", { class: "cab" }, el("i", { class: "window" }), el("i", { class: "lamp" })),
      el("i", { class: "wheel w1" }), el("i", { class: "wheel w2" }), el("i", { class: "wheel w3" }));
  }

  /** An order as the page and the assistant show it. */
  describe(order) {
    const day = new Date(`${order.day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
    return {
      state: order.state,
      day,
      total: money(order.total),
      shops: order.shops,
      reason: order.state === "released" ? reasonText(order.reason) : null,
      // The shop that started the order takes part as soon as it opens.
      agreed: order.agreed + 1,
      loads: order.loads.map(({ shop, lines }) => ({
        shop: shop ? SHOP_NAMES[shop] ?? shop : "The shop that started it",
        items: lines.map((line) => `${line.cases} × ${this.itemName(line.item)}`).join(", "),
      })),
    };
  }

  renderOrders() {
    if (!this.orders.length) {
      $("#orders").replaceChildren(el("p", {}, "No shared orders yet."));
      return;
    }
    $("#orders").replaceChildren(...this.orders.map((raw) => {
      const order = this.describe(raw);
      const title = { open: "Shops are agreeing. Don't load yet", committed: `Load for ${order.day}`, released: "Released. Nothing to load" }[order.state];
      return el("article", { class: `order ${order.state}` },
        el("h3", {}, title),
        el("p", {}, order.state === "open" ? `${order.agreed} of ${order.shops} shops have agreed to ${order.total} for ${order.day}.`
          : order.state === "committed" ? `${order.shops} shops, ${order.total} in all.` : order.reason),
        order.loads.length ? this.drawTruck(raw) : null,
        order.loads.length ? el("table", { class: "load-list" },
          el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Shop"), el("th", { scope: "col" }, "What to load"))),
          el("tbody", {}, raw.loads.map(({ shop, lines }, index) => el("tr", {},
            el("td", {}, el("i", { class: "swatch", style: `--shop:${SHOP_COLORS[shop] ?? "#22409a"}` }), order.loads[index].shop),
            el("td", {}, lines.map((line) => el("span", { class: "load-item" }, picture(line.item), ` ${line.cases} × ${this.itemName(line.item)}`))))))) : null);
    }));
  }

  getOrders() {
    return { orders: this.orders.map((order) => this.describe(order)) };
  }
}

export class App {
  // The bridge frame has no page, so it never makes one.
  static page = globalThis.document?.querySelector("#orders") ? new DepotPage() : null;
}
