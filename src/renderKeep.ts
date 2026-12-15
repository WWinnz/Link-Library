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
import { isScrollJump } from "./linkOps";

/** The scroller is kept from BEFORE the write: the re-rendered element may not be in the page yet. */
type Pending = { source: string; height: number; restoreScroll: () => void; expires: number; sc: HTMLElement | null; held: () => boolean };

// ponytail: one pending write per note path — two blocks in one note written inside
// the same 2s window would only smooth the latest; upgrade = a list keyed by source.
const pending = new Map<string, Pending>();
const TTL_MS = 2000;
const GUARD_MS = 1000;
const norm = (s: string) => s.replace(/\r/g, "").trim();
const scroller = (el: HTMLElement) => el.closest<HTMLElement>(".cm-scroller, .markdown-preview-view");

/**
 * What counts as the user scrolling (or about to): it stops the guards and tells the net "not a
 * jump". `pointerdown`, not `mousedown`: drag.ts cancels the press of a drag, so no mousedown ever
 * comes, and a drag started right after a drop used to fight the guard (2 px every frame, Willy's
 * log 2026-12-12). Capture phase, because the drag handle stops the press from bubbling.
 */
export const USER_SCROLL_EVENTS = ["wheel", "touchmove", "keydown", "pointerdown"] as const;

/**
 * Hold the scroll position for GUARD_MS; any user scroll input cancels the guard at once.
 * Auto collapse moving the scroller on purpose (autoCollapse.ts) moves the held position with it.
 */
function guardScroll(el: HTMLElement, held: () => boolean): void {
  const sc = scroller(el);
  if (!sc) return;
  let top = sc.scrollTop;
  const onScroll = () => {
    if (held()) return stop(); // the scroll anchor took over (scrollAnchor.ts): it holds by content, not pixels
    if (Math.abs(sc.scrollTop - top) > 1) sc.scrollTop = top;
  };
  const onShift = (e: Event) => {
    top += (e as CustomEvent<number>).detail;
  };
  const stop = () => {
    sc.removeEventListener("scroll", onScroll);
    sc.removeEventListener(SCROLL_SHIFT_EVENT, onShift);
    for (const e of USER_SCROLL_EVENTS) sc.removeEventListener(e, stop, true);
  };
  sc.addEventListener("scroll", onScroll, { passive: true });
  sc.addEventListener(SCROLL_SHIFT_EVENT, onShift);
  for (const e of USER_SCROLL_EVENTS) sc.addEventListener(e, stop, { once: true, passive: true, capture: true });
  window.setTimeout(stop, GUARD_MS);
}

const NET_MS = 5000;
const RECHECK_MS = 150;
/**
 * Anything the user does ANYWHERE in the window counts as input (review 2026-12-12: an Outline
 * click, Cmd+F, a scrollbar drag start outside the note's scroller used to be mistaken for a jump).
 * A pointer held down (a scrollbar drag) counts as input until it is let go.
 */
const INPUT_EVENTS = ["wheel", "touchmove", "keydown", "pointerdown", "pointerup", "pointercancel"] as const;
/** One net per scroller: a newer save takes over from an older one (no double put-back or count). */
const nets = new WeakMap<HTMLElement, () => void>();
const allNets = new Set<() => void>();
/** Another note opened (main.ts, on file-open): whatever the nets were watching is gone. */
export function stopScrollNets(): void {
  for (const stop of [...allNets]) stop();
}

/**
 * The net (spec 2026-12-12-scroll-net-and-recorder-design.md): for NET_MS after our own re-render,
 * a scroll to the very bottom that nobody asked for (isScrollJump) is looked at again RECHECK_MS
 * later, after the guards had their turn. Still at the bottom, still no user input: put back where
 * the page was. The guards fix every jump measured so far; this catches the one they miss.
 * Two ways to land there are checked: in one step from the last place (`prevTop`), and — with no
 * input at all since the save — from where the save left the page (`savedTop`), for a jump that
 * comes in two steps.
 */
function watchAfterSave(sc: HTMLElement): void {
  nets.get(sc)?.();
  const doc = sc.ownerDocument;
  const maxOf = () => sc.scrollHeight - sc.clientHeight;
  const savedTop = sc.scrollTop;
  const savedMax = maxOf();
  let prevTop = savedTop;
  let prevMax = savedMax;
  let lastInput = -Infinity;
  let lastShift = -Infinity;
  let held = false;
  let inputSinceSave = false;
  let recheck = 0; // the pending second look, cleared by stop()
  let stopped = false;
  const onInput = (e: Event) => {
    if (e.type === "pointerdown") held = true;
    else if (e.type === "pointerup" || e.type === "pointercancel") held = false;
    lastInput = performance.now();
    inputSinceSave = true;
  };
  const onShift = () => {
    lastShift = performance.now();
  };
  const onScroll = () => {
    const now = performance.now();
    const top = sc.scrollTop;
    const max = maxOf();
    const view = sc.clientHeight;
    if (recheck) return;
    const msSinceInput = held ? 0 : now - lastInput;
    const msSinceShift = now - lastShift;
    const fromLast = isScrollJump({ prevTop, top, max, prevMax, view, msSinceInput, msSinceShift });
    const fromSave = !inputSinceSave && isScrollJump({ prevTop: savedTop, top, max, prevMax: savedMax, view, msSinceInput, msSinceShift });
    if (!fromLast && !fromSave) {
      prevTop = top;
      prevMax = max;
      return;
    }
    const back = fromLast ? prevTop : savedTop;
    recheck = window.setTimeout(() => {
      recheck = 0;
      if (stopped) return;
      // A tab closed or hidden in between reads 0 / 0: nothing to judge (review M2).
      if (!sc.isConnected || sc.clientHeight === 0) return stop();
      const stillAtBottom = maxOf() - sc.scrollTop <= 2;
      if (stillAtBottom && !held && lastInput < now) sc.scrollTop = back;
      prevTop = sc.scrollTop;
      prevMax = maxOf();
    }, RECHECK_MS);
  };
  const stop = () => {
    stopped = true;
    window.clearTimeout(timer);
    window.clearTimeout(recheck);
    sc.removeEventListener("scroll", onScroll, true);
    sc.removeEventListener(SCROLL_SHIFT_EVENT, onShift);
    for (const e of INPUT_EVENTS) doc.removeEventListener(e, onInput, true);
    if (nets.get(sc) === stop) nets.delete(sc);
    allNets.delete(stop);
  };
  // Capture: at the scroller itself a capture listener runs before guardScroll's, which puts the
  // jump back inside its own listener — read later, the jump would never be seen (or counted).
  sc.addEventListener("scroll", onScroll, { passive: true, capture: true });
  sc.addEventListener(SCROLL_SHIFT_EVENT, onShift);
  for (const e of INPUT_EVENTS) doc.addEventListener(e, onInput, { passive: true, capture: true });
  const timer = window.setTimeout(stop, NET_MS);
  nets.set(sc, stop);
  allNets.add(stop);
}

/** Call BEFORE the write, with the serialized fence JSON about to be written. */
export function rememberBlock(
  sourcePath: string,
  el: HTMLElement,
  nextSource: string,
  restoreScroll: () => void,
  /** true once the scroll anchor took this editor over (scrollAnchor.ts): the pixel guard stands down */
  held: () => boolean = () => false
): void {
  guardScroll(el, held);
  const height = el.getBoundingClientRect().height;
  pending.set(sourcePath, { source: norm(nextSource), height, restoreScroll, expires: Date.now() + TTL_MS, sc: scroller(el), held });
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
    // Held by the scroll anchor (scrollAnchor.ts), this render runs while CodeMirror still moves the
    // screen: the block counted 50 px a moment ago, so scrollTop reads clamped (measured: 1818 for a
    // settled 2720). The net reads its "where it was" one frame later, once CodeMirror has settled;
    // otherwise it would put a later jump back to that clamped number.
    // (Not taken over = the anchor missed or there is none: today's net, at once.)
    const sc = p.sc;
    if (sc && p.held()) sc.win.requestAnimationFrame(() => sc.isConnected && watchAfterSave(sc));
    else if (sc?.isConnected) watchAfterSave(sc);
    // Two frames: the first lets the new DOM lay out, the second releases the pin after it painted.
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => {
        el.setCssStyles({ minHeight: "" });
        p.restoreScroll();
      })
    );
  };
}
