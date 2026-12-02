// Part 3 Task 3: the block wiring (wireAutoCollapse, as main.ts uses it): a write's re-render
// keeps the hovered chain open, box reorder and link drags in auto mode, switching live.
//   SHOT_DIR=<dir> node cdp-run.mjs "skin=default" --size 1300x1000 [--dpr …] --script auto-wiring.mjs
export default async function ({ evaluate, mouse, sleep, send }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const J = JSON.stringify;
  if (!(await evaluate("typeof vll.wireAutoCollapse === 'function'"))) {
    console.log("FAIL  wireAutoCollapse exists");
    return;
  }
  await evaluate(`(() => {
    window.__AUTO = true; __AUTO_STORE.clear(); __STATE.clear(); __LOG.length = 0; __render();
    window.__H = (i) => document.querySelectorAll('.vll-lib-body > .vll-lib-box')[i];
    window.__open = () => __handles.map((h, i) => (h.isCollapsed() ? -1 : i)).filter((i) => i >= 0);
    window.__pt = (el, fx = 0.5, fy = 0.5) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width * fx, y: r.top + r.height * fy }; };
    return true; })()`);
  await sleep(150);
  const head = (i) => evaluate(`__pt(__H(${i}).querySelector('.vll-head > .vll-count'))`);
  const away = { x: 1250, y: 30 };
  await mouse.move(away.x, away.y, 1);
  await sleep(200);

  // (a) a write while hovered: the re-render shows box 1 and its Mini-Group open in its first frame
  await mouse.move(...Object.values(await head(1)), 1);
  await sleep(350);
  await mouse.move(...Object.values(await evaluate("__pt(__H(1).querySelector('.vll-subgroup-head .vll-subgroup-count'))")), 2);
  await sleep(350);
  ok("(a) set-up: box 1 and its Mini-Group open, chain stored", J(await evaluate("__AUTO_STORE.get('lib')")) === J({ box: 1, miniGroup: "Tools" }), J(await evaluate("__AUTO_STORE.get('lib')")));
  const frame = await evaluate(`new Promise((res) => { __render(); requestAnimationFrame(() => {
    const b = __H(1).querySelector(':scope > .vll-block'), rows = b.querySelector('.vll-rows'), sg = __H(1).querySelector('.vll-subgroup');
    res({ open: !b.classList.contains('vll-collapsed'), folding: rows.classList.contains('vll-folding') || (sg && sg.querySelector('.vll-subgroup-body').classList.contains('vll-folding')), mg: !!sg && sg.classList.contains('vll-subgroup--open'), others: __open() });
  }); })`);
  ok("(a) after the re-render box 1 is open in the first frame, with no fold running", frame.open && !frame.folding && J(frame.others) === "[1]", J(frame));
  ok("(a) and its Mini-Group is open too", frame.mg, J(frame));
  await sleep(300);
  ok("(a) still open once things settle (the still pointer changes nothing)", J(await evaluate("__open()")) === "[1]", J(await evaluate("__open()")));

  // (b) box reorder in auto mode: press the open box 1's header, drag below box 2, release
  await mouse.move(...Object.values(await head(1)), 2);
  await sleep(300);
  const from = await head(1);
  await mouse.move(from.x, from.y, 1);
  await mouse.press();
  await mouse.move(from.x, from.y + 12, 3);
  await sleep(80);
  const lifted = await evaluate("({ float: !!document.querySelector('.vll-drag-float'), folded: __handles[1].isCollapsed() })");
  const below2 = await evaluate("(() => { const r = __H(2).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom + 4 }; })()");
  await mouse.move(below2.x, below2.y, 8);
  await sleep(150);
  await mouse.release();
  await sleep(450);
  ok("(b) the press on an open box's header lifts it, folded", lifted.float && lifted.folded, J(lifted));
  ok("(b) the drop reorders the boxes", (await evaluate("__LOG.join(' / ')")).includes("reorder-boxes 0,2,1,3"), await evaluate("__LOG.join(' / ')"));
  await evaluate("(__LOG.length = 0, __render(), true)");
  await mouse.move(away.x, away.y, 1);
  await sleep(300);

  // (c) a link drag in auto mode: crossing other headers opens nothing (no hold long enough)
  await mouse.move(...Object.values(await head(0)), 1);
  await sleep(350);
  const row = await evaluate("__pt(__H(0).querySelector('.vll-row-head .vll-row-host'))");
  await mouse.move(row.x, row.y, 1);
  await mouse.press();
  await mouse.move(row.x, row.y + 10, 3);
  await evaluate(`(window.__seen = new Set(), window.__w = true, (function f() { __seen.add(J = JSON.stringify(__open())); if (window.__w) requestAnimationFrame(f); })(), true)`.replace("J = ", ""));
  for (const i of [2, 3]) { await mouse.move(...Object.values(await head(i)), 6); await sleep(250); }
  await mouse.move(row.x, row.y + 2, 6);
  await mouse.release();
  await sleep(300);
  const seen = await evaluate("(window.__w = false, [...__seen])");
  ok("(c) during a link drag no box opens or folds", seen.every((s) => s === "[0]"), J(seen));
  await mouse.move(away.x, away.y, 1);
  await sleep(300);

  // (d) switching off returns boxes to their saved state and enables the controls; on folds all
  await evaluate("(__STATE.set('lib:0', false), window.__AUTO = false, __libWire.setAuto(false), true)");
  await sleep(250);
  const off = await evaluate("({ open: __handles.map((h) => !h.isCollapsed()), btn: [...__H(0).querySelectorAll('.vll-icon-btn--rows')].map((b) => [b.disabled, b.getAttribute('aria-label')]) })");
  ok("(d) off: box 0 (saved open) opens, the others stay folded", J(off.open) === J([true, false, false, false]), J(off.open));
  ok("(d) off: Expand all / Collapse all are back", off.btn.some(([d]) => !d) && off.btn.every(([, l]) => !l.includes("Auto collapse")), J(off.btn));
  await mouse.move(...Object.values(await head(2)), 1);
  await sleep(350);
  ok("(d) off: resting on a box no longer opens it", !(await evaluate("__open()")).includes(2), J(await evaluate("__open()")));
  await evaluate("(window.__AUTO = true, __libWire.setAuto(true), true)");
  await sleep(250);
  const on = await evaluate("({ open: __open(), btn: [...__H(0).querySelectorAll('.vll-icon-btn--rows')].every((b) => b.disabled) })");
  ok("(d) on again: everything folds and the controls are disabled", J(on.open) === "[]" && on.btn, J(on));
  ok("(d) switching never wrote the collapsed-state map from auto mode", (await evaluate("__STATE.get('lib:0')")) === false);

  await evaluate("(window.__AUTO = undefined, __render(), true)");
  console.log(out.join("\n"));
}
