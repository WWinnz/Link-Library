# UI harness

Claude (or anyone) cannot see Obsidian from a script. This harness draws the plugin's **real**
renderer (`src/render.ts`, `drag.ts`, `autoCollapse.ts`, `settingsPreview.ts`) in headless Chrome,
styled by Obsidian's own `app.css` and this repo's `styles.css`, and drives it with real mouse
input over the DevTools protocol. Each `*.mjs` suite prints `PASS` / `FAIL` lines.

It is not Obsidian: no Live Preview / CodeMirror, no `main.ts` write path, no modals, no
Obsidian icon set. A test in the test vault is still required before a change counts as done.

## Set up (once per machine)

1. `npm install` (brings `lucide-static`, the icon set the stub draws from).
2. Google Chrome at `/Applications/Google Chrome.app` (`cdp-run.mjs` starts it headless, offline).
3. Copy Obsidian's stylesheet here; it is Obsidian's, so it is never committed:
   `npx --yes @electron/asar extract-file /Applications/Obsidian.app/Contents/Resources/obsidian.asar app.css && mv app.css scripts/harness/obsidian-app.css`
4. For `states` and `theme-independence` (they compare with community themes): copy a vault's
   `.obsidian/themes/AnuPpuccin/theme.css` and `.obsidian/themes/Minimal/theme.css` to
   `scripts/harness/themes/AnuPpuccin/` and `scripts/harness/themes/Minimal/` (not committed).

## Run

- `npm run harness` builds `bundle.js` + `icons.js` and runs every suite at screen ratio 1 and
  0.9128 (a standard-resolution display zoomed out one step). `npm run harness -- box-drag settings-tab` runs only those.
- One suite by hand, with screenshots: `node scripts/harness/build.mjs`, then from this folder
  `SHOT_DIR=shots node cdp-run.mjs "skin=default&theme=light" --size 1300x1000 --script settings-preview.mjs`.
- Page options: `?skin=<value>`, `?theme=light|dark`, `?obstheme=anuppuccin|minimal`, `?os=win`.

## Files

| File | Role |
|---|---|
| `build.mjs` | Bundles `entry.js` (the real `src/` modules) with the `obsidian` import replaced by `obsidian-stub.js`, and embeds the Lucide icons the source names. |
| `index.html` | The page: a Link Library and a standalone box rendered like `main.ts` does, plus the globals the suites use (`__render`, `__handles`, `__AUTO`, …). |
| `polyfills.part` | Obsidian's DOM helpers (`createDiv`, `addClass`, …) for a plain browser. |
| `cdp-run.mjs` | Starts Chrome, loads the page, runs one suite with `evaluate`, `mouse`, `send`, `shot`. |
| `run-all.mjs` | Every suite, both ratios, one summary. |
| `*.mjs` (the rest) | Suites. Each file's header says what it holds the plugin to. `shot-open.mjs` only takes a screenshot. |

Generated or local files (`bundle.js`, `icons.js`, `obsidian-app.css`, `themes/`, `shots/`) are in `.gitignore`.
