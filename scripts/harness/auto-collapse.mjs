// Part 3 Task 2: the Auto collapse controller, with real mouse input, sampled every frame.
//   SHOT_DIR=<dir> node cdp-run.mjs "skin=default" --size 1300x1000 [--dpr …] --script auto-collapse.mjs
export default async function ({ evaluate, mouse, sleep, send }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const J = JSON.stringify;
  if (!(await evaluate("typeof vll.attachAutoCollapse === 'function'"))) {
    console.log("FAIL  attachAutoCollapse exists");
    return;
  }
  // Room to scroll above and below the library (scroll compensation needs it), then auto mode on.
  await evaluate(`(() => {
    window.__AUTO = true; __AUTO_STORE.clear(); __STATE.clear(); __render();
    for (const where of ['afterbegin', 'beforeend']) { const s = document.createElement('div'); s.className = 'spacer'; s.style.height = '1500px'; document.body.insertAdjacentElement(where, s); }
    window.scrollTo(0, 1500 - 60);
    window.__H = (i) => document.querySelectorAll('.vll-lib-body > .vll-lib-box')[i];
    window.__open = () => __handles.map((h, i) => (h.isCollapsed() ? -1 : i)).filter((i) => i >= 0);
    window.__pt = (el, fx = 0.5, fy = 0.5) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width * fx, y: r.top + r.height * fy }; };
    window.__gap = (i) => { const a = __H(i).getBoundingClientRect(), b = __H(i + 1).getBoundingClientRect(); return { x: a.left + a.width / 2, y: (a.bottom + b.top) / 2 }; };
    // per-frame sampler: which boxes are open (desired state) and anything the caller asks for
    window.__sampler = (ms, probe) => { window.__S = []; const t0 = performance.now(); window.__SD = new Promise((res) => { const f = () => { const t = performance.now() - t0; __S.push({ t, open: __open(), p: probe ? probe() : null }); if (t < ms) requestAnimationFrame(f); else res(__S); }; requestAnimationFrame(f); }); return true; };
    return true; })()`);
  await sleep(200);
  const head = (i) => evaluate(`__pt(__H(${i}).querySelector('.vll-head > .vll-count'))`);
  const away = { x: 1250, y: 40 }; // outside every block
  await mouse.move(away.x, away.y, 1);
  await sleep(250);
  ok("all boxes start folded", J(await evaluate("__open()")) === "[]", J(await evaluate("__open()")));

  // (a) rest on box 1's header: still folded at 60 ms, open by 250 ms
  await evaluate("__sampler(400)");
  await mouse.move(...Object.values(await head(1)), 1);
  let S = await evaluate("__SD");
  const firstOpen = S.find((s) => s.open.includes(1));
  ok("(a) folded 60 ms into the rest", S.filter((s) => s.t < 60).every((s) => !s.open.includes(1)), J(firstOpen));
  ok("(a) open by 250 ms", !!firstOpen && firstOpen.t <= 250, J(firstOpen));

  // (b) a quick sweep across the other headers opens none of them
  await mouse.move(away.x, away.y, 1);
  await sleep(300);
  await evaluate("__sampler(500)");
  for (const i of [0, 1, 2, 3]) { const p = await head(i); await mouse.move(p.x, p.y, 1); await sleep(15); }
  await mouse.move(away.x, away.y, 1);
  S = await evaluate("__SD");
  ok("(b) a quick sweep opens nothing", S.every((s) => s.open.length === 0), J(S.find((s) => s.open.length)));

  // (c) in box 1 but off its Mini-Group: the Mini-Group stays folded; on it: it opens; off: folds
  const mgOpen = () => evaluate("__H(1).querySelector('.vll-subgroup').classList.contains('vll-subgroup--open') && !__H(1).querySelector('.vll-subgroup-body').classList.contains('vll-folding')");
  const mgWant = () => evaluate("(() => { const s = __H(1).querySelector('.vll-subgroup'), b = s.querySelector('.vll-subgroup-body'); return s.classList.contains('vll-subgroup--open') && !(b.classList.contains('vll-folding') && b.getBoundingClientRect().height < b.scrollHeight - 1 && b.style.height === '0px'); })()");
  await mouse.move(...Object.values(await head(1)), 1);
  await sleep(350);
  const row = () => evaluate("__pt(__H(1).querySelector(':scope .vll-rows > .vll-ungrouped .vll-row-head, :scope .vll-rows .vll-row-head'))");
  await mouse.move(...Object.values(await row()), 2);
  await sleep(300);
  ok("(c) resting in the box off the Mini-Group leaves it folded", !(await mgWant()));
  await mouse.move(...Object.values(await evaluate("__pt(__H(1).querySelector('.vll-subgroup-head .vll-subgroup-count'))")), 2);
  await sleep(350);
  ok("(c) resting on the Mini-Group opens it", await mgOpen());
  await mouse.move(...Object.values(await row()), 1);
  await sleep(40);
  ok("(c) leaving it for the box's own rows starts its fold at once", !(await mgWant()));
  await sleep(300);

  // (d) the gap folds box 1; out of the library everything is folded
  await mouse.move(...Object.values(await evaluate("__gap(1)")), 2);
  await sleep(40);
  ok("(d) the gap between boxes folds the box at once", !(await evaluate("__open()")).includes(1), J(await evaluate("__open()")));
  await mouse.move(...Object.values(await head(2)), 1);
  await sleep(300);
  await mouse.move(away.x, away.y, 2);
  await sleep(300);
  ok("(d) out of the library: all folded", J(await evaluate("__open()")) === "[]", J(await evaluate("__open()")));

  // (e) a walk over every box: never two open at once (desired state, every frame)
  await evaluate("__sampler(2200)");
  for (const i of [0, 1, 2, 3, 2, 1]) { await mouse.move(...Object.values(await head(i)), 3); await sleep(220); }
  S = await evaluate("__SD");
  ok("(e) never two boxes open at once", S.every((s) => s.open.length <= 1), J(S.find((s) => s.open.length > 1)));
  await mouse.move(away.x, away.y, 1);
  await sleep(300);

  // (f) box 0 open above; move from its bottom edge into the gap: what is under the pointer stays put.
  // (e)'s compensations scrolled the page; bring the library back so the gap is on screen.
  await evaluate("(window.scrollTo(0, 1500 - 60), true)");
  await sleep(100);
  await mouse.move(...Object.values(await head(0)), 1);
  await sleep(350);
  const edge = await evaluate("(() => { const r = __H(0).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom - 3 }; })()");
  await mouse.move(edge.x, edge.y, 1);
  await sleep(150);
  // Sampled where the screen is decided: a ResizeObserver on the folding rows runs after every
  // requestAnimationFrame callback of the frame (the controller compensates in one) and before
  // paint. A plain rAF sampler can run before the controller's callback and see the frame
  // before its correction.
  await evaluate(`(() => { window.__RO = []; window.__ro = new ResizeObserver(() => __RO.push(__H(1).getBoundingClientRect().top)); __ro.observe(__H(0).querySelector('.vll-rows')); window.__RO0 = __H(1).getBoundingClientRect().top; return true; })()`);
  const g = await evaluate("__gap(0)");
  await mouse.move(edge.x, g.y, 1);
  await sleep(450);
  const ro = await evaluate(`(__ro.disconnect(), { t0: __RO0, tops: __RO, open: __open(), at: (() => { const e = document.elementFromPoint(${edge.x}, ${g.y}); if (!e) return '(off screen)'; return e.className + (__H(0).contains(e) ? ' (box 0)' : '') + (__H(1).contains(e) ? ' (box 1)' : ''); })(), g: ${J(g)}, edge: ${J(edge)}, scroll: window.scrollY })`);
  const drift = Math.max(0, ...ro.tops.map((t) => Math.abs(t - ro.t0)));
  ok("(f) box 0 folded", !ro.open.includes(0), `${J(ro.open)} pointer over ${ro.at}, gap ${J(ro.g)}, edge ${J(ro.edge)}, scrollY ${ro.scroll}`);
  ok("(f) the box under the pointer keeps its place while the one above folds (±1px, every frame)", ro.tops.length >= 5 && drift <= 1, `${ro.tops.length} frames, drift ${drift.toFixed(2)}px, tops ${J(ro.tops.slice(0, 12).map((t) => Math.round(t)))}`);
  await mouse.move(away.x, away.y, 1);
  await sleep(300);

  // (g) a wheel scroll under a still pointer opens nothing
  await mouse.move(...Object.values(await head(0)), 1);
  await sleep(350);
  const before = J(await evaluate("__open()"));
  await evaluate("__sampler(500)");
  await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: (await head(0)).x, y: (await head(0)).y, deltaX: 0, deltaY: 90 });
  S = await evaluate("__SD");
  ok("(g) scrolling with a still pointer changes nothing", S.every((s) => J(s.open) === before), `${before} -> ${J(S.at(-1).open)}`);
  await mouse.move(away.x, away.y, 1);
  await sleep(300);
  await evaluate("window.scrollTo(0, 1500 - 60)");
  await sleep(100);

  // (h) a rename field open in box 2 holds it open while the pointer leaves
  await mouse.move(...Object.values(await head(2)), 1);
  await sleep(350);
  const title = await evaluate("__pt(__H(2).querySelector('.vll-title'))");
  await mouse.move(title.x, title.y, 1); await mouse.press(); await mouse.release();
  await sleep(100);
  ok("(h) the rename field is open", await evaluate("!!__H(2).querySelector('.vll-title-input') && document.activeElement === __H(2).querySelector('.vll-title-input')"));
  await mouse.move(away.x, away.y, 2);
  await sleep(300);
  ok("(h) leaving while renaming keeps the box open", (await evaluate("__open()")).includes(2), J(await evaluate("__open()")));
  await evaluate("(document.activeElement.blur(), true)");
  await sleep(250);
  ok("(h) after the field closes, nothing changes until the pointer moves", (await evaluate("__open()")).includes(2));
  await mouse.move(away.x - 30, away.y + 10, 1);
  await sleep(300);
  ok("(h) the next real move folds it", J(await evaluate("__open()")) === "[]", J(await evaluate("__open()")));

  // (i) a modal open: hovering opens nothing; closed and moved: it opens
  await evaluate("(() => { const m = document.createElement('div'); m.className = 'modal-container'; m.id = 'fake-modal'; document.body.appendChild(m); return true; })()");
  await mouse.move(...Object.values(await head(3)), 1);
  await sleep(350);
  ok("(i) with a modal open, resting on a box opens nothing", J(await evaluate("__open()")) === "[]");
  await evaluate("(document.getElementById('fake-modal').remove(), true)");
  await sleep(250);
  ok("(i) closing the modal changes nothing by itself", J(await evaluate("__open()")) === "[]");
  const h3 = await head(3);
  await mouse.move(h3.x + 12, h3.y, 1);
  await sleep(300);
  ok("(i) the next real move opens the box", (await evaluate("__open()")).includes(3), J(await evaluate("__open()")));
  await mouse.move(away.x, away.y, 1);
  await sleep(300);

  // (j) keyboard: focus moves into box 2's chevron: it opens
  await evaluate("(__H(2).querySelector('.vll-head-chev').focus(), true)");
  await sleep(100);
  ok("(j) focus moving into a box opens it", (await evaluate("__open()")).includes(2), J(await evaluate("__open()")));
  await evaluate("(document.activeElement.blur(), true)");
  await sleep(250);
  ok("(j) focus leaving folds it", J(await evaluate("__open()")) === "[]", J(await evaluate("__open()")));

  // (k) an open link row closes when its box folds
  await mouse.move(...Object.values(await head(0)), 1);
  await sleep(350);
  const r0 = await evaluate("__pt(__H(0).querySelector('.vll-row-head .vll-row-host'))");
  await mouse.move(r0.x, r0.y, 1); await mouse.press(); await mouse.release();
  await sleep(150);
  const rowOpened = await evaluate("!!__H(0).querySelector('.vll-row.vll-open')");
  await mouse.move(away.x, away.y, 1);
  await sleep(350);
  ok("(k) the row a click opened is closed once its box folds", rowOpened && !(await evaluate("!!__H(0).querySelector('.vll-row.vll-open')")), `opened ${rowOpened}`);

  // (m) the standalone box: opens on rest, folds on leave
  const sh = await evaluate("__pt(document.querySelector('.standalone > .vll-block > .vll-head .vll-count'))");
  await mouse.move(sh.x, sh.y, 2);
  await sleep(350);
  ok("(m) a standalone box opens on rest", await evaluate("!__sHandle.isCollapsed()"));
  await mouse.move(away.x, away.y, 2);
  await sleep(300);
  ok("(m) and folds when the pointer leaves", await evaluate("__sHandle.isCollapsed()"));

  // (n) Part 4: a block inside a modal (the Settings window holds the previews) is not frozen by
  // that modal; another modal on top still freezes it (rule 12)
  await mouse.move(away.x, away.y, 1); await sleep(300);
  // moved to the end of <body>, the library sits below the window: bring it back into view first
  await evaluate("(() => { const m = document.body.createDiv({ cls: 'modal-container', attr: { id: 'own-modal', style: 'position:static' } }); m.appendChild(__H(0).closest('.preview-panel')); __H(0).scrollIntoView({ block: 'start' }); return true; })()");
  await sleep(100);
  const h1n = await head(1);
  await mouse.move(h1n.x, h1n.y, 1); await sleep(350);
  const inOwn = await evaluate("__open()");
  const dbg = await evaluate(`({ vh: innerHeight, sy: scrollY, hit: document.elementFromPoint(${h1n.x}, ${h1n.y})?.className, modals: document.querySelectorAll('body > .modal-container').length, auto: window.__AUTO })`);
  ok("(n) inside its own modal: resting on a box opens it", J(inOwn) === "[1]", `${J(inOwn)} at ${J(h1n)} ${J(dbg)}`);
  await evaluate("(document.body.createDiv({ cls: 'modal-container', attr: { id: 'other-modal', style: 'position:static' } }), true)");
  await mouse.move(...Object.values(await head(2)), 1); await sleep(350);
  const other = await evaluate("__open()");
  ok("(n) another modal on top: everything holds still", J(other) === "[1]", J(other));
  await evaluate("(document.getElementById('other-modal').remove(), document.getElementById('own-modal').remove(), true)");

  await evaluate("(window.__AUTO = undefined, document.querySelectorAll('.spacer').forEach((s) => s.remove()), window.scrollTo(0, 0), __render(), true)");
  console.log(out.join("\n"));
}
