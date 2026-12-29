/**
 * Drag and drop for link rows, Mini-Groups and the boxes of a Link Library.
 *
 * The item lifts into a card that follows the pointer, and the place it would land is an open
 * gap in the list. A gap that moves closes where it was while the new one opens where it goes,
 * on the same timing, so the rows between them glide instead of jumping. Near the top or bottom
 * of the pane the note scrolls by itself; resting on a closed box / Mini-Group opens it. Esc, or
 * letting go well outside the block, sends the card back. Nothing is written, and the item
 * itself does not move in the DOM, until the card has landed.
 *
 * Pointer Events, never HTML5 drag (that does not fire inside Obsidian's rendered code blocks).
 * The listeners sit on the window in the capture phase, NOT on the element with
 * setPointerCapture: CM6 can hold pointer capture inside Live Preview, and a native image / text
 * drag fires pointercancel — both used to kill an element-level stream.
 *
 * This file knows nothing about links: the renderer says where an item may land (`aim`) and
 * what a drop there means (`drop`).
 */

const THRESHOLD = 4; // px of movement before a press becomes a drag
const GAP_MS = 170; // a gap opening or closing
const LAND_MS = 200; // the card gliding into place
const EASE = "cubic-bezier(.2,.8,.2,1)";
const EDGE = 56; // px from the pane's top / bottom edge where it starts to scroll
const MAX_SPEED = 900; // px per second at the very edge (the same on a 60 Hz and a 120 Hz screen)
const HOLD_MS = 600; // resting on a closed box / Mini-Group this long opens it
const SLACK = 60; // px outside the block that still count as inside (the grip sits right at its edge)
const NO_DRAG = "button, a, input, textarea, select, [role='button']"; // a press on these keeps its own job

const GAP = "vll-drag-gap";
const SRC = "vll-drag-src"; // the item while its card is up: hidden, still in its old place

/** Where the dragged item would land: in `parent`, before `before` (null = at the end). */
export interface Spot {
  parent: HTMLElement;
  before: Element | null;
  /** The header being aimed at; lit while it is. */
  head?: HTMLElement;
  /** `head` is a closed box / Mini-Group: the gap only marks it, and a drop does not put the item there. */
  closed?: boolean;
}

export interface DragSpec {
  /** A press here starts the drag (the controls on it keep their own job). */
  handle: HTMLElement;
  /** A press starts a drag only when this says yes; otherwise the press is left alone, so its click still happens. Default: always. */
  when?(): boolean;
  /** What moves. */
  item: HTMLElement;
  /** The part of the item shown in the lifted card; its height is the room the item keeps while it moves. */
  face: HTMLElement;
  /** Where the item may go. Gets `vll-drag-live` (and `scopeClass`, if any) while a card is up. */
  scope: HTMLElement;
  scopeClass?: string;
  /** The spot for a pointer at height `y` over `hit` (an element inside `scope`); null = keep the current one. */
  aim(y: number, hit: Element): Spot | null;
  /**
   * The pointer was released with the gap somewhere other than where the item came from.
   * Returns what to do once the card has landed, or null when the drop changes nothing.
   */
  drop(gap: HTMLElement, spot: Spot): (() => void) | null;
  /** The item is about to lift (a row closes its preview here). */
  onLift?(): void;
  /**
   * Every item that travels with this one — itself included — in the order they land (a
   * multi-selection: the card shows how many, the others fold away where they are and all of
   * them land in the gap). Asked once, as the card lifts. Default: just the item.
   */
  together?(): HTMLElement[];
}

/** Header of a box / Mini-Group → how to open it. Set by the renderer, used when a card rests on a closed one. */
export const opensOnHold = new WeakMap<HTMLElement, () => void>();

/** A press that may become a drag. `card` is set once it has. */
interface Press {
  spec: DragSpec;
  win: Window;
  doc: Document;
  pointerId: number;
  x0: number;
  y0: number;
  x: number;
  y: number;
  card: Card | null;
}

interface Card {
  float: HTMLElement;
  gap: HTMLElement;
  spot: Spot;
  /** Gaps that are only space, not the live one: still closing, or (while landing) opening back up. */
  dying: Set<HTMLElement>;
  /** Height and margins of the gap. */
  h: number;
  mt: number;
  mb: number;
  /** The height the item comes back with, and the height of everything that lands (`all`) together. */
  ownH: number;
  fullH: number;
  /** Everything that travels, in landing order; `others` = all but the item, with the height each had. */
  all: HTMLElement[];
  others: Map<HTMLElement, number>;
  /** Where on the item it was grabbed. */
  offX: number;
  offY: number;
  raf: number;
  last: number;
  scroller: HTMLElement | null;
  head: HTMLElement | null;
  hold: { head: HTMLElement; timer: number } | null;
  landing: boolean;
}

// One pointer, one drag: there is never more than one at a time.
let live: Press | null = null;

/** Make `spec.item` draggable by `spec.handle`. Returns the cleanup (also ends a drag in flight). */
export function attachDrag(spec: DragSpec): () => void {
  const onDown = (e: PointerEvent) => {
    if (live || e.button !== 0) return;
    if ((e.target as Element).closest(NO_DRAG)) return;
    // A library being searched hides links: a place between the shown ones says nothing (spec 2026-12-23).
    if (spec.handle.closest(".vll-searching")) return;
    if (spec.when?.() === false) return;
    e.preventDefault(); // keep CM6 from placing a cursor / starting a selection
    e.stopPropagation();
    const doc = spec.item.ownerDocument;
    // Cancelling the press also keeps the browser from moving focus, so a text field that is
    // being edited (a rename, the paste catcher) would never learn the user clicked away from
    // it — and those save or cancel on blur. Tell it. (Only text fields: the note's own editor
    // keeps its focus and cursor, which is the point of cancelling the press.)
    const active = doc.activeElement;
    if (active?.instanceOf(HTMLElement) && active.matches("input, textarea")) active.blur();
    live = {
      spec,
      doc,
      win: doc.defaultView ?? window, // the item's own window: a note can live in a pop-out
      pointerId: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      x: e.clientX,
      y: e.clientY,
      card: null
    };
    listen(live, true);
  };
  spec.handle.addEventListener("pointerdown", onDown);
  return () => {
    spec.handle.removeEventListener("pointerdown", onDown);
    if (live?.spec === spec) abort(live); // the block re-rendered mid-drag: leave nothing behind
  };
}

function listen(p: Press, on: boolean): void {
  const w = p.win;
  if (on) {
    w.addEventListener("pointermove", onMove, true);
    w.addEventListener("pointerup", onUp, true);
    w.addEventListener("pointercancel", onCancel, true);
    w.addEventListener("keydown", onKey, true);
  } else {
    w.removeEventListener("pointermove", onMove, true);
    w.removeEventListener("pointerup", onUp, true);
    w.removeEventListener("pointercancel", onCancel, true);
    w.removeEventListener("keydown", onKey, true);
  }
}

function onMove(e: PointerEvent): void {
  const p = live;
  if (!p || e.pointerId !== p.pointerId) return;
  // Keep the browser / CM6 from starting a text selection or a native drag mid-move.
  e.preventDefault();
  e.stopPropagation();
  p.x = e.clientX;
  p.y = e.clientY;
  if (!p.card && Math.abs(p.x - p.x0) + Math.abs(p.y - p.y0) >= THRESHOLD) lift(p);
}

function onUp(e: PointerEvent): void {
  const p = live;
  if (!p || e.pointerId !== p.pointerId) return;
  if (!p.card) return abort(p); // never moved: a click, and the element's own click handler takes it
  swallowNextClick(p.win); // the release would otherwise click whatever is under it (and fold a header)
  release(p, p.card, true);
}

function onCancel(e: PointerEvent): void {
  const p = live;
  if (!p || e.pointerId !== p.pointerId) return;
  if (p.card) release(p, p.card, false);
  else abort(p);
}

function onKey(e: KeyboardEvent): void {
  const p = live;
  if (!p || e.key !== "Escape") return;
  e.preventDefault();
  e.stopImmediatePropagation(); // this Esc belongs to the drag, not to the box's selection
  if (p.card) release(p, p.card, false);
  else abort(p);
}

/** Swallow the click that a drag's pointerup would otherwise deliver to the drop target. */
function swallowNextClick(win: Window): void {
  const stop = (ev: MouseEvent) => {
    ev.stopPropagation();
    ev.preventDefault();
  };
  win.addEventListener("click", stop, { capture: true, once: true });
  win.setTimeout(() => win.removeEventListener("click", stop, true), 150);
}

const reduced = (win: Window) => win.matchMedia("(prefers-reduced-motion: reduce)").matches;
const px = (v: string) => parseFloat(v) || 0;

/** The next sibling that is a real item: gaps and the hidden original are skipped. */
function nextItem(n: Element): Element | null {
  let x = n.nextElementSibling;
  while (x && (x.hasClass(GAP) || x.hasClass(SRC))) x = x.nextElementSibling;
  return x;
}

/** Where the item came from. (It stays there, hidden, for the whole drag.) */
function home(p: Press): Spot | null {
  const parent = p.spec.item.parentElement;
  return parent && { parent, before: nextItem(p.spec.item) };
}

function scrollParent(el: HTMLElement, win: Window): HTMLElement | null {
  for (let a = el.parentElement; a; a = a.parentElement) {
    const o = win.getComputedStyle(a).overflowY;
    if ((o === "auto" || o === "scroll") && a.scrollHeight > a.clientHeight) return a;
  }
  return null;
}

/** The press has moved far enough: the item becomes a card that follows the pointer. */
function lift(p: Press): void {
  const { item, face } = p.spec;
  const spot = home(p);
  if (!spot) return abort(p);
  const r = item.getBoundingClientRect(); // before onLift: an open row's gap starts at its full height, so nothing jumps
  p.spec.onLift?.();
  const cs = p.win.getComputedStyle(item);
  const top = px(cs.paddingTop) + px(cs.borderTopWidth);
  const bottom = px(cs.paddingBottom) + px(cs.borderBottomWidth);

  // On <body> (like the hover card) so no ancestor can clip it or become its containing block.
  // It carries the block's own vll- classes, so the skin's variables and `.vll-root …` rules
  // still reach the copy, and the item's text settings (body's are the UI's, not the note's).
  const float = p.doc.body.createDiv({ cls: "vll-drag-float", attr: { "aria-hidden": "true" } });
  const root = item.closest(".vll-root");
  if (root) float.addClass(...Array.from(root.classList).filter((c) => c.startsWith("vll-")));
  float.toggleClass("vll-status-off", item.closest(".vll-status-off") !== null);
  float.style.width = `${r.width}px`;
  float.style.padding = `${top}px ${px(cs.paddingRight) + px(cs.borderRightWidth)}px ${bottom}px ${px(cs.paddingLeft) + px(cs.borderLeftWidth)}px`;
  float.style.fontSize = cs.fontSize;
  float.style.fontFamily = cs.fontFamily;
  float.style.lineHeight = cs.lineHeight;
  float.style.color = cs.color;
  float.style.translate = `${r.left}px ${r.top}px`;
  const copy = face.cloneNode(true) as HTMLElement;
  // A live preview left open in a row (a folded box keeps its rows) must not ride along: a copied
  // <webview> would load its page again, outside the guard and the cap that webview.ts keeps.
  for (const frame of Array.from(copy.querySelectorAll("webview, iframe"))) frame.remove();
  // Images in the copy: one that never loaded in the original would show as a broken frame
  // (a copy has no error handler to swap in the fallback); the others must not wait to be lazy-loaded.
  const originals = Array.from(face.querySelectorAll("img"));
  Array.from(copy.querySelectorAll("img")).forEach((img, i) => {
    const o = originals[i];
    if (o?.complete && o.naturalWidth > 0) img.removeAttribute("loading");
    else img.addClass("vll-drag-noimg");
  });
  float.appendChild(copy);

  // The room the item keeps while it moves: one line. A Mini-Group folds to its header.
  // (Rect heights, not offsetHeight: a fraction of a pixel would show as a jump at the swap.)
  const h = face.getBoundingClientRect().height + top + bottom;
  const ownH = item.getBoundingClientRect().height; // after onLift: what the item comes back as
  // A multi-selection: the others travel too. They land with the item, so the gap opens out
  // to all of them at the end (one that is out of sight now counts as one more like the item).
  const asked = p.spec.together?.() ?? [];
  const all = asked.includes(item) ? asked : [item];
  const others = new Map<HTMLElement, number>();
  for (const o of all) if (o !== item) others.set(o, o.getBoundingClientRect().height);
  let fullH = ownH;
  for (const oh of others.values()) fullH += oh || ownH;
  if (all.length > 1) {
    float.addClass("is-stack");
    float.createSpan({ cls: "vll-drag-count", text: String(all.length) });
  }

  const card: Card = {
    float,
    gap: spot.parent.createDiv({ cls: GAP }), // moved right after the item below
    spot,
    dying: new Set(),
    h,
    mt: px(cs.marginTop),
    mb: px(cs.marginBottom),
    ownH,
    fullH,
    all,
    others,
    offX: p.x0 - r.left,
    offY: p.y0 - r.top,
    raf: 0,
    last: 0,
    scroller: scrollParent(item, p.win),
    head: null,
    hold: null,
    landing: false
  };
  // The gap starts as exactly the room the item took — its margins too (a Mini-Group, a library
  // box), else the list would close up by that margin for a frame as the item hides.
  card.gap.style.height = `${r.height}px`;
  card.gap.style.marginTop = `${card.mt}px`;
  card.gap.style.marginBottom = `${card.mb}px`;
  item.after(card.gap);
  item.addClass(SRC);
  morph(p, card.gap, card.h, card.mt, card.mb, GAP_MS);
  // The others fold away where they are: each leaves a space that closes, so the rows glide shut.
  for (const [o, oh] of others) {
    const g = oh > 0 ? o.parentElement?.createDiv({ cls: GAP }) : undefined;
    if (g) {
      g.style.height = `${oh}px`;
      o.after(g);
      fold(p, card, g);
    }
    o.addClass(SRC);
  }

  p.card = card;
  markLive(p, true);
  p.win.requestAnimationFrame(() => float.addClass("is-up"));
  card.raf = p.win.requestAnimationFrame((t) => frame(p, card, t));
}

/** Once per frame while the card is up: follow the pointer, scroll at the edges, re-aim the gap. */
function frame(p: Press, c: Card, now: number): void {
  if (live !== p || c.landing) return;
  c.raf = p.win.requestAnimationFrame((t) => frame(p, c, t));
  const dt = Math.min(50, c.last ? now - c.last : 16) / 1000; // a stalled frame scrolls no further than 50 ms' worth
  c.last = now;
  c.float.style.translate = `${p.x - c.offX}px ${p.y - c.offY}px`;

  const view = c.scroller ? c.scroller.getBoundingClientRect() : { top: 0, bottom: p.win.innerHeight };
  const speed =
    p.y < view.top + EDGE
      ? -(Math.min(1, (view.top + EDGE - p.y) / EDGE) ** 2) * MAX_SPEED
      : p.y > view.bottom - EDGE
        ? Math.min(1, (p.y - view.bottom + EDGE) / EDGE) ** 2 * MAX_SPEED
        : 0;
  if (speed && c.scroller) c.scroller.scrollTop += speed * dt;

  const { scope } = p.spec;
  const box = scope.getBoundingClientRect();
  const back = home(p);
  if (!back) return;
  // Well outside the block: the card would go back where it came from.
  if (p.x < box.left - SLACK || p.x > box.right + SLACK || p.y < box.top - SLACK || p.y > box.bottom + SLACK) {
    hold(p, c, null);
    place(p, c, back);
    return;
  }
  // Just past an edge (or past the pane's edge while it scrolls): aim at what is just inside it.
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  const hit = p.doc.elementFromPoint(
    clamp(p.x, box.left + 1, box.right - 1),
    clamp(p.y, Math.max(box.top, view.top) + 1, Math.min(box.bottom, view.bottom) - 1)
  );
  // Nothing of ours here, or a gap (the live one, or one still closing): keep the current aim.
  if (!hit || !scope.contains(hit) || hit.hasClass(GAP)) return;
  const spot = p.spec.aim(p.y, hit);
  if (!spot) return;
  hold(p, c, spot.closed && spot.head ? spot.head : null);
  place(p, c, spot);
}

/** Resting on a closed box / Mini-Group opens it. */
function hold(p: Press, c: Card, head: HTMLElement | null): void {
  if ((c.hold?.head ?? null) === head) return;
  if (c.hold) p.win.clearTimeout(c.hold.timer);
  c.hold = null;
  const open = head && opensOnHold.get(head);
  if (!head || !open) return;
  c.hold = {
    head,
    timer: p.win.setTimeout(() => {
      if (live !== p || c.landing) return;
      c.hold = null;
      open();
      // The pointer may be resting on the gap, which keeps the aim as it is — and that aim
      // still says "closed: at the end". Aim at the header again now that it is open, so the
      // gap moves into the list and shows where the item will really land.
      const spot = p.spec.aim(p.y, head);
      if (spot) place(p, c, spot);
    }, HOLD_MS)
  };
}

function light(c: Card, head: HTMLElement | null): void {
  if (c.head === head) return;
  c.head?.removeClass("vll-drop-on");
  head?.addClass("vll-drop-on");
  c.head = head;
}

/** Move the gap to `spot`: the old one closes while the new one opens. */
function place(p: Press, c: Card, spot: Spot): void {
  light(c, spot.head ?? null);
  c.spot = spot;
  const g = c.gap;
  if (g.parentElement === spot.parent && (nextItem(g) === spot.before || g.nextElementSibling === spot.before)) return;
  fold(p, c, g);
  const gap = spot.parent.createDiv({ cls: GAP });
  spot.parent.insertBefore(gap, spot.before);
  morph(p, gap, c.h, c.mt, c.mb, GAP_MS);
  c.gap = gap;
}

/** Close a gap down to nothing, then take it out. */
function fold(p: Press, c: Card, g: HTMLElement): void {
  g.addClass("is-dying"); // closing space, no outline: only the live gap shows
  const closing = morph(p, g, 0, 0, 0, GAP_MS);
  if (!closing) return g.remove();
  c.dying.add(g);
  closing.finished.then(
    () => {
      g.remove();
      c.dying.delete(g);
    },
    () => {} // cancelled: whoever cancelled it removes it
  );
}

/**
 * Take a gap from whatever size it has right now (mid-animation included) to a new one.
 * Returns the animation, or null when there is nothing to animate.
 */
function morph(p: Press, g: HTMLElement, h: number, mt: number, mb: number, ms: number): Animation | null {
  const cs = p.win.getComputedStyle(g);
  const from = { height: cs.height, marginTop: cs.marginTop, marginBottom: cs.marginBottom };
  const to = { height: `${h}px`, marginTop: `${mt}px`, marginBottom: `${mb}px` };
  g.getAnimations().forEach((a) => a.cancel());
  g.style.height = to.height;
  g.style.marginTop = to.marginTop;
  g.style.marginBottom = to.marginBottom;
  const same = px(from.height) === h && px(from.marginTop) === mt && px(from.marginBottom) === mb;
  return same || reduced(p.win) ? null : g.animate([from, to], { duration: ms, easing: EASE });
}

/** The pointer was released (`ok`), or the drag was called off (Esc, pointercancel). */
function release(p: Press, c: Card, ok: boolean): void {
  listen(p, false);
  p.win.cancelAnimationFrame(c.raf);
  hold(p, c, null);
  const { item } = p.spec;
  const back = home(p);
  const atHome = c.gap.parentElement === item.parentElement && nextItem(c.gap) === nextItem(item);
  const commit = ok && !atHome ? p.spec.drop(c.gap, c.spot) : null;
  if (!commit && back) place(p, c, back);
  light(c, null);
  c.landing = true;
  // Into a closed box / Mini-Group: the card fades into its header and what moved stays hidden
  // until the note re-renders. Anywhere else it takes the gap's place — at its full height (a
  // Mini-Group folded to one line while it moved; a multi-selection is several rows), so the
  // gap opens out to that while the card lands and nothing jumps at the swap.
  const into = commit !== null && c.spot.closed === true;
  if (!into) morph(p, c.gap, commit ? c.fullH : c.ownH, c.mt, c.mb, LAND_MS);
  // Nothing changes: the others of a multi-selection open back up where they were.
  if (!commit) {
    for (const [o, oh] of c.others) {
      const g = oh ? o.parentElement?.createDiv({ cls: `${GAP} is-dying` }) : undefined;
      if (!g) continue;
      o.before(g);
      morph(p, g, oh, 0, 0, LAND_MS);
      c.dying.add(g);
    }
  }

  let settled = false;
  const settle = () => {
    if (settled || live !== p) return;
    settled = true;
    c.float.remove();
    c.dying.forEach((g) => g.remove());
    markLive(p, false);
    if (into) {
      c.gap.remove(); // everything that moved stays out of sight until the re-render
    } else {
      if (commit) c.gap.replaceWith(...c.all);
      else c.gap.replaceWith(item); // the others never left their places
      for (const x of c.all) x.removeClass(SRC);
    }
    live = null;
    commit?.();
  };

  c.float.removeClass("is-up");
  if (reduced(p.win)) return settle();
  // The card glides to the gap, chasing it while it settles.
  const fromX = p.x - c.offX;
  const fromY = p.y - c.offY;
  const t0 = p.win.performance.now();
  const step = (now: number) => {
    if (settled || live !== p) return;
    const k = Math.min(1, Math.max(0, (now - t0) / LAND_MS));
    const e = 1 - (1 - k) ** 3;
    const r = c.gap.getBoundingClientRect();
    c.float.style.translate = `${fromX + (r.left - fromX) * e}px ${fromY + (r.top - fromY) * e}px`;
    if (into) c.float.style.opacity = String(1 - e);
    if (k < 1) p.win.requestAnimationFrame(step);
    else settle();
  };
  p.win.requestAnimationFrame(step);
  p.win.setTimeout(settle, LAND_MS + 150); // a window that draws no frames (hidden, minimised) still settles
}

/** Drop everything where it stands: a press that never became a drag, or a block re-rendered under a drag. */
function abort(p: Press): void {
  listen(p, false);
  const c = p.card;
  if (c) {
    p.win.cancelAnimationFrame(c.raf);
    if (c.hold) p.win.clearTimeout(c.hold.timer);
    light(c, null);
    c.float.remove();
    c.gap.remove();
    c.dying.forEach((g) => g.remove());
    markLive(p, false);
    for (const x of c.all) x.removeClass(SRC);
  }
  live = null;
}

/** The classes that say "a card is up": on the scope (styling hooks) and on <body> (the grabbing cursor). */
function markLive(p: Press, on: boolean): void {
  const { scope, scopeClass } = p.spec;
  scope.toggleClass("vll-drag-live", on);
  if (scopeClass) scope.toggleClass(scopeClass, on);
  p.doc.body.toggleClass("vll-grabbing", on);
}

/** The first of `items` (top to bottom) that the pointer at `y` is still above: the gap goes before it. */
export function firstBelow(items: HTMLElement[], y: number): HTMLElement | null {
  // Half the item, at most 40px in: a tall one (an open row, a long Mini-Group) gives way early.
  return items.find((it) => y < it.getBoundingClientRect().top + Math.min(it.offsetHeight / 2, 40)) ?? null;
}

/** `list`'s direct children matching `selector`, without the item being dragged. */
export function itemsIn(list: Element, selector: string): HTMLElement[] {
  return Array.from(list.children).filter(
    (c): c is HTMLElement => c.instanceOf(HTMLElement) && c.matches(selector) && !c.hasClass(SRC)
  );
}

/** The next real item after a gap (see `nextItem`): what a drop there lands before. */
export const itemAfter = nextItem;
