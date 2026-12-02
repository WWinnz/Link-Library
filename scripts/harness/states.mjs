// Hover / focus states of the plugin's own controls must not take colours or shadows from the
// Obsidian theme (Part 2 final review, Important #4). Forces :hover / :focus over the DevTools
// protocol and compares computed styles with no Obsidian theme, AnuPpuccin and Minimal.
//   SKINS=default SHOT_DIR=<dir> node cdp-run.mjs "" --size 1300x1400 --script states.mjs
const PROPS = ["color", "background-color", "border-top-color", "box-shadow", "outline-color", "outline-style"];
// [label, selector, forced states]; some controls exist only in a moment, so they are injected.
const CASES = [
  ["title input, focused", "#st-title", ["focus"]],
  ["row input, focused", "#st-row", ["focus"]],
  ["create Mini-Group bar", ".vll-add-subgroup", []],
  ["create Mini-Group bar, hover", ".vll-add-subgroup", ["hover"]],
  ["create box bar, hover", ".vll-add-box", ["hover"]],
  ["chevron, hover", ".vll-head-chev", ["hover"]],
  ["icon button, hover", ".vll-head-actions .vll-icon-btn", ["hover"]],
  ["selected count", "#st-count", []],
  ["selected count, hover", "#st-count", ["hover"]],
  ["refresh button", "#st-refresh", []],
  ["refresh button, hover", "#st-refresh", ["hover"]],
  ["card link, hover", "#st-card", ["hover"]],
  ["open-web link, hover", "#st-web", ["hover"]],
  ["paste pill, hover", ".vll-paste-section", ["hover"]]
];

export default async function ({ send, evaluate, sleep }) {
  const out = [];
  await send("DOM.enable");
  await send("CSS.enable");
  const page = (await evaluate("location.href")).split("?")[0];
  const read = async (q) => {
    await send("Page.navigate", { url: `${page}?${q}` });
    for (let i = 0; i < 40 && !(await evaluate("window.__OBS_LOADED === true && !!window.__render").catch(() => false)); i++) await sleep(100);
    await evaluate(`(() => {
      __STATE.clear(); __STATE.set('lib:1', false); __render();
      const box = document.querySelectorAll('.vll-lib-box')[1] /* the open one */, head = box.querySelector('.vll-head'), row = box.querySelector('.vll-row-head');
      const mk = (tag, id, cls, host, attrs = {}) => { const e = document.createElement(tag); e.id = id; e.className = cls; Object.assign(e, attrs); host.appendChild(e); return e; };
      mk('input', 'st-title', 'vll-title-input', head, { type: 'text' });
      mk('input', 'st-row', 'vll-row-title-input', row, { type: 'text' });
      mk('button', 'st-count', 'vll-selected-count', head, { textContent: '2 selected' });
      const slot = mk('div', 'st-slot', 'vll-slot', box.querySelector('.vll-block'));
      mk('button', 'st-refresh', 'vll-refresh-btn', slot, { textContent: 'r' });
      mk('a', 'st-card', 'vll-card', slot, { href: '#', textContent: 'card' });
      mk('a', 'st-web', 'vll-open-web', slot, { href: '#', textContent: 'open' });
      return true; })()`);
    await sleep(100);
    const res = {};
    const { root } = await send("DOM.getDocument", { depth: -1 });
    for (const [label, sel, states] of CASES) {
      const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: sel });
      if (!nodeId) { res[label] = "(missing)"; continue; }
      await send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: states });
      res[label] = await evaluate(`(() => { const cs = getComputedStyle(document.querySelector(${JSON.stringify(sel)})); return ${JSON.stringify(PROPS)}.map((p) => p + '=' + cs.getPropertyValue(p)).join(' '); })()`);
      await send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
    }
    return res;
  };
  for (const skin of (process.env.SKINS ?? "default").split(","))
    for (const mode of ["light", "dark"]) {
      const none = await read(`skin=${skin}&theme=${mode}`);
      for (const obs of ["anuppuccin", "minimal"]) {
        const other = await read(`skin=${skin}&theme=${mode}&obstheme=${obs}`);
        const diff = Object.keys(none).filter((k) => none[k] !== other[k] || none[k] === "(missing)");
        out.push(`${diff.length ? "FAIL" : "PASS"}  ${skin} ${mode} under ${obs}${diff.length ? "  -> " + diff.map((k) => k).join("; ") : ""}`);
        for (const k of diff.slice(0, 3)) out.push(`        ${k}: ${none[k]}  VS  ${other[k]}`.slice(0, 330));
      }
    }
  console.log(out.join("\n"));
}
