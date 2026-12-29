// A fold the user clicks (box, Mini-Group, status section, Expand / Collapse all) is animated: it moves
// over frames, ends without a snap, can be turned round halfway, and only what is on screen moves.
//   node cdp-run.mjs "skin=default" --size 1300x1000 [--dpr …] --script click-fold.mjs
export default async function ({ evaluate, mouse, send, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const J = JSON.stringify;
  const link = (n, extra = {}) => ({ url: `https://example.com/${n}`, label: `Link ${n}`, ...extra });
  const many = (n, from = 0) => Array.from({ length: n }, (_, i) => link(from + i));
  const show = async (boxes) => {
    await evaluate(`(window.__AUTO = undefined, window.__BOXES = ${J(boxes)}, __STATE.clear(), window.__SECTIONS = new Map(), __render(), scrollTo(0, 0), true)`);
    await sleep(200);
  };
  const block = (i) => `document.querySelectorAll('.vll-lib-body > .vll-lib-box > .vll-block')[${i}]`;
  const at = (el) => evaluate(`(() => { const r = ${el}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const click = async (el) => { const p = await at(el); await mouse.move(p.x, p.y, 2); await mouse.press(); await mouse.release(); };
  // The height of `el` each frame, for 450 ms from the click that starts the fold.
  const record = async (el, target) => {
    await evaluate(`(window.__REC = new Promise((res) => {
      const el = ${el}; const hs = []; let t0 = null;
      document.addEventListener('click', () => { t0 = performance.now(); }, { once: true, capture: true });
      const f = () => { hs.push(+el.getBoundingClientRect().height.toFixed(1)); if (t0 === null || performance.now() - t0 < 450) requestAnimationFrame(f); else res(hs); };
      requestAnimationFrame(f); }), true)`);
    await click(target);
    return evaluate("window.__REC");
  };
  const steps = (hs) => hs.slice(1).map((h, i) => h - hs[i]).filter((d) => Math.abs(d) > 0.05);
  // Eased: at least 4 moving frames, one direction only, and the last step is a settle, not a snap.
  const eased = (hs, dir) => {
    const d = steps(hs);
    return d.length >= 4 && d.every((x) => x * dir > 0) && Math.abs(d.at(-1)) <= 3;
  };
  const clean = (sel) => evaluate(`[...document.querySelectorAll(${J(sel)})].every((e) => e.style.height === '' && !e.classList.contains('vll-folding'))`);

  const mixed = { title: "A", links: [...many(4), ...many(3, 10).map((l) => ({ ...l, subgroup: "Tools" }))], subgroups: ["Tools"] };
  await show([mixed, { title: "B", links: many(3, 20) }]);

  const chev = `${block(0)}.querySelector('.vll-head-chev')`;
  const sec = `${block(0)}.querySelector('.vll-subgroup')`;
  const count = `${sec}.querySelector('.vll-subgroup-count')`;
  let hs = await record(block(0), chev);
  ok("box: a click opens it over frames, no snap", eased(hs, 1), J(steps(hs)));
  ok("box: open is saved", (await evaluate("__STATE.get('lib:0')")) === false);
  hs = await record(sec, count);
  ok("Mini-Group: a click folds it over frames, no snap", eased(hs, -1), J(steps(hs)));
  ok("Mini-Group: folded, body hidden", await evaluate(`!${sec}.classList.contains('vll-subgroup--open') && ${sec}.querySelector('.vll-subgroup-body').getClientRects().length === 0`));
  hs = await record(sec, count);
  ok("Mini-Group: a click opens it over frames, no snap", eased(hs, 1), J(steps(hs)));
  hs = await record(block(0), chev);
  ok("box: a click folds it over frames, no snap", eased(hs, -1), J(steps(hs)));
  ok("box: folded, rows hidden, nothing left behind", (await clean(".vll-rows, .vll-subgroup-body")) && (await evaluate(`${block(0)}.classList.contains('vll-collapsed') && ${block(0)}.querySelector('.vll-rows').getClientRects().length === 0`)));

  // turned round halfway: ends where the last click says
  await click(chev); await sleep(70); await click(chev); await sleep(70); await click(chev); await sleep(400);
  ok("box: three quick clicks end open at full height", (await clean(".vll-rows")) && (await evaluate(`!${block(0)}.classList.contains('vll-collapsed') && ${block(0)}.querySelector('.vll-rows').getBoundingClientRect().height > 200`)));
  await click(count); await sleep(70); await click(count); await sleep(400);
  ok("Mini-Group: two quick clicks end open", (await clean(".vll-subgroup-body")) && (await evaluate(`${sec}.classList.contains('vll-subgroup--open') && ${sec}.querySelector('.vll-subgroup-body').getBoundingClientRect().height > 80`)));

  // the box's own Collapse all / Expand all Mini-Groups
  const btn = (l) => `[...${block(0)}.querySelectorAll('.vll-icon-btn--rows')].find((b) => b.getAttribute('aria-label').startsWith(${J(l)}))`;
  hs = await record(sec, btn("Collapse all"));
  ok("Collapse all folds the Mini-Group over frames", eased(hs, -1), J(steps(hs)));
  hs = await record(sec, btn("Expand all"));
  ok("Expand all opens the Mini-Group over frames", eased(hs, 1), J(steps(hs)));

  // a status section folds the same way, and its fold is kept
  await show([{ ...mixed, groupBy: "status" }]);
  await click(chev); await sleep(400);
  hs = await record(sec, `${sec}.querySelector('.vll-section-count')`);
  ok("status section: a click folds it over frames, no snap", eased(hs, -1), J(steps(hs)));
  ok("status section: the fold is kept", await evaluate("[...window.__SECTIONS.values()].includes(false)"));

  // an empty Mini-Group's card keeps its place: 8px under the header, 4px above the group's padding
  await show([{ title: "Empty", links: [], subgroups: ["None"] }]);
  await click(chev); await sleep(400);
  const gaps = await evaluate(`(() => { const r = (s) => ${sec}.querySelector(s).getBoundingClientRect(); const c = r('.vll-subgroup-empty'); return [c.top - r('.vll-subgroup-head').bottom, r('.vll-subgroup-body').bottom - c.bottom].map((n) => +n.toFixed(1)); })()`);
  ok("empty Mini-Group: 8px above its card, 4px below", Math.abs(gaps[0] - 8) < 0.6 && Math.abs(gaps[1] - 4) < 0.6, J(gaps));
  hs = await record(sec, count);
  ok("empty Mini-Group: a click folds it over frames, no snap", eased(hs, -1), J(steps(hs)));

  // What comes first in a box stays where it is on every frame of the box's own fold (it jumped 6px as the
  // fold ended, 2026-12-22), and rests as far under the header's line as it always did.
  const inGroups = [...many(2, 10).map((l) => ({ ...l, subgroup: "T" })), ...many(2, 20).map((l) => ({ ...l, subgroup: "U" }))];
  const firsts = [
    ["links first", { title: "F", subgroups: ["T"], links: [...many(3), ...inGroups.slice(0, 2)] }, ".vll-row", 6],
    ["Mini-Groups only", { title: "F", subgroups: ["T", "U"], links: inGroups }, ".vll-subgroup", 14],
    ["status sections", { title: "F", groupBy: "status", links: many(4) }, ".vll-subgroup", 14],
    ["empty box", { title: "F", links: [] }, ".vll-empty", 8]
  ];
  for (const [name, box, sel, rest] of firsts) {
    await show([box, { title: "Next", links: many(2, 30) }]);
    for (const dir of [1, -1]) {
      await evaluate(`(window.__REC = new Promise((res) => {
        const b = ${block(0)}, w = b.querySelector('.vll-rows'), h = b.querySelector('.vll-head'); const o = []; let t0 = null;
        document.addEventListener('click', () => { t0 = performance.now(); }, { once: true, capture: true });
        const f = () => { const e = b.querySelector(${J(sel)}); if (t0 !== null) o.push([+b.getBoundingClientRect().height.toFixed(1), e && e.getClientRects().length ? +(e.getBoundingClientRect().top - w.getBoundingClientRect().top).toFixed(1) : null, e ? +(e.getBoundingClientRect().top - h.getBoundingClientRect().bottom).toFixed(1) : null]);
          if (t0 === null || performance.now() - t0 < 450) requestAnimationFrame(f); else res(o); };
        requestAnimationFrame(f); }), true)`);
      await click(chev);
      const o = await evaluate("window.__REC");
      const inRows = o.map((r) => r[1]).filter((n) => n !== null);
      const what = `${name}: ${dir > 0 ? "opening" : "folding"} the box`;
      ok(`${what}, the first item never shifts`, inRows.length >= 4 && Math.max(...inRows) - Math.min(...inRows) < 0.6, J(inRows));
      ok(`${what} is eased, no snap`, eased(o.map((r) => r[0]), dir), J(steps(o.map((r) => r[0]))));
      if (dir > 0) ok(`${name}: rests ${rest}px under the header`, Math.abs(o.at(-1)[2] - rest) < 0.6, J(o.at(-1)));
    }
  }

  // a tall box: the motion stops at the window's bottom, then it is its full height
  await show([{ title: "Tall", links: many(120) }]);
  hs = await record(`${block(0)}.querySelector('.vll-rows')`, chev);
  const moving = hs.filter((h) => h > 0 && h <= 1000);
  ok("tall box: what is on screen moves over frames, then full height", moving.length >= 4 && hs.at(-1) > 3000, J(hs.slice(0, 30)));

  // a library the size of the real one: Expand / Collapse all stay quick and land right
  await show(Array.from({ length: 17 }, (_, i) => ({ title: `Box ${i}`, links: many(16, i * 100) })));
  const master = (name) => `document.querySelector('.vll-lib-actions [aria-label="${name}"]')`;
  for (const [name, open] of [["Expand all boxes", true], ["Collapse all boxes", false]]) {
    const ms = await evaluate(`(() => { const t = performance.now(); ${master(name)}.click(); document.body.offsetHeight; return performance.now() - t; })()`);
    console.log(`INFO  ${name}: ${ms.toFixed(0)} ms of work, 17 boxes / 272 links`);
    await sleep(400);
    ok(`${name}: every box lands`, (await clean(".vll-rows")) && (await evaluate(`[...document.querySelectorAll('.vll-lib-box > .vll-block')].every((b) => b.classList.contains('vll-collapsed') === ${!open})`)));
  }

  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await show([mixed]);
  hs = await record(`${block(0)}.querySelector('.vll-rows')`, chev);
  ok("reduced motion: opens at once", steps(hs).length === 1, J(steps(hs)));
  await send("Emulation.setEmulatedMedia", { features: [] });
  await evaluate("(window.__BOXES = undefined, true)");
  console.log(out.join("\n"));
}
