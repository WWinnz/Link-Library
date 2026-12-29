/**
 * How a library moves while it is searched (Willy 2026-12-23: as smooth as the Sort by Learning status
 * switch): glide.ts's time and curve. What no longer matches shrinks and fades where it is, what matches
 * again grows, and everything between slides along because the page's own layout moves it. Unlike a glide
 * nothing is redrawn here (search only hides rows), so a new letter halfway carries on from where things are.
 * No obsidian import: the DOM only.
 */
import { GLIDE_EASE, GLIDE_MS } from "./glide";
import { reducedMotion } from "./autoCollapse";

/** Everything a search shows or hides, folds or opens. */
const PARTS =
  ".vll-lib-box, .vll-rows, .vll-ungrouped, .vll-subgroup, .vll-subgroup-body, .vll-row, .vll-add-subgroup, .vll-add-box, .vll-search-none";
/** On the library's frame while anything moves (styles.css). */
const GLIDING = "vll-search-gliding";
/** Hidden already, still drawn while it shrinks. */
const LEAVE = "vll-search-leave";
const MOVING = "vll-search-moving";
const FLAT = {
  height: "0px",
  marginTop: "0px",
  marginBottom: "0px",
  paddingTop: "0px",
  paddingBottom: "0px",
  borderTopWidth: "0px",
  borderBottomWidth: "0px"
};
type Look = Record<keyof typeof FLAT | "opacity", string>;

/** Per library frame: the parts on their way, and how to stop them. */
const running = new WeakMap<HTMLElement, Map<HTMLElement, Animation[]>>();

const shown = (el: Element) => el.getClientRects().length > 0;
const partsOf = (frame: HTMLElement) => Array.from(frame.querySelectorAll<HTMLElement>(PARTS));

function lookOf(el: HTMLElement): Look {
  const cs = el.win.getComputedStyle(el);
  return {
    height: `${el.getBoundingClientRect().height}px`,
    marginTop: cs.marginTop,
    marginBottom: cs.marginBottom,
    paddingTop: cs.paddingTop,
    paddingBottom: cs.paddingBottom,
    borderTopWidth: cs.borderTopWidth,
    borderBottomWidth: cs.borderBottomWidth,
    opacity: cs.opacity
  };
}

/** Stop everything still moving in `frame`: each part is at once where it was heading. */
export function settleLayout(frame: HTMLElement): void {
  stop(frame);
  frame.removeClass(GLIDING);
}

function stop(frame: HTMLElement): void {
  const now = running.get(frame);
  if (!now) return;
  running.delete(frame);
  for (const anims of now.values()) for (const a of anims) a.cancel();
  for (const el of Array.from(frame.querySelectorAll<HTMLElement>(`.${LEAVE}, .${MOVING}`))) {
    el.removeClass(LEAVE);
    el.removeClass(MOVING);
  }
}

/** Run `change` (it shows and hides parts of `frame`) and let the page move from how it was to how it is. */
export function moveLayout(frame: HTMLElement, change: () => void): void {
  if (!frame.isConnected || !shown(frame) || reducedMotion(frame)) {
    settleLayout(frame);
    change();
    return;
  }
  const h = frame.win.innerHeight;
  /** On screen, with a margin: what is far off screen comes and goes at once (a box can hold hundreds). */
  const onScreen = (r: DOMRect) => r.bottom > -100 && r.top < h + 100;
  /** The height that matters: a tall part moves only as far as the window's end, or it would show as a jump. */
  const seen = (r: DOMRect) => Math.min(r.height, Math.max(0, h + 100 - r.top));

  // How it looks now, halfway through an earlier move included.
  frame.addClass(GLIDING);
  const mid = running.get(frame);
  const before = new Map<HTMLElement, { rect: DOMRect; look: Look | null }>();
  for (const el of partsOf(frame)) {
    if (shown(el)) before.set(el, { rect: el.getBoundingClientRect(), look: mid?.has(el) ? lookOf(el) : null });
  }
  stop(frame);
  change();

  const parts = partsOf(frame);
  const after = new Map<HTMLElement, DOMRect>();
  for (const el of parts) if (shown(el)) after.set(el, el.getBoundingClientRect());
  const now = new Map<HTMLElement, Animation[]>();
  // Comes or goes in one piece with everything in it: true = it moves, false = off screen, at once.
  const whole = new Map<HTMLElement, boolean>();
  const jobs: Array<() => void> = []; // started together, after every measure

  const start = (el: HTMLElement, from: Partial<Look>, to: Partial<Look>, fade: { from: string; to: string } | null) => {
    el.addClass(MOVING);
    const size = { ...from };
    delete size.opacity; // faded on its own time below
    // Values named on one side only run from or to the part's own (margins, padding, border).
    const move = el.animate([{ ...size, offset: 0 }, { ...to, offset: 1 }] as Keyframe[], { duration: GLIDE_MS, easing: GLIDE_EASE });
    const anims = [move];
    if (fade) {
      const out = fade.to === "0";
      // glide.ts's own fades: the old goes first, the new comes once there is room for it
      anims.push(
        el.animate([{ opacity: fade.from }, { opacity: fade.to }], {
          duration: out ? 220 : 260,
          delay: out || fade.from !== "0" ? 0 : 160,
          easing: GLIDE_EASE,
          fill: "both"
        })
      );
    }
    now.set(el, anims);
    // All moves run for the same time, so the first to end ends them all in one frame.
    move.onfinish = () => {
      if (running.get(frame) === now) settleLayout(frame);
    };
  };

  for (const el of parts) {
    const was = before.get(el);
    const is = after.get(el);
    if (!was && !is) continue;
    const up = el.parentElement?.closest<HTMLElement>(PARTS);
    const parent = up ? whole.get(up) : undefined;
    if (parent !== undefined) {
      whole.set(el, parent);
      if (parent && was && !is) {
        jobs.push(() => {
          el.addClass(LEAVE); // only has to stay visible, and as tall: its reason line is gone already
          const height = `${was.rect.height}px`;
          if (el.hasClass("vll-row") && onScreen(was.rect)) start(el, { height }, { height }, null);
        });
      }
    } else if (was && !is) {
      whole.set(el, onScreen(was.rect));
      if (!onScreen(was.rect)) continue;
      const from = was.look ?? { height: `${seen(was.rect)}px` };
      jobs.push(() => {
        el.addClass(LEAVE);
        start(el, from, FLAT, { from: was.look?.opacity ?? "1", to: "0" });
      });
    } else if (is && !was) {
      whole.set(el, onScreen(is));
      if (onScreen(is)) jobs.push(() => start(el, FLAT, { height: `${seen(is)}px` }, { from: "0", to: "1" }));
    } else if (is && was?.look) {
      // Caught halfway and staying: on from there.
      const look = was.look;
      jobs.push(() => start(el, look, { height: `${seen(is)}px` }, { from: look.opacity, to: "1" }));
    } else if (is && was && el.hasClass("vll-row") && onScreen(is) && Math.abs(is.height - was.rect.height) > 1) {
      // A row that gains or loses its reason line.
      jobs.push(() => start(el, { height: `${was.rect.height}px` }, { height: `${is.height}px` }, null));
    }
  }
  for (const job of jobs) job();
  if (now.size) running.set(frame, now);
  else frame.removeClass(GLIDING);
}

const FIELD_MS = 320;
const CLOSED = "inset(-6px -6px -6px calc(100% - 28px))"; // only what is under the button
const OPEN = "inset(-6px -6px -6px -6px)"; // (the focus ring is outside the field)
const fieldAnims = new WeakMap<HTMLElement, Animation>();

/**
 * Open or close the search field: it unrolls to the left from under the magnifier (which turns into its ×
 * meanwhile, styles.css), and rolls back in.
 * `place` puts it in the header (or takes it out). Where the pane is narrow the header gets a line more or
 * less: its height eases and the icons slide.
 */
export function moveField(
  { head, field, icons, button }: Record<"head" | "field" | "icons" | "button", HTMLElement>,
  open: boolean,
  place: () => void
): void {
  fieldAnims.get(field)?.cancel();
  fieldAnims.delete(field);
  if (open && field.hasClass("vll-search-closing")) field.remove(); // reopened halfway
  field.removeClass("vll-search-closing");
  field.setCssStyles({ left: "", top: "", width: "" });
  if (!head.isConnected || !shown(head) || reducedMotion(head)) return place();
  const h0 = head.getBoundingClientRect();
  const i0 = button.getBoundingClientRect(); // (the icon group itself is as wide as the field makes it)
  const f0 = field.isConnected ? field.getBoundingClientRect() : null;
  place();
  const h1 = head.getBoundingClientRect();
  const i1 = button.getBoundingClientRect();
  const timing = { duration: FIELD_MS, easing: GLIDE_EASE };
  if (Math.abs(h1.height - h0.height) > 1) {
    head.addClass("vll-search-easing");
    const a = head.animate([{ height: `${h0.height}px` }, { height: `${h1.height}px` }], timing);
    a.onfinish = () => head.removeClass("vll-search-easing");
  }
  const dx = i0.left - i1.left;
  const dy = i0.top - i1.top;
  if (Math.abs(dx) + Math.abs(dy) > 1) icons.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], timing);
  if (open) {
    fieldAnims.set(field, field.animate([{ clipPath: CLOSED, opacity: 0 }, { opacity: 1, offset: 0.4 }, { clipPath: OPEN, opacity: 1 }], timing));
  } else if (f0) {
    // Out of the layout already; drawn over the header where it was until it is rolled in.
    head.appendChild(field);
    field.addClass("vll-search-closing");
    field.setCssStyles({
      left: `${f0.left - h0.left - head.clientLeft}px`,
      top: `${f0.top - h0.top - head.clientTop}px`,
      width: `${f0.width}px`
    });
    const a = field.animate([{ clipPath: OPEN, opacity: 1 }, { opacity: 1, offset: 0.6 }, { clipPath: CLOSED, opacity: 0 }], { ...timing, fill: "forwards" });
    fieldAnims.set(field, a);
    a.onfinish = () => field.remove();
  }
}
