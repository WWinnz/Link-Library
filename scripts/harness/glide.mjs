// Glide (Part 3 plan 2026-12-13 Task 5; spec "Sort by Learning status → Motion"): recorded before a
// write, played by the render that follows. The harness re-renders with __render() after changing
// __BOXES, the way Obsidian re-renders a block after the plugin's write.
//   node cdp-run.mjs "skin=default" --size 1300x1400 --script glide.mjs
export default async function ({ send, evaluate, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const click = async (p) => {
    if (!p) return;
    const [x, y] = p;
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
    await sleep(60);
  };
  const box = `document.querySelector('.vll-lib-body > .vll-lib-box')`;
  const rows = `${box}.querySelector('.vll-rows')`;
  const U = (n, status) => ({ url: `https://gl${n}.com/`, label: `Gl ${n}`, ...(status ? { status } : {}) });
  const fresh = async (links, sorted = true, extra = "") => {
    await evaluate(`((window.__handles ?? []).forEach((h) => h.dispose()), window.__sHandle?.dispose(), true)`);
    await evaluate(`(window.__STATUSES = undefined, window.__STATUS_OFF = false, window.__AUTO = false, window.__SECTIONS = new Map(), ${extra}
      window.__BOXES = [{ title: "Glide", ${sorted ? 'groupBy: "status", ' : ""}links: ${JSON.stringify(links)} }], __STATE.clear(), __STATE.set('lib:0', false), __render(), true)`);
    await sleep(300);
  };
  const pillOf = (url) => evaluate(`(() => { const r = [...${box}.querySelectorAll('.vll-row')].find((x) => x.querySelector('.vll-row-title')?.textContent.trim() === ${JSON.stringify(url)});
    const p = r?.querySelector('.vll-status'); if (!p) return null; p.scrollIntoView({ block: 'center' }); const b = p.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
  // the write's re-render: set the link's next status in __BOXES, then __render()
  const rerender = (js) => evaluate(`(() => { ${js}; __render(); return true; })()`);
  const rowAnims = (label) => evaluate(`(() => { const r = [...${box}.querySelectorAll('.vll-row')].find((x) => x.querySelector('.vll-row-title')?.textContent.trim() === ${JSON.stringify(label)});
    return r ? r.getAnimations().map((a) => { const t = a.effect.getTiming(); return { dur: t.duration, ease: t.easing, first: a.effect.getKeyframes()[0]?.transform ?? null }; }) : null; })()`);
  const links = [U(1), U(2), U(3, "extracted"), U(4, "done"), U(5, "done"), U(6)];

  // 1. a status click in a sorted box: the row glides from its old place to the new one
  await fresh(links);
  await click(await pillOf("Gl 2")); // In progress → Extracted: it moves down into Extracted
  await rerender(`__BOXES[0].links[1].status = "extracted"`);
  await sleep(30);
  const moved = await rowAnims("Gl 2");
  const slide = moved?.find((a) => a.first && /translate/.test(a.first));
  const dy = slide ? Number(/translate\(\s*[-\d.]+px,\s*([-\d.]+)px/.exec(slide.first)?.[1] ?? 0) : 0;
  ok("status click: the row glides from its old place (FLIP), 460 ms, the spec's curve", !!slide && Math.abs(dy) > 1 && slide.dur === 460 && slide.ease === "cubic-bezier(0.4, 0, 0.2, 1)", JSON.stringify(moved));
  ok("…and it glows", await evaluate(`[...${box}.querySelectorAll('.vll-row')].find((x) => x.querySelector('.vll-row-title')?.textContent.trim() === 'Gl 2')?.classList.contains('vll-row--glow') === true`));
  ok("…the counts that changed slide", await evaluate(`[...${box}.querySelectorAll('.vll-status-section[data-status="extracted"] .vll-section-count .vll-stc-num, .vll-status-section[data-status="in-progress"] .vll-section-count .vll-stc-num')].every((n) => n.getAnimations().length > 0)`));
  await sleep(650);
  ok("after the glide: nothing left running", await evaluate(`${rows}.getAnimations().length === 0 && !${rows}.classList.contains('vll-glide-clip')`));
  // (moving a link between two sections keeps the total height: the height eases on the switch below)

  // 1b. Obsidian renders a block into an element it attaches afterwards (found in real Obsidian: every
  // row flew as a copy and nothing glided): the glide waits until the rows are on the page
  await fresh(links);
  await evaluate(`(window.__DETACHED = true)`);
  await click(await pillOf("Gl 2"));
  await rerender(`__BOXES[0].links[1].status = "extracted"`);
  await sleep(80);
  const det = await evaluate(`(() => { const r = [...${box}.querySelectorAll('.vll-row')].find((x) => x.querySelector('.vll-row-title')?.textContent.trim() === 'Gl 2');
    const a = r?.getAnimations().find((x) => /translate\\(/.test(x.effect.getKeyframes()[0]?.transform ?? ''));
    return { attached: !!r?.isConnected, slide: !!a, flies: document.querySelectorAll('.vll-glide-fly').length, heights: ${rows}.getAnimations().map((x) => x.effect.getKeyframes().map((k) => k.height)) }; })()`);
  ok("a block attached after its render: the row glides, nothing flies, the height never eases to 0", det.attached && det.slide && det.flies === 0 && !det.heights.some((k) => k.includes("0px")), JSON.stringify(det));
  await evaluate(`(window.__DETACHED = false)`);
  await sleep(600);

  // 2. the switch OFF → ON: rows glide, the old frames fade out as copies, the new frames settle in
  await fresh(links, false);
  await click(await evaluate(`(() => { const s = ${box}.querySelector('.vll-sort-switch'); const b = s.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`));
  await rerender(`__BOXES[0].groupBy = "status"`);
  await sleep(30);
  const sw = await evaluate(`({ glides: [...${box}.querySelectorAll('.vll-row')].filter((r) => r.getAnimations().some((a) => /translate/.test(a.effect.getKeyframes()[0]?.transform ?? ''))).length,
    settle: ${rows}.classList.contains('vll-glide-settle') })`);
  ok("switch: rows glide and the new frames start hidden", sw.glides > 0 && sw.settle, JSON.stringify(sw));
  const reg = await evaluate(`(() => { const r = ${rows}; return { clip: getComputedStyle(r).overflowY, anims: r.getAnimations().map((a) => a.effect.getKeyframes().map((k) => k.height)) }; })()`);
  ok("switch: the box eases to its new height, clipped with overflow: clip", reg.clip === "clip" && reg.anims.some((k) => k.length === 2 && k[0] !== k[1]), JSON.stringify(reg));
  // the new frames fade in (a CSS transition on their border and fill), not appear at once (review I6)
  await sleep(240);
  const fade = await evaluate(`[...${rows}.querySelectorAll(':scope > .vll-subgroup')].some((s) => s.getAnimations().some((a) => a instanceof CSSTransition && /border|background/.test(a.transitionProperty)))`);
  ok("switch: the new frames fade in", fade);
  await sleep(650);
  ok("switch: the frames are back and the clip is gone after the glide", !(await evaluate(`${rows}.classList.contains('vll-glide-settle') || ${rows}.classList.contains('vll-glide-clip')`)));
  // and back OFF: the CREATE MINI-GROUP bar fades in with the frames, not at once
  await click(await evaluate(`(() => { const s = ${box}.querySelector('.vll-sort-switch'); const b = s.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`));
  await rerender(`delete __BOXES[0].groupBy`);
  await sleep(30);
  const bar = await evaluate(`(() => { const a = ${rows}.querySelector('.vll-add-subgroup'); return { bar: !!a, opacity: a && getComputedStyle(a).opacity, cls: ${rows}.className, log: window.__LOG.slice(-2) }; })()`);
  ok("switch OFF: the CREATE MINI-GROUP bar starts hidden", bar.bar && bar.opacity === "0", JSON.stringify(bar));
  await sleep(700);
  ok("…and shows after the glide", await evaluate(`getComputedStyle(${rows}.querySelector('.vll-add-subgroup')).opacity === '1'`));

  // 3. a row sent into a folded section: a copy flies into that header
  await fresh(links);
  await evaluate(`(window.__SECTIONS.set('lib:0:extracted', false), __render(), true)`);
  await sleep(200);
  await click(await pillOf("Gl 1"));
  await rerender(`__BOXES[0].links[0].status = "extracted"`);
  await sleep(30);
  ok("into a folded section: a copy flies to its header", await evaluate(`!!document.querySelector('.vll-glide-fly')`));
  await sleep(650);
  ok("…and is gone after the glide", !(await evaluate(`!!document.querySelector('.vll-glide-fly')`)));
  // an OPEN row (its live preview would be a <webview>) flies as its head only (review I3)
  await fresh(links);
  await evaluate(`(window.__SECTIONS.set('lib:0:extracted', false), __render(), true)`);
  await sleep(200);
  await click(await evaluate(`(() => { const h = [...${box}.querySelectorAll('.vll-row')].find((x) => x.querySelector('.vll-row-title')?.textContent.trim() === 'Gl 1').querySelector('.vll-lead'); const b = h.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`)); // (the chevron opens the row; the title is the link)
  await sleep(300);
  await evaluate(`(() => { const r = [...${box}.querySelectorAll('.vll-row')].find((x) => x.querySelector('.vll-row-title')?.textContent.trim() === 'Gl 1');
    r.appendChild(document.createElement('iframe')).className = 'stand-in-webview'; return r.classList.contains('vll-open'); })()`);
  await click(await pillOf("Gl 1"));
  await rerender(`__BOXES[0].links[0].status = "extracted"`);
  await sleep(30);
  const fly = await evaluate(`(() => { const f = document.querySelector('.vll-glide-fly'); return f ? { head: !!f.querySelector('.vll-row-head'), frames: f.querySelectorAll('iframe, webview').length, h: Math.round(f.getBoundingClientRect().height) } : null; })()`);
  ok("an open row flies as its head only (no preview copied)", !!fly && fly.head && fly.frames === 0 && fly.h < 60, JSON.stringify(fly));
  await sleep(650);

  // a status click in an OFF box draws nothing new: no glow, no glide (review I5)
  await fresh(links, false);
  await click(await pillOf("Gl 2"));
  await rerender(`__BOXES[0].links[1].status = "extracted"`);
  await sleep(30);
  const off = await evaluate(`({ glow: !!document.querySelector('.vll-row--glow'), glides: document.getAnimations().filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation)).length })`);
  ok("an OFF box: a status click neither glows nor glides", !off.glow && off.glides === 0, JSON.stringify(off));
  await sleep(650);

  // 4. reduced motion: nothing moves
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await fresh(links);
  await click(await pillOf("Gl 2"));
  await rerender(`__BOXES[0].links[1].status = "extracted"`);
  await sleep(30);
  // script animations only (Element.animate): a hover's CSS transition under the pointer is not the glide
  const scripted = `document.getAnimations().filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation))`;
  ok("reduced motion: no glide at all", await evaluate(`${scripted}.length === 0`), String(await evaluate(`${scripted}.length`)));
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });

  // 5. 120 links: only the rows on screen animate
  const many = Array.from({ length: 120 }, (_, i) => U(100 + i, i % 3 === 0 ? "done" : undefined));
  await fresh(many);
  // the render's own time without a glide (best of three), then with one: playMotion adds < 16 ms
  const timed = `(() => { const t = performance.now(); __render(); return performance.now() - t; })()`;
  const plain = Math.min(await evaluate(timed), await evaluate(timed), await evaluate(timed));
  await click(await pillOf("Gl 101"));
  const withGlide = await evaluate(`(() => { __BOXES[0].links[1].status = "extracted"; const t = performance.now(); __render(); return performance.now() - t; })()`);
  ok("a big box: the glide adds under 16 ms to the render", withGlide - plain < 16, `plain ${plain.toFixed(1)} ms, with glide ${withGlide.toFixed(1)} ms`);
  await sleep(30);
  // on screen = within 100px of the window, glide.ts's margin (a row just off screen that slides in animates)
  const counts = await evaluate(`(() => { const rs = [...${box}.querySelectorAll('.vll-row')]; const onScreen = rs.filter((r) => { const b = r.getBoundingClientRect(); return b.bottom > -100 && b.top < innerHeight + 100; }).length;
    const glides = (r) => r.getAnimations().filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation)).length;
    return { animated: rs.filter(glides).length, onScreen }; })()`);
  ok("a big box: only rows on screen animate", counts.animated > 0 && counts.animated <= counts.onScreen + 2, JSON.stringify(counts));

  await evaluate(`(window.__BOXES = undefined, window.__SECTIONS = new Map(), __STATE.clear(), __render(), true)`);
  console.log(out.join("\n"));
}
