/**
 * Smooth the re-render a write triggers in Live Preview, where the fence is a CM6
 * widget that gets swapped for a fresh element on every write.
 *
 * Measured cause of the visible "bounce" (2026-11-10, console trace): ~100ms after
 * the write the editor jumps scrollTop near the bottom (4908 → 7872) for a frame, and
 * the timed restore in scrollKeep.ts pulled it back one frame too late. A `scroll`
 * listener runs before paint in the same frame, so snapping back there means the
 * jump is never drawn. Belt-and-braces: the new element also keeps the old block
 * height as min-height until it has painted (not proven necessary — kept because
 * it is cheap and every trace ran with it on).
 *
 * Pure DOM — no obsidian import. Roll back: delete this file + its call sites
 * in main.ts (`writeFence` + the code-block processor).
 */

import { SCROLL_SHIFT_EVENT } from "./autoCollapse";

type Pending = { source: string; height: number; restoreScroll: () => void; expires: number };

// ponytail: one pending write per note path — two blocks in one note written inside
// the same 2s window would only smooth the latest; upgrade = a list keyed by source.
const pending = new Map<string, Pending>();
const TTL_MS = 2000;
const GUARD_MS = 1000;
const norm = (s: string) => s.replace(/\r/g, "").trim();
const scroller = (el: HTMLElement) => el.closest<HTMLElement>(".cm-scroller, .markdown-preview-view");

/**
 * Hold the scroll position for GUARD_MS; any user scroll input cancels the guard at once.
 * Auto collapse moving the scroller on purpose (autoCollapse.ts) moves the held position with it.
 */
function guardScroll(el: HTMLElement): void {
  const sc = scroller(el);
  if (!sc) return;
  let top = sc.scrollTop;
  const onScroll = () => {
    if (Math.abs(sc.scrollTop - top) > 1) sc.scrollTop = top;
  };
  const onShift = (e: Event) => {
    top += (e as CustomEvent<number>).detail;
  };
  const userEvents = ["wheel", "touchmove", "keydown", "mousedown"] as const;
  const stop = () => {
    sc.removeEventListener("scroll", onScroll);
    sc.removeEventListener(SCROLL_SHIFT_EVENT, onShift);
    for (const e of userEvents) sc.removeEventListener(e, stop);
  };
  sc.addEventListener("scroll", onScroll, { passive: true });
  sc.addEventListener(SCROLL_SHIFT_EVENT, onShift);
  for (const e of userEvents) sc.addEventListener(e, stop, { once: true, passive: true });
  window.setTimeout(stop, GUARD_MS);
}

/** Call BEFORE the write, with the serialized fence JSON about to be written. */
export function rememberBlock(sourcePath: string, el: HTMLElement, nextSource: string, restoreScroll: () => void): void {
  guardScroll(el);
  const height = el.getBoundingClientRect().height;
  pending.set(sourcePath, { source: norm(nextSource), height, restoreScroll, expires: Date.now() + TTL_MS });
}

/** Forget a remembered block (the write was rejected). */
export function forgetBlock(sourcePath: string): void {
  pending.delete(sourcePath);
}

/**
 * Call at the START of the code-block processor. Returns a function to call once
 * rendering is done (no-op when this render isn't the one our write caused).
 */
export function holdBlock(sourcePath: string, el: HTMLElement, source: string): () => void {
  const p = pending.get(sourcePath);
  if (!p || p.expires < Date.now() || p.source !== norm(source)) return () => {};
  pending.delete(sourcePath);
  if (p.height > 0) el.setCssStyles({ minHeight: `${p.height}px` });
  return () => {
    p.restoreScroll();
    // Two frames: the first lets the new DOM lay out, the second releases the pin after it painted.
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => {
        el.setCssStyles({ minHeight: "" });
        p.restoreScroll();
      })
    );
  };
}
