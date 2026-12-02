// Drive the preview page in headless Chrome in REAL time over the DevTools protocol.
// (--virtual-time-budget fast-forwards timers but draws almost no frames, so anything that
// runs on requestAnimationFrame — the drag — never advances there.)
//
//   node cdp-run.mjs <page-query> [--shot out.png] [--dpr 1] [--size 1300x1400] [--script file.mjs]
//
// Without --script: loads the page, waits for <pre id="checks" data-done>, prints its text.
// With --script: the module's default export gets ({ send, evaluate, mouse, sleep, shot }) to
// drive real mouse input (Input.dispatchMouseEvent) and take screenshots.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const query = args[0] ?? "";
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const [W, H] = opt("size", "1300x1400").split("x").map(Number);
const dpr = Number(opt("dpr", "1"));
const shotPath = opt("shot", null);
const scriptPath = opt("script", null);

const profile = mkdtempSync(path.join(tmpdir(), "vll-cdp-"));
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`,
  "--allow-file-access-from-files", "--hide-scrollbars", "--host-resolver-rules=MAP * ~NOTFOUND",
  "--remote-debugging-port=0", `--window-size=${W},${H}`, "about:blank"
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const portFile = path.join(profile, "DevToolsActivePort");
for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
const port = readFileSync(portFile, "utf8").split("\n")[0];
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const n = ++id;
  pending.set(n, (d) => (d.error ? reject(new Error(`${method}: ${d.error.message}`)) : resolve(d.result)));
  ws.send(JSON.stringify({ id: n, method, params }));
});
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const shot = async (file) => {
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(file, Buffer.from(r.data, "base64"));
};
// Real mouse input: goes through the browser's own input pipeline (hover, pointer events, click).
let mx = 0, my = 0;
const mouse = {
  async move(x, y, steps = 1) {
    for (let i = 1; i <= steps; i++) {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: mx + ((x - mx) * i) / steps, y: my + ((y - my) * i) / steps, button: mouse.down ? "left" : "none", buttons: mouse.down ? 1 : 0 });
      await sleep(16);
    }
    mx = x; my = y;
  },
  down: false,
  async press() { mouse.down = true; await send("Input.dispatchMouseEvent", { type: "mousePressed", x: mx, y: my, button: "left", buttons: 1, clickCount: 1 }); },
  async release() { mouse.down = false; await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: mx, y: my, button: "left", buttons: 0, clickCount: 1 }); }
};

try {
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: dpr, mobile: false });
  await send("Page.navigate", { url: pathToFileURL(path.join(here, "index.html")).href + (query ? `?${query}` : "") });
  for (let i = 0; i < 100 && (await evaluate("document.readyState")) !== "complete"; i++) await sleep(50);
  await sleep(300);
  if (scriptPath) {
    const mod = await import(pathToFileURL(path.resolve(scriptPath)).href);
    await mod.default({ send, evaluate, mouse, sleep, shot });
  } else {
    let text = null;
    for (let i = 0; i < 1200 && text === null; i++) {
      text = await evaluate("(() => { const p = document.querySelector('#checks'); return p && p.dataset.done ? p.textContent : null; })()");
      if (text === null) await sleep(100);
    }
    console.log(text ?? `TIMED OUT. So far:\n${await evaluate("document.querySelector('#checks')?.textContent ?? '(no output)'")}`);
  }
  if (shotPath) await shot(shotPath);
} finally {
  ws.close();
  chrome.kill();
}
