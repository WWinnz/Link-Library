// Sort by Learning status (Part 3 plan 2026-12-13, spec docs/superpowers/specs/2026-12-10-link-tags-status-groups-edit-link-design.md):
// the ON / OFF switch, the status sections, no link drag while ON. Real mouse.
//   node cdp-run.mjs "skin=default" --size 1300x1400 --script sort-status.mjs
export default async function ({ send, evaluate, sleep, mouse }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const click = async (p) => {
    if (!p) return; // nothing to click: the check that follows says so
    const [x, y] = p;
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
    await sleep(150);
  };
  const box = (i) => `document.querySelectorAll('.vll-lib-body > .vll-lib-box')[${i}]`;
  const head = (i) => `${box(i)}.querySelector('.vll-block > .vll-head')`;
  const centre = (sel) => evaluate(`(() => { const e = ${sel}; if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  const log = (prefix) => evaluate(`window.__LOG.filter((l) => l.startsWith(${JSON.stringify(prefix)}))`);
  const U = (n, status, subgroup) => ({ url: `https://so${n}.com/`, label: `So ${n}`, ...(status ? { status } : {}), ...(subgroup ? { subgroup } : {}) });
  const fresh = async (boxes, extra = "") => {
    await evaluate(`((window.__handles ?? []).forEach((h) => h.dispose()), window.__sHandle?.dispose(), true)`);
    await evaluate(`(window.__STATUSES = undefined, window.__STATUS_OFF = false, window.__AUTO = false, ${extra}
      window.__BOXES = ${JSON.stringify(boxes)}, __STATE.clear(), ${boxes.map((_, i) => `__STATE.set('lib:${i}', false)`).join(", ")}, __render(), true)`);
    await sleep(250);
  };
  const BOXES = [
    { title: "Off box", subgroups: ["M"], links: [U(1), U(2, "done", "M"), U(3, "extracted")] },
    { title: "On box", subgroups: ["M"], groupBy: "status", links: [U(4), U(5, "done", "M"), U(6, "reviewed"), U(7, "done")] }
  ];

  // --- Task 2: the switch ---
  await fresh(BOXES);
  const sw = (i) => `${head(i)}.querySelector('.vll-sort-switch')`;
  const info = (i) => evaluate(`(() => { const s = ${sw(i)}; if (!s) return null; const acts = s.parentElement;
    return { label: s.querySelector('.vll-sort-label')?.textContent, badge: s.querySelector('.vll-sort-badge')?.textContent, on: s.classList.contains('is-on'),
      icon: !!s.querySelector('svg'), tip: s.getAttribute('aria-label'), w: Math.round(s.getBoundingClientRect().width * 10) / 10,
      beforeAdd: s.nextElementSibling?.classList.contains('vll-paste-section') === true }; })()`);
  const a = await info(0), b = await info(1);
  // just the layers icon and the ON / OFF badge (Willy 2026-12-14, after trying "Status"); the tooltip keeps the full name
  ok("switch: on a box header, before Add Link, the layers icon and the badge only (no words)", !!a && a.beforeAdd && a.icon && a.label === undefined && a.badge === "OFF", JSON.stringify(a));
  ok("switch: OFF on a box without the key, ON with it", !!a && !!b && a.badge === "OFF" && !a.on && b.badge === "ON" && b.on, JSON.stringify([a?.badge, b?.badge]));
  ok("switch: one width ON and OFF", !!a && !!b && Math.abs(a.w - b.w) <= 1, `${a?.w} / ${b?.w}`);
  ok("switch: no words at all, just the badge", (await evaluate(`${sw(0)}.textContent.trim()`)) === "OFF", await evaluate(`${sw(0)}.textContent`));
  // keyboard focus shows a ring (review of 070c6c7: its own box-shadow: none hid Obsidian's, and it had no outline)
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 });
  const ring = await evaluate(`(() => { const s = ${sw(0)}; s.focus(); const cs = getComputedStyle(s);
    const r = { visible: s.matches(':focus-visible'), outline: cs.outlineStyle + " " + cs.outlineWidth }; s.blur(); return r; })()`);
  ok("switch: keyboard focus draws a ring", ring.visible && ring.outline === "solid 2px", JSON.stringify(ring));
  ok("switch: the tooltips", !!a && !!b && a.tip === "Sort by Learning status: Off. Turn on to sort this box's links by Learning status." &&
    b.tip === "Sort by Learning status: On. Links can't be dragged while it is on.", JSON.stringify([a?.tip, b?.tip]));
  await click(await centre(sw(0)));
  await click(await centre(sw(1)));
  ok("switch: a click asks to turn it on / off (and doesn't fold the box)", JSON.stringify(await log("group")) === JSON.stringify(["group lib:0 on", "group lib:1 off"]) &&
    !(await evaluate(`${box(0)}.querySelector('.vll-block').classList.contains('vll-collapsed')`)), JSON.stringify(await log("group")));
  await fresh(BOXES, "window.__STATUS_OFF = true,");
  ok("switch: hidden while Learning status is off", await evaluate(`(() => { const s = ${sw(0)}; return !s || getComputedStyle(s).display === "none"; })()`));

  // --- Task 3: the status sections ---
  try { await sectionChecks(); } catch (e) { ok("sections: drawn at all", false, e.message.slice(0, 120)); }
  async function sectionChecks() {
  await evaluate(`(window.__SECTIONS = new Map(), true)`);
  await fresh(BOXES);
  const sections = (i) => evaluate(`[...${box(i)}.querySelectorAll('.vll-status-section')].map((s) => ({ key: s.dataset.status,
    title: s.querySelector('.vll-subgroup-title')?.textContent, rows: [...s.querySelectorAll('.vll-row')].map((r) => Number(r.dataset.index)),
    open: s.classList.contains('vll-subgroup--open') }))`);
  let secs = await sections(1);
  ok("sections: list order, empty ones present, Unknown last", JSON.stringify(secs.map((s) => [s.key, s.rows])) ===
    JSON.stringify([["in-progress", [0]], ["extracted", []], ["done", [1, 3]], ["archived", []], ["unknown", [2]]]), JSON.stringify(secs.map((s) => [s.key, s.rows])));
  ok("sections: titled by status, Unknown status last", JSON.stringify(secs.map((s) => s.title)) === JSON.stringify(["In progress", "Extracted", "Done", "Archived", "Unknown status"]), JSON.stringify(secs.map((s) => s.title)));
  ok("sections: the box is marked sorted; the OFF box keeps its Mini-Groups", await evaluate(`${box(1)}.querySelector('.vll-block').classList.contains('vll-sorted') &&
    !${box(0)}.querySelector('.vll-block').classList.contains('vll-sorted') && !!${box(0)}.querySelector('.vll-subgroup[data-subgroup="M"]') && !${box(0)}.querySelector('.vll-status-section')`));
  ok("sections: every section starts open", secs.every((s) => s.open), JSON.stringify(secs.map((s) => s.open)));
  // an empty section: the empty Mini-Group's dashed card (Willy 2026-12-14), its own words — no paste
  // prompt (a paste there gets the default status, not this one)
  const empty = await evaluate(`(() => { const b = ${box(1)}.querySelector('.vll-status-section[data-status="extracted"] .vll-subgroup-body'); const c = b?.querySelector('.vll-section-empty');
    const s = c && getComputedStyle(c); return c && { topic: c.querySelector('.vll-empty-topic')?.textContent, detail: c.querySelector('.vll-empty-detail')?.textContent,
    dashed: s.borderTopStyle, centred: s.textAlign, w: Math.round(c.getBoundingClientRect().width), bw: Math.round(b.getBoundingClientRect().width) }; })()`);
  ok("an empty section: the dashed No links yet card, saying how a link gets there", !!empty && empty.topic === "No links yet" &&
    empty.detail === "Click a link's status, or pick one in Edit link, to move it here." && empty.dashed === "dashed" && empty.centred === "center" && empty.w > empty.bw * 0.8, JSON.stringify(empty));
  const sh = (k) => `${box(1)}.querySelector('.vll-status-section[data-status="${k}"] > .vll-subgroup-head')`;
  const parts = await evaluate(`(() => { const h = ${sh("done")}; return { chev: !!h.querySelector('.vll-chev'), counts: h.querySelectorAll('.vll-stc').length,
    countNum: h.querySelector('.vll-stc .vll-stc-num')?.textContent, copy: !!h.querySelector('button[aria-label="Copy the links"]'),
    add: !!h.querySelector('.vll-paste-section'), tags: !!h.querySelector('.vll-group-tags, button[aria-label="Edit tags"]'), trash: !!h.querySelector('.vll-icon-btn--danger'),
    total: !!h.querySelector('.vll-count-pill') }; })()`);
  ok("section header: chevron, title, one count pill, a copy icon — no Add Link, tags, trash or total pill", parts.chev && parts.counts === 1 && parts.countNum === "2" && parts.copy &&
    !parts.add && !parts.tags && !parts.trash && !parts.total, JSON.stringify(parts));
  // a click on the title folds (no rename field), and the fold survives a re-render
  await click(await centre(`${sh("done")}.querySelector('.vll-subgroup-title')`));
  ok("section: a click on the title folds it, no rename field", !(await evaluate(`!!${sh("done")}.parentElement.querySelector('input')`)) &&
    !(await evaluate(`${sh("done")}.parentElement.classList.contains('vll-subgroup--open')`)));
  await evaluate(`(__render(), true)`);
  await sleep(250);
  ok("section: the fold survives a re-render", !(await evaluate(`${sh("done")}.parentElement.classList.contains('vll-subgroup--open')`)));
  await click(await centre(`${head(1)}.querySelector('button[aria-label^="Expand all"]')`));
  ok("Expand all opens every section", (await sections(1)).every((s) => s.open));
  // the header doesn't drag
  const hp = await centre(sh("in-progress"));
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: hp[0] - 40, y: hp[1] });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: hp[0] - 40, y: hp[1], button: "left", buttons: 1, clickCount: 1 });
  for (let k = 1; k <= 10; k++) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: hp[0] - 40, y: hp[1] + k * 8, button: "left", buttons: 1 }); await sleep(20); }
  const floated = await evaluate(`!!document.querySelector('.vll-drag-float')`);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: hp[0] - 40, y: hp[1] + 80, button: "left", buttons: 0, clickCount: 1 });
  await sleep(200);
  ok("section header: a drag moves nothing", !floated && (await log("reorder")).length === 0, String(floated));
  ok("CREATE MINI-GROUP + is absent while ON, present while OFF", !(await evaluate(`!!${box(1)}.querySelector('.vll-add-subgroup')`)) && (await evaluate(`!!${box(0)}.querySelector('.vll-add-subgroup')`)));
  ok("switching the view writes nothing to the links", (await log("move")).length === 0);
  // copy: the box header copies every link while ON
  await evaluate(`(window.__COPIED = null, navigator.clipboard.writeText = async (t) => { window.__COPIED = t; }, true)`);
  await click(await centre(`${head(1)}.querySelector('button[aria-label="Copy the links"]')`));
  ok("the box header's copy takes every link while ON", (await evaluate(`window.__COPIED`))?.split("\n").length === 4, await evaluate(`window.__COPIED`));
  // paste on a section header: for the box, never a Mini-Group
  await evaluate(`(__LOG.length = 0, true)`);
  const pp = await evaluate(`(() => { const e = ${sh("extracted")}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width * 0.3, y: r.top + r.height / 2 }; })()`);
  await mouse.move(pp.x, pp.y, 3);
  await sleep(40);
  await evaluate(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'https://pasted.example/'); const t = document.activeElement ?? document.body;
    t.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', metaKey: true, bubbles: true, cancelable: true }));
    t.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);
  await sleep(150);
  ok("a paste on a section header goes to the box (default status), not a Mini-Group", JSON.stringify(await log("paste")) === JSON.stringify(["paste lib:1 (box) https://pasted.example/"]), JSON.stringify(await log("paste")));
  // Auto collapse: sections fold like Mini-Groups
  await fresh(BOXES, "window.__AUTO = true,");
  ok("Auto collapse: sections start folded", (await sections(1)).every((s) => !s.open), JSON.stringify((await sections(1)).map((s) => s.open)));
  // Learning status off: a box stored ON shows its Mini-Groups
  await fresh(BOXES, "window.__STATUS_OFF = true,");
  ok("Learning status off: a box stored ON shows its Mini-Groups", (await sections(1)).length === 0 && (await evaluate(`!!${box(1)}.querySelector('.vll-subgroup[data-subgroup="M"]')`)));
  }

  // --- Task 4: no link drag while ON (real mouse) ---
  await fresh(BOXES);
  const drag = async (from, to, steps = 16) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from[0], y: from[1] });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: from[0], y: from[1], button: "left", buttons: 1, clickCount: 1 });
    for (let k = 1; k <= steps; k++) {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from[0] + ((to[0] - from[0]) * k) / steps, y: from[1] + ((to[1] - from[1]) * k) / steps, button: "left", buttons: 1 });
      await sleep(30);
    }
    await sleep(250);
    const seen = await evaluate(`({ float: !!document.querySelector('.vll-drag-float'), gapInOn: !!${box(1)}.querySelector('.vll-drag-gap') })`);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: to[0], y: to[1], button: "left", buttons: 0, clickCount: 1 });
    await sleep(500);
    return seen;
  };
  const rowHead = (b, j) => `[...${box(b)}.querySelectorAll('.vll-row')][${j}].querySelector('.vll-row-head')`;
  const at = (sel, fx = 0.4) => evaluate(`(() => { const e = ${sel}; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return [r.left + r.width * ${fx}, r.top + r.height / 2]; })()`);
  // in the ON box: a press-and-move lifts nothing; a plain click still opens the row
  const r0 = await at(rowHead(1, 0));
  let seen = await drag(r0, [r0[0], r0[1] + 120]);
  ok("ON box: a press-and-move on a link lifts nothing", !seen.float && (await log("move")).length === 0, JSON.stringify(seen));
  // hovering a row in the ON box keeps the chevron: no grip says "drag me" when nothing drags
  const hv = await at(rowHead(1, 1));
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: hv[0], y: hv[1] });
  await sleep(250);
  const lead = await evaluate(`(() => { const h = ${rowHead(1, 1)}; return { grip: getComputedStyle(h.querySelector('.vll-row-grip')).display, chev: getComputedStyle(h.querySelector('.vll-chev')).display }; })()`);
  ok("ON box: a hovered row shows its chevron, not the drag grip", lead.grip === "none" && lead.chev !== "none", JSON.stringify(lead));
  await click(await at(rowHead(1, 0)));
  ok("ON box: a plain click still opens the link", await evaluate(`[...${box(1)}.querySelectorAll('.vll-row')][0].classList.contains('vll-open')`));
  await fresh(BOXES);
  // a link dragged from the OFF box over the ON box: no gap opens there, and nothing moves across
  const fromOff = await at(rowHead(0, 0));
  const overOn = await at(`${box(1)}.querySelector('.vll-status-section[data-status="done"] .vll-row-head')`);
  seen = await drag(fromOff, overOn, 24);
  ok("a link from an OFF box finds no drop place in an ON box", seen.float && !seen.gapInOn && (await log("across")).length === 0, `${JSON.stringify(seen)} ${JSON.stringify(await log("across"))}`);
  // the same over a FOLDED ON box's header (the box never built its rows): no mark, no move (review I1)
  await fresh(BOXES);
  await evaluate(`(__STATE.set('lib:1', true), __render(), true)`);
  await sleep(250);
  const fromOff2 = await at(rowHead(0, 0));
  const overFolded = await at(`${head(1)}.querySelector(':scope > .vll-count')`, 0.5);
  seen = await drag(fromOff2, overFolded, 24);
  const across2 = await log("across");
  ok("a link from an OFF box onto a folded ON box's header: no move", across2.length === 0, `${JSON.stringify(seen)} ${JSON.stringify(across2)}`);
  // the OFF box still drags (the other suites cover the rest), and the ON box drags by its header among the boxes
  await fresh(BOXES);
  // a box drags only with every box folded (attachBoxDrag's rule): fold both first
  await evaluate(`(__STATE.set('lib:0', true), __STATE.set('lib:1', true), __render(), true)`);
  await sleep(250);
  // (pressed on the count, as box-drag.mjs does: the title renames on a click)
  const onHead = await at(`${head(1)}.querySelector(':scope > .vll-count')`, 0.5);
  const offHead = await at(`${head(0)}.querySelector(':scope > .vll-count')`, 0.5);
  seen = await drag(onHead, [onHead[0], offHead[1] - 30], 20);
  ok("the ON box itself still drags among the boxes", seen.float, JSON.stringify(seen));

  await evaluate(`(window.__BOXES = undefined, window.__STATUSES = undefined, window.__STATUS_OFF = false, window.__AUTO = false, __STATE.clear(), __render(), true)`);
  console.log(out.join("\n"));
}
