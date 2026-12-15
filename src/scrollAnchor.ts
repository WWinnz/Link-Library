import type { StateEffect } from "@codemirror/state";
import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { isFileLoad } from "./fileLoad";

/**
 * Scroll anchor (spec 2026-12-13-scroll-anchor-design.md): a save keeps Live Preview on the same content.
 *
 * Every save re-creates the block's widget, and Obsidian's code-block widget tells CodeMirror it is 50 px
 * (`estimatedHeight`) until it is drawn. With the block starting above the screen, the screen then
 * stood on whatever follows the block, the block was never drawn again, and no scroll event fired
 * (measured: main fad4810 too). CodeMirror's own scroll snapshot holds a position in the DOCUMENT
 * (plus an offset), not pixels: taken before the write and dispatched as the saved text arrives, the
 * screen stays on the same content and the block is drawn.
 *
 * The anchor TAKES OVER only when it is used (`onTakeOver`, called before CodeMirror redraws): until
 * then keepScroll, the pixel guard and the net run exactly as before, so a snapshot that is never used
 * (the text came after TTL_MS, no editor, an older CodeMirror without scrollSnapshot) leaves today's
 * behaviour — and the recorder's guard / net counts show it. No obsidian import: main.ts finds the editors.
 */
const TTL_MS = 2000;
type Anchor = { snap: StateEffect<unknown>; expires: number; onTakeOver: () => void };
const pending = new WeakMap<EditorView, Anchor>();

/**
 * Call right before a write: remember where each editor showing the note is, by content.
 * `onTakeOver(view)` runs when that editor's snapshot is used — synchronously, before CodeMirror
 * redraws for the saved text — so the caller can stand its pixel holders down from that moment.
 */
export function anchorScroll(views: readonly EditorView[], onTakeOver: (view: EditorView) => void): void {
  for (const v of views) {
    if (typeof v.scrollSnapshot !== "function") continue; // an older CodeMirror: leave it as today
    pending.set(v, { snap: v.scrollSnapshot(), expires: Date.now() + TTL_MS, onTakeOver: () => onTakeOver(v) });
  }
}

/** The write was refused: nothing will arrive, forget the snapshots. */
export function dropScrollAnchor(views: readonly EditorView[]): void {
  for (const v of views) pending.delete(v);
}

/**
 * Obsidian loading the saved text into this editor (isFileLoad: a change tagged "set") puts the screen
 * back on the same content. ViewPlugins update BEFORE CodeMirror redraws (EditorView.update), so the
 * take-over is in place before the new block is drawn; the snapshot itself, mapped through the change,
 * is dispatched right after this update — CodeMirror forbids dispatching inside one — before the next
 * paint. A keystroke or another plugin's edit never takes it; unused, it lapses after TTL_MS.
 */
export const scrollAnchor = ViewPlugin.fromClass(
  class {
    update(u: ViewUpdate): void {
      const p = pending.get(u.view);
      if (!p || !isFileLoad(u.transactions)) return;
      pending.delete(u.view);
      if (p.expires < Date.now()) return;
      p.onTakeOver();
      // (a position the change deleted maps to the change's start; the fence's opening line, where
      // CodeMirror anchors a block above the screen, is never part of the change)
      const effect = p.snap.map(u.changes);
      queueMicrotask(() => {
        if (u.view.dom.isConnected) u.view.dispatch({ effects: effect });
      });
    }
  }
);
