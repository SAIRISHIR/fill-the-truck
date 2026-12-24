// Runs every built site inside one test process, on other ports than the real copy uses.
// The sites keep their real addresses, and fetch() is pointed at the test ports.
// Set TRUCK_RUNNING=1 to test a copy that is already running at those addresses instead.
import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export async function startTown(shift) {
  if (process.env.TRUCK_RUNNING) {
    shift = 0;
  }
  const data = mkdtempSync(path.join(tmpdir(), "truck-town-"));
  process.env.TRUCK_DATA = data;
  const { startHost, startShop, startTrickster, startWholesaler } = await import("../server/start.mjs");
  const config = JSON.parse(await readFile(new URL("../sites.config.json", import.meta.url), "utf8"));
  const sites = [config.host, config.wholesaler, config.trickster, ...config.shops];
  const ports = new Map(sites.map((site) => [site.origin, site.listen.port + shift]));
  const realFetch = globalThis.fetch;
  const moved = (address) => {
    const url = new URL(address, config.host.origin);
    if (ports.has(url.origin)) {
      url.port = ports.get(url.origin);
    }
    return url;
  };
  globalThis.fetch = (address, options) => realFetch(moved(address), options);
  for (const site of sites) {
    site.listen.port += shift;
  }
  const servers = [];
  if (!process.env.TRUCK_RUNNING) {
    servers.push(await startWholesaler(config), await startHost(config), await startTrickster(config));
    for (const shop of config.shops) {
      servers.push(await startShop(config, shop));
    }
  }
  return {
    config, sites, ports, data,
    stop() {
      globalThis.fetch = realFetch;
      for (const server of servers) {
        server.closeAllConnections();
        server.close();
      }
      rmSync(data, { recursive: true, force: true });
    },
  };
}
