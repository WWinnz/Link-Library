// Part 4 Task 3: a preview inside Obsidian's own setting row (app.css), as the settings tab adds it:
// a toggle row (.mod-toggle, laid out in a row) and a dropdown row (laid out in a column).
//   SHOT_DIR=<dir> node cdp-run.mjs "skin=default&theme=light" --size 1300x1000 [--dpr …] --script settings-tab.mjs
export default async function ({ evaluate, sleep, shot, mouse }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const J = JSON.stringify;
  for (let i = 0; i < 40 && !(await evaluate("window.__OBS_LOADED === true && !!window.__render").catch(() => false)); i++) await sleep(100);
  const r = await evaluate(`(() => {
    document.querySelectorAll('.preview-panel').forEach((p) => p.remove());
    (window.__autoWires ?? []).forEach((w) => w.dispose());
    const PS = { skin: 'default', showStatus: true, liveWebview: true, collapseBoxesByDefault: true };
    const tab = document.body.createDiv({ cls: 'vertical-tab-content' });
    tab.style.cssText = 'width: 760px; margin: 20px;';
    // the DOM Obsidian's Setting builds (name + description, then the control)
    const row = (mod, desc, control) => {
      const item = tab.createDiv({ cls: ['setting-item', ...(mod ? [mod] : [])] });
      const info = item.createDiv({ cls: 'setting-item-info' });
      info.createDiv({ cls: 'setting-item-name', text: 'A setting' });
      info.createDiv({ cls: 'setting-item-description', text: desc });
      control(item.createDiv({ cls: 'setting-item-control' }));
      return item;
    };
    const long = 'Show a status on every link (In progress, Extracted, Done, Archived) and how many links have each on the box and Mini-Group headers. Turning this off only hides it.';
    const toggle = row('mod-toggle', long, (c) => c.createDiv({ cls: 'checkbox-container is-enabled' }).createEl('input', { type: 'checkbox' }));
    const drop = row(null, 'The look of every link library.', (c) => c.createEl('select', { cls: 'dropdown' }).createEl('option', { text: 'Classic' }));
    const auto = row('mod-toggle', 'Auto collapse.', (c) => c.createDiv({ cls: 'checkbox-container' }).createEl('input', { type: 'checkbox' }));
    const live = row('mod-toggle', 'Live web previews.', (c) => c.createDiv({ cls: 'checkbox-container' }).createEl('input', { type: 'checkbox' }));
    for (const [el, kind] of [[toggle, 'status'], [drop, 'theme'], [auto, 'auto'], [live, 'live']]) {
      el.addClass('vll-setting-with-preview');
      vll.renderSettingPreview(el, kind, () => PS);
    }
    window.__tab = tab;
    const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
    return [toggle, drop].map((item) => {
      const cs = getComputedStyle(item), pad = parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
      return { item: box(item), pad, info: box(item.querySelector('.setting-item-info')), control: box(item.querySelector('.setting-item-control')),
        prev: box(item.querySelector('.vll-setting-preview')) };
    }); })()`);
  await sleep(200);
  const [t, d] = r;
  ok("toggle row: the toggle stays on the name's line, at the right", t.control.t < t.info.b && t.control.r > t.item.r - t.pad - 2, J(t));
  // as Obsidian draws a toggle row without a preview: the description takes the width the toggle leaves
  ok("toggle row: the description keeps the row's width (as without a preview)", t.info.r - t.info.l >= t.item.r - t.item.l - 2 * t.pad - 120, `info ${(t.info.r - t.info.l).toFixed(0)}px of ${(t.item.r - t.item.l - 2 * t.pad).toFixed(0)}px`);
  ok("toggle row: the preview sits below name, description and toggle, full width", t.prev.t >= Math.max(t.info.b, t.control.b) && Math.abs(t.prev.l - (t.item.l + t.pad)) <= 2 && Math.abs(t.prev.r - (t.item.r - t.pad)) <= 2, J(t));
  ok("dropdown row: the preview sits below the control, full width", d.prev.t >= Math.max(d.info.b, d.control.b) && Math.abs(d.prev.l - (d.item.l + d.pad)) <= 2 && Math.abs(d.prev.r - (d.item.r - d.pad)) <= 2, J(d));
  if (process.env.SHOT_DIR) await shot(`${process.env.SHOT_DIR}/settings-tab.png`);

  // (T) Obsidian 1.13+ moves Tab itself through the focusable elements inside .setting-item rows
  // (getTabSequence, Obsidian 1.15.1: not [disabled], not [tabindex="-1"]) and calls focus() on the
  // next one; an inert one never takes it, so Tab sticks. No preview element may be in that list,
  // also after the Auto collapse preview builds its rows on hover.
  const seq = `[...__tab.querySelectorAll('.setting-item')].flatMap((it) => [...it.querySelectorAll('a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]')])
    .filter((e) => !e.matches('[disabled], [tabindex="-1"]'))`;
  const inPrev = () => evaluate(`${seq}.filter((e) => e.closest('.vll-setting-preview')).map((e) => e.className || e.tagName).slice(0, 6)`);
  const t0 = await inPrev();
  await evaluate("(__tab.querySelector('.vll-pv--auto').scrollIntoView({ block: 'center' }), true)");
  await sleep(150);
  const ah = await evaluate("(() => { const r = __tab.querySelector('.vll-pv--auto .vll-lib-body > .vll-lib-box .vll-head .vll-count').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
  await mouse.move(1280, 980, 1); await sleep(100); await mouse.move(ah.x, ah.y, 2); await sleep(350);
  const opened = await evaluate("__tab.querySelectorAll('.vll-pv--auto .vll-row').length");
  const t1 = await inPrev();
  ok("(T) Tab: no element of any preview is in Obsidian's Tab sequence", J(t0) === "[]", `${(await evaluate(`${seq}.filter((e) => e.closest('.vll-setting-preview')).length`))} stops, e.g. ${J(t0)}`);
  ok("(T) Tab: still none after the Auto preview built its rows", opened > 0 && J(t1) === "[]", `rows ${opened}, ${J(t1)}`);
  await mouse.move(1280, 980, 2); await sleep(300);
  ok("(T) screen readers skip the samples", await evaluate("[...__tab.querySelectorAll('.vll-pv-sample')].every((s) => s.getAttribute('aria-hidden') === 'true')"));

  // (F) the sample draws with a note's text font and line height (here a text font unlike the UI font)
  const f = await evaluate(`(() => {
    document.body.style.setProperty('--font-text-override', 'Georgia, serif');
    const note = document.body.createDiv({ cls: 'markdown-preview-view' }).createDiv({ cls: 'markdown-rendered' }).createDiv({ cls: 'block-language-link-library' });
    note.parentElement.parentElement.style.width = '700px';
    const cfg = vll.parseFence(JSON.stringify({ title: 'Reading', links: [{ url: 'https://example.com/' }] })).box;
    vll.renderLibrary(note, cfg, { ...makeDeps(cfg, 'fx:0', false, undefined), offline: true });
    const pick = (root) => { const e = root.querySelector('.vll-row-title'), c = getComputedStyle(e); return [c.fontFamily, c.lineHeight, c.fontSize]; };
    const r = { note: pick(note), settings: pick(__tab.querySelector('.vll-pv--live')) };
    note.parentElement.parentElement.remove();
    document.body.style.removeProperty('--font-text-override');
    return r; })()`);
  ok("(F) a preview's row title: same font, line height and size as in a note", J(f.note) === J(f.settings), J(f));
  console.log(out.join("\n"));
}
