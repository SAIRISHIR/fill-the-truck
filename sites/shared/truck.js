// Draws a truck's load. Goods this site knows about appear as pictures. A share it knows
// only by its amount appears as closed boxes.
import { el } from "./api.js";

const DRAWN = new Set(["oil", "rice", "flour", "sugar", "dal", "tea", "soap"]);

/** The picture of one item, or null for an item nobody has drawn. */
export function picture(item) {
  return DRAWN.has(item) ? el("img", { class: "goods", src: new URL(`goods/${item}.svg`, import.meta.url).href, alt: "", width: 40, height: 40 }) : null;
}

/** The largest square, in pixels, that lets this many packs fit in a space. */
function packSize(count, width, height) {
  for (let size = Math.floor(Math.min(width, height, 64)); size > 8; size -= 1) {
    if (Math.floor(width / size) * Math.floor(height / size) >= count) {
      return size;
    }
  }
  return 8;
}

/**
 * Fill the truck.
 *
 * :param load: The element that holds the load.
 * :param parts: [{id, color, amount, firm, lines}]. Without `lines`, its boxes stay closed.
 * :param scale: The amount that would fill the whole truck.
 */
export function fillTruck(load, parts, scale) {
  for (const share of [...load.children]) {
    if (!parts.some((part) => part.amount && part.id === share.dataset.id)) {
      share.remove();
    }
  }
  const height = load.clientHeight - 14;
  const aboard = parts.filter((part) => part.amount);
  for (const part of aboard) {
    let share = load.querySelector(`[data-id="${CSS.escape(part.id)}"]`);
    if (!share) {
      share = el("div", { "data-id": part.id, style: `--shop:${part.color};width:0` });
      load.append(share);
      share.getBoundingClientRect();
    }
    share.className = part.firm ? "share" : "share offered";
    // A tiny order alone in the truck is drawn a little wider, so its picture can be seen.
    const width = Math.max((part.amount / scale) * load.clientWidth, aboard.length === 1 ? 40 : 0);
    share.style.width = `${(width / load.clientWidth) * 100}%`;
    const packs = part.lines?.flatMap(({ item, cases }) => Array(cases).fill(item));
    const boxes = Math.max(1, Math.round(width / (height / 4))) * 4;
    const size = packs ? packSize(packs.length, width - 8, height) : Math.floor(Math.min(height / 4, (width - 8) / (boxes / 4)));
    const drawn = `${packs ?? boxes} at ${size}`;
    if (share.dataset.drawn !== drawn) {
      share.dataset.drawn = drawn;
      share.style.setProperty("--pack", `${size}px`);
      share.replaceChildren(...(packs ?? Array(boxes).fill(null)).map((item) => picture(item) ?? el("i", { class: "closed-box" })));
    }
  }
}
