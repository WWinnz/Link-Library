// The same plugin theme must look identical whatever Obsidian theme the user runs (Part 2 plan).
//   SKINS=default,scifi SHOT_DIR=<dir> node cdp-run.mjs "" --size 1300x1400 [--dpr …] --script theme-independence.mjs
// For each plugin skin and mode, renders the replica under no Obsidian theme, AnuPpuccin and the
// vault's Minimal theme (both read-only), and compares the computed colours of the parts below.
const PARTS = {
  frame: [".vll-lib", "background-color"],
  box: [".vll-lib-body > .vll-lib-box .vll-block", "background-color"],
  boxEdge: [".vll-lib-body > .vll-lib-box .vll-block", "border-top-color"],
  title: [".vll-lib-body > .vll-lib-box .vll-title", "color"],
  count: [".vll-lib-body > .vll-lib-box .vll-head > .vll-count", "color"],
  libCount: [".vll-lib-head > .vll-count", "color"],
  bandLine: [".vll-lib-head", "border-bottom-color"],
  domain: [".vll-row-host", "color"],
  rowText: [".vll-row-title", "color"],
  miniGroup: [".vll-subgroup", "background-color"],
  miniGroupTitle: [".vll-subgroup-title", "color"],
  addLink: [".vll-paste-section", "border-top-color"],
  addLinkText: [".vll-paste-title", "color"],
  pillText: [".vll-status.vll-st--blue", "color"], // In progress (the colour classes since Part 1, 2026-12-13)
  pillFill: [".vll-status.vll-st--blue", "background-image"],
  tagText: [".vll-head .vll-tag", "color"],
  tagFill: [".vll-head .vll-tag", "background-color"],
  // <button> / <input> elements, which Obsidian and themes style on their own
  chevFill: [".vll-head-chev", "background-color"],
  chevIcon: [".vll-head-chev", "color"],
  boxBar: [".vll-add-box", "background-color"],
  boxBarText: [".vll-add-box", "color"],
  mgBar: [".vll-add-subgroup", "background-color"],
  iconBtn: [".vll-head-actions .vll-icon-btn", "color"],
  favicon: [".vll-favicon--letter", "color"],
  faviconFill: [".vll-favicon--letter", "background-color"],
  titleInput: [".vll-title-input", "background-color"],
  titleInputText: [".vll-title-input", "color"],
  titleInputEdge: [".vll-title-input", "border-top-color"],
  rowInput: [".vll-row-title-input", "background-color"]
};

export default async function ({ send, evaluate, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const page = (await evaluate("location.href")).split("?")[0];
  const read = async (q) => {
    await send("Page.navigate", { url: `${page}?${q}` });
    for (let i = 0; i < 40 && !(await evaluate("window.__OBS_LOADED === true && !!window.__render").catch(() => false)); i++) await sleep(100);
    // open the box that has a Mini-Group (Github Repo) and its Mini-Group, so every part exists
    await evaluate(`(__STATE.clear(), __STATE.set('lib:1', false), __render(), document.querySelectorAll('.vll-subgroup').forEach((s) => s.classList.add('vll-subgroup--open')), true)`);
    // the rename fields exist only while renaming: put one of each where the plugin puts it
    await evaluate(`(() => { const mk = (cls, host) => { const i = document.createElement('input'); i.type = 'text'; i.className = cls; host.appendChild(i); };
      mk('vll-title-input', document.querySelector('.vll-lib-box .vll-head')); mk('vll-row-title-input', document.querySelector('.vll-row-head')); return true; })()`);
    await sleep(200);
    return evaluate(`(() => { const P = ${JSON.stringify(PARTS)}; const o = {};
      for (const [k, [s, prop]] of Object.entries(P)) { const el = document.querySelector(s); o[k] = el ? getComputedStyle(el)[prop.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] : "(missing)"; }
      return o; })()`);
  };
  const skins = (process.env.SKINS ?? "default").split(",");
  for (const skin of skins)
    for (const mode of ["light", "dark"]) {
      const none = await read(`skin=${skin}&theme=${mode}`);
      for (const obs of ["anuppuccin", "minimal"]) {
        const other = await read(`skin=${skin}&theme=${mode}&obstheme=${obs}`);
        const diff = Object.keys(PARTS).filter((k) => none[k] !== other[k] || none[k] === "(missing)");
        ok(`${skin} ${mode}: identical under ${obs}`, diff.length === 0, diff.map((k) => `${k}: ${none[k]} vs ${other[k]}`).slice(0, 4).join(" | "));
      }
    }
  console.log(out.join("\n"));
}
