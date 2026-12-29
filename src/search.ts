/**
 * Library search (spec 2026-12-23-library-search-design.md): the field in a Link Library's header and
 * what a box looks like while it is filtered. The matching itself is `searchLibrary` in linkOps.ts.
 *
 * The rule everything here follows: HIDE rows, never render from a shorter list. Every action names a
 * link by its index in the box, so the rows have to keep the box's own indices.
 */
import { setIcon } from "obsidian";
import type { LibraryConfig } from "./schema";
import { matchRanges, searchLibrary, type BoxHits, type SearchResult } from "./linkOps";
import { foldSection } from "./autoCollapse";
import { moveField, moveLayout, settleLayout } from "./searchMotion";

/** What one box shows while the library is searched. */
export interface BoxSearch {
  hits: BoxHits;
  words: readonly string[];
}

/** The part of a box's handle (render.ts `renderLibrary`) that search drives. */
export interface SearchTarget {
  /** Show only `next.hits`; null = the search is over: folds as saved, but the Mini-Groups in `folded` stay folded. */
  applySearch(next: BoxSearch | null, folded?: readonly string[]): void;
  /** The Mini-Groups folded right now (their folds are not saved anywhere else). */
  foldedGroups(): string[];
}

/** A block's search, kept in main.ts (never in the note) so it lives through the re-render of a write. */
export interface SearchState {
  open: boolean;
  query: string;
  caret: number;
  /** Until when a re-render may take the focus back: Infinity while the field has it, 0 once it is left. */
  focusUntil: number;
  /** The folded Mini-Groups of each box from before the search; null = no search is on. */
  folded: string[][] | null;
}

const OUT = "vll-search-out";
const FILTER_MS = 120; // after the last key
const GLOW_MS = 600; // after the last key: once the results have landed, so it does not flash between letters
const REFOCUS_MS = 2000;

/** Write `text` into `el` with the matches marked. Nodes only: a query or a name is never read as HTML. */
function markText(el: HTMLElement, text: string, words: readonly string[]): void {
  el.empty();
  let at = 0;
  for (const [from, to] of matchRanges(text, words)) {
    if (from > at) el.appendText(text.slice(at, from));
    el.createEl("mark", { cls: "vll-search-mark", text: text.slice(from, to) });
    at = to;
  }
  if (at < text.length) el.appendText(text.slice(at));
}

const MARKED = ".vll-title, .vll-subgroup-title, .vll-row-title, .vll-row-tag > .vll-tag, .vll-row-host";

/** `n / all` on a count pill, or the plain number again. */
function setShown(num: Element | null | undefined, shown: number, all: number, searching: boolean): void {
  num?.setText(searching ? `${shown} / ${all}` : String(all));
}

/**
 * Draw `s` on a box whose rows are built: hide what does not match, mark what does, say why a link is
 * there when its row does not show it. Null takes all of it away again. Folds are the caller's.
 */
export function paintBoxSearch(block: HTMLElement, s: BoxSearch | null, all: number): void {
  const on = s !== null;
  const words = s?.words ?? [];
  setShown(block.querySelector(":scope > .vll-head > .vll-count > :last-child"), s?.hits.size ?? 0, all, on);
  for (const row of Array.from(block.querySelectorAll<HTMLElement>(".vll-row"))) {
    const why = s?.hits.get(Number(row.dataset.index));
    row.toggleClass(OUT, on && !why);
    row.querySelector(":scope > .vll-search-why")?.remove();
    if (!why?.length) continue;
    const line = createDiv({ cls: "vll-search-why" });
    for (const r of why) {
      const part = line.createDiv();
      part.createSpan({ cls: "vll-search-why-label", text: `${r.label}: ` });
      markText(part.createSpan(), r.text, words);
    }
    row.querySelector(":scope > .vll-row-head")?.after(line);
  }
  const shownIn = (el: Element) => el.querySelectorAll(`.vll-row:not(.${OUT})`).length;
  const loose = block.querySelector<HTMLElement>(".vll-ungrouped");
  loose?.toggleClass(OUT, on && shownIn(loose) === 0);
  for (const sec of Array.from(block.querySelectorAll<HTMLElement>(".vll-subgroup"))) {
    const n = shownIn(sec);
    sec.toggleClass(OUT, on && n === 0);
    const head = sec.querySelector(":scope > .vll-subgroup-head");
    setShown(
      head?.querySelector(":scope > .vll-subgroup-count > :last-child, :scope > .vll-section-count > .vll-stc-num"),
      n,
      sec.querySelectorAll(".vll-row").length,
      on
    );
    // Deleting a Mini-Group acts on its hidden links too: not while they can't be seen.
    const trash = head?.querySelector<HTMLButtonElement>(".vll-icon-btn--danger");
    if (trash) trash.disabled = on;
  }
  for (const el of Array.from(block.querySelectorAll<HTMLElement>(MARKED))) {
    const text = el.textContent ?? "";
    if (on ? matchRanges(text, words).length || el.querySelector("mark") : el.querySelector("mark")) markText(el, text, words);
  }
}

/** Fold or open a box's Mini-Groups and status sections, as `isOpen` says. */
export function foldSections(block: HTMLElement, isOpen: (sec: HTMLElement) => boolean): void {
  for (const sec of Array.from(block.querySelectorAll<HTMLElement>(".vll-subgroup"))) foldSection(sec, isOpen(sec), { ms: 0 });
}

/**
 * Wire the search of one library. Call it once its boxes and Auto collapse are wired and before the
 * block is painted: a search that was on when a write redrew the block is put back here, at once.
 */
export function wireSearch(opts: {
  /** The block's root (`.vll-root`): gets `vll-searching`, which turns drags and the CREATE bars off. */
  root: HTMLElement;
  /** The library's header, its icon group (the field goes first in it) and the magnifier in it. */
  head: HTMLElement;
  actions: HTMLElement;
  button: HTMLElement;
  body: HTMLElement;
  boxes: readonly LibraryConfig[];
  /** One per box, in the same order: its handle and its element in the library. */
  targets: readonly SearchTarget[];
  hosts: readonly HTMLElement[];
  store: Map<string, SearchState>;
  key: () => string;
  titleOf: (url: string) => string | undefined;
  showStatus: () => boolean;
  /** A search starts (true) or ends (false): called before the boxes change. */
  onActive: (on: boolean) => void;
}): {
  toggle: () => void;
  /** Search again: a setting changed what the rows show. Call it before the boxes redraw. */
  reapply: () => void;
  /** Call before a write: lines added above the block since it was drawn changed its key. */
  rekey: () => void;
  dispose: () => void;
} {
  const { root, targets, hosts } = opts;
  let key = opts.key();
  const state: SearchState = opts.store.get(key) ?? { open: false, query: "", caret: 0, focusUntil: 0, folded: null };
  /** This block's own copy: a second pane on the same note shares `state`, and may end its search first. */
  let folded: string[][] = [];
  const remember = () => {
    if (key !== opts.key()) {
      if (opts.store.get(key) === state) opts.store.delete(key);
      key = opts.key();
    }
    opts.store.set(key, state);
  };
  let active = false;
  let disposed = false;
  let filterTimer = 0;
  let glowTimer = 0;

  // The magnifier that opens the field is also its ×: the field unrolls out from under it (styles.css).
  opts.button.addClass("vll-search-btn");
  setIcon(opts.button.createSpan({ cls: "vll-search-x" }), "x");
  const field = createDiv({ cls: "vll-search" });
  const input = field.createEl("input", {
    type: "text",
    cls: "vll-search-input",
    placeholder: "Search links",
    attr: { "aria-label": "Search the links of this library", spellcheck: "false" }
  });
  const count = field.createSpan({ cls: "vll-search-count", attr: { "aria-live": "polite" } });
  /** What a click on the button does now, for its tooltip. */
  const nameButton = () =>
    opts.button.setAttr("aria-label", !state.open ? "Search this library" : input.value ? "Clear the search" : "Close the search");
  const none = createDiv({ cls: "vll-empty vll-search-none is-off" });
  const noneText = none.createDiv({ cls: "vll-empty-topic" });
  opts.body.before(none); // above the boxes, not among them: their order in the body means something

  /** Show what the query finds; `move`: gliding there (not when a redraw puts the search back). */
  const apply = (move = true) => {
    window.clearTimeout(filterTimer);
    const r = searchLibrary(opts.boxes, state.query, { titleOf: opts.titleOf, showStatus: opts.showStatus() });
    const frame = opts.body.parentElement ?? opts.body; // with the CREATE LINK BOX bar under the boxes
    if (move) moveLayout(frame, () => show(r));
    else {
      settleLayout(frame);
      show(r);
    }
  };
  const show = (r: SearchResult | null) => {
    if (r) {
      if (!active) folded = state.folded ?? targets.map((t) => t.foldedGroups());
      state.folded = folded;
      if (!active) {
        active = true;
        root.addClass("vll-searching");
        opts.onActive(true);
      }
      r.boxes.forEach((hits, i) => {
        hosts[i].toggleClass(OUT, hits.size === 0);
        targets[i].applySearch({ hits, words: r.words });
      });
    } else if (active) {
      active = false;
      root.removeClass("vll-searching");
      opts.onActive(false);
      targets.forEach((t, i) => {
        hosts[i].removeClass(OUT);
        t.applySearch(null, folded[i]);
      });
      state.folded = null;
    }
    count.setText(r ? `${r.total} ${r.total === 1 ? "result" : "results"}` : "");
    const nothing = r !== null && r.total === 0;
    if (nothing) noneText.setText(`No links match "${state.query.trim()}"`);
    none.toggleClass("is-off", !nothing);
  };

  /** One soft glow on the results on screen, once the typing has paused (styles.css: none with reduced motion). */
  const glow = () => {
    if (disposed || !active) return;
    const h = root.win.innerHeight;
    const rows = Array.from(opts.body.querySelectorAll<HTMLElement>(`.vll-row:not(.${OUT})`)).filter((r) => {
      const b = r.getBoundingClientRect();
      return b.height > 0 && b.bottom > 0 && b.top < h;
    });
    for (const r of rows) r.addClass("vll-row--glow");
    glowTimer = window.setTimeout(() => rows.forEach((r) => r.removeClass("vll-row--glow")), 1400);
  };
  const stopGlow = () => {
    window.clearTimeout(glowTimer);
    for (const r of Array.from(opts.body.querySelectorAll(".vll-row--glow"))) r.removeClass("vll-row--glow");
  };

  const setOpen = (open: boolean, move = true) => {
    state.open = open;
    opts.button.toggleClass("is-active", open);
    opts.button.setAttr("aria-expanded", String(open));
    nameButton();
    const place = () => {
      opts.head.toggleClass("vll-search-open", open);
      if (open) opts.actions.prepend(field); // in the icon group: it can never wrap away from its ×
      else field.remove();
    };
    if (move) moveField({ head: opts.head, field, icons: opts.actions, button: opts.button }, open, place);
    else place();
    if (!open && opts.store.get(key) === state) opts.store.delete(key); // nothing left to keep
  };
  const setQuery = (query: string) => {
    state.query = input.value = query;
    nameButton();
    stopGlow();
    apply();
  };
  /** × and Esc: clear what is typed; with nothing typed, put the field away. */
  const back = () => {
    if (input.value) {
      setQuery("");
      input.focus();
    } else {
      setQuery("");
      setOpen(false);
      opts.button.focus();
    }
  };
  const toggle = () => {
    if (state.open) back();
    else {
      remember();
      setOpen(true);
      input.focus();
    }
  };

  const typed = () => {
    state.query = input.value; // at once: a re-render before the pause ends keeps every letter
    state.caret = input.selectionStart ?? input.value.length;
    remember();
    nameButton();
    stopGlow();
    window.clearTimeout(filterTimer);
    filterTimer = window.setTimeout(() => apply(), FILTER_MS);
    glowTimer = window.setTimeout(glow, GLOW_MS);
  };
  input.addEventListener("input", (e) => {
    if (!(e as InputEvent).isComposing) typed(); // an IME's half-made word is not a query yet
  });
  input.addEventListener("compositionend", typed);
  input.addEventListener("keydown", (e) => {
    e.stopPropagation(); // the note's editor must not see it (as the rename fields)
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      apply();
    } else if (e.key === "Escape") {
      e.preventDefault();
      back();
    }
  });
  input.addEventListener("focus", () => (state.focusUntil = Infinity));
  // Checked a moment later: a blur also comes when the block is redrawn (the field is gone) and when the
  // whole window loses the focus (the field still has it); neither means the user left the field.
  input.addEventListener("blur", () =>
    window.setTimeout(() => {
      if (!disposed && input.isConnected && input.ownerDocument.activeElement !== input) state.focusUntil = 0;
    }, 0)
  );

  // A search from before a re-render: back at once, so the whole library is never painted in between.
  if (state.open) {
    input.value = state.query;
    setOpen(true, false);
    apply(false);
    if (Date.now() < state.focusUntil) {
      // Obsidian puts the block on the page after this render. Never take the focus from another field.
      let tries = 10;
      const refocus = () => {
        if (disposed || tries-- <= 0) return;
        if (!input.isConnected) return void root.win.requestAnimationFrame(refocus);
        const now = input.ownerDocument.activeElement;
        if (now?.matches("input, textarea, select")) return;
        input.focus({ preventScroll: true });
        input.setSelectionRange(state.caret, state.caret);
      };
      root.win.requestAnimationFrame(refocus);
    }
  }

  return {
    toggle,
    reapply: () => {
      if (active) apply(false);
    },
    rekey: () => {
      if (state.open) remember();
    },
    dispose: () => {
      disposed = true;
      window.clearTimeout(filterTimer);
      window.clearTimeout(glowTimer);
      if (state.focusUntil === Infinity) state.focusUntil = Date.now() + REFOCUS_MS;
    }
  };
}

/** How many of `links`, about to land in `box` (in `subgroup`), the search that is on would hide. */
export function hiddenBySearch(
  state: SearchState | undefined,
  box: LibraryConfig,
  links: LibraryConfig["links"],
  subgroup: string | undefined,
  titleOf: (url: string) => string | undefined
): number {
  if (!state?.folded) return 0;
  const added = { ...box, links: subgroup ? links.map((l) => ({ ...l, subgroup })) : links };
  const r = searchLibrary([added], state.query, { titleOf });
  return r ? links.length - r.total : 0;
}
