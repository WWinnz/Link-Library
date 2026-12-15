// UI harness (README.md). Usage: node scripts/harness/build.mjs [repo dir, default: this repo]
// Bundles the repo's real src/render.ts for the browser (the "obsidian" module replaced by a
// stub) and writes the Lucide icons its source mentions.
import esbuild from "esbuild";
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(process.argv[2] ?? path.join(here, "../.."));
for (const need of ["obsidian-app.css"])
  if (!existsSync(path.join(here, need))) console.warn(`missing ${need}: see README.md (it is not committed)`);

await esbuild.build({
  entryPoints: [path.join(here, "entry.js")],
  bundle: true,
  format: "iife",
  platform: "browser",
  outfile: path.join(here, "bundle.js"),
  logLevel: "warning",
  plugins: [
    {
      name: "repo-and-obsidian",
      setup(b) {
        b.onResolve({ filter: /^REPO\// }, (a) => ({ path: path.join(repo, a.path.slice(5) + ".ts") }));
        b.onResolve({ filter: /^obsidian$/ }, () => ({ path: path.join(here, "obsidian-stub.js") }));
      }
    }
  ]
});

// Every string literal in the source that is the name of a Lucide icon.
const iconDir = path.join(repo, "node_modules/lucide-static/icons"); // devDependency, pinned 0.292.0 (the icon names the code uses)
const src = readdirSync(path.join(repo, "src"))
  .filter((f) => f.endsWith(".ts"))
  .map((f) => readFileSync(path.join(repo, "src", f), "utf8"))
  .join("\n");
const icons = {};
for (const m of src.matchAll(/"([a-z][a-z0-9-]*)"/g)) {
  const f = path.join(iconDir, `${m[1]}.svg`);
  if (!icons[m[1]] && existsSync(f)) icons[m[1]] = readFileSync(f, "utf8").replace(/<!--[\s\S]*?-->/g, "").trim();
}
writeFileSync(path.join(here, "icons.js"), `window.__ICONS = ${JSON.stringify(icons)};\n`);
// Every Lucide icon, for mockups that pick from all of them (an icon picker's "More icons").
const all = {};
for (const f of readdirSync(iconDir).filter((f) => f.endsWith(".svg")))
  all[f.slice(0, -4)] = readFileSync(path.join(iconDir, f), "utf8").replace(/<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ").trim();
writeFileSync(path.join(here, "icons-all.js"), `window.__ALL_ICONS = ${JSON.stringify(all)};\n`);
console.log(`bundle.js built from ${repo}; ${Object.keys(icons).length} icons embedded (${Object.keys(all).length} in icons-all.js)`);
