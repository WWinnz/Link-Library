// Library search (spec 2026-12-23): what is shown and marked, that every action still hits the link it is
// on, what is off meanwhile, that the folds come back, and that a search lives through a re-render.
//   SHOT_DIR=<dir> node cdp-run.mjs "skin=default" --size 1300x1400 [--dpr …] --script search.mjs
export default async function ({ evaluate, mouse, send, sleep, shot: save }) {
  const mode = await evaluate("document.body.classList.contains('theme-light') ? 'light' : 'dark'");
  const shot = (name) => (process.env.SHOT_DIR ? save(`${process.env.SHOT_DIR}/${name}-${mode}.png`) : null);
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const J = JSON.stringify;
  const eq = (name, got, want) => ok(name, J(got) === J(want), `${J(got)} instead of ${J(want)}`);

  const BOXES = [
    { title: "Design Resource", links: [
      { url: "https://www.figma.com/community" },
      { url: "https://example.com/abc", label: "Icons <b>bold</b>", note: "free set", tag: "Assets" },
      { url: "https://dribbble.com/" }
    ] },
    { title: "Github Repo", subgroups: ["Agent Skills", "Tools"], links: [
      { url: "https://github.com/a/loose" },
      { url: "https://github.com/a/other", subgroup: "Agent Skills" },
      { url: "https://github.com/a/figma-mcp", subgroup: "Agent Skills", status: "done" },
      { url: "https://github.com/a/figma-tool", subgroup: "Tools" }
    ] },
    { title: "Sorted", groupBy: "status", subgroups: ["Agent Skills"], links: [
      { url: "https://a.dev/1", status: "done", subgroup: "Agent Skills" },
      { url: "https://a.dev/2" }
    ] },
    { title: "Empty", links: [] }
  ];
  const show = async (extra = "") => {
    await evaluate(`(window.__AUTO = undefined, __AUTO_STORE.clear(), __STATE.clear(), window.__SECTIONS = new Map(), (window.__SEARCHES ??= new Map()).clear(),
      window.__TITLES = { "https://dribbble.com/": "Top Designers" }, window.__BOXES = ${J(BOXES)}, ${extra ? `${extra},` : ""} __render(), scrollTo(0, 0), true)`);
    await sleep(120);
  };
  const at = (js) => evaluate(`(() => { const r = (${js}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const click = async (js) => { const p = await at(js); await mouse.move(p.x, p.y, 2); await mouse.press(); await mouse.release(); await sleep(60); };
  const key = async (k) => { for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: { Escape: 27, Enter: 13, Backspace: 8 }[k] }); await sleep(40); };
  // (it waits for the pause, 120 ms, and the move, 460 ms)
  const type = async (t, wait = 660) => { await evaluate("(__q('.vll-search-input').select(), true)"); await send("Input.insertText", { text: t }); await sleep(wait); };
  const box = (i) => `document.querySelectorAll('.vll-lib-body > .vll-lib-box')[${i}]`;
  const btn = "document.querySelector('.vll-search-btn')"; // the magnifier, and the × once the field is open
  // per box: the original indices of the rows really on screen
  const shown = () => evaluate("[...document.querySelectorAll('.vll-lib-body > .vll-lib-box')].map((b) => [...b.querySelectorAll('.vll-row')].filter((r) => r.getClientRects().length).map((r) => +r.dataset.index))");
  const folds = () => evaluate("[...document.querySelectorAll('.vll-lib-body > .vll-lib-box')].map((b) => [b.querySelector('.vll-block').classList.contains('vll-collapsed'), [...b.querySelectorAll('.vll-subgroup')].filter((s) => !s.classList.contains('vll-subgroup--open')).map((s) => s.dataset.subgroup ?? s.dataset.status)])");
  const text = (sel) => evaluate(`document.querySelector(${J(sel)})?.textContent ?? null`);

  // --- open, type, count
  await show("(__STATE.set('lib:1', false), __STATE.set('lib:2', false))");
  await click(`${box(1)}.querySelectorAll('.vll-subgroup-count')[1]`); // fold "Tools"
  await sleep(300); // (the box below moves up meanwhile)
  await click(`${box(2)}.querySelector('.vll-status-section[data-status="done"] .vll-section-count')`);
  await sleep(300);
  const before = await folds();
  ok("set-up: box 1 open with Tools folded, box 2 open with Done folded", !before[1][0] && J(before[1][1]) === '["Tools"]' && before[2][1].includes("done"), J(before));
  const saves = await evaluate("[window.__SETS, [...__STATE], [...__SECTIONS]]");
  await click(btn);
  ok("the magnifier opens the field with the focus in it", await evaluate("document.activeElement?.classList.contains('vll-search-input')"));
  eq("nothing typed: nothing changes", await folds(), before);
  await type("figma");
  eq("only the matches are on screen, in folded boxes and Mini-Groups too", await shown(), [[0], [2, 3], [], []]);
  eq("the count", await text(".vll-search-count"), "3 results");
  eq("a box's and a Mini-Group's count say shown / all", await evaluate(`[${box(0)}.querySelector('.vll-count').textContent, ${box(1)}.querySelector('.vll-count').textContent, ${box(1)}.querySelector('.vll-subgroup-count').textContent].map((t) => t.trim())`), ["1 / 3", "2 / 4", "1 / 2"]);
  ok("a box with no match is gone", await evaluate(`${box(2)}.getClientRects().length === 0 && ${box(3)}.getClientRects().length === 0`));
  eq("the match is marked in the name", await evaluate(`[...${box(1)}.querySelectorAll('.vll-row:not(.vll-search-out) .vll-row-title mark')].map((m) => m.textContent)`), ["figma", "figma"]);
  ok("no CREATE bars", await evaluate("[...document.querySelectorAll('.preview-panel:first-of-type .vll-add-subgroup, .preview-panel:first-of-type .vll-add-box')].every((e) => !e.getClientRects().length)"));
  await shot?.("search-figma");

  // --- actions hit the link they are on
  await evaluate("(__LOG.length = 0, true)");
  const row = (b, i) => `${box(b)}.querySelector('.vll-row[data-index="${i}"]')`;
  await click(`${row(1, 3)}.querySelector('.vll-status')`);
  await click(`${row(1, 3)}.querySelector('.vll-trail [aria-label="Delete link"]')`);
  eq("a status click and a delete name the link's own index", await evaluate("[...__LOG]"), ["status lib:1 3", "bulk-delete lib:1 3"]);
  const copied = async (js) => { await evaluate("(window.__CLIP = null, Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__CLIP = t; } } }), true)"); await click(js); return evaluate("window.__CLIP"); };
  eq("a Mini-Group's copy takes the shown links only", await copied(`${box(1)}.querySelector('.vll-subgroup [aria-label="Copy the links"]')`), "https://github.com/a/figma-mcp");
  eq("a box's copy takes the shown links only", await copied(`${box(0)}.querySelector('.vll-head [aria-label="Copy the links"]')`), "https://www.figma.com/community");
  ok("Remove box and Delete Mini-Group are off", await evaluate(`${box(1)}.querySelector('.vll-head .vll-icon-btn--danger').disabled && [...${box(1)}.querySelectorAll('.vll-subgroup-head .vll-icon-btn--danger')].every((b) => b.disabled)`));
  ok("a link's own delete is not", await evaluate(`!${row(1, 3)}.querySelector('.vll-icon-btn--danger').disabled`));

  // --- no drags: a row, a Mini-Group header, a folded box's header
  const drag = async (js) => { const p = await at(js); await mouse.move(p.x, p.y, 1); await mouse.press(); await mouse.move(p.x, p.y + 60, 6); await sleep(60); const up = await evaluate("!!document.querySelector('.vll-drag-float')"); await mouse.release(); await sleep(250); return up; };
  ok("a row does not lift", !(await drag(`${row(1, 3)}.querySelector('.vll-row-host')`)));
  ok("a Mini-Group does not lift", !(await drag(`${box(1)}.querySelector('.vll-subgroup-count')`)));
  await type("figma");
  await click(`${box(0)}.querySelector('.vll-head-chev')`);
  await click(`${box(1)}.querySelector('.vll-head-chev')`);
  await sleep(350);
  ok("a box folds by hand meanwhile", (await folds())[0][0]);
  ok("a folded box does not lift", !(await drag(`${box(0)}.querySelector('.vll-count')`)));
  eq("no fold made while searching is saved", await evaluate("[window.__SETS, [...__STATE], [...__SECTIONS]]"), saves);

  // --- names of boxes and Mini-Groups; reasons; plain text
  await type("design");
  eq("a box name brings its links", await shown(), [[0, 1, 2], [], [], []]);
  eq("and is marked itself", await evaluate(`${box(0)}.querySelector('.vll-title mark')?.textContent`), "Design");
  await type("agent");
  eq("a Mini-Group name brings its links", await shown(), [[], [1, 2], [0], []]);
  eq("sorted by status, the row says which Mini-Group", await evaluate(`${row(2, 0)}.querySelector('.vll-search-why')?.textContent`), "Mini-Group: Agent Skills");
  await type("designers");
  eq("a page title: found, shown and marked", await evaluate(`[${row(0, 2)}.querySelector('.vll-search-why')?.textContent, ${row(0, 2)}.querySelector('.vll-search-why mark')?.textContent]`), ["Page title: Top Designers", "Designers"]);
  await shot?.("search-title");
  await type("<b>");
  eq("markup in a query or a name stays text", await evaluate(`[${row(0, 1)}.querySelector('.vll-row-title').textContent, ${box(0)}.querySelectorAll('.vll-row-title b').length, ${row(0, 1)}.querySelector('.vll-row-title mark').textContent]`), ["Icons <b>bold</b>", 0, "<b>"]);
  await type("zzz");
  eq("nothing found says so", [await text(".vll-search-none"), await text(".vll-search-count")], ['No links match "zzz"', "0 results"]);

  eq("in a dashed, centred box as wide as the Link Boxes", await evaluate("(() => { const e = __q('.vll-search-none'), c = getComputedStyle(e), r = e.getBoundingClientRect(), b = __q('.vll-lib-body').getBoundingClientRect(); return [c.display, c.borderTopStyle, c.textAlign, r.width === b.width, Math.round(r.top - __q('.vll-lib-head').getBoundingClientRect().bottom)]; })()"), ["flex", "dashed", "center", true, 14]);
  await shot?.("search-none");

  // --- a picked link never stays picked out of sight
  await type("figma");
  const r3 = await at(`${row(1, 3)}.querySelector('.vll-row-host')`);
  for (const t of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type: t, x: r3.x, y: r3.y, button: "left", clickCount: 1, modifiers: 4 });
  const picked = await evaluate("document.querySelectorAll('.vll-row--selected').length");
  await type("community");
  eq("a picked link is dropped when the search changes", [picked, await evaluate("document.querySelectorAll('.vll-row--selected').length")], [1, 0]);
  await evaluate("(__q('.vll-search-input').focus(), true)");

  // --- the glow comes once, after the pause, on shown rows only
  await type("figma", 250);
  const early = await evaluate("document.querySelectorAll('.vll-row--glow').length");
  await sleep(550);
  const late = await evaluate("[document.querySelectorAll('.vll-row--glow').length, document.querySelectorAll('.vll-search-out.vll-row--glow').length]");
  eq("the glow waits for the pause and is on the results", [early, ...late], [0, 3, 0]);
  await sleep(1500);
  eq("and goes", await evaluate("document.querySelectorAll('.vll-row--glow').length"), 0);

  // --- a re-render (what a write does) keeps it: filtered in the same task, focus and letters too
  await evaluate("(__q('.vll-search-input').setSelectionRange(2, 2), true)");
  await send("Input.insertText", { text: "g" }); // "figgma", not yet applied
  const first = await evaluate("(__render(), [__q('.vll-search-input').value, __q('.vll-search-count').textContent])");
  eq("letters typed just before a re-render are kept", first, ["figgma", "0 results"]);
  await sleep(100);
  eq("the field has its focus and caret back", await evaluate("[document.activeElement?.className, __q('.vll-search-input').selectionStart]"), ["vll-search-input", 3]);
  await type("figma");
  eq("a re-render mid-search is filtered at once", await evaluate("(__render(), [...document.querySelectorAll('.vll-lib-body > .vll-lib-box')].map((b) => [...b.querySelectorAll('.vll-row')].filter((r) => r.getClientRects().length).map((r) => +r.dataset.index)))"), [[0], [2, 3], [], []]);
  await sleep(100);

  // --- the end: Esc clears, folds are back, Esc again closes
  await key("Escape");
  await sleep(550);
  eq("Esc clears: every fold as before the search", await folds(), before);
  ok("nothing is left behind", await evaluate("!document.querySelector('.vll-search-out, .vll-search-mark, .vll-search-why, .vll-searching, .vll-search-none:not(.is-off), .vll-search-gliding, .vll-search-moving, .vll-search-leave')"));
  eq("counts and buttons are back", await evaluate(`[${box(1)}.querySelector('.vll-count').textContent.trim(), ${box(1)}.querySelector('.vll-subgroup-count').textContent.trim(), ${box(1)}.querySelector('.vll-head .vll-icon-btn--danger').disabled, ${box(1)}.querySelector('.vll-subgroup-head .vll-icon-btn--danger').disabled]`), ["4", "2", false, false]);
  ok("the field is still open", await evaluate("!!__q('.vll-search-input')"));
  await key("Escape");
  ok("the field rolls in before it goes", await evaluate("!!__q('.vll-search-closing')?.getAnimations().length"));
  await sleep(400);
  ok("Esc again puts it away, focus on the magnifier", await evaluate(`!__q('.vll-search-input') && document.activeElement === ${btn}`));

  // --- the last match deleted, then cleared
  await click(btn);
  await type("dribbble");
  await evaluate("(window.__BOXES = __BOXES.map((b, i) => i ? b : { ...b, links: b.links.slice(0, 2) }), __render(), true)");
  await sleep(100);
  eq("the last match deleted: the message", await text(".vll-search-none"), 'No links match "dribbble"');
  await click(btn);
  ok("clearing brings the library back", await evaluate("[...document.querySelectorAll('.vll-lib-body > .vll-lib-box')].every((b) => b.getClientRects().length)"));

  // --- Auto collapse waits
  await show("(window.__AUTO = true)");
  await click(btn);
  await type("figma");
  await evaluate("(document.activeElement.blur(), true)");
  await mouse.move(1250, 1300, 3);
  await sleep(400);
  eq("Auto collapse on: leaving the library folds no result", await shown(), [[0], [2, 3], [], []]);
  await click(btn);
  ok("× leaves the focus in the field", await evaluate("document.activeElement?.className === 'vll-search-input'")); // and still:
  await mouse.move(1250, 1300, 3);
  await sleep(400);
  ok("cleared: all folded again", (await folds()).every((f) => f[0]), J(await folds()));
  const h = await at(`${box(1)}.querySelector('.vll-count')`);
  await mouse.move(h.x, h.y, 3);
  await sleep(500);
  ok("and the pointer opens a box again", !(await folds())[1][0]);
  // Auto collapse switched off mid-search: what the pointer had folded is not kept folded for the user
  await type("figma");
  await evaluate("(window.__AUTO = false, __libWire.setAuto(false), true)");
  eq("the results stay when Auto collapse is switched off", await shown(), [[0], [2, 3], [], []]);
  await click(btn);
  eq("then cleared: every Mini-Group open", (await folds())[1][1], []);

  // --- a setting changed mid-search redraws the boxes: results stay in sight, reasons follow
  await show("(__STATE.set('lib:2', false), __SECTIONS.set('lib:2:done', false))");
  await click(btn);
  await type("agent");
  await evaluate("(__search.reapply(), __handles.forEach((h) => h.refresh()), true)");
  eq("a redraw does not fold a result away", await shown(), [[], [1, 2], [0], []]);
  await evaluate("(window.__STATUS_OFF = true, __search.reapply(), __handles.forEach((h) => h.refresh()), true)");
  eq("Learning status off: the Mini-Group is on screen, so no reason line", [(await shown())[2], await evaluate(`!!${row(2, 0)}.querySelector('.vll-search-why')`)], [[0], false]);
  await evaluate("(window.__STATUS_OFF = undefined, true)");

  // --- lines added above the block, then a write: the search moves to the block's new place
  await evaluate("(window.__SKEY = 'lib-moved', __search.rekey(), __render(), true)");
  eq("the search follows its block", [await evaluate("__q('.vll-search-input')?.value"), await evaluate("[...__SEARCHES.keys()]")], ["agent", ["lib-moved"]]);
  await evaluate("(window.__SKEY = undefined, true)");

  // --- the field: against the magnifier, unrolled out of it
  const still = () => evaluate("['.vll-lib-head', '.vll-lib-title', '.vll-search-btn', '.vll-lib-actions > :last-child', '.vll-lib-box'].flatMap((s) => { const r = __q(s).getBoundingClientRect(); return [r.top, r.bottom, r.right].map((v) => +v.toFixed(1)); })");
  for (const skin of ["", "scifi", "minimal", "aurora", "cozy", "contrast"]) {
    await show(`(window.__SKIN = ${J(skin ? [`vll-skin-${skin}`] : [])})`);
    const rest = await still();
    await click(btn);
    const opening = await still();
    await sleep(400);
    eq(`theme ${skin || "default"}: opening the field moves nothing up or down`, [opening, await still()], [rest, rest]);
  }
  await show("(window.__SKIN = undefined, __STATE.set('lib:0', false), __STATE.set('lib:1', false))");
  await click(btn);
  const unroll = await evaluate("__q('.vll-search').getAnimations().map((a) => [a.effect.getTiming().duration, a.effect.getKeyframes()[0].clipPath])");
  ok("the field unrolls from the right", unroll.length === 1 && unroll[0][0] === 320 && /100% - 28px\)\)$/.test(unroll[0][1]), J(unroll));
  await sleep(400);
  const face = () => evaluate(`(() => { const b = ${btn}, s = (e) => +getComputedStyle(e).opacity; return [s(b.querySelector(':scope > svg')), s(b.querySelector('.vll-search-x')), b.getAttribute('aria-label')]; })()`);
  eq("the magnifier is the field's × now", await face(), [0, 1, "Close the search"]);
  eq("it stands inside the field, at its right end, on top", await evaluate(`(() => { const r = ${btn}.getBoundingClientRect(), f = __q('.vll-search').getBoundingClientRect(); return [Math.abs(f.right - r.right) < 0.6, r.top > f.top, r.bottom < f.bottom, ${btn}.contains(document.elementFromPoint(r.left + 14, r.top + 14))]; })()`), [true, true, true, true]);
  await type("figma");
  ok("the count stops short of the ×", await evaluate(`__q('.vll-search-count').getBoundingClientRect().right <= ${btn}.getBoundingClientRect().left`));
  eq("with something typed it clears", [(await face())[2], await (click(btn).then(() => evaluate("[__q('.vll-search-input').value, document.activeElement === __q('.vll-search-input')]")))], ["Clear the search", ["", true]]);
  await sleep(500);
  await click(btn);
  await sleep(500);
  eq("then closes, and is the magnifier again", [await evaluate("!__q('.vll-search')"), await face()], [true, [1, 0, "Search this library"]]);
  await click(btn);
  await sleep(400);

  // --- the results glide: no step from one frame to the next, nor when it ends, nor when a letter comes halfway
  const watch = (query, then = "") => evaluate(`new Promise((done) => {
    const input = __q('.vll-search-input'), frame = __q('.vll-lib'), seen = [], t0 = performance.now(); let second = ${J(then)};
    const put = (v) => { input.value = v; input.dispatchEvent(new InputEvent('input')); };
    put(${J(query)});
    const tick = () => {
      const t = performance.now() - t0;
      seen.push([t, frame.getBoundingClientRect().height, ${box(1)}.getBoundingClientRect().top]);
      if (second && t > 330) { put(second); second = ""; }
      if (t < ${then ? 1150 : 800}) requestAnimationFrame(tick); else done(seen);
    };
    requestAnimationFrame(tick); })`);
  // the fastest speed between two frames, as a share of the whole way per 460 ms (the curve itself peaks near 2)
  const speed = (seen, k) => { const way = Math.max(...seen.map((s) => s[k])) - Math.min(...seen.map((s) => s[k])); let top = 0;
    for (let i = 1; i < seen.length; i++) top = Math.max(top, (Math.abs(seen[i][k] - seen[i - 1][k]) - 1) / Math.max(16, seen[i][0] - seen[i - 1][0]) * 460 / Math.max(way, 1)); return { way, top }; };
  for (const [name, q, then] of [["filtering", "figma"], ["another letter halfway", "design", "figma"], ["clearing", ""]]) {
    const seen = await watch(q, then);
    for (const [part, k] of [["the library's height", 1], ["the second box", 2]]) {
      const s = speed(seen, k);
      ok(`${name}: ${part} moves without a jump`, s.top < 4.5, J([s, seen.map((x) => [Math.round(x[0]), Math.round(x[k])])]));
      if (k === 1) ok(`${name}: it does move`, s.way > 40, s.way);
    }
    await sleep(100);
  }
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await type("figma", 180);
  eq("reduced motion: at once", [await shown(), await evaluate("document.querySelectorAll('.vll-search-moving').length")], [[[0], [2, 3], [], []], 0]);
  await send("Emulation.setEmulatedMedia", { features: [] });

  // --- every theme: the text the search adds reads at 4.5:1
  for (const skin of ["", "scifi", "minimal", "aurora", "cozy", "contrast"]) {
    await show(`(window.__SKIN = ${J(skin ? [`vll-skin-${skin}`] : [])})`);
    await click(btn);
    await type("designers");
    await evaluate("(document.querySelectorAll('.vll-row--glow').forEach((r) => r.classList.remove('vll-row--glow')), true)"); // at rest: the glow passes over in 1.4 s
    await sleep(150);
    const low = await evaluate(`(() => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
      const over = (layers) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#fff'; cx.fillRect(0, 0, 1, 1); for (const c of layers) { cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); } return [...cx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lum = (c) => { const f = c.map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
      const bad = [];
      for (const s of ['.vll-search-why-label', '.vll-search-why mark', '.vll-search-count', '.vll-search-input']) {
        const el = document.querySelector(s); const bgs = [];
        for (let e = el; e; e = e.parentElement) bgs.unshift(getComputedStyle(e).backgroundColor);
        const a = lum(over(bgs)), b = lum(over([...bgs, getComputedStyle(el).color]));
        const r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (r < 4.5) bad.push(s + ' ' + r.toFixed(2));
      }
      return bad; })()`);
    eq(`theme ${skin || "default"}: added text at 4.5:1`, low, []);
    await shot?.(`search-theme-${skin || "default"}`);
  }

  // --- a narrow pane: nothing sticks out
  await show("(window.__SKIN = undefined, window.__W = '420px')");
  await click(btn);
  await type("figma");
  ok("narrow: the header stays inside the library", await evaluate("(() => { const l = document.querySelector('.vll-lib').getBoundingClientRect(); return [...document.querySelectorAll('.vll-lib-head > *')].every((e) => { const r = e.getBoundingClientRect(); return r.right <= l.right + 0.5 && r.left >= l.left - 0.5; }); })()"));
  for (const w of [420, 340, 280]) {
    await show(`(window.__W = '${w}px')`);
    await click(btn);
    await type("figma");
    const n = await evaluate(`(() => { const l = __q('.vll-lib').getBoundingClientRect(), f = __q('.vll-search').getBoundingClientRect(), b = ${btn}.getBoundingClientRect(), c = __q('.vll-lib-actions > :last-child').getBoundingClientRect(); return { inside: f.left >= l.left && c.right <= l.right, x: Math.abs(f.right - b.right) < 0.6 && b.top > f.top && b.bottom < f.bottom, typing: Math.round(__q('.vll-search-input').getBoundingClientRect().width) }; })()`);
    ok(`${w}px wide: the × stays in the field, both inside the library`, n.inside && n.x && n.typing >= 40, J(n));
  }
  await shot?.("search-narrow");
  console.log(out.join("\n"));
}
