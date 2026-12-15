import { Notice, Platform } from "obsidian";
import type { LinkItem } from "./schema";
import { readOnlyLinks, notLinkNotice } from "./linkOps";

/**
 * Paste where the pointer is (spec docs/superpowers/specs/2026-12-06-paste-at-pointer-design.md):
 * Cmd/Ctrl+V with the pointer over a Link Box or Mini-Group adds the clipboard's links there, with
 * no click first. Typing somewhere else always keeps its paste: any field (also one inside the
 * note, like a rename field in a block or the inline title), a dialog, or another note's editor.
 * The editor of the note that holds the block does not: there the block wins.
 */

type AddLinks = (links: LinkItem[], subgroup?: string) => void;
/** Each rendered box's `.vll-block` → how a paste reaches it. Entries die with the elements. */
const targets = new WeakMap<HTMLElement, AddLinks>();

export const LIBRARY_BAND_NOTICE = "Link Library: point at a Link Box or Mini-Group to add links there.";

/** A paste event counts only this soon after the paste key (not one from an editor's menu). */
const KEY_WINDOW_MS = 1000;

/** Let pastes under the pointer reach this box (`boxBlock` = its `.vll-block`). */
export function registerPasteTarget(boxBlock: HTMLElement, add: AddLinks): void {
  targets.set(boxBlock, add);
}

/** A paste that is ours: into a box (and maybe one of its Mini-Groups), or onto the library's own band. */
type Route = { add: AddLinks; subgroup?: string } | "band";

/** Cmd+V on a Mac (Ctrl+V there is not a paste), Ctrl+V elsewhere. The physical key counts only
 * for a non-Latin layout (Thai): on Dvorak or Workman that key is another letter's shortcut. */
function isPasteKey(e: KeyboardEvent): boolean {
  const mod = Platform.isMacOS ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  const v = e.key === "v" || e.key === "V" || (e.code === "KeyV" && e.key.length === 1 && e.key.charCodeAt(0) > 127);
  return mod && v && !e.altKey && !e.shiftKey;
}

/**
 * Listen for pastes and the paste key in one window (each pop-out window has its own document).
 * `fileOf` names the note an element belongs to, so a paste typed into another note is left alone.
 * Returns the listeners' removal.
 */
export function wirePasteAtPointer(win: Window, opts: { fileOf: (el: Element) => string | null }): () => void {
  const doc = win.document;
  let x = -1; // the pointer's last place in this window; -1 = not over it
  let y = -1;
  let keyAt = 0; // when the paste key was last pressed
  let pending = 0; // the paste key was pressed and no paste event has come yet
  let readAt = 0; // when the fallback read the clipboard for the last paste key

  /** Where a paste would go now, or null: not ours, the paste goes where it would anyway. */
  const route = (): Route | null => {
    if (x < 0) return null;
    const el = doc.elementFromPoint(x, y);
    const active = doc.activeElement;
    if (!el || el.closest(".modal-container") || active?.closest(".modal-container")) return null;
    const block = el.closest<HTMLElement>(".vll-block");
    const add = block ? targets.get(block) : undefined;
    let r: Route;
    if (block && add) {
      const sg = el.closest<HTMLElement>(".vll-subgroup");
      r = { add, subgroup: sg && block.contains(sg) ? sg.dataset.subgroup : undefined };
    } else if (el.closest(".vll-root")) r = "band";
    else return null;
    // Typing in a field keeps its paste, even a field inside the note (a block's rename field).
    if (active?.matches("input, textarea, select")) return null;
    const editable = active?.closest<HTMLElement>('[contenteditable]:not([contenteditable="false"])');
    if (editable) {
      // Only the note's own text counts as "the note being typed in": not the inline title, not a
      // property. Typing in another note (or one we cannot name) keeps its paste.
      if (!editable.matches(".cm-content")) return null;
      const typedIn = opts.fileOf(editable);
      if (typedIn === null || typedIn !== opts.fileOf(el)) return null;
    }
    return r;
  };

  const take = (r: Route, text: string) => {
    if (r === "band") {
      new Notice(LIBRARY_BAND_NOTICE);
      return;
    }
    const read = readOnlyLinks(text);
    if ("bad" in read) new Notice(notLinkNotice(read.bad));
    else r.add(read.links, r.subgroup);
  };

  // Obsidian's Settings window forwards its keydown and paste to the main window, targets unchanged:
  // a key pressed in another window is never ours, wherever this window last saw the pointer.
  const fromHere = (e: Event) => {
    const t = e.target as Node | null;
    return t === doc || t?.ownerDocument === doc;
  };

  const onMove = (e: PointerEvent) => {
    x = e.clientX;
    y = e.clientY;
  };
  // Gone to another window or monitor: no block is under the pointer until it comes back.
  const onLeave = () => {
    x = -1;
    y = -1;
  };
  const onPaste = (e: ClipboardEvent) => {
    if (!fromHere(e)) return;
    win.clearTimeout(pending); // a paste event came: no fallback read for this key
    pending = 0;
    if (readAt && Date.now() - readAt < KEY_WINDOW_MS) {
      // The fallback already took the clipboard for this key press: nobody pastes it again.
      readAt = 0;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.defaultPrevented || Date.now() - keyAt > KEY_WINDOW_MS) return; // not a Cmd/Ctrl+V (a menu's Paste)
    const r = route();
    if (!r) return;
    keyAt = 0;
    e.preventDefault();
    e.stopImmediatePropagation(); // nothing else pastes it: not the editor, not Obsidian
    take(r, e.clipboardData?.getData("text/plain") ?? "");
  };
  const onKey = (e: KeyboardEvent) => {
    if (!isPasteKey(e) || !fromHere(e)) return;
    keyAt = Date.now();
    readAt = 0;
    win.clearTimeout(pending);
    pending = 0;
    const r = route();
    if (!r) return;
    // Not prevented: the paste event should still come. If it does not (Reading view with nothing
    // focused can send none), read the clipboard here — only now, on the paste key, over a box.
    pending = win.setTimeout(() => {
      pending = 0;
      if (r === "band") {
        take(r, ""); // nothing can be added there: say so without reading the clipboard
        return;
      }
      // Says the fallback ran (Willy's rule: a fallback is never silent). If Obsidian always sends
      // the paste event, this never shows, and the fallback can go.
      console.debug("Link Library: no paste event after the paste key; reading the clipboard");
      readAt = Date.now();
      win.navigator.clipboard.readText().then(
        (text) => take(r, text),
        () => undefined // no clipboard access: nothing to add
      );
    }, 50);
  };

  win.addEventListener("pointermove", onMove, { capture: true, passive: true });
  doc.documentElement.addEventListener("mouseleave", onLeave);
  win.addEventListener("paste", onPaste, true);
  win.addEventListener("keydown", onKey, true);
  return () => {
    win.clearTimeout(pending);
    win.removeEventListener("pointermove", onMove, true);
    doc.documentElement.removeEventListener("mouseleave", onLeave);
    win.removeEventListener("paste", onPaste, true);
    win.removeEventListener("keydown", onKey, true);
  };
}
