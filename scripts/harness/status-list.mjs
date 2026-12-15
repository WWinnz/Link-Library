// Learning statuses read from one list (Part 1 plan 2026-12-13, spec
// docs/superpowers/specs/2026-12-10-link-tags-status-groups-edit-link-design.md "Manage status"):
// the row pill's name / icon / colour, its click order, Unknown, and the header count pills.
//   node cdp-run.mjs "skin=default" --size 1300x1400 --script status-list.mjs
const IN_PROGRESS = { id: "in-progress", name: "In progress", icon: "loader", colour: "blue" };
const DONE = { id: "done", name: "Done", icon: "check", colour: "green" };
// The harness only embeds icons the source names (build.mjs), so the custom status uses one of those
// ("link": the header's count pill). "circle" went with the header dots (Task 3).
const READING = { id: "reading", name: "Reading", icon: "link", colour: 200 };

export default async function ({ send, evaluate, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const click = async ([x, y]) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
    await sleep(120);
  };
  const box = (i) => `document.querySelectorAll('.vll-lib-body > .vll-lib-box')[${i}]`;
  const pills = (b) => evaluate(`[...${box(b)}.querySelectorAll('.vll-row .vll-status')].map((p) => ({
    cls: [...p.classList].filter((c) => c.startsWith('vll-st--')).join(' '), text: p.textContent.trim(), label: p.getAttribute('aria-label') }))`);
  const pillAt = (b, j) => evaluate(`(() => { const r = [...${box(b)}.querySelectorAll('.vll-row .vll-status')][${j}].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  const statusLog = () => evaluate(`window.__LOG.filter((l) => l.startsWith('status'))`);
  const U = (n, status) => ({ url: `https://st${n}.com/`, label: `St ${n}`, ...(status === undefined ? {} : { status }) });
  // Dispose the old boxes first, as Obsidian does on a re-render.
  const fresh = async (links, statuses, extra = "") => {
    await evaluate(`((window.__handles ?? []).forEach((h) => h.dispose()), window.__sHandle?.dispose(), true)`);
    await evaluate(`(window.__STATUSES = ${statuses ? JSON.stringify(statuses) : "undefined"}, window.__STATUS_OFF = false, ${extra}
      window.__BOXES = [{ title: "Box A", subgroups: ["M"], links: ${JSON.stringify(links)} }, { title: "Box B", links: [] }],
      __STATE.clear(), __STATE.set('lib:0', false), __STATE.set('lib:1', false), __render(), true)`);
    await sleep(200);
  };

  // 1. today's four
  await fresh([U(1), U(2, "extracted"), U(3, "done"), U(4, "archived"), U(5, "reviewed")]);
  let p = await pills(0);
  ok("default list: classes", JSON.stringify(p.map((x) => x.cls)) === JSON.stringify(["vll-st--blue", "vll-st--yellow", "vll-st--green", "vll-st--grey", "vll-st--unknown"]), JSON.stringify(p.map((x) => x.cls)));
  ok("default list: names", JSON.stringify(p.map((x) => x.text)) === JSON.stringify(["In progress", "Extracted", "Done", "Archived", "Unknown"]), JSON.stringify(p.map((x) => x.text)));
  const hints = ["In progress — click: Extracted", "Extracted (learned, not applied yet) — click: Done", "Done (applied) — click: Archived",
    "Archived (not used, kept as reference) — click: In progress"];
  ok("default list: tooltips name the next status", JSON.stringify(p.slice(0, 4).map((x) => x.label)) === JSON.stringify(hints), JSON.stringify(p.map((x) => x.label)));

  // 2. a custom list with a hue status
  await fresh([U(1, "reading"), U(2, "extracted"), U(3)], [IN_PROGRESS, READING, DONE]);
  p = await pills(0);
  ok("custom list: a hue status draws as Reading with vll-st--hue", p[0].text === "Reading" && p[0].cls === "vll-st--hue", JSON.stringify(p[0]));
  const vars = await evaluate(`(() => { const s = [...${box(0)}.querySelectorAll('.vll-row .vll-status')][0].style; return [s.getPropertyValue('--vll-st-fill-light'), s.getPropertyValue('--vll-st-ink-dark')]; })()`);
  ok("custom list: its colours are the tag colours at Normal", vars[0] === "hsl(200 60% 90%)" && vars[1] === "hsl(200 70% 82%)", JSON.stringify(vars));
  const colourIn = (theme) => evaluate(`(() => { document.body.classList.remove('theme-light', 'theme-dark'); document.body.classList.add('${theme}');
    return getComputedStyle([...${box(0)}.querySelectorAll('.vll-row .vll-status')][0]).color; })()`);
  const dark = await colourIn("theme-dark"), light = await colourIn("theme-light");
  await colourIn("theme-dark");
  ok("custom list: Light and Dark repaint without a re-render", dark !== light, `${dark} / ${light}`);
  ok("custom list: a status not in the list is Unknown", p[1].cls === "vll-st--unknown" && p[1].text === "Unknown", JSON.stringify(p[1]));
  await click(await pillAt(0, 1));
  ok("…and a click on it writes nothing", (await statusLog()).length === 0, JSON.stringify(await statusLog()));

  // 3. a click goes down the list, at once, one write per render
  await click(await pillAt(0, 2));
  p = await pills(0);
  ok("click follows the list: In progress → Reading at once", p[2].text === "Reading" && p[2].cls === "vll-st--hue", JSON.stringify(p[2]));
  await click(await pillAt(0, 2));
  ok("…one write per render", JSON.stringify(await statusLog()) === JSON.stringify(["status lib:0 2"]), JSON.stringify(await statusLog()));

  // 4. header counts as icon pills (Task 3)
  const boxHead = `${box(0)}.querySelector('.vll-block > .vll-head')`;
  const groupHead = `${box(0)}.querySelector('.vll-subgroup-head')`;
  const counts = (head) => evaluate(`[...${head}.querySelectorAll('.vll-stc')].map((e) => ({ k: e.dataset.k,
    n: e.querySelector('.vll-stc-num')?.textContent, shown: getComputedStyle(e).display !== 'none', label: e.getAttribute('aria-label') }))`);
  const shown = (c) => c.filter((x) => x.shown).map((x) => `${x.k} ${x.n}`).join(", ");
  const six = [U(1), { ...U(2), subgroup: "M" }, U(3, "extracted"), U(4, "done"), { ...U(5, "done"), subgroup: "M" }, U(6, "reviewed")];
  await fresh(six);
  const total = await evaluate(`(() => { const t = ${boxHead}.querySelector(':scope > .vll-count.vll-count-pill'); return t && [t.textContent.trim(), t.getAttribute('aria-label'), !!t.querySelector('svg')]; })()`);
  ok("box header: the total as a pill with the link icon", JSON.stringify(total) === JSON.stringify(["6", "6 links", true]), JSON.stringify(total));
  let c = await counts(boxHead);
  ok("box header: one pill per status in use, list order, unknown last", shown(c) === "in-progress 2, extracted 1, done 2, unknown 1", shown(c));
  const arch = c.find((x) => x.k === "archived");
  ok("box header: a status not in use is hidden", arch && !arch.shown && arch.n === "0", JSON.stringify(arch));
  ok("box header: each pill is named in its tooltip", JSON.stringify(c.filter((x) => x.shown).map((x) => x.label)) === JSON.stringify(["2 In progress", "1 Extracted", "2 Done", "1 Unknown status"]), JSON.stringify(c.map((x) => x.label)));
  const groupLabel = await evaluate(`${boxHead}.querySelector('.vll-status-counts')?.getAttribute('aria-label') ?? null`);
  ok("box header: the group's tooltip lists them all", groupLabel === "2 In progress · 1 Extracted · 2 Done · 1 Unknown status", groupLabel);
  ok("Mini-Group header: the same for its links", shown(await counts(groupHead)) === "in-progress 1, done 1", shown(await counts(groupHead)));
  // a click on the Mini-Group's In progress link moves one count in both headers, before any re-render
  await click(await evaluate(`(() => { const p = [...${box(0)}.querySelectorAll('.vll-subgroup .vll-row .vll-status')].find((e) => e.textContent.trim() === 'In progress');
    const r = p.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`));
  ok("click moves one count in the box header at once", shown(await counts(boxHead)) === "in-progress 1, extracted 2, done 2, unknown 1", shown(await counts(boxHead)));
  ok("…and in the Mini-Group header", shown(await counts(groupHead)) === "extracted 1, done 1", shown(await counts(groupHead)));
  // a list without In progress: keyless links count as unknown, never as the default
  await fresh([U(1), U(2), U(3, "done")], [READING, DONE]);
  ok("custom list without In progress: keyless links count as unknown", shown(await counts(boxHead)) === "done 1, unknown 2", shown(await counts(boxHead)));
  // the grey (Archived) count pill has a border like the others: grey sets no --vll-st, so a border
  // shorthand built on it would be dropped whole (the row's Archived pill had no border until 2026-12-13)
  await fresh([U(1, "archived"), U(2)]);
  const greyBorder = await evaluate(`(() => { const s = getComputedStyle(${boxHead}.querySelector('.vll-stc[data-k="archived"]')); return s.borderTopStyle + ' ' + s.borderTopWidth; })()`);
  ok("the Archived count pill has its border", greyBorder === "solid 1px", greyBorder);
  // (final review) the Mini-Group's total pill is the box's: same side padding and font size
  await fresh(six);
  const pillShape = (head) => evaluate(`(() => { const s = getComputedStyle(${head}.querySelector('.vll-count-pill')); return s.paddingLeft + ' ' + s.fontSize; })()`);
  const boxShape = await pillShape(boxHead), groupShape = await pillShape(groupHead);
  ok("the Mini-Group total pill has the box's padding and font size", boxShape === groupShape, `box ${boxShape} / Mini-Group ${groupShape}`);
  // (final review) a hue status's row pill and count pill have the border the plan gives them (the ink at 50 %)
  await fresh([U(1, "reading"), U(2)], [IN_PROGRESS, READING, DONE]);
  const hueBorders = await evaluate(`[${box(0)}.querySelector('.vll-row .vll-status.vll-st--hue'), ${boxHead}.querySelector('.vll-stc.vll-st--hue')]
    .map((e) => { const s = getComputedStyle(e); return s.borderTopStyle + ' ' + s.borderTopWidth; })`);
  ok("a hue status's row and count pills have their border", JSON.stringify(hueBorders) === JSON.stringify(["solid 1px", "solid 1px"]), JSON.stringify(hueBorders));
  // (Willy 2026-12-13, pick B) with box / Mini-Group tags the counts stay together: total, status pills, then tags
  await fresh(six);
  await evaluate(`(window.__BOXES[0].tags = ["test"], window.__BOXES[0].subgroupTags = { M: ["mg"] }, __render(), true)`);
  await sleep(200);
  const order = (head) => evaluate(`[...${head}.children].map((e) => e.classList.contains('vll-count-pill') ? 'total'
    : e.classList.contains('vll-status-counts') ? 'status' : e.classList.contains('vll-group-tags') ? 'tags' : null).filter(Boolean).join(' ')`);
  ok("box header: total, status pills, then tags", (await order(boxHead)) === "total status tags", await order(boxHead));
  ok("Mini-Group header: total, status pills, then tags", (await order(groupHead)) === "total status tags", await order(groupHead));
  // (Willy 2026-12-13) the row's Archived pill gets the border it never drew since 1.0
  await fresh([U(1, "archived")]);
  const rowGrey = await evaluate(`(() => { const s = getComputedStyle(${box(0)}.querySelector('.vll-row .vll-status.vll-st--grey')); return s.borderTopStyle + ' ' + s.borderTopWidth; })()`);
  ok("the row's Archived pill has its border", rowGrey === "solid 1px", rowGrey);
  // (Part 2) a new status list repaints an open box in place (the plugin calls refresh, no re-render):
  // the box header's count pills follow, not only the rows
  await fresh(six);
  await evaluate(`(window.__STATUSES = [{ id: "in-progress", name: "Started", icon: "loader", colour: "blue" }, { id: "done", name: "Done", icon: "check", colour: "green" }],
    window.__handles.forEach((h) => h.refresh()), true)`);
  await sleep(150);
  ok("refresh with a new list: the box header's counts follow", shown(await counts(boxHead)) === "in-progress 2, done 2, unknown 2" &&
    (await counts(boxHead)).find((x) => x.k === "in-progress")?.label === "2 Started", JSON.stringify(await counts(boxHead)));
  // (Part 2 Task 6) a keyless link once In progress is gone from the list says so and how to fix it;
  // a literal "" keeps today's message; a status id like an Object member gets a plain tooltip
  await fresh([U(1), U(2, "")], [READING, DONE]);
  const unk = await pills(0);
  // (final review I2, Willy pick A) In progress made again in Manage status gets its id back, so both ways work
  ok("a keyless link with no In progress listed says why", unk[0].label ===
    'No status, and "In progress" is not in your status list. Add In progress back in Settings → Manage status, or pick a status for it in Edit Link.', unk[0].label);
  ok("…a literal empty status keeps the newer-version message", /^Unknown status "". If a newer version/.test(unk[1].label ?? ""), unk[1].label);
  await fresh([U(1, "constructor")], [{ id: "constructor", name: "Constructor", icon: "loader", colour: "blue" }, DONE]);
  ok("a status named like an Object member gets a plain tooltip", (await pills(0))[0].label === "Constructor — click: Done", (await pills(0))[0].label);
  // Learning status off: the status pills go, the total stays
  await fresh(six, undefined, "window.__STATUS_OFF = true,");
  const vis = await evaluate(`[${boxHead}.querySelector('.vll-status-counts'), ${box(0)}.querySelector('.vll-row .vll-status'), ${boxHead}.querySelector('.vll-count-pill')]
    .map((e) => !!e && getComputedStyle(e).display !== 'none')`);
  ok("Learning status off: status pills hidden, the total pill shown", JSON.stringify(vis) === "[false,false,true]", JSON.stringify(vis));

  await evaluate(`(window.__BOXES = undefined, window.__STATUSES = undefined, window.__STATUS_OFF = false, __STATE.clear(), __render(), true)`);
  console.log(out.join("\n"));
}
