// Part 4 — the link tag (spec "The link tag (one per link)"): the chip after a link's name, the tag
// icon on every row, and the picker. Real mouse.
//   node cdp-run.mjs "skin=default" --size 1300x900 --script link-tag.mjs
export default async function ({ send, evaluate, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const click = async (p) => {
    if (!p) return;
    const [x, y] = p;
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
    await sleep(120);
  };
  const key = async (k, code, text = "") => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: { Enter: 13, Escape: 27 }[k] ?? 0, text });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code });
    await sleep(120);
  };
  const type = async (s) => { for (const ch of s) await send("Input.dispatchKeyEvent", { type: "char", text: ch }); await sleep(60); };
  const box = `document.querySelector('.vll-lib-body > .vll-lib-box')`;
  const row = (i) => `[...${box}.querySelectorAll('.vll-row')][${i}]`;
  const at = (sel) => evaluate(`(() => { const e = ${sel}; if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  const log = () => evaluate(`window.__LOG.filter((l) => l.startsWith('link-tag'))`);
  const picker = `document.querySelector('.vll-tag-picker')`;
  const LINKS = [{ url: "https://github.com/obra/superpowers", tag: "Agent" }, { url: "https://x.com/" }];
  const fresh = async (extra = {}) => {
    await evaluate(`((window.__handles ?? []).forEach((h) => h.dispose()), window.__sHandle?.dispose(), true)`);
    await evaluate(`(window.__KNOWN = ["Agent", "Tool", "Design"], window.__STATUSES = undefined, window.__STATUS_OFF = false,
      window.__BOXES = [${JSON.stringify({ title: "Repos", links: LINKS, ...extra })}], __STATE.clear(), __STATE.set('lib:0', false), __render(), true)`);
    await sleep(250);
  };

  // the row: chip after the name (only when tagged), the tag icon first in the row's icons
  await fresh();
  try {
  const shape = await evaluate(`[0, 1].map((i) => { const r = ${row(0)}.parentElement.children[i] && [...${box}.querySelectorAll('.vll-row')][i]; const t = r.querySelector('.vll-row-title');
    const chip = t.nextElementSibling?.classList.contains('vll-row-tag') ? t.nextElementSibling.textContent.trim() : null;
    const icons = [...r.querySelectorAll('.vll-trail > button')].map((b) => b.getAttribute('aria-label')); return { chip, icons }; })`);
  ok("a tagged row shows its chip right after the name; an untagged one none", shape[0].chip === "Agent" && shape[1].chip === null, JSON.stringify(shape));
  ok("every row: the tag icon first, then copy, edit, delete", shape[0].icons.join("|") === "Tag: Agent|Copy link|Edit link|Delete link" && shape[1].icons.join("|") === "Add a tag|Copy link|Edit link|Delete link", JSON.stringify(shape));
  ok("the chip has the tag's colours (applyTagColour)", await evaluate(`!!${row(0)}.querySelector('.vll-row-tag .vll-tag')?.style.getPropertyValue('--vll-tag-fill-dark')`));

  // the picker from the icon of the untagged row
  await click(await at(`${row(1)}.querySelector('.vll-trail > button')`));
  await sleep(150);
  const p1 = await evaluate(`(() => { const p = ${picker}; if (!p) return null; return { title: p.querySelector('.vll-tp-title')?.textContent, sub: p.querySelector('.vll-tp-sub')?.textContent,
    chips: [...p.querySelectorAll('.vll-tp-chips > button')].map((c) => c.textContent.trim()), on: p.querySelectorAll('.vll-tp-chips > button.is-on').length,
    focus: document.activeElement === p.querySelector('input'), remove: !!p.querySelector('.vll-tp-remove') }; })()`);
  ok("the icon opens the picker: title, line, every tag as a chip, the field focused, no Remove tag", !!p1 && p1.title === "Tag for this link" && p1.sub === "One tag per link. Click one, or type a new one."
    && p1.chips.join("|") === "Agent|Tool|Design" && p1.on === 0 && p1.focus && !p1.remove, JSON.stringify(p1));
  const below = await evaluate(`(() => { const a = ${row(1)}.querySelector('.vll-trail > button').getBoundingClientRect(), p = ${picker}.getBoundingClientRect(); return p.top >= a.bottom - 1 && p.right <= innerWidth && p.left >= 0; })()`);
  ok("…under the icon, inside the window", below);
  await click(await at(`[...${picker}.querySelectorAll('.vll-tp-chips > button')][1]`));
  ok("a chip click sets that tag at once and closes the picker", (await log()).join() === "link-tag lib:0 1 Tool" && !(await evaluate(`!!${picker}`)), JSON.stringify(await log()));

  // the picker from the chip of the tagged row: current ✓, Remove tag, the row stays closed
  await evaluate(`(window.__LOG.length = 0, true)`);
  await click(await at(`${row(0)}.querySelector('.vll-row-tag')`));
  const p2 = await evaluate(`(() => { const p = ${picker}; return p && { on: [...p.querySelectorAll('.vll-tp-chips > button.is-on')].map((c) => c.textContent.trim()), check: !!p.querySelector('.vll-tp-chips > button.is-on svg'), remove: !!p.querySelector('.vll-tp-remove'), open: ${row(0)}.classList.contains('vll-open'), picked: ${row(0)}.classList.contains('vll-row--selected') }; })()`);
  ok("the chip opens the picker (current marked ✓, Remove tag); the row neither opens nor gets picked", !!p2 && p2.on.join() === "Agent" && p2.check && p2.remove && !p2.open && !p2.picked, JSON.stringify(p2));
  await type("design");
  await key("Enter", "Enter", "\r");
  ok("typing a known tag in another case + Enter sets it with its own spelling", (await log()).join() === "link-tag lib:0 0 Design" && !(await evaluate(`!!${picker}`)), JSON.stringify(await log()));
  await evaluate(`(window.__LOG.length = 0, true)`);
  await click(await at(`${row(0)}.querySelector('.vll-row-tag')`));
  await type("Research");
  await key("Enter", "Enter", "\r");
  ok("a new tag typed + Enter is set", (await log()).join() === "link-tag lib:0 0 Research", JSON.stringify(await log()));
  await evaluate(`(window.__LOG.length = 0, true)`);
  await click(await at(`${row(0)}.querySelector('.vll-row-tag')`));
  await click(await at(`${picker}.querySelector('.vll-tp-remove')`));
  ok("Remove tag removes it at once", (await log()).join() === "link-tag lib:0 0 null" && !(await evaluate(`!!${picker}`)), JSON.stringify(await log()));

  // closing without a change
  await evaluate(`(window.__LOG.length = 0, true)`);
  await click(await at(`${row(1)}.querySelector('.vll-trail > button')`));
  await key("Escape", "Escape");
  ok("Esc closes the picker, nothing written", !(await evaluate(`!!${picker}`)) && (await log()).length === 0);
  await click(await at(`${row(1)}.querySelector('.vll-trail > button')`));
  await click([20, 20]);
  ok("a click outside closes it, nothing written, and does nothing else", !(await evaluate(`!!${picker}`)) && (await log()).length === 0);

  // near the bottom of the window: it opens above the icon, still inside
  await evaluate(`(window.__BOXES = [${JSON.stringify({ title: "Long", links: Array.from({ length: 40 }, (_, i) => ({ url: `https://l${i}.com/`, ...(i % 3 ? {} : { tag: "Tool" }) })) })}], __STATE.set('lib:0', false), __render(), true)`);
  await sleep(250);
  const low = await evaluate(`(() => { const rows = [...${box}.querySelectorAll('.vll-row')]; const r = rows.find((x) => { const b = x.getBoundingClientRect(); return b.bottom > innerHeight - 60 && b.bottom < innerHeight; }); if (!r) return null;
    const b = r.querySelector('.vll-trail > button').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
  await click(low);
  const inside = await evaluate(`(() => { const p = ${picker}?.getBoundingClientRect(); return p ? { top: Math.round(p.top), bottom: Math.round(p.bottom), h: innerHeight } : null; })()`);
  ok("near the bottom it stays inside the window", !!low && !!inside && inside.top >= 0 && inside.bottom <= inside.h, JSON.stringify({ low, inside }));
  await key("Escape", "Escape");

  // review fixes (Part 4 review): the field's text is 14px; the current chip doesn't react to hover
  await fresh();
  await click(await at(`${row(0)}.querySelector('.vll-row-tag')`));
  const look = await evaluate(`(() => { const p = ${picker}; const i = p.querySelector('input'); const on = p.querySelector('.vll-tp-chips > button.is-on');
    return { font: parseFloat(getComputedStyle(i).fontSize), on: !!on }; })()`);
  ok("the field's text is 14px or more (review I2)", look.font >= 14, JSON.stringify(look));
  const onChip = await evaluate(`(() => { const r = ${picker}.querySelector('.vll-tp-chips > button.is-on').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  const restBorder = await evaluate(`getComputedStyle(${picker}.querySelector('.vll-tp-chips > button.is-on')).borderTopColor`);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: onChip[0], y: onChip[1] });
  await sleep(200);
  const hoverBorder = await evaluate(`getComputedStyle(${picker}.querySelector('.vll-tp-chips > button.is-on')).borderTopColor`);
  ok("the current tag's chip doesn't react to hover (spec: the one already chosen doesn't react)", restBorder === hoverBorder, `${restBorder} → ${hoverBorder}`);
  await key("Escape", "Escape");

  // review I3: the picker opens at once with the tags known so far and fills in when the slow list
  // arrives; a row redrawn meanwhile opens nothing; an icon above the window keeps it inside
  await evaluate(`(window.__KNOWN_DELAY = 900, true)`);
  await fresh();
  const t0 = Date.now();
  await click(await at(`${row(1)}.querySelector('.vll-trail > button')`));
  const early = await evaluate(`(() => { const p = ${picker}; return p ? [...p.querySelectorAll('.vll-tp-chips > button')].map((c) => c.textContent.trim()) : null; })()`);
  ok("a slow tag list: the picker opens at once", !!early && Date.now() - t0 < 700, JSON.stringify(early));
  await sleep(1100);
  const late = await evaluate(`[...(${picker}?.querySelectorAll('.vll-tp-chips > button') ?? [])].map((c) => c.textContent.trim())`);
  ok("…and shows every tag once the list arrives", late.join("|") === "Agent|Tool|Design", JSON.stringify(late));
  await key("Escape", "Escape");
  await click(await at(`${row(1)}.querySelector('.vll-trail > button')`));
  // the write's re-render while the slow list is on its way: as main.ts's render child, the old handles
  // are disposed first (LibraryRenderChild.onunload → dispose)
  await evaluate(`((window.__handles ?? []).forEach((h) => h.dispose()), __render(), true)`);
  await sleep(1200);
  ok("a row redrawn while it waited: no picker left behind", !(await evaluate(`!!${picker}`)));
  await evaluate(`(window.__KNOWN_DELAY = 0, true)`);

  await key("Escape", "Escape"); // (nothing should be open; a left-behind picker would cover the box)
  // review I1: with Auto collapse on, moving onto the picker (outside the block) doesn't fold the box
  await evaluate(`((window.__handles ?? []).forEach((h) => h.dispose()), window.__AUTO = true, __AUTO_STORE.clear(), __STATE.clear(),
    window.__BOXES = [${JSON.stringify({ title: "Repos", links: LINKS })}], __render(), true)`);
  await sleep(250);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1250, y: 880 }); // away from every block first
  await sleep(300);
  const headP = await at(`${box}.querySelector('.vll-head > .vll-count')`);
  for (const [dx, dy] of [[-40, 0], [0, 0]]) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: headP[0] + dx, y: headP[1] + dy }); await sleep(60); }
  await sleep(450);
  const openNow = await evaluate(`!${box}.querySelector('.vll-block.vll-collapsed')`);
  ok("Auto collapse: the box opens under the pointer (setup)", openNow, JSON.stringify(await evaluate(`({ rows: ${box}.querySelectorAll('.vll-row').length, head: ${JSON.stringify(headP)}, at: document.elementFromPoint(${headP[0]}, ${headP[1]})?.className })`)));
  const icon = await evaluate(`(() => { const b = ${row(1)}?.querySelector('.vll-trail > button'); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  if (!icon) throw new Error("no row icon under Auto collapse");
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: icon[0], y: icon[1] });
  await sleep(150);
  await click(icon);
  const chipP = await evaluate(`(() => { const c = ${picker}?.querySelector('.vll-tp-chips > button'); if (!c) return null; const r = c.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  if (chipP) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: chipP[0], y: chipP[1] }); await sleep(700); }
  const stillOpen = await evaluate(`!${box}.querySelector('.vll-block.vll-collapsed') && !!${picker}`);
  ok("Auto collapse: the pointer on the picker keeps the box open (review I1)", openNow && !!chipP && stillOpen, JSON.stringify({ openNow, chipP, stillOpen }));
  await key("Escape", "Escape");
  await evaluate(`(window.__AUTO = false, __AUTO_STORE.clear(), true)`);

  // a box sorted by Learning status draws the chip and the icon the same
  await fresh({ groupBy: "status" });
  const sorted = await evaluate(`(() => { const r = [...${box}.querySelectorAll('.vll-row')].find((x) => x.querySelector('.vll-row-tag')); return r ? r.querySelector('.vll-trail > button').getAttribute('aria-label') : null; })()`);
  ok("sorted by Learning status: the chip and the tag icon are there too", sorted === "Tag: Agent", String(sorted));
  } catch (e) {
    ok("the suite runs to the end", false, String(e.stack).split("\n").filter((l) => /link-tag\.mjs|Error/.test(l)).join(" | ").slice(0, 400));
  }

  await evaluate(`(window.__BOXES = undefined, window.__KNOWN = undefined, __STATE.clear(), __render(), true)`);
  console.log(out.join("\n"));
}
