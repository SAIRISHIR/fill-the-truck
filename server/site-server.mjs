// Serves one built site: its public files, and its own small API.
import { readFile, realpath } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { answerApi, fileHeaders } from "./http.mjs";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
};
/**
 * Start a site.
 *
 * :param folder: The built site.
 * :param listen: {host, port}.
 * :param api: The site's handlers, as answerApi takes them.
 */
export async function serveSite({ folder, listen, api }) {
  const root = await realpath(folder);

  async function answerFile(request, response, urlPath) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" });
      return response.end();
    }
    const headers = fileHeaders(urlPath);
    try {
      const file = await realpath(path.join(root, urlPath.endsWith("/") ? `${urlPath}index.html` : urlPath));
      if (!file.startsWith(root + path.sep)) {
        throw new Error("outside");
      }
      const content = await readFile(file);
      headers["Content-Type"] = TYPES[path.extname(file)] ?? "application/octet-stream";
      response.writeHead(200, headers);
      response.end(request.method === "HEAD" ? undefined : content);
    } catch {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
    }
  }

  const server = http.createServer(async (request, response) => {
    try {
      const urlPath = decodeURIComponent(new URL(request.url, "http://site").pathname);
      if (urlPath.startsWith("/api/")) {
        const header = (name) => request.headers[name];
        const answer = await answerApi(api, { method: request.method, url: request.url, header, chunks: request }, urlPath.slice(5));
        response.writeHead(answer.status, answer.headers);
        response.end(answer.body ?? undefined);
      } else {
        await answerFile(request, response, urlPath);
      }
    } catch (error) {
      console.error("Request failed:", error.message);
      if (!response.headersSent) {
        response.writeHead(500, { "Content-Type": "application/json" });
      }
      response.end('{"ok":false,"reason":"The server had a problem."}');
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(listen.port, listen.host, resolve);
  });
  return server;
}
