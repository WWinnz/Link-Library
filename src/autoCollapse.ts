/**
 * Auto collapse (spec Part 3): the fold animation, and the controller that opens the box or
 * Mini-Group the pointer rests on. DOM only — no `obsidian` import — so the preview harness can
 * drive it with real mouse input, and selfcheck can test the pure `chainAfter`.
 */

/** The plugin's one motion: the same duration and curve as the drag gap (drag.ts). */
export const FOLD_MS = 170;
/** A fold the user asked for (a click, Expand / Collapse all): a touch slower, and only what is on screen moves. */
export const CLICK_FOLD = { ms: 220, visibleOnly: true };

/**
 * Fired on a scroller whenever Auto collapse moves it to keep what is under the pointer in
 * place (`detail` = the change in scrollTop). The post-write scroll guards (renderKeep.ts,
 * scrollKeep.ts) shift the position they hold by the same amount instead of undoing it.
 */
export const SCROLL_SHIFT_EVENT = "vll-scroll-shift";

/** Running folds, so a new one on the same element starts from where the last one is. */
const running = new WeakMap<HTMLElement, () => void>();

export function reducedMotion(el: HTMLElement): boolean {
  const win = el.ownerDocument.defaultView;
  return !!win && win.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Animate `el`'s height open (to its natural height) or shut (to 0). The caller shows `el`
 * before an open and hides it in `done` after a fold, so `display: none` never cuts the motion.
 * `.vll-folding` (styles.css) carries the transition and clips the content while it runs.
 * `visibleOnly`: the motion stops at the bottom of the window (a box can be thousands of pixels
 * tall, and easing all of it would show as a jump); off screen nothing moves. `ms: 0` = at once,
 * also ending a fold still running on `el`.
 */
export function animateFold(
  el: HTMLElement,
  open: boolean,
  opts: { ms?: number; visibleOnly?: boolean; done?: () => void } = {}
): void {
  const prev = running.get(el);
  const ms = reducedMotion(el) ? 0 : opts.ms ?? FOLD_MS;
  const clear = () => {
    el.removeClass("vll-folding");
    el.style.removeProperty("height");
    el.style.removeProperty("transition-duration");
  };
  const win = el.ownerDocument.defaultView ?? window;
  let from = 0;
  let to = 0;
  if (ms > 0) {
    el.addClass("vll-folding"); // before measuring: it gives Reading view's rows their real height
    const box = el.getBoundingClientRect();
    const room = !opts.visibleOnly ? Infinity : box.bottom < 0 ? 0 : Math.max(0, win.innerHeight - box.top);
    from = Math.min(room, prev || !open ? box.height : 0);
    to = open ? Math.min(room, el.scrollHeight) : 0;
  }
  prev?.();
  if (Math.abs(to - from) < 1) {
    clear();
    opts.done?.();
    return;
  }
  el.style.removeProperty("transition-duration"); // none in the CSS either: the next line applies at once
  el.style.height = `${from}px`;
  void el.offsetHeight; // start from `from`, not from wherever layout last had it
  el.style.transitionDuration = `${ms}ms`;
  el.style.height = `${to}px`;
  const timer = win.setTimeout(() => {
    running.delete(el);
    clear();
    opts.done?.();
  }, ms);
  running.set(el, () => {
    win.clearTimeout(timer);
    running.delete(el);
  });
}

/**
 * Open or fold a Mini-Group or a status section. The class says where it is heading (the chevron
 * turns at once); while it folds, `.vll-folding` keeps the body shown.
 */
export function foldSection(sec: HTMLElement, open: boolean, opts: { ms?: number; visibleOnly?: boolean } = {}): void {
  if (sec.hasClass("vll-subgroup--open") === open) return;
  const body = sec.querySelector<HTMLElement>(":scope > .vll-subgroup-body");
  if (open) sec.addClass("vll-subgroup--open"); // shown before it is measured
  if (body) animateFold(body, open, opts);
  if (!open) sec.removeClass("vll-subgroup--open"); // measured before it is hidden
}

/** What is open in one block: at most one box, and at most one Mini-Group inside it. */
export interface AutoChain {
  box: number | null;
  miniGroup: string | null;
}

const NONE: AutoChain = { box: null, miniGroup: null };

/**
 * What the open chain calls a folding section: a Mini-Group by its name, a status section (Sort by
 * Learning status) as `status:<id>`. A status section carries no `data-subgroup`: paste and drag read
 * that as a Mini-Group to put links in.
 * ponytail: a Mini-Group literally named "status:done" would share a key with that section; both are
 * never drawn in one box at once (a box shows one view), so the clash can't show.
 */
export function sectionKey(sec: HTMLElement): string | null {
  if (sec.dataset.subgroup !== undefined) return sec.dataset.subgroup;
  return sec.dataset.status !== undefined ? `status:${sec.dataset.status}` : null;
}
const sameChain = (a: AutoChain, b: AutoChain) => a.box === b.box && a.miniGroup === b.miniGroup;

/** A write that moves what the pointer is on (main.ts applies it to the stored chain first). */
export type ChainChange =
  | { kind: "renameMiniGroup"; box: number; from: string; to: string }
  | { kind: "moveLinks"; toBox: number; toMiniGroup: string | null }
  | { kind: "removeBox"; box: number };

/**
 * Where the open chain goes after a write, so the re-render opens what the pointer is on:
 * a renamed open Mini-Group keeps its place; a link dropped somewhere opens there (the pointer
 * is on the drop target); a removed box leaves the chain and the boxes after it shift up.
 */
export function chainAfter(chain: AutoChain | undefined, change: ChainChange): AutoChain | undefined {
  switch (change.kind) {
    case "renameMiniGroup":
      return chain && chain.box === change.box && chain.miniGroup === change.from ? { box: chain.box, miniGroup: change.to } : chain;
    case "moveLinks":
      return { box: change.toBox, miniGroup: change.toMiniGroup };
    case "removeBox":
      if (!chain || chain.box === null || chain.box < change.box) return chain;
      return chain.box === change.box ? NONE : { box: chain.box - 1, miniGroup: chain.miniGroup };
  }
}

/** A rendered box as the block wiring sees it (render.ts `renderLibrary`'s handle). */
export interface AutoBlockBox {
  el: HTMLElement;
  handle: {
    setCollapsed(collapsed: boolean, opts?: { animate?: boolean; persist?: boolean }): void;
    isCollapsed(): boolean;
    refresh(): void;
  };
  /** The collapsed state to return to when Auto collapse goes off (saved, else the default). */
  saved(): boolean;
}

/**
 * Auto collapse for one rendered block, the way main.ts uses it: a controller while the
 * setting is on, the open chain kept in `store` under `key()` (render reads it back, so a
 * write's re-render keeps the hovered box open), and a live switch for the setting.
 */
export function wireAutoCollapse(opts: {
  root: HTMLElement;
  boxes: () => AutoBlockBox[];
  store: Map<string, AutoChain>;
  key: () => string;
  on: boolean;
  onModeChange?: (on: boolean) => void;
}): { setAuto: (on: boolean) => void; setPaused: (paused: boolean) => void; dispose: () => void } {
  let detach: (() => void) | null = null;
  let on = opts.on;
  let paused = false; // the library is being searched (search.ts): the pointer opens and folds nothing
  const attach = () => {
    detach = attachAutoCollapse({
      root: opts.root,
      boxes: () =>
        opts.boxes().map((b) => ({
          el: b.el,
          open: (on: boolean, animate: boolean) => b.handle.setCollapsed(!on, { animate, persist: false }),
          isOpen: () => !b.handle.isCollapsed()
        })),
      initial: opts.store.get(opts.key()),
      onChange: (c) => opts.store.set(opts.key(), c)
    });
  };
  if (on) attach();
  return {
    // The setting is not touched. Resuming starts with nothing open; the caller folds the boxes.
    setPaused: (p) => {
      paused = p;
      detach?.();
      detach = null;
      if (paused || !on) return;
      opts.store.delete(opts.key());
      attach();
    },
    // The caller flips the setting first: render.ts reads it on refresh.
    setAuto: (next) => {
      on = next;
      detach?.();
      detach = null;
      opts.store.delete(opts.key());
      // Switched while searching: the results stay as they are; the end of the search folds by the new mode.
      if (paused) return;
      for (const b of opts.boxes()) {
        b.handle.setCollapsed(on ? true : b.saved(), { persist: false }); // on: all fold; off: back as saved
        b.handle.refresh(); // header controls and Mini-Groups follow the mode
      }
      if (on) attach();
      opts.onModeChange?.(on);
    },
    dispose: () => {
      detach?.();
      detach = null;
    }
  };
}

/** One box the controller can open: a Link Box in a library, or a standalone box. */
export interface AutoBox {
  /** The box's root element (`.vll-lib-box` in a library, the block root when standalone). */
  el: HTMLElement;
  /** Open or fold it, animated or not; never saved (render.ts `setCollapsed(…, { persist: false })`). */
  open(on: boolean, animate: boolean): void;
  /** Whether it is open, or opening (the state it is heading for). */
  isOpen(): boolean;
}

/** The element that scrolls `el` (the note's scroller), or the document's. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  const win = el.ownerDocument.defaultView;
  for (let a = el.parentElement; a && win; a = a.parentElement) {
    const o = win.getComputedStyle(a).overflowY;
    if ((o === "auto" || o === "scroll") && a.scrollHeight > a.clientHeight) return a;
  }
  return el.ownerDocument.scrollingElement as HTMLElement | null;
}

const isTextField = (el: Element | null) =>
  !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || (el as HTMLElement).isContentEditable);

/**
 * The library's search field (search.ts) edits nothing in a box, so unlike a rename it holds nothing
 * still: it keeps the focus after × or Esc, and the pointer has to open boxes again right then. (With
 * something typed in it, Auto collapse is paused altogether.)
 */
const isSearch = (el: Element | null) => !!el && el.matches(".vll-search-input");

/**
 * Auto collapse for one block (spec Part 3): the box — and the Mini-Group in it — under the
 * pointer opens once the pointer has rested on it for `restMs`; whatever the pointer leaves
 * folds at once. Only real pointer movement counts (content scrolling under a still pointer
 * changes nothing). When something above the pointer folds or opens, the scroller is moved so
 * what is under the pointer stays put. Focus moving into a box opens it; leaving folds it.
 * Nothing changes while a text field in the block is focused, an Obsidian modal is open or a
 * drag is under way. Returns the function that detaches it.
 *
 * The chain it reports through `onChange` (main.ts's store, shared by every pane that shows
 * the note) is written only for changes this block's own pointer or focus caused: another pane
 * showing the same note folds its copy without wiping this one's chain.
 */
export function attachAutoCollapse(opts: {
  root: HTMLElement;
  boxes: () => AutoBox[];
  initial?: AutoChain;
  onChange?: (chain: AutoChain) => void;
  restMs?: number;
}): () => void {
  const { root } = opts;
  const doc = root.ownerDocument;
  const win = doc.defaultView ?? window;
  const restMs = opts.restMs ?? 100;
  let current: AutoChain = opts.initial ?? NONE;
  let lastX = Number.NaN;
  let lastY = Number.NaN;
  let inside = false; // the pointer is in this block (or just left it)
  let pending: AutoChain | null = null;
  let timer = 0;

  // A modal holds everything still, except the one this block sits in (the Settings window
  // holds the Auto collapse preview, spec Part 4). So does a link's tag picker (linkTagPicker.ts): it
  // sits on the body, outside the block, and the pointer on it must not fold the box under it.
  const busy = () =>
    doc.body.hasClass("vll-grabbing") ||
    !!doc.body.querySelector(":scope > .vll-tag-picker") ||
    Array.from(doc.body.querySelectorAll(":scope > .modal-container")).some((m) => !m.contains(root)) ||
    (isTextField(doc.activeElement) && !isSearch(doc.activeElement) && root.contains(doc.activeElement));

  /** The chain the element `t` belongs to (nothing when it is outside every box). */
  const chainAt = (t: EventTarget | null): AutoChain => {
    const el = t as Element | null;
    if (!el || typeof el.closest !== "function") return NONE;
    const boxes = opts.boxes();
    const i = boxes.findIndex((b) => b.el.contains(el));
    if (i < 0) return NONE;
    const sec = el.closest<HTMLElement>(".vll-subgroup");
    return { box: i, miniGroup: sec && boxes[i].el.contains(sec) ? sectionKey(sec) : null };
  };

  const mgOpen = (sec: HTMLElement) => sec.hasClass("vll-subgroup--open");

  /**
   * What is really open, read from the DOM. Something may have opened or folded a box without
   * the controller (a box drag folds the box it lifts; a link held over a closed box opens it),
   * so the cached chain is corrected before it is trusted.
   */
  const sync = (): AutoChain => {
    const boxes = opts.boxes();
    const openBoxes = boxes.map((b, i) => (b.isOpen() ? i : -1)).filter((i) => i >= 0);
    const box = current.box !== null && openBoxes.includes(current.box) ? current.box : openBoxes[0] ?? null;
    let miniGroup: string | null = null;
    if (box !== null) {
      const open = Array.from(boxes[box].el.querySelectorAll<HTMLElement>(".vll-subgroup")).filter(mgOpen);
      const first = open.find((s) => sectionKey(s) === current.miniGroup) ?? open[0];
      miniGroup = first ? sectionKey(first) : null;
    }
    return { box, miniGroup };
  };

  // --- Scroll compensation: keep what is under the pointer where it is on screen ------------
  // It anchors on a position, not on heights: the element under the pointer (or, when the
  // pointer is on a container of what changes, the first item below it) has its screen top
  // recorded before the change; after the change, and every frame while the change animates,
  // the scroller is moved by however far that top went. Whatever else moved the scroller (the
  // browser clamping at the bottom, its own scroll anchoring) is then already included.
  let comp: { scroller: HTMLElement; anchor: Element; top0: number; end: number; raf: number } | null = null;
  const stopComp = () => {
    if (!comp) return;
    win.cancelAnimationFrame(comp.raf);
    for (const e of ["wheel", "touchmove", "keydown"]) comp.scroller.removeEventListener(e, stopComp);
    comp = null;
  };
  /** Correct once; true while there is still something to follow. */
  const correct = (): boolean => {
    if (!comp) return false;
    if (!comp.anchor.isConnected) return (stopComp(), false);
    const d = comp.anchor.getBoundingClientRect().top - comp.top0;
    if (Math.abs(d) >= 0.5) {
      const before = comp.scroller.scrollTop;
      comp.scroller.scrollTop = before + d;
      const moved = comp.scroller.scrollTop - before;
      if (moved) comp.scroller.dispatchEvent(new CustomEvent(SCROLL_SHIFT_EVENT, { detail: moved }));
    }
    return win.performance.now() < comp.end;
  };
  /** Before changing `els`: pick the anchor if any of them is above the pointer. */
  const beginComp = (els: HTMLElement[]) => {
    if (Number.isNaN(lastY) || !els.length) return;
    const scroller = scrollerOf(root);
    if (!scroller) return;
    const view =
      scroller === doc.scrollingElement
        ? { left: 0, top: 0, right: win.innerWidth, bottom: win.innerHeight }
        : scroller.getBoundingClientRect();
    if (lastX < view.left || lastX > view.right || lastY < view.top || lastY > view.bottom) return; // pointer elsewhere
    const above = els.filter((el) => el.getBoundingClientRect().bottom <= lastY + 0.5);
    if (!above.length) return; // only what lies above the pointer moves what is under it
    const related = (el: Element) => above.some((c) => c === el || c.contains(el) || el.contains(c));
    const hit = doc.elementFromPoint(lastX, lastY);
    const items = Array.from(root.querySelectorAll(".vll-lib-box, .vll-subgroup, .vll-row, .vll-add-subgroup, .vll-add-box"));
    const anchor =
      hit && !related(hit)
        ? hit
        : items.find((el) => !related(el) && el.getBoundingClientRect().top >= lastY - 0.5) ?? null;
    if (!anchor) return;
    stopComp();
    comp = { scroller, anchor, top0: anchor.getBoundingClientRect().top, end: 0, raf: 0 };
    for (const e of ["wheel", "touchmove", "keydown"]) scroller.addEventListener(e, stopComp, { passive: true });
  };
  /** After the change: correct at once (an instant change), then each frame while it animates. */
  const runComp = (animate: boolean) => {
    if (!comp) return;
    comp.end = win.performance.now() + (animate && !reducedMotion(root) ? FOLD_MS + 80 : 0);
    if (!correct()) return stopComp();
    const step = () => {
      if (comp && correct()) comp.raf = win.requestAnimationFrame(step);
      else stopComp();
    };
    comp.raf = win.requestAnimationFrame(step);
  };

  /** Make `next` the open chain: open what it names, fold the rest. `own`: report it to the store. */
  const apply = (next: AutoChain, own: boolean, animate = true) => {
    const boxes = opts.boxes();
    // what will change (whole boxes and Mini-Groups: a fold changes the header's spacing too)
    const boxChanges = boxes.map((b, i) => (b.isOpen() === (next.box === i) ? null : i)).filter((i): i is number => i !== null);
    const target = next.box === null ? undefined : boxes[next.box];
    const mgChanges = target
      ? Array.from(target.el.querySelectorAll<HTMLElement>(".vll-subgroup")).filter(
          (sec) => mgOpen(sec) !== (sectionKey(sec) === next.miniGroup)
        )
      : [];
    beginComp([...boxChanges.map((i) => boxes[i].el), ...mgChanges]);
    for (const i of boxChanges) boxes[i].open(next.box === i, animate);
    for (const sec of mgChanges) foldSection(sec, sectionKey(sec) === next.miniGroup, animate ? {} : { ms: 0 });
    runComp(animate);
    const changed = !sameChain(next, current);
    current = next;
    if (changed && own) opts.onChange?.(next);
  };

  const clearPending = () => {
    if (timer) win.clearTimeout(timer);
    timer = 0;
    pending = null;
  };

  /** The pointer is now over `target`: fold what it left at once, open the rest after a rest. */
  const track = (target: AutoChain, own: boolean) => {
    const real = sync();
    if (!sameChain(real, current)) {
      current = real;
      if (own) opts.onChange?.(real);
    }
    const keep: AutoChain =
      target.box === current.box
        ? { box: current.box, miniGroup: target.miniGroup === current.miniGroup ? current.miniGroup : null }
        : NONE;
    apply(keep, own); // also folds anything open that the chain does not name
    if (sameChain(target, current)) return clearPending();
    if (pending && sameChain(pending, target)) return; // already resting on it
    clearPending();
    pending = target;
    timer = win.setTimeout(() => {
      const t = pending;
      clearPending();
      if (t && !busy()) apply(t, true);
    }, restMs);
  };

  const onMove = (e: PointerEvent) => {
    if (e.pointerType && e.pointerType !== "mouse") return;
    if (e.clientX === lastX && e.clientY === lastY) return; // content moved, not the pointer
    lastX = e.clientX;
    lastY = e.clientY;
    const inRoot = root.contains(e.target as Node);
    const own = inRoot || inside; // a move out of this block still belongs to it once
    inside = inRoot;
    if (busy()) return clearPending();
    track(chainAt(e.target), own);
  };
  // Touch or pen has no hover: a tap opens that chain.
  const onDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" || busy()) return;
    clearPending();
    apply(chainAt(e.target), true);
  };
  const onFocusIn = (e: FocusEvent) => {
    if (busy() || isSearch(e.target as Element)) return; // the search field belongs to no box: nothing folds
    clearPending();
    apply(chainAt(e.target), true);
  };
  const onFocusOut = (e: FocusEvent) => {
    if (isTextField(e.target as Element)) return; // a closing rename field: hold until the pointer moves
    win.setTimeout(() => {
      if (busy() || (doc.activeElement && root.contains(doc.activeElement))) return;
      // the pointer, if it is on a box of this block, keeps that box (its own rules apply)
      if (!Number.isNaN(lastX) && chainAt(doc.elementFromPoint(lastX, lastY)).box !== null) return;
      clearPending();
      apply(NONE, true);
    }, 0);
  };

  doc.addEventListener("pointermove", onMove, { passive: true });
  root.addEventListener("pointerdown", onDown);
  root.addEventListener("focusin", onFocusIn);
  root.addEventListener("focusout", onFocusOut);
  return () => {
    clearPending();
    stopComp();
    doc.removeEventListener("pointermove", onMove);
    root.removeEventListener("pointerdown", onDown);
    root.removeEventListener("focusin", onFocusIn);
    root.removeEventListener("focusout", onFocusOut);
  };
}
