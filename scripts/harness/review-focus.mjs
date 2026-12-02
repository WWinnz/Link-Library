// Part 2 Review Focus: mixed skins, a mode switch without re-render, the drag card's theme.
//   SHOT_DIR=<dir> node cdp-run.mjs "skin=aurora&theme=light" --size 1300x1400 --script review-focus.mjs
export default async function ({ evaluate, mouse, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  // A probe inside an element reads what a token resolves to there.
  await evaluate(`(window.__tok = (el, t) => { const p = el.ownerDocument.createElement('div'); p.style.background = 'var(' + t + ')'; el.appendChild(p); const v = getComputedStyle(p).backgroundColor; p.remove(); return v; }, true)`);

  // 1. Box 2 pins Cozy inside the Aurora library: its surface is Cozy's, the frame stays Aurora's.
  await evaluate(`(window.__BOXSKIN = { 2: 'cozy' }, __STATE.clear(), __render(), true)`);
  await sleep(150);
  const mixed = await evaluate(`(() => {
    const boxes = [...document.querySelectorAll('.vll-lib-body > .vll-lib-box')];
    const probeCozy = document.createElement('div'); probeCozy.className = 'vll-root vll-skin-cozy'; document.body.appendChild(probeCozy);
    // the library's own theme, whatever ?skin= the page was given
    const probeAurora = document.createElement('div'); probeAurora.className = document.querySelector('.vll-lib').closest('.vll-root').className; document.body.appendChild(probeAurora);
    const r = { cozyBox: __tok(boxes[2], '--vll-bg-box'), wantCozy: __tok(probeCozy, '--vll-bg-box'), frame: getComputedStyle(document.querySelector('.vll-lib')).backgroundColor, wantFrame: __tok(probeAurora, '--vll-bg-frame'), otherBox: __tok(boxes[0], '--vll-bg-box'), wantAurora: __tok(probeAurora, '--vll-bg-box') };
    probeCozy.remove(); probeAurora.remove(); return r; })()`);
  ok("a box with its own skin uses it inside another theme's library", mixed.cozyBox === mixed.wantCozy, `${mixed.cozyBox} vs ${mixed.wantCozy}`);
  ok("the library frame and the other boxes keep the library's theme", mixed.frame === mixed.wantFrame && mixed.otherBox === mixed.wantAurora, `${mixed.frame}/${mixed.wantFrame} ${mixed.otherBox}/${mixed.wantAurora}`);
  await evaluate(`(window.__BOXSKIN = undefined, __render(), true)`);
  await sleep(150);

  // 2. Switching Obsidian's mode flips the palette with no re-render.
  const sw = await evaluate(`(() => {
    // read the surface token (Aurora paints its surface as a gradient image, so background-color is transparent)
    const box = document.querySelector('.vll-lib-body > .vll-lib-box .vll-block');
    const before = __tok(box, '--vll-bg-box'), node = box;
    const wasDark = document.body.classList.contains('theme-dark');
    document.body.classList.toggle('theme-dark', !wasDark); document.body.classList.toggle('theme-light', wasDark);
    const after = __tok(box, '--vll-bg-box'), same = node.isConnected;
    document.body.classList.toggle('theme-dark', wasDark); document.body.classList.toggle('theme-light', !wasDark);
    return { before, after, back: __tok(box, '--vll-bg-box'), same };
  })()`);
  ok("toggling Light/Dark switches the box surface without a re-render", sw.before !== sw.after && sw.back === sw.before && sw.same, JSON.stringify(sw));

  // 3. The drag card carries its item's theme: same token values as the item's root.
  await evaluate(`(__STATE.clear(), __STATE.set('lib:1', false), __render(), true)`);
  await sleep(150);
  const a = await evaluate(`(() => { const r = document.querySelector('.vll-lib-box .vll-row-head .vll-row-title').getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2 }; })()`);
  await mouse.move(a.x, a.y, 3); await mouse.press(); await mouse.move(a.x, a.y + 40, 8); await sleep(250);
  const drag = await evaluate(`(() => { const f = document.querySelector('.vll-drag-float'); if (!f) return null;
    const root = document.querySelector('.vll-drag-src')?.closest('.vll-root') ?? document.querySelector('.vll-lib-box');
    return { card: __tok(f, '--vll-bg-card'), item: __tok(root, '--vll-bg-card'), text: getComputedStyle(f).getPropertyValue('--vll-text').trim(), itemText: getComputedStyle(root).getPropertyValue('--vll-text').trim() }; })()`);
  await mouse.release(); await sleep(300);
  ok("a drag card exists", !!drag);
  if (drag) ok("the drag card resolves the item's theme tokens", drag.card === drag.item && drag.text === drag.itemText, JSON.stringify(drag));
  console.log(out.join("\n"));
}
