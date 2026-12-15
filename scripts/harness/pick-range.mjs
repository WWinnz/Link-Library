// Shift+click picks a run, Backspace / Delete asks to delete the picks (spec
// docs/superpowers/specs/2026-12-11-pick-a-range-and-delete-key-design.md), with real mouse and keys.
//   node cdp-run.mjs "skin=default" --size 1300x1400 --script pick-range.mjs
// The harness has no CodeMirror: "the key reaches the note" is read as "the key was not cancelled".
const CTRL = 2, META = 4, SHIFT = 8;
const L = (n) => ({ url: `https://pick${n}.com/`, label: `Pick ${n}` });

export default async function ({ send, evaluate, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const click = async (x, y, modifiers = 0) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1, modifiers });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1, modifiers });
    await sleep(120);
  };
  const KEYS = { Backspace: 8, Delete: 46, Escape: 27 };
  const press = async (key) => {
    await evaluate(`(window.__reached = false, true)`);
    const code = KEYS[key];
    if (code) {
      await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code: key, windowsVirtualKeyCode: code });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: code });
    } else {
      const k = key.toUpperCase().charCodeAt(0);
      await send("Input.dispatchKeyEvent", { type: "keyDown", key, code: "Key" + key.toUpperCase(), text: key, windowsVirtualKeyCode: k });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key, code: "Key" + key.toUpperCase(), windowsVirtualKeyCode: k });
    }
    await sleep(120);
  };
  const box = (i) => `document.querySelectorAll('.vll-lib-body > .vll-lib-box')[${i}]`;
  const row = (b, j, part = ".vll-row-spacer") => evaluate(`(() => { const r = [...${box(b)}.querySelectorAll('.vll-row')][${j}].querySelector(${JSON.stringify(part)}).getBoundingClientRect(); return [r.left + Math.min(12, r.width / 2), r.top + r.height / 2]; })()`);
  const picked = (b) => evaluate(`[...${box(b)}.querySelectorAll('.vll-row.vll-row--selected')].map((r) => Number(r.dataset.index))`);
  const log = () => evaluate(`window.__LOG.filter((l) => l.startsWith('bulk-delete'))`);
  // Dispose the old boxes first, as Obsidian does on a re-render (their key listeners go with them).
  const fresh = async () => {
    await evaluate(`((window.__handles ?? []).forEach((h) => h.dispose()), window.__sHandle?.dispose(), true)`);
    await evaluate(`(window.__BOXES = [{ title: "Box A", links: [${[1, 2, 3, 4, 5, 6].map((n) => JSON.stringify(L(n))).join(",")}] }, { title: "Box B", links: [${JSON.stringify(L(7))}, ${JSON.stringify(L(8))}] }], __STATE.clear(), __STATE.set('lib:0', false), __STATE.set('lib:1', false), __render(), true)`);
    await sleep(200);
  };
  // The note's editor takes keys at their target (here the body, which has the focus): whether the
  // last key got there, and whether it arrived cancelled.
  await evaluate(`(document.body.addEventListener('keydown', (e) => { window.__reached = true; window.__lastPrevented = e.defaultPrevented; }), true)`);
  const reachedNote = () => evaluate(`window.__reached === true && window.__lastPrevented === false`);

  // 1. Cmd+click row 0, Shift+click row 4: 0..4; Cmd+Shift+click row 2 from the same anchor: 0..2
  await fresh();
  await click(...(await row(0, 0)), META);
  await click(...(await row(0, 4)), SHIFT);
  ok("Shift+click picks the run from the anchor", JSON.stringify(await picked(0)) === "[0,1,2,3,4]", JSON.stringify(await picked(0)));
  await click(...(await row(0, 2, ".vll-row-title")), META | SHIFT);
  ok("Cmd+Shift+click on a title, same anchor: the run shrinks", JSON.stringify(await picked(0)) === "[0,1,2]", JSON.stringify(await picked(0)));
  // 2. Backspace asks for exactly the picks, sorted; the key is cancelled
  await press("Backspace");
  ok("Backspace asks to delete the picks, sorted", JSON.stringify(await log()) === JSON.stringify(["bulk-delete lib:0 0,1,2"]), JSON.stringify(await log()));
  ok("…and the Backspace never reaches the note", !(await reachedNote()));
  // 3. a letter drops the picks and is not cancelled
  await press("q");
  ok("a typed letter drops the picks", (await picked(0)).length === 0, JSON.stringify(await picked(0)));
  ok("…and the letter reaches the note", await reachedNote());
  // 4. a key typed in a text field: no delete
  await click(...(await row(0, 1)), META);
  await evaluate(`(() => { const i = document.body.createEl('input', { cls: 'pick-test-field' }); i.focus(); return true; })()`);
  await press("Backspace");
  ok("Backspace in a text field asks nothing", (await log()).length === 1, JSON.stringify(await log()));
  await evaluate(`(document.querySelector('.pick-test-field').remove(), document.body.focus(), true)`);
  // 5. a composing key (Thai / CJK input) is ignored
  await fresh();
  await click(...(await row(0, 3)), META);
  await evaluate(`(document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', isComposing: true, bubbles: true, cancelable: true })), true)`);
  ok("a composing Backspace is ignored", (await log()).length === 0 && (await picked(0)).length === 1, JSON.stringify(await log()));
  // 6. (review) Cmd+click a row twice, Esc, then Shift+click: picks just that row, not a run
  await fresh();
  await click(...(await row(0, 0)), META);
  await click(...(await row(0, 0)), META);
  await press("Escape");
  await click(...(await row(0, 4)), SHIFT);
  ok("Shift+click after the picks were emptied picks just that row", JSON.stringify(await picked(0)) === "[4]", JSON.stringify(await picked(0)));
  // 7. (review) picks in A, a pick in B undone: Backspace still asks about A's picks
  await fresh();
  await click(...(await row(0, 1)), META);
  await click(...(await row(1, 0)), META);
  await click(...(await row(1, 0)), META);
  await press("Backspace");
  ok("box B emptied: Backspace asks about box A's picks", JSON.stringify(await log()) === JSON.stringify(["bulk-delete lib:0 1"]), JSON.stringify(await log()) + " A picks " + JSON.stringify(await picked(0)));
  ok("…and the Backspace never reaches the note", !(await reachedNote()));
  // 8. picks in two boxes: only the box picked in last asks
  await fresh();
  await click(...(await row(0, 1)), META);
  await click(...(await row(1, 1)), META);
  await press("Delete");
  ok("two boxes with picks: Delete asks once, for the last one", JSON.stringify(await log()) === JSON.stringify(["bulk-delete lib:1 1"]), JSON.stringify(await log()));

  // 9. Windows: Ctrl instead of Cmd — Ctrl+click picks, Ctrl+Shift+click picks the run, Delete asks.
  // Chrome on a Mac turns a real Ctrl+click into a right-click (contextmenu, no click), so the events
  // Windows sends are dispatched by hand there: pointerdown + click with ctrlKey (+ shiftKey).
  const winClick = async (b, j, shift = false) => {
    if (!(await evaluate(`navigator.platform.startsWith('Mac')`))) return click(...(await row(b, j)), CTRL | (shift ? SHIFT : 0));
    await evaluate(`(() => { const t = [...${box(b)}.querySelectorAll('.vll-row')][${j}].querySelector('.vll-row-spacer'); const o = { bubbles: true, cancelable: true, ctrlKey: true, shiftKey: ${shift}, button: 0 };
      t.dispatchEvent(new PointerEvent('pointerdown', { ...o, pointerId: 1, isPrimary: true })); t.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerId: 1, isPrimary: true })); t.dispatchEvent(new MouseEvent('click', o)); return true; })()`);
    await sleep(120);
  };
  await fresh();
  await winClick(0, 0);
  await winClick(0, 3, true);
  ok("Windows: Ctrl+click, then Ctrl+Shift+click picks the run", JSON.stringify(await picked(0)) === "[0,1,2,3]", JSON.stringify(await picked(0)));
  await press("Delete");
  ok("Windows: Delete asks to delete them", JSON.stringify(await log()) === JSON.stringify(["bulk-delete lib:0 0,1,2,3"]), JSON.stringify(await log()));

  await evaluate(`(window.__BOXES = undefined, __STATE.clear(), __render(), true)`);
  console.log(out.join("\n"));
}
