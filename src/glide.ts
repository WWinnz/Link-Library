/**
 * Glide (spec 2026-12-10 "Sort by Learning status → Motion", Willy's pick of five): rows glide from where
 * they were to where they land, the box eases to its new height on the same curve, counts slide, a row
 * sent into a folded section flies into its header as a copy. Every change is a write that redraws the
 * whole block, so the motion comes in two halves: `rememberMotion` before the write records where things
 * are; `playMotion`, called by the render that follows, plays it on the fresh rows. The mockup's
 * `smoothly()` / `arrive()` with STYLE "glide" is the reference.
 * No obsidian import: the DOM only (Obsidian's `win` / `doc` on nodes, for pop-out windows).
 */
export const GLIDE_MS = 460;
export const GLIDE_EASE = "cubic-bezier(.4, 0, .2, 1)";
/** A record no render picked up (the write was refused, the note closed) is dropped after this. */
const TTL_MS = 2000;

interface RowAt {
  x: number;
  y: number;
  abs: DOMRect;
  clone: HTMLElement;
}
interface Chrome {
  rect: DOMRect;
  border?: string;
  radius?: string;
  node?: HTMLElement;
}
interface MotionRecord {
  expires: number;
  rows: Map<string, RowAt>;
  height: number;
  counts: Map<string, string>;
  chrome: Chrome[];
  whole: boolean;
  url?: string;
}
const pending = new Map<string, MotionRecord>();

const shown = (el: Element) => el.getClientRects().length > 0;
/** On screen, with a margin: rows far off screen neither record nor animate (a box can hold hundreds). */
const onScreen = (el: Element, win: Window) => {
  const b = el.getBoundingClientRect();
  return b.bottom > -100 && b.top < win.innerHeight + 100;
};

/**
 * Before a write that will redraw this box: where each shown row is (relative to the rows region, so a
 * page that scrolls in between does not throw it off), the region's and the block's height, each
 * section's count, a copy of each shown row (for one that ends in a folded section) and, for a switch
 * of view (`whole`), the frames and headers of the view being left. `url` = the link whose status changed.
 */
export function rememberMotion(key: string, rows: HTMLElement, opts: { whole: boolean; url?: string }): void {
  const win = rows.win;
  const region = rows.getBoundingClientRect();
  const at = new Map<string, RowAt>();
  for (const r of Array.from(rows.querySelectorAll<HTMLElement>(".vll-row"))) {
    const url = r.dataset.url;
    if (!url || at.has(url) || !shown(r) || !onScreen(r, win)) continue;
    const b = r.getBoundingClientRect();
    // The copy that may fly into a folded header is the row's head only: an open row holds its live
    // preview (a <webview>), and a copy of that would load the page again outside webview.ts (as drag.ts).
    const rowHead = r.querySelector(":scope > .vll-row-head") ?? r;
    at.set(url, { x: b.left - region.left, y: b.top - region.top, abs: rowHead.getBoundingClientRect(), clone: rowHead.cloneNode(true) as HTMLElement });
  }
  const counts = new Map<string, string>();
  for (const s of Array.from(rows.querySelectorAll<HTMLElement>(".vll-status-section"))) {
    counts.set(s.dataset.status ?? "", s.querySelector(".vll-section-count .vll-stc-num")?.textContent ?? "");
  }
  const chrome: Chrome[] = [];
  if (opts.whole) {
    for (const s of Array.from(rows.querySelectorAll<HTMLElement>(":scope > .vll-subgroup"))) {
      if (!shown(s) || !onScreen(s, win)) continue;
      const cs = win.getComputedStyle(s);
      chrome.push({ rect: s.getBoundingClientRect(), border: `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`, radius: cs.borderTopLeftRadius });
      const head = s.querySelector<HTMLElement>(":scope > .vll-subgroup-head");
      if (head) chrome.push({ rect: head.getBoundingClientRect(), node: head.cloneNode(true) as HTMLElement });
    }
  }
  pending.set(key, {
    expires: Date.now() + TTL_MS,
    rows: at,
    height: region.height,
    counts,
    chrome,
    whole: opts.whole,
    url: opts.url
  });
}

/**
 * After the render that follows: play the glide on the fresh rows, once, if a record for `key` waits.
 * Returns its length in ms (0 = nothing played). Reduced motion: nothing moves.
 */
export function playMotion(key: string, rows: HTMLElement): number {
  const rec = pending.get(key);
  if (!rec) return 0;
  pending.delete(key);
  const win = rows.win;
  if (rec.expires < Date.now() || win.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return 0;
  if (rows.isConnected && shown(rows)) {
    play(rec, rows);
    return GLIDE_MS;
  }
  // Obsidian runs the code-block processor before it puts the block on the page (Live Preview and
  // Reading view): measured now, every row would read as gone. Play once the rows are laid out — a
  // ResizeObserver reports after layout and before paint, so no row is painted at its new place
  // first. Never on the page within TTL_MS (the note closed) = dropped.
  const RO = (win as unknown as { ResizeObserver: typeof ResizeObserver }).ResizeObserver;
  const ro = new RO(() => {
    if (!rows.isConnected || !shown(rows)) return;
    ro.disconnect();
    play(rec, rows);
  });
  ro.observe(rows);
  win.setTimeout(() => ro.disconnect(), TTL_MS);
  return GLIDE_MS;
}

function play(rec: MotionRecord, rows: HTMLElement): void {
  const win = rows.win;
  const doc = rows.doc;
  const glide = { duration: GLIDE_MS, easing: GLIDE_EASE };
  // A switch of view: the new frames and the CREATE MINI-GROUP bar are hidden BEFORE anything below
  // measures (a measure computes their style: hidden after it, they would fade out first).
  if (rec.whole) rows.addClass("vll-glide-settle");

  // The box eases to its new height on the rows' curve: it starts at the old height, so holdBlock's pin
  // (renderKeep.ts, released two frames after the render) lets go onto the same height — no jump, and
  // no second pin that would snap when it ends. `overflow: clip`, never hidden: hidden starts a
  // block formatting context, so the frames' margins stop collapsing and they sit low until it ends
  // (measured in the mockup); the clip margin leaves room for their shadows.
  const toH = rows.getBoundingClientRect().height;
  if (Math.abs(toH - rec.height) > 1) {
    rows.addClass("vll-glide-clip");
    rows.animate([{ height: `${rec.height}px` }, { height: `${toH}px` }], glide);
    win.setTimeout(() => rows.removeClass("vll-glide-clip"), GLIDE_MS + 20);
  }

  // Each shown row glides from where it was (FLIP); one that was folded away fades in late.
  const reg = rows.getBoundingClientRect();
  const here = new Set<string>();
  for (const el of Array.from(rows.querySelectorAll<HTMLElement>(".vll-row"))) {
    const url = el.dataset.url;
    if (!url || !shown(el) || !onScreen(el, win)) continue;
    here.add(url);
    const was = rec.rows.get(url);
    const r = el.getBoundingClientRect();
    if (was) {
      const dx = was.x - (r.left - reg.left);
      const dy = was.y - (r.top - reg.top);
      if (Math.abs(dx) + Math.abs(dy) > 1) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], glide);
    } else {
      el.animate([{ opacity: 0, transform: "translateY(-4px)" }, { opacity: 1, transform: "none" }], {
        duration: 260,
        delay: 220,
        easing: GLIDE_EASE,
        fill: "backwards"
      });
    }
  }

  // The link whose status changed glows; in a folded section, its header does.
  if (rec.url) {
    const row = Array.from(rows.querySelectorAll<HTMLElement>(".vll-row")).find((r) => r.dataset.url === rec.url);
    const target = row && shown(row) ? row : row?.closest(".vll-subgroup")?.querySelector<HTMLElement>(":scope > .vll-subgroup-head");
    if (target) {
      target.addClass("vll-row--glow");
      win.setTimeout(() => target.removeClass("vll-row--glow"), 1400);
    }
  }

  // On screen before, folded away now: a copy glides into its section's header and fades.
  const rootCls = rows.closest<HTMLElement>(".vll-root")?.className ?? "vll-root";
  for (const [url, was] of rec.rows) {
    if (here.has(url)) continue;
    const row = Array.from(rows.querySelectorAll<HTMLElement>(".vll-row")).find((r) => r.dataset.url === url);
    const head = row?.closest(".vll-subgroup")?.querySelector<HTMLElement>(":scope > .vll-subgroup-head");
    const to = head && shown(head) ? head.getBoundingClientRect() : null;
    const fly = doc.body.createDiv({ cls: `${rootCls} vll-glide-fly` });
    fly.setCssStyles({ left: `${was.abs.left}px`, top: `${was.abs.top}px`, width: `${was.abs.width}px` });
    fly.createDiv({ cls: "vll-row" }).appendChild(was.clone); // (a row around the head, for the row's CSS)
    const end = to ? `translate(${to.left + 30 - was.abs.left}px, ${to.top - was.abs.top}px) scale(.55)` : "translateY(-6px)";
    fly.animate([{ transform: "none", opacity: 1 }, { transform: end, opacity: 0 }], { ...glide, fill: "forwards" });
    win.setTimeout(() => fly.remove(), GLIDE_MS + 40);
  }

  // A switch of view: the old frames and headers fade out where they were (copies, never covering a
  // row); the new frames start hidden and come in once the rows are about halfway; new headers fade in.
  if (rec.whole) {
    for (const c of rec.chrome) {
      const ghost = doc.body.createDiv({ cls: c.node ? `${rootCls} vll-glide-ghost` : "vll-glide-ghost" });
      ghost.setCssStyles({ left: `${c.rect.left}px`, top: `${c.rect.top}px`, width: `${c.rect.width}px` });
      if (c.node) ghost.appendChild(c.node);
      else ghost.setCssStyles({ height: `${c.rect.height}px`, border: c.border ?? "", borderRadius: c.radius ?? "" });
      ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: GLIDE_EASE, fill: "forwards" });
      win.setTimeout(() => ghost.remove(), 260);
    }
    // vll-glide-fade carries the frames' 260 ms transition (CSS) only for this glide, so a box at rest
    // never transitions its frames; added once they are hidden, so only the way in is animated
    rows.addClass("vll-glide-fade");
    win.setTimeout(() => rows.removeClass("vll-glide-settle"), Math.round(GLIDE_MS * 0.55));
    win.setTimeout(() => rows.removeClass("vll-glide-fade"), GLIDE_MS + 120);
    for (const h of Array.from(rows.querySelectorAll<HTMLElement>(":scope > .vll-subgroup > .vll-subgroup-head"))) {
      if (shown(h) && onScreen(h, win)) h.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: 100, easing: GLIDE_EASE, fill: "backwards" });
    }
  }

  // The section counts slide to their new number (up when it grew).
  for (const s of Array.from(rows.querySelectorAll<HTMLElement>(".vll-status-section"))) {
    const num = s.querySelector<HTMLElement>(".vll-section-count .vll-stc-num");
    const old = rec.counts.get(s.dataset.status ?? "");
    if (!num || old === undefined || old === num.textContent) continue;
    const up = Number(num.textContent) > Number(old);
    num.animate([{ transform: `translateY(${up ? 70 : -70}%)`, opacity: 0 }, { transform: "none", opacity: 1 }], {
      duration: 360,
      delay: 120,
      easing: GLIDE_EASE,
      fill: "backwards"
    });
  }
}
