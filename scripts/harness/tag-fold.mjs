// Box and Mini-Group header tags (Willy 2026-12-14, pick B2): every tag while it fits on the title's line;
// when it would drop to a line of its own, the first tag + "+N" (hover lists the rest; a click still opens
// Edit Tags), back to every tag when there is room again. Nothing in the note changes.
//   node cdp-run.mjs "skin=default" --size 1300x900 --script tag-fold.mjs
export default async function ({ send, evaluate, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const box = `document.querySelector('.vll-lib-body > .vll-lib-box')`;
  const shown = (el) => `[...(${el}?.querySelectorAll(':scope > .vll-tag, :scope > .vll-tag-more') ?? [])].filter((t) => t.getClientRects().length).map((t) => t.textContent.trim())`;
  const headTags = `${box}.querySelector('.vll-head > .vll-group-tags')`;
  const sgTags = `${box}.querySelector('.vll-subgroup-head .vll-group-tags')`;
  const render = async (width) => {
    await evaluate(`((window.__handles ?? []).forEach((h) => h.dispose()), window.__W = ${JSON.stringify(width)}, window.__STATUSES = undefined, window.__STATUS_OFF = false,
      window.__BOXES = [{ title: "Reading", tags: ["research", "developer-tools", "reading-list-2026"], subgroups: ["Articles"],
        subgroupTags: { "Articles": ["deep-dive", "favourites-of-2026", "weekend-reads"] },
        links: [{ url: "https://a.com/", subgroup: "Articles" }, { url: "https://b.com/" }] }], __STATE.clear(), __STATE.set('lib:0', false), __render(), true)`);
    await sleep(350);
  };
  // wide: every tag
  await render("1100px");
  ok("wide: the box header shows every tag, no +N", (await evaluate(shown(headTags))).join("|") === "research|developer-tools|reading-list-2026", JSON.stringify(await evaluate(shown(headTags))));
  ok("wide: the Mini-Group header shows every tag", (await evaluate(shown(sgTags))).join("|") === "deep-dive|favourites-of-2026|weekend-reads", JSON.stringify(await evaluate(shown(sgTags))));
  // narrow: folded, on the title's line
  await render("460px");
  const nb = await evaluate(`(() => { const w = ${headTags}; const t = ${box}.querySelector('.vll-head > .vll-title'); const m = w?.querySelector('.vll-tag-more');
    return { shown: ${shown(headTags)}, tip: m?.getAttribute('aria-label') ?? null, title: m?.getAttribute('title') ?? null,
      h: [m?.getBoundingClientRect().height, w?.querySelector('.vll-tag')?.getBoundingClientRect().height].map((v) => Math.round((v ?? 0) * 10) / 10),
      sameLine: !!w && !!t && w.offsetTop < t.offsetTop + t.offsetHeight }; })()`);
  ok("narrow: the box header folds to the first tag + \"+2\", on the title's line", nb.shown.join("|") === "research|+2" && nb.sameLine, JSON.stringify(nb));
  // Obsidian's tooltip (aria-label); no native `title` beside the wrap's "Edit tags" one
  ok("…and \"+2\" lists the others on hover", nb.tip === "developer-tools, reading-list-2026" && nb.title === null, JSON.stringify([nb.tip, nb.title]));
  ok("…and \"+2\" is as tall as the tag beside it", nb.h[0] > 0 && Math.abs(nb.h[0] - nb.h[1]) <= 0.5, JSON.stringify(nb.h));
  ok("narrow: the Mini-Group header folds too", (await evaluate(shown(sgTags))).join("|") === "deep-dive|+2", JSON.stringify(await evaluate(shown(sgTags))));
  // a click on the folded tags still opens Edit Tags
  await evaluate(`(window.__LOG.length = 0, true)`);
  const p = await evaluate(`(() => { const e = ${headTags}?.querySelector('.vll-tag-more'); if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  if (p) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p[0], y: p[1] });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: p[0], y: p[1], button: "left", buttons: 1, clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p[0], y: p[1], button: "left", buttons: 0, clickCount: 1 });
    await sleep(150);
  }
  ok("a click on \"+2\" opens Edit Tags", (await evaluate(`window.__LOG.filter((l) => l.startsWith('edit-tags'))`)).join() === "edit-tags lib:0 (box)", JSON.stringify(await evaluate("window.__LOG")));
  // wider again without a re-render (the pane grows): every tag comes back
  await evaluate(`(document.querySelector('.preview-panel .markdown-rendered').style.width = "1100px", true)`);
  await sleep(300);
  ok("the pane grows: every tag is back, no re-render needed", (await evaluate(shown(headTags))).join("|") === "research|developer-tools|reading-list-2026", JSON.stringify(await evaluate(shown(headTags))));
  // and narrow again
  await evaluate(`(document.querySelector('.preview-panel .markdown-rendered').style.width = "460px", true)`);
  await sleep(300);
  ok("…and folds again when it shrinks", (await evaluate(shown(headTags))).join("|") === "research|+2", JSON.stringify(await evaluate(shown(headTags))));
  // Off the page and back (Reading view drops far sections and puts the same elements back): it still
  // follows the width afterwards (review of 070c6c7: the first detached callback switched it off for good)
  const pane = `document.querySelector('.preview-panel .markdown-rendered')`;
  await evaluate(`(() => { const p = document.querySelector('.preview-panel'); window.__parked = [p, p.parentNode, p.nextSibling]; p.remove(); return true; })()`);
  await sleep(120); // a few frames off the page
  await evaluate(`(() => { const [p, parent, next] = window.__parked; parent.insertBefore(p, next); return true; })()`);
  await sleep(120);
  await evaluate(`(${pane}.style.width = "1100px", true)`);
  await sleep(300);
  ok("off the page and back: widening still shows every tag", (await evaluate(shown(headTags))).join("|") === "research|developer-tools|reading-list-2026", JSON.stringify(await evaluate(shown(headTags))));
  await evaluate(`(${pane}.style.width = "460px", true)`);
  await sleep(300);
  ok("…and narrowing still folds", (await evaluate(shown(headTags))).join("|") === "research|+2", JSON.stringify(await evaluate(shown(headTags))));
  // Built off the page and attached a few frames later (no fold decided while detached)
  await evaluate(`((window.__handles ?? []).forEach((h) => h.dispose()), window.__W = "460px", __render(), (() => { const p = document.querySelector('.preview-panel'); window.__parked = [p, p.parentNode, p.nextSibling]; p.remove(); })(), true)`);
  await sleep(120);
  await evaluate(`(() => { const [p, parent, next] = window.__parked; parent.insertBefore(p, next); return true; })()`);
  await sleep(300);
  ok("built off the page, attached later in a narrow pane: folded", (await evaluate(shown(headTags))).join("|") === "research|+2", JSON.stringify(await evaluate(shown(headTags))));
  // Something beside the title changes in place, no width change: the status counts appear (Learning
  // status turned on → refresh) and the title's font grows (a skin)
  // the pane width that leaves 4px to spare after the tags on the title's line
  const fitW = async () => evaluate(`(() => { const h = ${box}.querySelector('.vll-head'); const w = ${headTags}; w.classList.remove('is-folded');
    const first = [...h.children].find((c) => c.getClientRects().length && !c.matches('.vll-fold-probe'));
    const used = w.getBoundingClientRect().right - first.getBoundingClientRect().left;
    const cs = getComputedStyle(h); const content = h.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return Math.ceil(used + ${pane}.getBoundingClientRect().width - content + 4); })()`);
  // rendered wide, so the tags sit on the title's line when fitW measures them
  await evaluate(`((window.__handles ?? []).forEach((h) => h.dispose()), window.__W = "1100px", window.__STATUS_OFF = true,
    window.__BOXES = [{ title: "Reading", tags: ["research", "developer-tools", "reading-list-2026"],
      links: [{ url: "https://a.com/", status: "done" }, { url: "https://b.com/", status: "extracted" }, { url: "https://c.com/", status: "archived" }] }], __render(), true)`);
  await sleep(250);
  const justFits = await fitW(); // every tag on the title's line, the counts hidden
  await evaluate(`(${pane}.style.width = "${justFits}px", true)`);
  await sleep(300);
  const before = await evaluate(shown(headTags));
  await evaluate(`(window.__STATUS_OFF = false, window.__handles.forEach((h) => h.refresh()), true)`);
  await sleep(300);
  const on = await evaluate(shown(headTags));
  ok("Learning status turned on in a pane that just fits: the counts push the tags into a fold", before.length === 3 && on.join("|") === "research|+2", JSON.stringify({ justFits, before, on }));
  await evaluate(`(window.__STATUS_OFF = true, window.__handles.forEach((h) => h.refresh()), true)`);
  await sleep(300);
  ok("…and turned off again: every tag is back", (await evaluate(shown(headTags))).length === 3, JSON.stringify(await evaluate(shown(headTags))));
  await evaluate(`(${box}.querySelector('.vll-head > .vll-title').style.fontSize = "2.4em", true)`);
  await sleep(300);
  ok("the title's font grows (a skin), no width change: the tags fold", (await evaluate(shown(headTags))).join("|") === "research|+2", JSON.stringify(await evaluate(shown(headTags))));
  await evaluate(`(${box}.querySelector('.vll-head > .vll-title').style.fontSize = "", window.__STATUS_OFF = false, true)`);
  await sleep(300);
  ok("…and back to its size: every tag again", (await evaluate(shown(headTags))).length === 3, JSON.stringify(await evaluate(shown(headTags))));
  // one tag never folds
  await evaluate(`((window.__handles ?? []).forEach((h) => h.dispose()), window.__BOXES = [{ title: "A box with a long title for its header that is long", tags: ["only"], links: [{ url: "https://a.com/" }] }], __render(), true)`);
  await sleep(300);
  ok("a single tag has no +N", (await evaluate(shown(headTags))).join("|") === "only", JSON.stringify(await evaluate(shown(headTags))));

  await evaluate(`(window.__BOXES = undefined, window.__W = undefined, __STATE.clear(), __render(), true)`);
  console.log(out.join("\n"));
}
