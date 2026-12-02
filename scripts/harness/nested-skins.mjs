// A box with its own skin inside a library of another skin must look exactly like that skin on
// its own: nothing of the library's theme may leak in (Part 2 final review, Critical #1).
//   SHOT_DIR=<dir> node cdp-run.mjs "theme=<light|dark>" --size 1300x1400 --script nested-skins.mjs
const SKINS = ["default", "scifi", "minimal", "aurora", "cozy", "contrast"];
export default async function ({ evaluate, sleep }) {
  const out = [];
  // Box 1 (Github Repo: tags, a Mini-Group, rows) is the one that gets its own skin, opened.
  const read = (lib, box) => evaluate(`(() => {
    window.__SKIN = ${JSON.stringify(lib === "default" ? [] : ["vll-skin-" + lib])};
    window.__BOXSKIN = { 1: ${JSON.stringify(box)} };
    __STATE.clear(); __STATE.set('lib:1', false); __render();
    document.querySelectorAll('.vll-subgroup').forEach((s) => s.classList.add('vll-subgroup--open'));
    const host = document.querySelectorAll('.vll-lib-body > .vll-lib-box')[1];
    const cs = (el, pseudo) => el ? getComputedStyle(el, pseudo) : null;
    const pick = (el, props, pseudo) => { const c = cs(el, pseudo); return c ? props.map((p) => p + '=' + c.getPropertyValue(p)).join(' ') : '(missing)'; };
    return {
      block: pick(host.querySelector(':scope > .vll-block'), ['border-top-width', 'border-top-color', 'border-left-width', 'border-left-color', 'background-color', 'background-image', 'box-shadow', 'border-radius']),
      before: pick(host.querySelector(':scope > .vll-block'), ['content', 'border-top-color', 'border-top-width'], '::before'),
      head: pick(host.querySelector(':scope > .vll-block > .vll-head'), ['margin-top', 'margin-left', 'background-image', 'border-bottom-color']),
      row: pick(host.querySelector('.vll-row'), ['border-bottom-style', 'border-bottom-width', 'border-bottom-color']),
      tag: pick(host.querySelector('.vll-head .vll-tag'), ['background-color', 'color', 'box-shadow']),
      pill: pick(host.querySelector('.vll-paste-section'), ['border-top-style', 'border-top-color', 'background-color']),
      bar: pick(host.querySelector('.vll-add-subgroup'), ['border-top-style', 'border-top-color', 'background-color', 'color']),
      mgTitle: pick(host.querySelector('.vll-subgroup-title'), ['background-color', 'padding-left', 'font-family']),
      count: pick(host.querySelector('.vll-head > .vll-count'), ['font-variant-numeric', 'color'])
    };
  })()`);
  let pass = 0;
  for (const box of SKINS) {
    const alone = await read(box, box);
    for (const lib of SKINS) {
      if (lib === box) continue;
      const nested = await read(lib, box);
      const diff = Object.keys(alone).filter((k) => alone[k] !== nested[k]);
      if (diff.length) out.push(`FAIL  ${box} box in a ${lib} library  -> ${diff.map((k) => `${k}: [${nested[k]}] vs alone [${alone[k]}]`).slice(0, 2).join(" | ").slice(0, 400)}`);
      else pass++;
    }
  }
  await evaluate("(window.__SKIN = undefined, window.__BOXSKIN = undefined, __render(), true)");
  out.push(`${pass === 30 ? "PASS" : "FAIL"}  ${pass}/30 pairs identical`);
  console.log(out.join("\n"));
}
