// Part 3 Task 1: the renderer's Auto collapse mode and the animated fold.
//   SHOT_DIR=<dir> node cdp-run.mjs "skin=default" --size 1300x1400 [--dpr …] --script auto-render.mjs
export default async function ({ evaluate, mouse, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const J = JSON.stringify;
  const host = (i) => `document.querySelectorAll('.vll-lib-body > .vll-lib-box')[${i}]`;
  const folded = (i) => evaluate(`${host(i)}.querySelector(':scope > .vll-block').classList.contains('vll-collapsed')`);
  const at = (i, sel) => evaluate(`(() => { const r = ${host(i)}.querySelector(${J(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const click = async (p) => { await mouse.move(p.x, p.y, 2); await mouse.press(); await mouse.release(); await sleep(120); };

  // --- Auto collapse on (the renderer alone: no hover controller, which Task 2's checks cover) ---
  await evaluate("(window.__NO_CONTROLLER = true, window.__AUTO = true, __AUTO_STORE.clear(), window.__SETS = 0, __STATE.clear(), __STATE.set('lib:1', false), __render(), true)");
  await sleep(150);
  const allFolded = await evaluate("[...document.querySelectorAll('.vll-lib-body > .vll-lib-box > .vll-block')].every((b) => b.classList.contains('vll-collapsed'))");
  ok("auto: every box starts folded (even one saved open)", allFolded);
  await click(await at(0, ".vll-head > .vll-count"));
  ok("auto: a click on the header does not unfold", await folded(0));
  await click(await at(0, ".vll-head-chev"));
  ok("auto: a click on the chevron does not unfold", await folded(0));
  const btns = await evaluate(`[...${host(0)}.querySelectorAll('.vll-icon-btn--rows')].map((b) => ({ d: b.disabled, l: b.getAttribute('aria-label') }))`);
  ok("auto: Expand all / Collapse all are disabled and say why", btns.length === 2 && btns.every((b) => b.d && b.l.endsWith("(off while Auto collapse is on)")), J(btns));
  await click(await at(0, ".vll-title"));
  ok("auto: a click on the title still opens its rename field", await evaluate(`!!${host(0)}.querySelector('.vll-title-input')`));
  await evaluate("(document.activeElement && document.activeElement.blur(), __render(), true)");
  await sleep(150);

  // animated, unsaved open of box 1 through the handle
  const anim = await evaluate(`new Promise((res) => {
    const rows = ${host(1)}.querySelector('.vll-rows'); const hs = []; const t0 = performance.now(); let tEnd = null;
    __handles[1].setCollapsed(false, { animate: true, persist: false });
    const f = () => { const h = rows.getBoundingClientRect().height; hs.push(Math.round(h)); if (tEnd === null && rows.style.height === '' && performance.now() - t0 > 20) tEnd = performance.now() - t0; if (performance.now() - t0 < 400) requestAnimationFrame(f); else res({ hs, tEnd, full: rows.scrollHeight, open: !${host(1)}.querySelector(':scope > .vll-block').classList.contains('vll-collapsed') }); };
    requestAnimationFrame(f); })`);
  const growing = anim.hs.filter((h, i) => i > 0 && h > anim.hs[i - 1]).length;
  ok("auto: setCollapsed(false, animate) grows over at least 3 frames", growing >= 3, J(anim.hs.slice(0, 14)));
  ok("auto: it ends open at full height in 170 ± 40 ms", anim.open && anim.hs.at(-1) === anim.full && anim.tEnd !== null && Math.abs(anim.tEnd - 170) <= 40, `end ${anim.tEnd}ms, last ${anim.hs.at(-1)} of ${anim.full}`);
  ok("auto: an unsaved open does not touch the collapsed-state map", (await evaluate("window.__SETS")) === 0, String(await evaluate("window.__SETS")));
  ok("auto: Mini-Groups inside start folded", await evaluate(`[...${host(1)}.querySelectorAll('.vll-subgroup')].every((s) => !s.classList.contains('vll-subgroup--open'))`));
  await click(await at(1, ".vll-subgroup-head .vll-subgroup-count"));
  ok("auto: a click on a Mini-Group header does not unfold it", await evaluate(`![...${host(1)}.querySelectorAll('.vll-subgroup')].some((s) => s.classList.contains('vll-subgroup--open'))`));
  await evaluate("(__AUTO_STORE.set('lib', { box: 1, miniGroup: 'Tools' }), __handles.length = 0, __STATE.clear(), __render(), true)");
  await sleep(100);
  // the stored chain names box 1's Mini-Group: rendered open (main.ts also keeps box 1 open then)
  await evaluate(`__handles[1].setCollapsed(false, { animate: false, persist: false })`);
  ok("auto: the Mini-Group the stored chain names is rendered open", await evaluate(`${host(1)}.querySelector('.vll-subgroup').classList.contains('vll-subgroup--open')`));
  const fold = await evaluate(`new Promise((res) => {
    const rows = ${host(1)}.querySelector('.vll-rows'); const hs = []; const t0 = performance.now();
    __handles[1].setCollapsed(true, { animate: true, persist: false });
    const f = () => { hs.push(Math.round(rows.getBoundingClientRect().height)); if (performance.now() - t0 < 400) requestAnimationFrame(f); else res({ hs, folded: ${host(1)}.querySelector(':scope > .vll-block').classList.contains('vll-collapsed') }); };
    requestAnimationFrame(f); })`);
  ok("auto: an animated fold shrinks over frames and ends folded", fold.folded && fold.hs.filter((h, i) => i > 0 && h < fold.hs[i - 1]).length >= 3, J(fold.hs.slice(0, 14)));

  // --- Auto collapse off: today's behaviour ---
  await evaluate("(window.__AUTO = false, window.__AUTO_MG = null, __STATE.clear(), __render(), true)");
  await sleep(150);
  await click(await at(0, ".vll-head > .vll-count"));
  const manual = await evaluate(`(() => { const rows = ${host(0)}.querySelector('.vll-rows'); return { open: !${host(0)}.querySelector(':scope > .vll-block').classList.contains('vll-collapsed'), inline: rows.style.height }; })()`);
  ok("manual: a header click unfolds at once (no animation)", manual.open && manual.inline === "", J(manual));
  const mbtns = await evaluate(`[...${host(0)}.querySelectorAll('.vll-icon-btn--rows')].map((b) => b.getAttribute('aria-label'))`);
  ok("manual: the buttons keep their plain labels", mbtns.every((l) => !l.includes("Auto collapse")), J(mbtns));
  await evaluate("(window.__AUTO = undefined, true)");
  console.log(out.join("\n"));
}
