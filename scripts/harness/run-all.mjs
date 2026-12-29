// Build the harness, then run every suite at the two screen ratios (1, and 0.9128: a standard display zoomed out one step) and
// print one line per run. Exit 1 on any FAIL, a crash, or a suite that printed no PASS at all.
//   npm run harness                 every suite
//   npm run harness -- box-drag     only the named suites
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const DPRS = [1, 0.9128709435462952];
// [script, page query, window size, extra env]
const SUITES = [
  ["settings-tab", "skin=default&theme=light", "1300x1000"],
  ["settings-preview", "skin=default&theme=light", "1300x1000"],
  ["pv-render", "skin=default", "1300x1000"],
  ["auto-fixes", "skin=default", "1300x900"],
  ["auto-collapse", "skin=default", "1300x1000"],
  ["auto-wiring", "skin=default", "1300x1000"],
  ["auto-render", "skin=default", "1300x1400"],
  ["click-fold", "skin=default", "1300x1000"],
  ["lib-header", "", "1300x1400"],
  ["box-drag", "", "1300x1400"],
  ["theme-independence", "", "1300x1400", { SKINS: "default,scifi" }],
  ["states", "", "1300x1400", { SKINS: "default" }],
  ["nested-skins", "theme=light", "1300x1400"],
  ["nested-skins", "theme=dark", "1300x1400"],
  ["error-box", "theme=light", "1300x900"],
  ["error-box", "theme=dark", "1300x900"],
  ["hover-card", "skin=aurora&theme=light", "1300x1400"],
  ["review-focus", "skin=aurora&theme=light", "1300x1400"],
  ["paste-pointer", "skin=default", "1300x1400"],
  ["paste-pointer", "skin=default&os=win", "1300x1400"],
  ["tag-colours", "skin=default", "1300x1000"],
  ["pick-range", "skin=default", "1300x1400"],
  ["status-list", "skin=default", "1300x1400"],
  ["sort-status", "skin=default", "1300x1400"],
  ["glide", "skin=default", "1300x1400"],
  ["badge-contrast", "theme=dark", "1300x1400"],
  ["link-tag", "skin=default", "1300x900"],
  ["tag-fold", "skin=default", "1300x900"],
  ["search", "skin=default&theme=light", "1300x1400"],
  ["search", "skin=default&theme=dark", "1300x1400"]
];

const only = process.argv.slice(2);
mkdirSync(path.join(here, "shots"), { recursive: true }); // suites save screenshots here
const build = spawnSync(process.execPath, [path.join(here, "build.mjs")], { stdio: "inherit" });
if (build.status !== 0) process.exit(1);

// Four at a time: every run has its own Chrome, profile and port. Not more: suites count animation
// frames, and a busy machine drops them. A run that fails beside others is run again alone, and that counts.
const AT_ONCE = 4;
let bad = 0;
const start = ({ name, query, size, env, dpr }) =>
  new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(here, "cdp-run.mjs"), query, "--size", size, "--dpr", String(dpr), "--script", `${name}.mjs`], {
      cwd: here,
      env: { ...process.env, SHOT_DIR: path.join(here, "shots"), ...env }
    });
    let text = "";
    p.stdout.on("data", (d) => (text += d));
    p.stderr.on("data", (d) => (text += d));
    p.on("close", (status) => {
      const lines = text.split("\n");
      const pass = lines.filter((l) => l.startsWith("PASS")).length;
      const fails = lines.filter((l) => l.startsWith("FAIL"));
      resolve({ status, lines, pass, fails, ok: status === 0 && pass > 0 && fails.length === 0 });
    });
  });
const report = ({ name, query, dpr }, r, note = "") => {
  console.log(`${r.ok ? "ok  " : "BAD "} ${name}${query ? ` [${query}]` : ""} dpr=${dpr}: ${r.pass} pass, ${r.fails.length} fail${r.status === 0 ? "" : `, exit ${r.status}`}${note}`);
  for (const f of r.fails) console.log(`       ${f}`);
  if (r.status !== 0) console.log(r.lines.filter(Boolean).slice(-5).map((l) => `       ${l}`).join("\n"));
};
const queue = SUITES.filter(([name]) => !only.length || only.includes(name)).flatMap(([name, query, size, env = {}]) => DPRS.map((dpr) => ({ name, query, size, env, dpr })));
const again = [];
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const r = await start(job);
      report(job, r, r.ok ? "" : " (runs again alone below)");
      if (!r.ok) again.push(job);
    }
  })
);
for (const job of again) {
  const r = await start(job);
  report(job, r, " (alone)");
  if (!r.ok) bad++;
}
console.log(bad ? `\n${bad} run(s) failed` : "\nall runs passed");
process.exit(bad ? 1 : 0);
