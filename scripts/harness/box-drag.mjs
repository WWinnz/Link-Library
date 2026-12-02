// Real-mouse checks for dragging a box inside a Link Library (box reorder, 2026-11-30 plan).
//   SHOT_DIR=<dir> node cdp-run.mjs "" --size 1300x1400 [--dpr 0.9128709435462952] --script box-drag.mjs
const OUT = process.env.SHOT_DIR;
const J = JSON.stringify;

export default async function ({ evaluate, mouse, sleep, shot, send }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond || !detail ? "" : `  -> ${detail}`}`);
  await evaluate(`(() => {
    window.__hb = (t) => [...document.querySelectorAll('.vll-lib-body > .vll-lib-box')].find((b) => b.querySelector('.vll-title').textContent === t);
    window.__pt = (t, sub, fx, fy) => { const b = __hb(t); const el = sub ? b.querySelector(sub) : b; const r = el.getBoundingClientRect(); return { x: r.left + r.width * fx, y: r.top + r.height * fy }; };
    return true; })()`);
  const pt = (t, sub = null, fx = 0.5, fy = 0.5) => evaluate(`__pt(${J(t)}, ${J(sub)}, ${fx}, ${fy})`);
  const log = () => evaluate("__LOG.join(' / ')");
  const clearLog = () => evaluate("(__LOG.length = 0, true)");
  const titles = () => evaluate("__titles().join(',')");
  const left = () => evaluate("document.querySelectorAll('.vll-drag-float, .vll-drag-gap, .vll-drag-src, .vll-drag-live, .vll-grabbing, .vll-drop-on').length");
  const folded = (t) => evaluate(`__hb(${J(t)}).querySelector('.vll-block').classList.contains('vll-collapsed')`);
  const render = async () => { await evaluate("(__STATE.clear(), window.__REJECT = false, __render(), true)"); await sleep(150); };
  const ORIG = "Design Resource,Github Repo,Coding Tools,TripCrew";
  const COUNT = ".vll-head > .vll-count";
  // Every frame while armed: did a card ever show, and how far the library body's height strayed.
  const watch = () => evaluate(`(() => {
    window.__float = false; window.__h = []; const body = __q('.vll-lib-body'); window.__h0 = body.getBoundingClientRect().height;
    window.__watching = true;
    const f = () => { if (document.querySelector('.vll-drag-float')) window.__float = true; __h.push(body.getBoundingClientRect().height); if (window.__watching) requestAnimationFrame(f); };
    requestAnimationFrame(f); return true; })()`);
  const unwatch = () => evaluate(`(() => { window.__watching = false; const d = Math.max(0, ...__h.map((h) => Math.abs(h - __h0))); return { float: __float, maxDev: Math.round(d * 10) / 10, frames: __h.length }; })()`);
  const spacing = () => evaluate(`(() => {
    const hb = __q('.vll-lib-head').getBoundingClientRect();
    const bx = [...document.querySelectorAll('.vll-lib-body > .vll-lib-box')].map((b) => b.getBoundingClientRect());
    const bar = __q('.vll-add-box').getBoundingClientRect();
    const r = (v) => Math.round(v * 100) / 100;
    return { headToFirst: r(bx[0].top - hb.bottom), between: bx.slice(1).map((b, i) => r(b.top - bx[i].bottom)), lastToBar: r(bar.top - bx[bx.length - 1].bottom), firstTop: r(bx[0].top) };
  })()`);
  /** Press on `from` (a point), travel to the point `to()` gives, optionally do something mid-drag, release. */
  const carry = async (from, to, mid) => {
    await mouse.move(from.x, from.y, 3);
    await mouse.press();
    const t = await to();
    await mouse.move(t.x, t.y, 16);
    await sleep(350);
    if (mid) await mid();
    await mouse.release();
    await sleep(650);
  };

  // --- spacing (must be the same before and after the CSS change) ---
  await render();
  const sp = await spacing();
  ok(`spacing: header band line→first box 14, between boxes 14, last box→create bar 14 (${J(sp)})`,
    Math.abs(sp.headToFirst - 14) <= 0.5 && sp.between.every((g) => Math.abs(g - 14) <= 0.5) && Math.abs(sp.lastToBar - 14) <= 0.5);

  // --- A: every box folded → a header drag reorders ---
  await render();
  await watch();
  await carry(await pt("Design Resource", COUNT), () => pt("TripCrew", null, 0.3, 0.15), async () => {
    if (OUT) await shot(`${OUT}/box-1-mid.png`);
    const mid = await evaluate(`(() => { const f = document.querySelector('.vll-drag-float'); const g = document.querySelector('.vll-lib-body > .vll-drag-gap:not(.is-dying)'); const nx = g && g.nextElementSibling; return { card: !!f, cardTitle: f && f.querySelector('.vll-title') && f.querySelector('.vll-title').textContent, gapBefore: nx && nx.querySelector('.vll-title') && nx.querySelector('.vll-title').textContent, hidden: !!document.querySelector('.vll-lib-box.vll-drag-src') }; })()`);
    ok("A: all folded — the header drag lifts the box as a card and the gap sits before TripCrew", mid.card && mid.cardTitle === "Design Resource" && mid.gapBefore === "TripCrew" && mid.hidden, J(mid));
  });
  const wa = await unwatch();
  ok("A: the drop asks once for order 1,2,0,3", (await log()) === "reorder-boxes 1,2,0,3", await log());
  ok("A: the box shows in its new place and nothing of the drag is left", (await titles()) === "Github Repo,Coding Tools,Design Resource,TripCrew" && (await left()) === 0, `${await titles()} left=${await left()}`);
  ok("A: the release unfolded no box", (await evaluate("document.querySelectorAll('.vll-lib-body .vll-block.vll-collapsed').length")) === 4);
  ok("A: the library's height never strayed more than 2px while the gap travelled", wa.float && wa.maxDev <= 2, J(wa));

  // --- B: one box open → no drag, the click still folds ---
  await render();
  let p = await pt("Github Repo", COUNT);
  await mouse.move(p.x, p.y, 3);
  await mouse.press();
  await mouse.release();
  await sleep(250);
  ok("B (setup): a click on Github Repo's header opened it", !(await folded("Github Repo")));
  await clearLog();
  await watch();
  await carry(await pt("Design Resource", COUNT), () => pt("TripCrew", null, 0.3, 0.15));
  const wb = await unwatch();
  ok("B: with a box open, a header press-and-move lifts nothing and writes nothing", !wb.float && (await log()) === "" && (await titles()) === ORIG, `${J(wb)} log=${await log()} ${await titles()}`);
  p = await pt("Design Resource", COUNT);
  await mouse.move(p.x, p.y, 3);
  await mouse.press();
  await mouse.release();
  await sleep(250);
  ok("B: …and a plain click on that header still unfolds it", !(await folded("Design Resource")));

  // --- C: a standalone box never drags ---
  await render();
  await clearLog();
  p = await evaluate("__at('.standalone .vll-head > .vll-count')");
  await watch();
  await carry(p, async () => ({ x: p.x, y: p.y + 90 }));
  const wc = await unwatch();
  ok("C: a standalone box header never lifts", !wc.float && (await log()) === "", `${J(wc)} ${await log()}`);

  // --- D: no write when the drop changes nothing ---
  await render();
  const own = await pt("Coding Tools", COUNT);
  await watch();
  await carry(own, async () => ({ x: own.x + 30, y: own.y + 8 }));
  const wd1 = await unwatch();
  ok("D1: lifted and put back in its own place → no write", wd1.float && (await log()) === "" && (await titles()) === ORIG && (await left()) === 0, `${J(wd1)} ${await log()}`);
  await render();
  await carry(await pt("Design Resource", COUNT), () => pt("TripCrew", null, 0.3, 0.15), () =>
    send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }));
  ok("D2: Esc mid-drag → no write, order unchanged", (await log()) === "" && (await titles()) === ORIG && (await left()) === 0, `${await log()} ${await titles()}`);
  await render();
  await carry(await pt("Design Resource", COUNT), async () => {
    const b = await evaluate("(() => { const r = __q('.vll-lib-body').getBoundingClientRect(); return { x: r.left + 200, y: r.bottom + 260 }; })()");
    return b;
  });
  ok("D3: released far outside the library → no write, order unchanged", (await log()) === "" && (await titles()) === ORIG && (await left()) === 0, `${await log()} ${await titles()}`);

  // --- E: the write is rejected → back to the original order ---
  await render();
  await evaluate("(window.__REJECT = true)");
  await carry(await pt("Design Resource", COUNT), () => pt("TripCrew", null, 0.3, 0.15));
  ok("E: rejected write → asked once, then the boxes are back in their original order", (await log()) === "reorder-boxes 1,2,0,3" && (await titles()) === ORIG && (await left()) === 0, `${await log()} ${await titles()}`);

  // --- F: regression — a link still drags into a sibling box ---
  await render();
  p = await pt("Github Repo", COUNT);
  await mouse.move(p.x, p.y, 3);
  await mouse.press();
  await mouse.release();
  await sleep(250);
  await clearLog();
  await carry(await pt("Github Repo", '.vll-row[data-index="0"] .vll-row-head', 0.4, 0.5), () => pt("Coding Tools", COUNT));
  ok("F: a link dragged onto a folded sibling box's header still moves across", (await log()) === "across 0 -> box 2 (box) before null", await log());

  // --- G: the lifted card sits exactly where the item was (no margin pulled in from the root's classes) ---
  // Card top = its translate Y + its own margin (scale is around the centre, so the rect is not used).
  const liftOffset = async (label, itemSel, pressAt) => {
    const itemTop = await evaluate(`${itemSel}.getBoundingClientRect().top`);
    await mouse.move(pressAt.x, pressAt.y, 2);
    await mouse.press();
    await mouse.move(pressAt.x + 8, pressAt.y, 2);
    await sleep(250);
    const card = await evaluate(`(() => { const f = document.querySelector('.vll-drag-float'); if (!f) return null; const y = parseFloat(f.style.translate.split(' ')[1]); return y + parseFloat(getComputedStyle(f).marginTop); })()`);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await mouse.release();
    await sleep(450);
    const off = card === null ? null : Math.round((card - itemTop) * 10) / 10;
    ok(`G: ${label} — the card lifts exactly where the item was`, off !== null && Math.abs(off) <= 0.5, `offset ${off}`);
  };
  await render();
  await liftOffset("a box", "__hb('Coding Tools')", await pt("Coding Tools", COUNT));
  p = await pt("Github Repo", COUNT);
  await mouse.move(p.x, p.y, 3);
  await mouse.press();
  await mouse.release();
  await sleep(250);
  await liftOffset("a link in a library box", `__hb('Github Repo').querySelector('.vll-row[data-index="0"]')`, await pt("Github Repo", '.vll-row[data-index="0"] .vll-row-head', 0.4, 0.5));
  await liftOffset("a Mini-Group in a library box", `__hb('Github Repo').querySelector('.vll-subgroup')`, await pt("Github Repo", ".vll-subgroup-head .vll-subgroup-count"));

  // --- H: a box's card never carries a live preview (it would start a second guest, outside the guard) ---
  await render();
  p = await pt("Github Repo", COUNT);
  await mouse.move(p.x, p.y, 3);
  await mouse.press();
  await mouse.release();
  await sleep(250);
  await evaluate(`(() => { const row = __hb('Github Repo').querySelector('.vll-row'); const w = document.createElement('webview'); w.setAttribute('src', 'https://example.com/'); row.appendChild(w); row.appendChild(document.createElement('iframe')); return true; })()`);
  await mouse.press(); // fold it again (the pointer is still on its header): every box folded, the preview left in its row
  await mouse.release();
  await sleep(250);
  p = await pt("Github Repo", COUNT);
  await mouse.move(p.x, p.y, 2);
  await mouse.press();
  await mouse.move(p.x + 8, p.y + 30, 4);
  await sleep(250);
  const carried = await evaluate(`(() => { const f = document.querySelector('.vll-drag-float'); return f ? f.querySelectorAll('webview, iframe').length : -1; })()`);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await mouse.release();
  await sleep(450);
  ok("H: a folded box with a live preview left in a row lifts a card without any webview / iframe", carried === 0, `card carries ${carried}`);

  if ((await evaluate("__MISSING.size")) > 0) out.push(`NOTE  missing icons: ${await evaluate("[...__MISSING].join(',')")}`);
  console.log(out.join("\n"));
}
