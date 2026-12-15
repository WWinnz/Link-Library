/**
 * Every write rewrites the fence and Obsidian re-renders the note, which resets
 * the scroll container to top/bottom. Call BEFORE the write; call the returned
 * function AFTER it succeeds to put the scroll position back.
 * Pure DOM — no obsidian import. Remove this file + its one call site in
 * main.ts `writeFence` to roll back.
 */

import { SCROLL_SHIFT_EVENT } from "./autoCollapse";

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === "auto" || oy === "scroll" || oy === "overlay") && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

// ponytail: timed retries, not a hook on render-complete — if a huge vault renders
// later than the last delay the jump returns; upgrade = restore from the block processor.
const RESTORE_DELAYS_MS = [0, 50, 120, 300, 600];

/** `held()` true = the scroll anchor took this editor over (scrollAnchor.ts): restoring pixels would undo it. */
export function keepScroll(el: HTMLElement, held: () => boolean = () => false): () => void {
  const scroller = scrollParent(el);
  if (!scroller) return () => {};
  let top = scroller.scrollTop;
  // Auto collapse moving the scroller on purpose (autoCollapse.ts) moves the kept position with it,
  // from now (before the write) until the last restore; 2s if the write is rejected (never restored).
  const onShift = (e: Event) => {
    top += (e as CustomEvent<number>).detail;
  };
  const unshift = () => scroller.removeEventListener(SCROLL_SHIFT_EVENT, onShift);
  scroller.addEventListener(SCROLL_SHIFT_EVENT, onShift);
  let unshiftTimer = window.setTimeout(unshift, 2000);

  return () => {
    window.clearTimeout(unshiftTimer);
    unshiftTimer = window.setTimeout(unshift, RESTORE_DELAYS_MS[RESTORE_DELAYS_MS.length - 1] + 50);
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
    };
    // The user taking over the scroll wins over our restore — a press too (a new drag, whose edge
    // scroll the restore used to pull back). Capture phase: the drag handle stops the press bubbling.
    const events = ["wheel", "touchmove", "keydown", "pointerdown"] as const;
    for (const e of events) scroller.addEventListener(e, cancel, { once: true, passive: true, capture: true });

    const apply = () => {
      if (!cancelled && !held() && Math.abs(scroller.scrollTop - top) > 1) scroller.scrollTop = top;
    };
    apply();
    for (const d of RESTORE_DELAYS_MS) window.setTimeout(apply, d);
    window.setTimeout(() => {
      for (const e of events) scroller.removeEventListener(e, cancel, true);
    }, RESTORE_DELAYS_MS[RESTORE_DELAYS_MS.length - 1] + 50);
  };
}
