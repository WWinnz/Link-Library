// Paste where the pointer is (spec docs/superpowers/specs/2026-12-06-paste-at-pointer-design.md).
//   node cdp-run.mjs "skin=default[&os=win]" --size 1300x1400 [--dpr 0.9128709435462952] --script paste-pointer.mjs
// ?os=win draws as on Windows / Linux: the key name reads Ctrl.
export default async function ({ evaluate, sleep, mouse }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const J = JSON.stringify;
  const win = await evaluate("location.search.includes('os=win')");
  const KEY = win ? "Ctrl" : "Cmd";
  const rerender = async (js) => { await evaluate(`(${js}, __render(), true)`); await sleep(150); };

  // --- The empty state: a dashed box, centred, a topic line and a detail line (Willy, 2026-12-06) ---
  const empty = (sel) => evaluate(`(() => { const e = __q(${J(sel)}); if (!e) return null; const s = getComputedStyle(e);
    return { topic: e.querySelector('.vll-empty-topic')?.textContent ?? null, detail: e.querySelector('.vll-empty-detail')?.textContent ?? null,
      border: s.borderTopStyle, align: s.textAlign }; })()`);
  const emptyChecks = (tag, e) => {
    ok(`${tag}: there`, e !== null, "no element");
    if (!e) return;
    ok(`${tag}: topic "No links yet"`, e.topic === "No links yet", J(e));
    ok(`${tag}: detail names ${KEY}+V`, e.detail === `Please add a link, or paste one with ${KEY}+V.`, J(e));
    ok(`${tag}: a dashed box, centred`, e.border === "dashed" && e.align === "center", J(e));
  };
  await rerender("__STATE.clear(), __STATE.set('lib:3', false)"); // TripCrew: the box with no links
  emptyChecks("empty box", await empty(".vll-lib-body > .vll-lib-box:nth-child(4) .vll-empty"));
  await rerender("__STATE.clear(), __STATE.set('lib:0', false), window.__BOXES = [{ title: 'Reading', subgroups: ['Empty'], links: [{ url: 'https://a.com/' }] }]");
  emptyChecks("empty Mini-Group", await empty(".vll-subgroup-empty"));
  await rerender("window.__BOXES = undefined, __STATE.clear()");

  // --- Cmd/Ctrl+V adds to the box or Mini-Group under the pointer (spec: Paste rules) ---
  // Real mouse moves (pointermove), synthetic paste / key events on the focused element.
  const BAND = "Link Library: point at a Link Box or Mini-Group to add links there.";
  const box = (i) => `document.querySelectorAll('.vll-lib-body > .vll-lib-box')[${i}]`;
  const pointAt = async (expr, fx = 0.5, fy = 0.5) => {
    const p = await evaluate(`(() => { const e = ${expr}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect();
      return { x: r.left + r.width * ${fx}, y: r.top + r.height * ${fy} }; })()`);
    await mouse.move(p.x, p.y, 3);
    await sleep(30);
  };
  // A keyboard paste = the paste key, then the paste event, on the focused element. `key: false`
  // = a paste event alone (as from an editor's context menu).
  const keyEv = (key, meta, ctrl) => `new KeyboardEvent('keydown', { key: ${J(key)}, code: 'KeyV', metaKey: ${meta}, ctrlKey: ${ctrl}, bubbles: true, cancelable: true })`;
  const pasteEv = (text) => `(() => { const dt = new DataTransfer(); dt.setData('text/plain', ${J(text)}); return new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); })()`;
  const paste = (text, { key = true } = {}) => evaluate(`(() => { const t = document.activeElement ?? document.body;
    if (${key}) t.dispatchEvent(${keyEv("v", !win, win)});
    const e = ${pasteEv(text)}; t.dispatchEvent(e); return e.defaultPrevented; })()`);
  const keyJs = (meta, ctrl) => `(document.activeElement ?? document.body).dispatchEvent(${keyEv("v", meta, ctrl)})`;
  const reads = () => evaluate("window.__reads");
  const reset = () => evaluate("(__LOG.length = 0, __NOTICES.length = 0, document.activeElement?.blur(), true)");
  const seen = () => evaluate("({ log: __LOG.join(' / '), notices: __NOTICES.join(' / ') })");
  // A focused field / editor made for a check; preventScroll keeps the pointer where it was.
  const focusNew = (js) => evaluate(`(() => { document.querySelectorAll('.mk-probe').forEach((e) => e.remove()); ${js}; return true; })()`);
  const clearProbes = () => evaluate("(document.querySelectorAll('.mk-probe').forEach((e) => e.remove()), true)");
  const ungrouped = `[...${box(1)}.querySelectorAll('.vll-row')].find((r) => !r.closest('.vll-subgroup'))`;

  await rerender("__STATE.clear(), __STATE.set('lib:1', false)"); // Github Repo open; its Mini-Group Tools starts open
  await reset();
  await pointAt(`${box(1)}.querySelector('.vll-subgroup[data-subgroup="Tools"] .vll-row')`);
  let took = await paste("https://new1.com");
  let s = await seen();
  ok("(a) over a link in Mini-Group Tools: the links go there", took && s.log === "paste lib:1 Tools https://new1.com", J({ took, ...s }));

  await reset();
  await pointAt(ungrouped);
  await paste("https://new2.com");
  s = await seen();
  ok("(b) over an ungrouped link: the links go to the box", s.log === "paste lib:1 (box) https://new2.com", J(s));

  await reset();
  await pointAt(`${box(2)}.querySelector('.vll-head')`, 0.3);
  await paste("https://new3.com");
  await pointAt("document.querySelector('.standalone .vll-head')", 0.3);
  await paste("https://new4.com");
  s = await seen();
  ok("(c) over a folded box header, and over a standalone box: into that box", s.log === "paste lib:2 (box) https://new3.com / paste single:0 (box) https://new4.com", J(s));

  await reset();
  await pointAt("document.querySelector('.vll-lib-title')");
  took = await paste("https://new5.com");
  s = await seen();
  ok("(d) over the library's title band: nothing added, a Notice asks to point at a box", took && s.log === "" && s.notices === BAND, J({ took, ...s }));

  await reset();
  await focusNew("const ed = document.body.createDiv({ cls: 'cm-editor mk-probe' }); ed.dataset.file = 'note.md'; ed.createDiv({ cls: 'cm-content', attr: { contenteditable: 'true' } }).focus({ preventScroll: true })");
  await mouse.move(5, 5, 3);
  await sleep(30);
  took = await paste("https://new6.com");
  s = await seen();
  ok("(e) pointer away from every block, typing in the note: the paste is left to the editor", !took && s.log === "" && s.notices === "", J({ took, ...s }));

  await reset();
  await pointAt(ungrouped);
  await focusNew("document.body.createEl('input', { cls: 'mk-probe', type: 'text' }).focus({ preventScroll: true })");
  took = await paste("https://new7.com");
  s = await seen();
  ok("(f) typing in a text field, pointer over a box: left alone", !took && s.log === "", J({ took, ...s }));

  await reset();
  await focusNew("document.body.createDiv({ cls: 'modal-container mk-probe' }).createEl('input', { type: 'text' }).focus({ preventScroll: true })");
  took = await paste("https://new8.com");
  s = await seen();
  ok("(g) a dialog open, pointer over a box: left alone", !took && s.log === "", J({ took, ...s }));
  await clearProbes();

  await reset();
  await pointAt(ungrouped);
  await focusNew("const ed = document.body.createDiv({ cls: 'cm-editor mk-probe' }); ed.dataset.file = 'other.md'; ed.createDiv({ cls: 'cm-content', attr: { contenteditable: 'true' } }).focus({ preventScroll: true })");
  const other = await paste("https://new9.com");
  await evaluate("(document.querySelector('.cm-editor.mk-probe').dataset.file = 'note.md', true)");
  const same = await paste("https://new10.com");
  s = await seen();
  ok("(h) typing in another note: its paste; typing in this note: the box under the pointer", !other && same && s.log === "paste lib:1 (box) https://new10.com", J({ other, same, ...s }));
  await clearProbes();

  await reset();
  await pointAt(ungrouped);
  await evaluate("(window.__reads = 0, navigator.clipboard.readText = async () => (window.__reads++, 'https://k.com'), true)");
  await evaluate(`(${keyJs(!win, win)}, (() => { const dt = new DataTransfer(); dt.setData('text/plain', 'https://k1.com'); document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })(), true)`);
  await sleep(150);
  const both = { ...(await seen()), reads: await evaluate("window.__reads") };
  await evaluate(keyJs(!win, win));
  await sleep(150);
  const keyOnly = { ...(await seen()), reads: await evaluate("window.__reads") };
  ok("(i) the paste key and a paste event: added once, the clipboard not read again", both.log === "paste lib:1 (box) https://k1.com" && both.reads === 0, J(both));
  ok("(i) the paste key with no paste event: the clipboard is read once", keyOnly.log === "paste lib:1 (box) https://k1.com / paste lib:1 (box) https://k.com" && keyOnly.reads === 1, J(keyOnly));

  await reset();
  await evaluate(keyJs(win, !win)); // Ctrl on a Mac, Meta on Windows: not the paste key
  await sleep(150);
  s = await seen();
  ok("(j) the other modifier + V: not a paste, nothing read", s.log === "" && (await evaluate("window.__reads")) === 1, J(s));

  await reset();
  took = await paste("https://a.com\nRead this later: https://obsidian.md/ it is good");
  s = await seen();
  ok("(k) a link and a line of prose: nothing added, the Notice names the line",
    took && s.log === "" && s.notices === 'Link Library: nothing added. This line is not a link: "Read this later: https://obsidian.md/ it…"', J({ took, ...s }));

  // --- From the final review (2026-12-08) ---
  await reset();
  await pointAt(ungrouped);
  const noteEd = (inner) => `const ed = document.body.createDiv({ cls: 'cm-editor mk-probe' }); ed.dataset.file = 'note.md'; ${inner}.focus({ preventScroll: true })`;
  await focusNew(noteEd("ed.createEl('input', { type: 'text' })"));
  const inField = await paste("Reading list 2027");
  // Not Obsidian's own `.inline-title` class: app.css hides it unless the body has show-inline-title,
  // and a hidden element takes no focus. Any contenteditable that is not `.cm-content` stands in.
  await focusNew(noteEd("ed.createDiv({ cls: 'mk-inline-title', attr: { contenteditable: 'true' } })"));
  const focused = await evaluate("document.activeElement.className");
  const inTitle = await paste("Renamed note");
  s = await seen();
  ok("(m) a field inside the note's editor (a rename field in Live Preview, an inline-title-like field): left alone",
    focused === "mk-inline-title" && !inField && !inTitle && s.log === "" && s.notices === "", J({ focused, inField, inTitle, ...s }));
  await clearProbes();

  await reset();
  let r0 = await reads();
  await evaluate(`(document.body.dispatchEvent(${keyEv("k", !win, win)}), true)`); // Dvorak: the V key types k
  await sleep(150);
  const dvorak = { ...(await seen()), reads: (await reads()) - r0 };
  await evaluate(`(document.body.dispatchEvent(${keyEv("แ", !win, win)}), true)`); // Thai: the V key types แ
  await sleep(150);
  const thai = { ...(await seen()), reads: (await reads()) - r0 };
  ok("(n) another Latin layout's letter on the V key (Dvorak) is not paste; a Thai layout's V key is",
    dvorak.reads === 0 && dvorak.log === "" && thai.reads === 1 && thai.log === "paste lib:1 (box) https://k.com", J({ dvorak, thai }));

  await reset();
  r0 = await reads();
  await evaluate(`(document.body.dispatchEvent(${keyEv("v", !win, win)}), true)`);
  await sleep(120);
  const late = await evaluate(`(() => { const e = ${pasteEv("https://late.com")}; document.body.dispatchEvent(e); return e.defaultPrevented; })()`);
  await sleep(50);
  s = await seen();
  ok("(p) a paste event that comes after the clipboard was read: added once, the late event swallowed",
    late && (await reads()) - r0 === 1 && s.log === "paste lib:1 (box) https://k.com", J({ late, ...s }));

  await reset();
  r0 = await reads();
  await evaluate(`(() => { document.body.dispatchEvent(${keyEv("v", !win, win)});
    const f = document.body.createEl('input', { cls: 'mk-probe', type: 'text' }); f.focus({ preventScroll: true });
    f.dispatchEvent(${pasteEv("typed into a field")}); return true; })()`);
  await sleep(150);
  s = await seen();
  ok("(q) after the paste key, a paste event that is not ours: no clipboard read, nothing added", (await reads()) - r0 === 0 && s.log === "", J(s));
  await clearProbes();

  await reset();
  await pointAt(ungrouped);
  await evaluate("(document.documentElement.dispatchEvent(new MouseEvent('mouseleave')), true)");
  await focusNew(noteEd("ed.createDiv({ cls: 'cm-content', attr: { contenteditable: 'true' } })"));
  took = await paste("plain text for the note");
  s = await seen();
  ok("(r) the pointer left the window, then a paste typed into the note: left to the editor", !took && s.log === "" && s.notices === "", J({ took, ...s }));
  await clearProbes();

  await reset();
  await pointAt("document.querySelector('.vll-lib-title')");
  r0 = await reads();
  await evaluate(`(document.body.dispatchEvent(${keyEv("v", !win, win)}), true)`);
  await sleep(150);
  s = await seen();
  ok("(s) the paste key over the library band, no paste event: the band Notice, the clipboard not read",
    (await reads()) - r0 === 0 && s.log === "" && s.notices === BAND, J(s));

  await sleep(1100); // well past the paste key of (s)
  await reset();
  await pointAt(ungrouped);
  took = await paste("https://menu.com", { key: false });
  s = await seen();
  ok("(o) a paste event with no paste key (the editor's context menu): left alone", !took && s.log === "", J({ took, ...s }));

  // --- Found by section E (TC-23, 2026-12-09): Obsidian's Settings window forwards its keydown and
  // paste to the main window as untrusted events whose target stays in the Settings window. With
  // the main window's pointer still over a box, the box took the paste and the search field got nothing.
  await reset();
  await pointAt(ungrouped);
  r0 = await reads();
  const fwd = await evaluate(`(() => {
    const frame = document.body.createEl('iframe', { cls: 'mk-probe' });
    const field = frame.contentDocument.body.appendChild(frame.contentDocument.createElement('input'));
    field.focus();
    const forward = (e) => { Object.defineProperty(e, 'target', { value: field }); window.dispatchEvent(e); return e.defaultPrevented; };
    return { key: forward(${keyEv("v", !win, win)}), paste: forward(${pasteEv("hello")}) };
  })()`);
  await sleep(150);
  s = await seen();
  ok("(t) a paste forwarded from another window (Obsidian's Settings): left alone, nothing read",
    !fwd.key && !fwd.paste && (await reads()) - r0 === 0 && s.log === "" && s.notices === "", J({ fwd, reads: (await reads()) - r0, ...s }));
  await clearProbes();

  const pill = await evaluate("({ traps: document.querySelectorAll('.vll-paste-trap').length, text: [...document.querySelectorAll('body *')].some((e) => !e.childElementCount && e.textContent.trim() === 'Paste Link') })");
  ok("(l) no Paste Link pill anywhere", pill.traps === 0 && !pill.text, J(pill));

  console.log(out.join("\n"));
}
