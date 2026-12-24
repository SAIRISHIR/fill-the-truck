// How a site answers over HTTP, apart from the server it runs on.
const WORKER_CSP = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";
const MAX_BODY = 16_384;

/** The files other agentic websites must be able to read. */
const isPublic = (urlPath) => /^\/(agent-manifest\.json|[a-z_]+\.network\.json|links\.json|agent-mcp\.json|\.well-known\/[a-z-]+\.json)$/.test(urlPath);

async function readJson(chunks) {
  let size = 0;
  const parts = [];
  for await (const part of chunks) {
    size += part.length;
    if (size > MAX_BODY) {
      throw new Error("too large");
    }
    parts.push(part);
  }
  const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("not an object");
  }
  return body;
}

/**
 * Answer one API request.
 *
 * :param api: Handlers by name: {run, callers}. `callers` lists the browser origins that
 *   may call it. A request with no Origin header comes from a server, and is allowed only
 *   when `servers` is true. A route with `read: true` changes nothing and answers GET,
 *   with its input in the query and the practice room in the X-Room header, which keeps
 *   the room out of addresses and logs.
 * :param request: {method, url, header(name), chunks}. `header` gives undefined for a
 *   missing one, and `chunks` is the body, read piece by piece.
 * :return: {status, headers, body}, where body is text or null.
 */
export async function answerApi(api, request, name) {
  const route = Object.hasOwn(api, name) ? api[name] : null;
  const origin = request.header("origin");
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", Vary: "Origin", "X-Content-Type-Options": "nosniff" };
  const send = (status, body) => ({ status, headers, body: body === null ? null : JSON.stringify(body) });
  if (!route) {
    return send(404, { ok: false, reason: "Not found." });
  }
  // Browsers leave Origin out of a page's GET to its own site, and mark it this way instead.
  const samePage = origin === undefined && route.read && request.header("sec-fetch-site") === "same-origin";
  const allowed = samePage || (origin === undefined ? route.servers === true : route.callers.includes(origin));
  if (!allowed) {
    return send(403, { ok: false, reason: "This site does not accept that request from there." });
  }
  if (origin !== undefined) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  if (request.method === "OPTIONS") {
    headers["Access-Control-Allow-Methods"] = route.read ? "GET" : "POST";
    headers["Access-Control-Allow-Headers"] = route.read ? "X-Room" : "Content-Type";
    return send(204, null);
  }
  if (route.read) {
    if (request.method !== "GET") {
      return send(405, { ok: false, reason: "Read this with GET." });
    }
    return send(200, await route.run(request.header("x-room"), new URL(request.url, "http://site").searchParams));
  }
  if (request.method !== "POST" || !/^application\/json\b/.test(request.header("content-type") ?? "")) {
    return send(405, { ok: false, reason: "Send JSON with POST." });
  }
  let body;
  try {
    body = await readJson(request.chunks);
  } catch {
    return send(400, { ok: false, reason: "That request is not valid JSON." });
  }
  return send(200, await route.run(body));
}

/** The headers a public file is sent with. */
export function fileHeaders(urlPath) {
  const headers = { "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
  if (isPublic(urlPath)) {
    headers["Access-Control-Allow-Origin"] = "*";
  }
  if (urlPath === "/runtime/sandbox-worker.js") {
    headers["Content-Security-Policy"] = WORKER_CSP;
  } else if (!urlPath.startsWith("/bridge/")) {
    // Only the bridge may be framed by other sites.
    headers["Content-Security-Policy"] = "frame-ancestors 'none'";
  }
  return headers;
}
