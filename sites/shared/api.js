// Calls a site's small API. A thrown error means the outcome is not known.

/** The longest reply any of these sites needs to send. */
const MOST_BYTES = 65_536;

/** Read a JSON reply, and stop reading a site that sends too much. */
async function readReply(response) {
  if (!response.ok) {
    throw new Error(`The site answered ${response.status}.`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.length;
    if (size > MOST_BYTES) {
      reader.cancel().catch(() => {});
      throw new Error("The site sent too much.");
    }
    text += decoder.decode(value, { stream: true });
  }
  const reply = JSON.parse(text + decoder.decode());
  if (reply === null || typeof reply !== "object") {
    throw new Error("The site's reply was not readable.");
  }
  return reply;
}

export async function post(origin, name, body, timeout = 12_000) {
  const response = await fetch(new URL(`/api/${name}`, origin), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(timeout),
  });
  return readReply(response);
}

/** Read something that changes nothing. */
export async function get(origin, name, room, query = []) {
  const url = new URL(`/api/${name}`, origin);
  query.forEach(([key, value]) => url.searchParams.append(key, value));
  const response = await fetch(url, {
    headers: room ? { "X-Room": room } : {},
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(12_000),
  });
  return readReply(response);
}

/** Ask a shop whether it would join, for each {day, shops}. */
export function askShop(origin, room, options) {
  return get(origin, "ask", room, options.map(({ day, shops }) => ["p", `${day}x${shops}`]));
}

/** Make a new practice room: a private copy of the sample shops for one visitor. */
export function newRoom() {
  return [...crypto.getRandomValues(new Uint8Array(12))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const RUPEES = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
export const money = (amount) => RUPEES.format(amount);

/** Build an element: el("p", {class: "note"}, "text", child). Text is never read as HTML. */
export function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name.startsWith("on")) {
      node.addEventListener(name.slice(2), value);
    } else if (value === true) {
      node.setAttribute(name, "");
    } else if (value !== false && value !== null && value !== undefined) {
      node.setAttribute(name, value);
    }
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}
