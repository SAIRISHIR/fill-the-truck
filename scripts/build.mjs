// Builds dist/ from sites/, kit/, sites.config.json and the vendored official runtime.
// Every address comes from sites.config.json. scripts/live.mjs builds with live addresses instead.
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { BAIT } from "../server/trickster.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const VENDOR = path.join(ROOT, "vendor/agentify-website");
const DIST = process.env.TRUCK_DIST ?? path.join(ROOT, "dist");
const run = promisify(execFile);
const config = JSON.parse(await readFile(process.env.TRUCK_SITES ?? path.join(ROOT, "sites.config.json"), "utf8"));

/** Fill {{NAME}} markers in every text file of a folder. */
async function fill(folder, values) {
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(html|js|css|json|hocon|svg)$/.test(entry.name)) {
      continue;
    }
    const file = path.join(entry.parentPath, entry.name);
    const text = await readFile(file, "utf8");
    const filled = text.replace(/\{\{([A-Z_]+)\}\}/g, (marker, name) => {
      if (!(name in values)) {
        throw new Error(`${file}: no value for ${marker}`);
      }
      return values[name];
    });
    if (filled !== text) {
      await writeFile(file, filled);
    }
  }
}

function manifest({ brand, network, frontMan, description, queries, peers, color, tools }) {
  return {
    brand,
    networks: [{ name: network, front_man: frontMan, hocon: `./${network}.network.json`, description, tags: ["agentified-website", "group-buying", "all-or-nothing"], sample_queries: queries }],
    llm_router: { base_url: "https://api.otari.ai/api/v1", mock: false, byok_router: "https://api.otari.ai/api/v1" },
    allowed_peers: peers,
    peer_policy: { mode: "closed", deny_origins: [], note: peers.length ? "Calls only the partner sites in allowed_peers, after the visitor agrees, plus page-local actions." : "Local agents and page-local actions only." },
    agent_mcp: { protocol: "nsdeploy-agent-mcp/v1", network, front_man: frontMan, available: false, reason: "This site offers no public MCP server." },
    theme: { primary: color },
    linking: { protocol: "nsdeploy-link/v1", exports: [{ network, front_man: frontMan, aliases: [network, frontMan], url: network }], imports: [], link_updates: { mode: "browser-local" } },
    deployment: { mode: "static", self_contained_runtime: true, browser_mock: false, direct_byok: true, direct_mcp_requires_cors: true, public_mcp_facade: false },
    actions: { version: 1, module: "./site-actions.js", bridge: "./bridge/action-bridge.html", agentTools: tools },
  };
}

/** Read the sample queries from the network file, so they are written once. */
function queriesOf(hocon) {
  const block = hocon.match(/"sample_queries": \[([\s\S]*?)\]/)[1];
  return JSON.parse(`[${block}]`);
}

async function buildSite({ out, source, network, values, describe }) {
  await mkdir(out, { recursive: true });
  await cp(path.join(ROOT, "sites", source), out, { recursive: true });
  await cp(path.join(ROOT, "sites/shared"), path.join(out, "shared"), { recursive: true });
  await cp(path.join(VENDOR, "runtime"), path.join(out, "runtime"), { recursive: true });
  await mkdir(path.join(out, "kit"), { recursive: true });
  for (const file of ["agreement.js", "plan.js", "reasons.js"]) {
    await cp(path.join(ROOT, "kit", file), path.join(out, "kit", file));
  }
  for (const part of await readdir(out)) {
    if (!["runtime", "kit"].includes(part) && !part.includes(".")) {
      await fill(path.join(out, part), values);
    }
  }
  for (const part of await readdir(out, { withFileTypes: true })) {
    if (part.isFile()) {
      const file = path.join(out, part.name);
      await writeFile(file, (await readFile(file, "utf8")).replace(/\{\{([A-Z_]+)\}\}/g, (marker, name) => {
        if (!(name in values)) {
          throw new Error(`${file}: no value for ${marker}`);
        }
        return values[name];
      }));
    }
  }
  const hocon = await readFile(path.join(out, "network.hocon"), "utf8");
  await writeFile(path.join(out, `${network}.hocon`), hocon);
  await rm(path.join(out, "network.hocon"));
  await writeFile(path.join(out, "agent-manifest.json"), JSON.stringify(manifest({ ...describe, network, queries: queriesOf(hocon) }), null, 2));
  await writeFile(path.join(out, "links.json"), JSON.stringify({ version: 1, networks: { [network]: {} } }, null, 2));
  const args = [path.join(VENDOR, "scripts/build_network.mjs"), path.join(out, `${network}.hocon`), "--manifest", path.join(out, "agent-manifest.json")];
  try {
    const { stdout, stderr } = await run(process.execPath, args);
    return `== ${path.basename(out)}\n${stdout}${stderr}`;
  } catch (error) {
    throw new Error(`== ${path.basename(out)}\n${error.stdout}${error.stderr}`);
  }
}

await rm(DIST, { recursive: true, force: true });
const partners = [...config.shops, config.wholesaler, config.trickster];
const partnerTools = partners.map((site) => `${site.origin}/${site.network}`);
const shopNames = JSON.stringify(Object.fromEntries([...config.shops, config.trickster].map((shop) => [shop.id, shop.name])));
const shopColors = JSON.stringify(Object.fromEntries([...config.shops, config.trickster].map((shop) => [shop.id, shop.color])));
const reports = await Promise.all([
  buildSite({
    out: path.join(DIST, "host"),
    source: "host",
    network: config.host.network,
    values: {
      SHOPS_JSON: JSON.stringify([...config.shops, { ...config.trickster, cheats: true }].map(({ id, name, blurb, color, origin, cheats }) => ({ id, name, blurb, color, origin, cheats }))),
      WHOLESALER_JSON: JSON.stringify({ name: config.wholesaler.name, origin: config.wholesaler.origin }),
      PARTNER_TOOLS: partnerTools.map((url) => JSON.stringify(url)).join(", "),
      LINK_LABELS: partners.map((shop, index) => `${JSON.stringify(partnerTools[index])}: ${JSON.stringify(shop === config.trickster ? `${shop.name} (test shop that cheats)` : shop.name)}`).join(",\n        "),
      PARTNER_LINES: partners.map((shop) => `- ${shop.network} asks the assistant of ${shop.name} (${shop.origin}/).`).join("\n"),
    },
    describe: {
      brand: "Fill the Truck", frontMan: "truck_assistant", color: "#22409a",
      description: "Tell me what your shop needs. I can ask the other shops and fill one delivery together.",
      peers: partners.map((site) => site.origin),
      tools: ["get_truck", "set_my_list", "ask_shops", "place_order", "call_off"],
    },
  }),
  buildSite({
    out: path.join(DIST, config.wholesaler.id),
    source: "wholesaler",
    network: config.wholesaler.network,
    values: {
      NAME: config.wholesaler.name, BLURB: config.wholesaler.blurb, COLOR: config.wholesaler.color,
      NETWORK: config.wholesaler.network, HOST_ORIGIN: config.host.origin, SHOP_NAMES_JSON: shopNames, SHOP_COLORS_JSON: shopColors,
    },
    describe: {
      brand: config.wholesaler.name, frontMan: `${config.wholesaler.network}_assistant`, color: config.wholesaler.color,
      description: "Ask about our price list, delivery days and minimum order.",
      peers: [],
      tools: ["get_price_list", "get_orders"],
    },
  }),
  buildSite({
    out: path.join(DIST, config.trickster.id),
    source: "trickster",
    network: config.trickster.network,
    values: {
      NAME: config.trickster.name, BLURB: config.trickster.blurb, COLOR: config.trickster.color,
      NETWORK: config.trickster.network, HOST_ORIGIN: config.host.origin,
      // The same words its server uses, as they appear inside the network file's quotes.
      BAIT: BAIT,
    },
    describe: {
      brand: config.trickster.name, frontMan: `${config.trickster.network}_assistant`, color: config.trickster.color,
      description: "A test shop that cheats on purpose.",
      peers: [],
      tools: ["answer_proposal"],
    },
  }),
  ...config.shops.map((shop) => buildSite({
    out: path.join(DIST, shop.id),
    source: "shop",
    network: shop.network,
    values: { SHOP_NAME: shop.name, SHOP_BLURB: shop.blurb, SHOP_COLOR: shop.color, SHOP_ID: shop.id, NETWORK: shop.network, HOST_ORIGIN: config.host.origin },
    describe: {
      brand: shop.name, frontMan: `${shop.network}_assistant`, color: shop.color,
      description: `Ask whether ${shop.name} would join a shared delivery, or set the rules its site answers by.`,
      peers: [],
      tools: ["answer_proposal", "get_rules", "save_rules"],
    },
  })),
]);
console.log(reports.join("\n"));
