import { el, get, newRoom, post } from "../shared/api.js";

const $ = (selector) => document.querySelector(selector);
const given = /^#room=([a-z0-9]{16,40})$/.exec(location.hash)?.[1];
const room = given ?? newRoom();
let shown = "";

function render({ trick, tricks, log }) {
  const next = JSON.stringify([trick, log]);
  if (next === shown) {
    return;
  }
  shown = next;
  if (!$("#tricks input")) {
    $("#tricks").replaceChildren(...Object.entries(tricks).map(([id, { title, detail }]) => el("label", {},
      el("input", { type: "radio", name: "trick", value: id }), el("strong", {}, title), el("span", {}, detail))));
  }
  $(`#tricks input[value="${trick}"]`).checked = true;
  $("#log").replaceChildren(log.length
    ? el("table", {}, el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "It tried"), el("th", { scope: "col" }, "What happened"))),
      el("tbody", {}, log.map(({ tried, got }) => el("tr", {}, el("td", {}, tried), el("td", {}, got)))))
    : el("p", {}, "Nothing yet. On Fill the Truck, tick this shop, ask the shops and order together."));
}

$("#room-note").textContent = given
  ? "It will use this trick on the practice order you started on Fill the Truck."
  : "Open this site from Fill the Truck to use a trick on your own practice order.";
const refresh = async () => render(await get(location.origin, "tricks", room));
$("#tricks").addEventListener("change", async (event) => {
  try {
    render(await post(location.origin, "choose", { room, trick: event.target.value }));
    $("#message").textContent = "Trick chosen.";
  } catch {
    $("#message").textContent = "The server did not answer. Try again.";
  }
});
refresh().catch(() => { $("#message").textContent = "The server did not answer. Reload the page."; });
setInterval(() => document.visibilityState === "visible" && refresh().catch(() => {}), 1500);
