// Build the harness, then run every suite at the two screen ratios (1, and 0.9128: a standard display zoomed out one step) and
// print one line per run. Exit 1 on any FAIL, a crash, or a suite that printed no PASS at all.
//   npm run harness                 every suite
//   npm run harness -- box-drag     only the named suites
import { spawnSync } from "node:child_process";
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
  ["tag-fold", "skin=default", "1300x900"]
];

const only = process.argv.slice(2);
mkdirSync(path.join(here, "shots"), { recursive: true }); // suites save screenshots here
const build = spawnSync(process.execPath, [path.join(here, "build.mjs")], { stdio: "inherit" });
if (build.status !== 0) process.exit(1);

let bad = 0;
for (const [name, query, size, env = {}] of SUITES) {
  if (only.length && !only.includes(name)) continue;
  for (const dpr of DPRS) {
    const r = spawnSync(process.execPath, [path.join(here, "cdp-run.mjs"), query, "--size", size, "--dpr", String(dpr), "--script", `${name}.mjs`], {
      cwd: here,
      encoding: "utf8",
      env: { ...process.env, SHOT_DIR: path.join(here, "shots"), ...env }
    });
    const lines = `${r.stdout}\n${r.stderr}`.split("\n");
    const pass = lines.filter((l) => l.startsWith("PASS")).length;
    const fails = lines.filter((l) => l.startsWith("FAIL"));
    const ok = r.status === 0 && pass > 0 && fails.length === 0;
    if (!ok) bad++;
    console.log(`${ok ? "ok  " : "BAD "} ${name}${query ? ` [${query}]` : ""} dpr=${dpr}: ${pass} pass, ${fails.length} fail${r.status === 0 ? "" : `, exit ${r.status}`}`);
    for (const f of fails) console.log(`       ${f}`);
    if (r.status !== 0) console.log(lines.filter(Boolean).slice(-5).map((l) => `       ${l}`).join("\n"));
  }
}
console.log(bad ? `\n${bad} run(s) failed` : "\nall runs passed");
process.exit(bad ? 1 : 0);
