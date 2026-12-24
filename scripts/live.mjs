// Puts every site online as its own Cloudflare Worker, each at its own https address.
//   node scripts/live.mjs build <your workers.dev name>    Builds dist-live/ and changes nothing online.
//   node scripts/live.mjs deploy <your workers.dev name>   Builds, then uploads all seven.
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WRANGLER = "wrangler@4.177.0";
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const LIVE = path.join(ROOT, "dist-live");
const [action, account] = process.argv.slice(2);
if (!["build", "deploy"].includes(action) || !/^[a-z0-9-]+$/.test(account ?? "")) {
  console.error("Use: node scripts/live.mjs build|deploy <name>\n<name> is the part before .workers.dev in your Cloudflare account.");
  process.exit(1);
}

const config = JSON.parse(await readFile(path.join(ROOT, "sites.config.json"), "utf8"));
// The wholesaler goes first, because every other Worker is linked to it.
const sites = [config.wholesaler, ...config.shops, config.trickster, config.host];
const workerName = (site) => (site === config.host ? "fill-the-truck" : `truck-${site.id}`);
for (const site of sites) {
  site.origin = `https://${workerName(site)}.${account}.workers.dev`;
  delete site.listen;
}

await mkdir(LIVE, { recursive: true });
await writeFile(path.join(LIVE, "sites.json"), JSON.stringify(config, null, 2));
const built = spawnSync(process.execPath, [path.join(ROOT, "scripts/build.mjs")], {
  stdio: ["ignore", "ignore", "inherit"],
  env: { ...process.env, TRUCK_SITES: path.join(LIVE, "sites.json"), TRUCK_DIST: path.join(LIVE, "sites") },
});
if (built.status !== 0) {
  process.exit(1);
}

for (const site of sites) {
  const id = site === config.host ? "host" : site.id;
  const keepsRecords = site !== config.host;
  await mkdir(path.join(LIVE, "workers"), { recursive: true });
  await writeFile(path.join(LIVE, "workers", `${id}.json`), JSON.stringify({
    name: workerName(site),
    main: "../../server/worker.mjs",
    compatibility_date: "2026-12-01",
    compatibility_flags: ["nodejs_compat"],
    workers_dev: true,
    preview_urls: false,
    // Each file is served exactly as built: tidied addresses would break the action bridge.
    assets: { directory: `../sites/${id}`, binding: "FILES", run_worker_first: true, html_handling: "none", not_found_handling: "none" },
    vars: { SITE: id, CONFIG: config },
    ...(site !== config.wholesaler && { services: [{ binding: "BOOK", service: workerName(config.wholesaler) }] }),
    ...(keepsRecords && {
      durable_objects: { bindings: [{ name: "MEMORY", class_name: "SiteMemory" }] },
      migrations: [{ tag: "v1", new_sqlite_classes: ["SiteMemory"] }],
    }),
  }, null, 2));
}

if (action === "deploy") {
  for (const site of sites) {
    const file = path.join("dist-live", "workers", `${site === config.host ? "host" : site.id}.json`);
    // One fixed command line. The account name was checked above and isn't part of it.
    const { status } = spawnSync(`npx --yes ${WRANGLER} deploy --config ${file}`, { cwd: ROOT, stdio: "inherit", shell: true });
    if (status !== 0) {
      console.error(`Stopped at ${workerName(site)}. Fix the problem above and run this again. Repeating it is safe.`);
      process.exit(1);
    }
  }
}
console.log(sites.map((site) => `${site.name ?? "Main site"}:  ${site.origin}/`).join("\n"));
