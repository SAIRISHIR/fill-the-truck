// Opens the built sites in a real Chrome, for the tests that need a browser.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const CHROME = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((file) => file && existsSync(file));
export const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** Start Chrome with an empty profile. `posts` collects the address of every POST its pages send. */
export async function startChrome() {
  if (!CHROME) {
    throw new Error("Chrome was not found. Set CHROME to its path.");
  }
  const profile = mkdtempSync(path.join(tmpdir(), "truck-chrome-"));
  const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const address = await new Promise((done) => {
    let text = "";
    chrome.stderr.on("data", (data) => {
      text += data;
      const found = /ws:\S+/.exec(text);
      if (found) {
        done(found[0]);
      }
    });
  });
  const socket = new WebSocket(address);
  await new Promise((done) => { socket.onopen = done; });
  const waiting = new Map();
  const posts = [];
  let id = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Network.requestWillBeSent" && message.params.request.method === "POST") {
      posts.push(message.params.request.url);
    }
    waiting.get(message.id)?.(message);
  };
  const send = (method, params = {}, sessionId) => new Promise((done) => {
    waiting.set(++id, done);
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  return {
    posts,
    /** Open the main site, wait for its assistant, and return a function that runs code in the page. */
    async open(url, script) {
      const { targetId } = (await send("Target.createTarget", { url: "about:blank" })).result;
      const { sessionId } = (await send("Target.attachToTarget", { targetId, flatten: true })).result;
      const evaluate = async (expression) => {
        const { result } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, replMode: true }, sessionId);
        if (result.exceptionDetails) {
          throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
        }
        return result.result.value;
      };
      await send("Network.enable", {}, sessionId);
      await send("Page.enable", {}, sessionId);
      await send("Page.addScriptToEvaluateOnNewDocument", { source: script }, sessionId);
      await send("Page.navigate", { url }, sessionId);
      for (let tries = 0; tries < 100; tries += 1) {
        await wait(100);
        if (await evaluate("Boolean(window.__nsweb?.engine) && !/Connecting/.test(document.querySelector('#assistant-status').textContent)")) {
          break;
        }
      }
      return evaluate;
    },
    async stop() {
      await send("Browser.close");
      await wait(500);
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
      } catch { /* Chrome may hold a file a little longer. */ }
    },
  };
}
