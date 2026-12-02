// Part 3 final review fixes, in a fixture shaped like Obsidian's reading view: a library inside a
// `.markdown-preview-view` scroller, wired with wireAutoCollapse. I1 the post-write scroll guards,
// I2 reduced motion, I3 the bottom of the scroller, I4 two panes on one note, I6 a cancelled box drag.
//   SHOT_DIR=<dir> node cdp-run.mjs "skin=default" --size 1300x900 [--dpr …] --script auto-fixes.mjs
export default async function ({ evaluate, mouse, sleep, send }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const J = JSON.stringify;
  await evaluate(`(() => {
    document.querySelectorAll('.preview-panel').forEach((p) => (p.style.display = 'none'));
    window.__mkfx = (name, bottomPx, store) => {
      const wrap = document.body.createDiv({ cls: 'markdown-preview-view fx-' + name });
      wrap.style.cssText = 'height:640px;overflow:auto;width:1150px;margin:10px 20px;border:1px solid #888';
      wrap.createDiv().style.height = '900px';
      const root = wrap.createDiv({ cls: 'vll-root' });
      const body = root.createDiv({ cls: 'vll-block vll-lib' }).createDiv({ cls: 'vll-lib-body' });
      wrap.createDiv().style.height = bottomPx;
      const handles = [], hosts = [];
      BOXES.forEach((b, i) => {
        const config = vll.parseFence(JSON.stringify(b)).box;
        const host = body.createDiv({ cls: 'vll-lib-box' }); hosts.push(host);
        handles.push(vll.renderLibrary(host, config, { ...makeDeps(config, 'fx:' + i, true, undefined),
          getCollapsed: () => store.get('fx')?.box !== i,
          autoOpenMiniGroup: () => { const c = store.get('fx'); return c && c.box === i ? c.miniGroup : null; },
          autoCollapse: () => true }));
      });
      const wire = vll.wireAutoCollapse({ root, store, key: () => 'fx', on: true, boxes: () => handles.map((h, i) => ({ el: hosts[i], handle: h, saved: () => true })) });
      wrap.scrollTop = 900 - 40;
      return { wrap, root, handles, hosts, wire };
    };
    window.__clearfx = () => { (window.__fxs ?? []).forEach((f) => { f.wire.dispose(); f.wrap.remove(); }); window.__fxs = []; };
    window.__pt = (el, fx = 0.5, fy = 0.5) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width * fx, y: r.top + r.height * fy }; };
    window.__headOf = (f, i) => __pt(f.hosts[i].querySelector('.vll-head > .vll-count'));
    // the top of fixture box k, every frame where the screen is decided (after rAF, before paint)
    window.__watch = (f, k) => { window.__RO = []; window.__RO0 = f.hosts[k].getBoundingClientRect().top; window.__ro = new ResizeObserver(() => __RO.push(f.hosts[k].getBoundingClientRect().top)); f.hosts.forEach((h) => __ro.observe(h)); return true; };
    window.__unwatch = (f, k) => { __ro.disconnect(); const tops = [...__RO, f.hosts[k].getBoundingClientRect().top]; return { tops, drift: Math.max(0, ...tops.map((t) => Math.abs(t - __RO0))) }; };
    return true; })()`);
  const away = { x: 1260, y: 20 };
  // box 0 open above, the pointer at its bottom edge, then into the gap: box 1 must not move
  const foldAbove = async (f, before) => {
    await mouse.move(away.x, away.y, 1); await sleep(250);
    await mouse.move(...Object.values(await evaluate(`__headOf(${f}, 0)`)), 1); await sleep(350);
    const edge = await evaluate(`(() => { const r = ${f}.hosts[0].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom - 3 }; })()`);
    await mouse.move(edge.x, edge.y, 1); await sleep(200);
    if (before) await evaluate(before);
    await evaluate(`__watch(${f}, 1)`);
    const gap = await evaluate(`(() => { const a = ${f}.hosts[0].getBoundingClientRect(), b = ${f}.hosts[1].getBoundingClientRect(); return (a.bottom + b.top) / 2; })()`);
    await mouse.move(edge.x, gap, 1);
    await sleep(500);
    return evaluate(`({ ...__unwatch(${f}, 1), open: ${f}.handles.map((h) => !h.isCollapsed()) })`);
  };

  // I1: a write just happened (its two scroll guards armed): the fold above still keeps box 1 in place
  await evaluate("(__clearfx(), window.__A = __mkfx('a', '900px', new Map()), __fxs.push(__A), true)");
  await sleep(150);
  let r = await foldAbove("__A", "(vll.rememberBlock('fx.md', __A.root, '{}', () => {}), vll.keepScroll(__A.root)(), true)");
  ok("I1 right after a write, box 0 folds", !r.open[0], J(r.open));
  ok("I1 right after a write, the box under the pointer stays put (±1px)", r.drift <= 1, `drift ${r.drift.toFixed(1)}px ${J(r.tops.slice(0, 10).map(Math.round))}`);
  await sleep(1100); // let the guards expire

  // I2: reduced motion: the fold is instant, and so is the correction
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  r = await foldAbove("__A");
  ok("I2 reduced motion: box 0 folds", !r.open[0], J(r.open));
  ok("I2 reduced motion: the box under the pointer stays put (±1px)", r.drift <= 1, `drift ${r.drift.toFixed(1)}px ${J(r.tops.slice(0, 6).map(Math.round))}`);
  await send("Emulation.setEmulatedMedia", { features: [] });

  // I3: the scroller at its very bottom (the browser clamps scrollTop while box 0 shrinks)
  await evaluate("(__clearfx(), window.__B = __mkfx('b', '0px', new Map()), __fxs.push(__B), true)");
  await sleep(150);
  r = await foldAbove("__B", "(__B.wrap.scrollTop = __B.wrap.scrollHeight, true)");
  ok("I3 at the bottom of the scroller: box 0 folds", !r.open[0], J(r.open));
  ok("I3 at the bottom of the scroller: the box under the pointer stays put (±1px)", r.drift <= 1, `drift ${r.drift.toFixed(1)}px ${J(r.tops.slice(0, 10).map(Math.round))}`);

  // I4: the same note in two panes shares the store: the other pane must not wipe this one's chain
  await evaluate("(__clearfx(), window.__S = new Map(), window.__A = __mkfx('a', '900px', __S), window.__P2 = __mkfx('p2', '900px', __S), __fxs.push(__A, __P2), true)");
  await sleep(150);
  await mouse.move(away.x, away.y, 1); await sleep(200);
  await mouse.move(...Object.values(await evaluate("__headOf(__A, 1)")), 1); await sleep(350);
  // a write re-renders the other pane too, from the shared store: box 1 open there as well
  await evaluate("(__P2.wire.dispose(), __P2.wrap.remove(), window.__P2 = __mkfx('p2', '900px', __S), __fxs.push(__P2), true)");
  await sleep(100);
  ok("I4 set-up: the other pane re-rendered with box 1 open from the shared store", await evaluate("!__P2.handles[1].isCollapsed()"));
  const h1 = await evaluate("__headOf(__A, 1)");
  await mouse.move(h1.x + 20, h1.y, 2); await sleep(100); await mouse.move(h1.x + 40, h1.y, 2); await sleep(150);
  ok("I4 two panes: hovering in one keeps its chain in the shared store", J(await evaluate("__S.get('fx')")) === J({ box: 1, miniGroup: null }), J(await evaluate("__S.get('fx')")));

  // I6: a box drag cancelled with Esc folds the box; resting on it again reopens it
  await evaluate("(__clearfx(), window.__A = __mkfx('a', '900px', new Map()), __fxs.push(__A), true)");
  await sleep(150);
  // the fixture boxes have no crossBox, so no box drag: emulate the lift's fold the way render.ts does
  await mouse.move(away.x, away.y, 1); await sleep(200);
  const hb = await evaluate("__headOf(__A, 1)");
  await mouse.move(hb.x, hb.y, 1); await sleep(350);
  await evaluate("(document.body.classList.add('vll-grabbing'), __A.handles[1].setCollapsed(true, { persist: false }), document.body.classList.remove('vll-grabbing'), true)");
  await sleep(250);
  const shut = await evaluate("__A.handles[1].isCollapsed()");
  await mouse.move(hb.x + 15, hb.y, 2); await sleep(350);
  ok("I6 after a lift folded it outside the controller, resting on the box reopens it", shut && (await evaluate("!__A.handles[1].isCollapsed()")), `shut ${shut}, now open ${await evaluate("!__A.handles[1].isCollapsed()")}`);

  await evaluate("(__clearfx(), document.querySelectorAll('.preview-panel').forEach((p) => (p.style.display = '')), true)");
  console.log(out.join("\n"));
}
