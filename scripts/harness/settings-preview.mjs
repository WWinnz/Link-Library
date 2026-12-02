// Part 4 Task 2: the settings previews (src/settingsPreview.ts) inside a fake Settings window
// (.modal-container > .modal.mod-settings > scrolling .vertical-tab-content) with Obsidian's app.css.
//   SHOT_DIR=<dir> node cdp-run.mjs "skin=default&theme=light" --size 1300x1000 [--dpr …] --script settings-preview.mjs
const KINDS = ["theme", "status", "live", "collapse", "auto", "tags"];
const COPY = {
  theme: ["PREVIEW · CLASSIC", "Changes every colour of the block, in light and dark mode."],
  status: ["PREVIEW", "Off hides the pills and the dots. Saved statuses are kept."],
  live: ["PREVIEW", "On adds this button to an open link. This is a drawing: nothing loads."],
  collapse: ["PREVIEW · WHEN A NOTE OPENS", "On: boxes open folded. Off: they open expanded."],
  auto: ["PREVIEW · TRY IT: MOVE THE POINTER OVER THE BOXES", "Works here even while the setting is off."],
  tags: ["PREVIEW", "Tags sit on boxes and Mini-Groups. One tag keeps one colour everywhere."]
};
const RINGS = { theme: [".vll-lib"], status: [".vll-status-dots", ".vll-status"], live: [".vll-live-btn"], collapse: [".vll-lib"], tags: [".vll-tags"] };

export default async function ({ evaluate, mouse, sleep, shot }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const J = JSON.stringify;
  for (let i = 0; i < 40 && !(await evaluate("window.__OBS_LOADED === true && !!window.__render").catch(() => false)); i++) await sleep(100);
  await evaluate(`(() => {
    document.querySelectorAll('.preview-panel').forEach((p) => p.remove());
    (window.__autoWires ?? []).forEach((w) => w.dispose());
    window.__net = []; window.__opened = 0; window.open = () => (window.__opened++, null);
    window.__errors = 0; window.addEventListener('error', () => window.__errors++);
    window.__srcs = [];
    new MutationObserver((ms) => ms.forEach((m) => { const s = m.target.getAttribute('src') ?? '';
      if (m.target.tagName === 'IMG' && /^https?:/.test(s)) __srcs.push(s); }))
      .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['src'] });
    // live document pointermove listeners (a leaked Auto collapse controller keeps one)
    window.__pm = 0;
    const add = Document.prototype.addEventListener, rem = Document.prototype.removeEventListener;
    Document.prototype.addEventListener = function (t, ...r) { if (t === 'pointermove') __pm++; return add.call(this, t, ...r); };
    Document.prototype.removeEventListener = function (t, ...r) { if (t === 'pointermove') __pm--; return rem.call(this, t, ...r); };
    window.__PS = { skin: 'default', showStatus: true, liveWebview: true, collapseBoxesByDefault: true };
    const mc = document.body.createDiv({ cls: 'modal-container mod-dim' });
    const modal = mc.createDiv({ cls: 'modal mod-settings' });
    modal.style.cssText = 'width: 940px; height: 900px; max-width: none; max-height: none;';
    const content = modal.createDiv({ cls: 'vertical-tab-content-container' }).createDiv({ cls: 'vertical-tab-content' });
    content.style.cssText = 'height: 860px; overflow-y: auto;';
    window.__content = content;
    window.__pv = {};
    for (const k of ${J(KINDS)}) {
      content.createDiv({ cls: 'setting-item', text: 'Setting ' + k });
      __pv[k] = vll.renderSettingPreview(content, k, () => __PS);
    }
    window.__P = (k) => document.querySelector('.vll-pv--' + k);
    window.__updateAll = () => Object.values(__pv).forEach((p) => p.update());
    window.__vis = (sel, k) => [...__P(k).querySelectorAll(sel)].filter((e) => e.getClientRects().length > 0).length;
    return true; })()`);
  await sleep(300);

  // (a) copy and skin classes
  for (const k of KINDS) {
    const got = await evaluate(`(() => { const p = __P(${J(k)}); return p ? [p.querySelector('.vll-pv-label')?.textContent, p.querySelector('.vll-pv-note')?.textContent, !!p.querySelector('.vll-root')] : null; })()`);
    ok(`(a) ${k}: label, note, a .vll-root`, J(got) === J([...COPY[k], true]), J(got));
  }
  // (b) rings: red, 2px, and not clipped by any ancestor up to the panel
  for (const [k, sels] of Object.entries(RINGS)) {
    const r = await evaluate(`(() => {
      const p = __P(${J(k)}), res = [];
      for (const s of ${J(sels)}) for (const el of p.querySelectorAll(s)) {
        if (!el.getClientRects().length) continue;
        const cs = getComputedStyle(el), b = el.getBoundingClientRect();
        const want = { l: b.left - 4, t: b.top - 4, r: b.right + 4, b: b.bottom + 4 };
        let clip = null;
        for (let a = el.parentElement; a && a !== p.parentElement; a = a.parentElement) {
          const s2 = getComputedStyle(a);
          if (s2.overflowX === 'visible' && s2.overflowY === 'visible') continue;
          const ar = a.getBoundingClientRect();
          if (ar.left > want.l + 0.5 || ar.top > want.t + 0.5 || ar.right < want.r - 0.5 || ar.bottom < want.b - 0.5) { clip = a.className; break; }
        }
        res.push({ s, c: cs.outlineColor, w: cs.outlineWidth, st: cs.outlineStyle, clip });
      }
      return res; })()`);
    const bad = r.filter((x) => x.c !== "rgb(229, 72, 77)" || x.w !== "2px" || x.st !== "solid" || x.clip);
    ok(`(b) ${k}: ${r.length} ringed, red 2px, unclipped`, r.length > 0 && bad.length === 0, J(bad.slice(0, 3)));
  }
  // (c) Theme follows the setting and Obsidian's mode
  const c0 = await evaluate("getComputedStyle(__P('theme').querySelector('.vll-lib-title')).color");
  await evaluate("(__PS.skin = 'aurora', __updateAll(), true)");
  const c1 = await evaluate("({ label: __P('theme').querySelector('.vll-pv-label').textContent, all: Object.keys(__pv).every((k) => __P(k).querySelector('.vll-root').classList.contains('vll-skin-aurora')) })");
  ok("(c) skin → Aurora: every preview follows, the label names it", c1.all && c1.label === "PREVIEW · AURORA", J(c1));
  await evaluate("(__PS.skin = 'default', __updateAll(), document.body.classList.replace('theme-light', 'theme-dark'), true)");
  const c2 = await evaluate("getComputedStyle(__P('theme').querySelector('.vll-lib-title')).color");
  await evaluate("(document.body.classList.replace('theme-dark', 'theme-light'), true)");
  ok("(c) Obsidian Dark: the preview draws Classic Dark", c2 !== c0, `${c0} → ${c2}`);
  // (d) Learning status
  await evaluate("(__PS.showStatus = false, __updateAll(), true)");
  const d0 = await evaluate("[__vis('.vll-status', 'status'), __vis('.vll-status-dots', 'status')]");
  await evaluate("(__PS.showStatus = true, __updateAll(), true)");
  const d1 = await evaluate("__vis('.vll-status', 'status')");
  ok("(d) status off: no pill or dot; on: 3 pills", J(d0) === "[0,0]" && d1 === 3, `${J(d0)} / ${d1}`);
  // (e) Live web previews
  const e1 = await evaluate("({ card: __vis('.vll-row.vll-open .vll-card', 'live'), btn: __vis('.vll-live-btn', 'live') })");
  await evaluate("(__PS.liveWebview = false, __updateAll(), true)");
  const e0 = await evaluate("({ card: __vis('.vll-row.vll-open .vll-card', 'live'), btn: __vis('.vll-live-btn', 'live') })");
  await evaluate("(__PS.liveWebview = true, __updateAll(), true)");
  ok("(e) live on: an open row with its card and the button; off: card, no button", J(e1) === J({ card: 1, btn: 1 }) && J(e0) === J({ card: 1, btn: 0 }), `${J(e1)} / ${J(e0)}`);
  // (f) Collapse boxes by default
  const f1 = await evaluate("__P('collapse').querySelectorAll('.vll-lib-box > .vll-block.vll-collapsed').length");
  await evaluate("(__PS.collapseBoxesByDefault = false, __updateAll(), true)");
  const f0 = await evaluate("__P('collapse').querySelectorAll('.vll-lib-box > .vll-block.vll-collapsed').length");
  await evaluate("(__PS.collapseBoxesByDefault = true, __updateAll(), true)");
  ok("(f) collapse on: 3 folded; off: none", f1 === 3 && f0 === 0, `${f1} / ${f0}`);

  // (g) Auto collapse, real mouse, inside the Settings scroller
  const away = { x: 1280, y: 980 };
  await evaluate("(__P('auto').scrollIntoView({ block: 'center' }), true)");
  await sleep(200);
  const ab = (i) => `__P('auto').querySelectorAll('.vll-lib-body > .vll-lib-box')[${i}]`;
  const openBoxes = () => evaluate(`[...__P('auto').querySelectorAll('.vll-lib-body > .vll-lib-box')].map((b, i) => b.querySelector(':scope > .vll-block').classList.contains('vll-collapsed') ? -1 : i).filter((i) => i >= 0)`);
  const headOf = (i) => evaluate(`(() => { const r = ${ab(i)}.querySelector('.vll-head .vll-count').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await mouse.move(away.x, away.y, 1); await sleep(200);
  let h = await headOf(1);
  await mouse.move(h.x, h.y, 2); await sleep(60);
  const g60 = await openBoxes();
  await sleep(200);
  const g260 = await openBoxes();
  ok("(g) rest on Tools: still folded at 60 ms, open by 260 ms", J(g60) === "[]" && J(g260) === "[1]", `${J(g60)} / ${J(g260)}`);
  h = await headOf(0);
  await mouse.move(h.x, h.y, 2); await sleep(300);
  ok("(g) rest on Reading: it opens, Tools folds", J(await openBoxes()) === "[0]", J(await openBoxes()));
  const mg = await evaluate(`(() => { const r = ${ab(0)}.querySelector('.vll-subgroup-head .vll-subgroup-title').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await mouse.move(mg.x, mg.y, 2); await sleep(300);
  ok("(g) rest on Papers: the Mini-Group opens", await evaluate(`!!${ab(0)}.querySelector('.vll-subgroup.vll-subgroup--open')`));
  await mouse.move(away.x, away.y, 2); await sleep(350);
  ok("(g) leave the preview: everything folds", J(await openBoxes()) === "[]" && !(await evaluate(`!!${ab(0)}.querySelector('.vll-subgroup.vll-subgroup--open')`)), J(await openBoxes()));
  // compensation inside the Settings scroller: Reading open above, pointer from its bottom edge into the gap
  h = await headOf(0);
  await mouse.move(h.x, h.y, 2); await sleep(350);
  const edge = await evaluate(`(() => { const r = ${ab(0)}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom - 3 }; })()`);
  await mouse.move(edge.x, edge.y, 1); await sleep(200);
  await evaluate(`(window.__RO = [], window.__RO0 = ${ab(1)}.getBoundingClientRect().top,
    window.__ro = new ResizeObserver(() => __RO.push(${ab(1)}.getBoundingClientRect().top)),
    __P('auto').querySelectorAll('.vll-lib-box').forEach((b) => __ro.observe(b)), true)`);
  const gap = await evaluate(`(() => { const a = ${ab(0)}.getBoundingClientRect(), b = ${ab(1)}.getBoundingClientRect(); return (a.bottom + b.top) / 2; })()`);
  await mouse.move(edge.x, gap, 1); await sleep(500);
  const drift = await evaluate(`(__ro.disconnect(), Math.max(0, ...[...__RO, ${ab(1)}.getBoundingClientRect().top].map((t) => Math.abs(t - __RO0))))`);
  ok("(g) Reading folds above the pointer: Tools stays put in the Settings scroller (±1px)", (await openBoxes()).length === 0 && drift <= 1, `drift ${drift.toFixed(1)}px, open ${J(await openBoxes())}`);
  // another modal (the tag manager) on top: the preview holds still
  await evaluate("(document.body.createDiv({ cls: 'modal-container', attr: { id: 'other-modal', style: 'position:static' } }), true)");
  h = await headOf(1);
  await mouse.move(h.x, h.y, 2); await sleep(350);
  ok("(g) a second modal open: nothing opens", J(await openBoxes()) === "[]", J(await openBoxes()));
  await evaluate("(document.getElementById('other-modal').remove(), true)");
  await mouse.move(away.x, away.y, 2); await sleep(300);

  // (h) real clicks everywhere change nothing and reach nothing
  const TARGETS = "button, .vll-title, .vll-lib-title, .vll-row-head, .vll-row-title, .vll-subgroup-head, .vll-tag, .vll-card, .vll-add-box, .vll-add-subgroup, .vll-status";
  const before = await evaluate(`Object.fromEntries(${J(KINDS)}.map((k) => [k, __P(k).innerHTML]))`);
  for (const k of KINDS) {
    const pts = await evaluate(`(() => { __P(${J(k)}).scrollIntoView({ block: 'center' });
      return [...__P(${J(k)}).querySelectorAll(${J(TARGETS)})].filter((e) => e.getClientRects().length).slice(0, 14)
        .map((e) => { const r = e.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 30), y: r.top + r.height / 2 }; }); })()`);
    await sleep(150);
    for (const p of pts) {
      if (p.y < 5 || p.y > 990) continue;
      await mouse.move(p.x, p.y, 1); await mouse.press(); await mouse.release(); await sleep(40);
    }
    await mouse.move(away.x, away.y, 1); await sleep(350);
  }
  const after = await evaluate(`Object.fromEntries(${J(KINDS)}.map((k) => [k, __P(k).innerHTML]))`);
  const changed = KINDS.filter((k) => k !== "auto" && before[k] !== after[k]);
  ok("(h) clicks: the five static previews are unchanged", changed.length === 0, J(changed));
  // every box renders a hidden .vll-paste-trap textarea; anything else is a field a click opened
  const h2 = await evaluate(`({ inputs: [...__content.querySelectorAll('input, textarea')].filter((e) => !e.classList.contains('vll-paste-trap')).map((e) => e.className).join(' ').length, openRowsAuto: __P('auto').querySelectorAll('.vll-row.vll-open').length,
    modals: document.querySelectorAll('body > .modal-container').length, net: __net.length, srcs: __srcs.length, webview: document.querySelectorAll('webview').length, opened: __opened })`);
  const fields = await evaluate(`[...__content.querySelectorAll('input, textarea')].map((e) => e.className)`);
  ok(`(h) clicks: no rename field (${fields.length} hidden paste fields), no row opened in the Auto preview, no new modal, nothing reached the web`, J(fields.filter((c) => c !== "vll-paste-trap")) === "[]" && J(h2) === J({ inputs: 0, openRowsAuto: 0, modals: 1, net: 0, srcs: 0, webview: 0, opened: 0 }), J(h2));

  // (i) the same samples outside the Settings window draw the same colours
  const sample = `(root) => { const q = (s) => root.querySelector(s); return [q('.vll-head .vll-title'), q('.vll-status'), q('.vll-tag'), q('.vll-icon-btn')]
    .map((e) => e ? [getComputedStyle(e).color, getComputedStyle(e).backgroundColor, getComputedStyle(e).borderTopColor] : null); }`;
  const inside = await evaluate(`(${sample})(__P('status')).concat((${sample})(__P('tags')))`);
  const outside = await evaluate(`(() => { const host = document.body.createDiv({ cls: 'markdown-preview-view pv-outside' });
    const a = vll.renderSettingPreview(host, 'status', () => __PS), b = vll.renderSettingPreview(host, 'tags', () => __PS);
    const r = (${sample})(host.querySelector('.vll-pv--status')).concat((${sample})(host.querySelector('.vll-pv--tags')));
    a.dispose(); b.dispose(); host.remove(); return r; })()`);
  ok("(i) inside Settings = in a note: title, pill, tag, icon button colours", J(inside) === J(outside), `${J(inside).slice(0, 200)} vs ${J(outside).slice(0, 200)}`);

  // (l) screenshots for a look: Light/Dark × Classic/Cozy
  for (const [mode, sk] of [["light", "default"], ["dark", "default"], ["light", "cozy"], ["dark", "cozy"]]) {
    await evaluate(`(document.body.classList.remove('theme-light', 'theme-dark'), document.body.classList.add('theme-${mode}'), __PS.skin = '${sk}', __updateAll(), __content.scrollTop = 0, true)`);
    await sleep(250);
    if (process.env.SHOT_DIR) for (const part of [0, 1, 2]) {
      await evaluate(`(__content.scrollTop = ${part} * 800, true)`); await sleep(120);
      await shot(`${process.env.SHOT_DIR}/settings-${sk}-${mode}-${part}.png`);
    }
  }
  await evaluate("(document.body.classList.remove('theme-dark'), document.body.classList.add('theme-light'), __PS.skin = 'default', __updateAll(), true)");

  // (j) dispose: everything goes, and building it ten times leaves one live controller
  const pm0 = await evaluate("__pm");
  await evaluate("(Object.values(__pv).forEach((p) => p.dispose()), true)");
  const j1 = await evaluate("({ left: __content.querySelectorAll('.vll-setting-preview').length, card: document.querySelectorAll('.vll-hover-card.is-visible').length, pm: __pm })");
  await mouse.move(400, 400, 3); await mouse.move(away.x, away.y, 3); await sleep(100);
  for (let i = 0; i < 10; i++) await evaluate("(vll.renderSettingPreview(__content, 'auto', () => __PS).dispose(), true)");
  await evaluate("(window.__last = vll.renderSettingPreview(__content, 'auto', () => __PS), true)");
  const pm1 = await evaluate("__pm");
  await evaluate("(__last.dispose(), true)");
  ok("(j) dispose: no preview, no hover card, no pointer listener left; 10 builds leave one", j1.left === 0 && j1.card === 0 && j1.pm === pm0 - 1 && pm1 === pm0 && (await evaluate("__errors")) === 0,
    `${J(j1)} pm0 ${pm0} pm1 ${pm1} errors ${await evaluate("__errors")}`);
  console.log(out.join("\n"));
}
