import { setIcon, Notice, Platform } from "obsidian";
import { type ContainerConfig, type LibraryConfig, type LinkItem, MAX_TAGS } from "./schema";
import {
  librarySummary,
  linksToUrlList,
  statusOf,
  nextStatusId,
  ungroupedIndices,
  countStatuses,
  pickRange,
  sortedByStatus,
  statusSections,
  BUILTIN_STATUSES,
  tagColours,
  type StatusDef,
  type TagTone,
  type Hsl,
  prettyUrl
} from "./linkOps";
import { foldSections, paintBoxSearch, type BoxSearch, type SearchTarget } from "./search";
import { fetchOG, hostOf, originOf, type OGData } from "./ogFetch";
import { createLiveWebview, type LiveWebview } from "./webview";
import { attachDrag, firstBelow, itemsIn, itemAfter, opensOnHold } from "./drag";
import { animateFold, CLICK_FOLD, foldSection } from "./autoCollapse";
import { registerPasteTarget } from "./pasteAtPointer";
import { playMotion, rememberMotion } from "./glide";
import { openLinkTagPicker, type LinkTagPicker } from "./linkTagPicker";

/** What the built-in statuses mean, in a row pill's tooltip (a status Willy makes has only its name). */
const STATUS_DETAIL: Record<string, string> = {
  extracted: "learned, not applied yet",
  done: "applied",
  archived: "not used, kept as reference"
};
/** The status list this box reads (main.ts hands it over; a preview or the harness may not). */
const statusListOf = (deps: RenderDeps): readonly StatusDef[] => deps.statuses?.() ?? BUILTIN_STATUSES;

const copiedNotice = (n: number) => `Copied ${n} ${n === 1 ? "link" : "links"}`;

export interface RenderDeps {
  getCache: (url: string) => OGData | undefined;
  setCache: (url: string, data: OGData) => void;
  /** Resolve a tag's hue from the vault-wide registry (assigns + persists on first use). */
  tagHue: (tag: string) => number;
  /** A tag's tone (`data.json` tagTones; Normal when it has none). */
  tagTone: (tag: string) => TagTone;
  /** Open the bulk paste-to-add modal, optionally targeting a sub-group. */
  onBulkAdd: (subgroup?: string) => void;
  /** Links pasted with the pointer over this box (or one of its Mini-Groups), already read as links. */
  onPasteLinks: (links: LinkItem[], subgroup?: string) => void;
  /** Persist a new block title (empty string removes it). */
  onRename: (title: string) => void;
  /** Persist a new label for the link at `index` (empty string removes the label). */
  onRenameLink: (index: number, label: string) => void;
  /** Flip the link at `index` between in-progress (default) and done. */
  onToggleStatus: (index: number) => void;
  /**
   * Accordion scope: every link row registers here, and clicking a row open closes
   * the others (which also tears down their live preview). One set per fence, so a
   * Link Library shares it across all its boxes.
   */
  rowGroup: Set<OpenRow>;
  /** Current tags of the box (`subgroup` undefined) or of one Mini-Group. */
  getGroupTags: (subgroup?: string) => string[];
  /** Open the tag editor for the box (`subgroup` undefined) or a Mini-Group. */
  onEditGroupTags: (subgroup?: string) => void;
  /** Open the edit modal for the link at `index`. */
  /** Open Edit Link; `beforeStatusWrite` (render.ts) is called right before a write that changes the
   * link's status, so a sorted box glides the row to its section (glide.ts). */
  onEdit: (index: number, beforeStatusWrite?: () => void) => void;
  /**
   * Commit a drag: move the links at `indices` (one, or every picked link, in the order they
   * land) into `targetSubgroup` (undefined = ungrouped), positioned before the link whose
   * original index is `beforeIndex` (null = end of that group). Resolves false if rejected.
   */
  onMoveLinks: (indices: number[], targetSubgroup: string | undefined, beforeIndex: number | null) => Promise<boolean>;
  /** Read persisted collapsed-state for this block (survives write re-renders). */
  getCollapsed: () => boolean;
  /** Persist collapsed-state for this block. */
  setCollapsed: (on: boolean) => void;
  /** Auto collapse is on (spec Part 3): the pointer opens and folds boxes and Mini-Groups, so
   * the manual controls are off and Mini-Groups start folded. Absent = off. */
  autoCollapse?: () => boolean;
  /** In auto mode, the Mini-Group of this box that the open chain names, rendered open. */
  autoOpenMiniGroup?: () => string | null;
  /** Draw without the network (the settings previews, spec Part 4): favicons are letter badges,
   * no page card is fetched (only `getCache` hits show), and LIVE PREVIEW opens nothing. */
  offline?: boolean;
  /** Whether live <webview> previews are available (desktop app + settings toggle).
   * A function so a settings change takes effect on the next repaint, no reload. */
  canLiveWebview: () => boolean;
  /**
   * Whether learning status is shown (the settings toggle). Display only: when false the status
   * pill and the header's status counts are hidden by a class on the block — nothing about a link's
   * `status` is read differently or written. A function so a settings change applies on refresh.
   */
  showStatus: () => boolean;
  /** The Learning status list (data.json `statuses`, read by `readStatusList`): names, icons, colours
   * and the click order. Absent, or answering undefined = today's four (`BUILTIN_STATUSES`). */
  statuses?: () => readonly StatusDef[] | undefined;
  /** Sort by Learning status, the switch on the box header: store ON (`groupBy: "status"`) or OFF. Absent = no switch. */
  onSetGroupBy?: (on: boolean) => void;
  /** Set (a name) or remove (null) a link's one tag, written at once (spec "The link tag"). Absent = no
   * tag icon on the rows (settings previews); a link's chip is still drawn. */
  onSetLinkTag?: (index: number, tag: string | null) => void;
  /** Every tag in the vault, most used first, for the link tag picker (a vault scan when a write emptied the cache). */
  knownTags?: () => Promise<string[]>;
  /** The tags known right now, without waiting for a scan: the picker opens with these. */
  knownTagsNow?: () => string[];
  /** While a popover is open, take Obsidian's keys (a pushed Scope; Esc → `onEscape`). Returns the release. */
  trapKeys?: (onEscape: () => void) => () => void;
  /** The key that names this box across the re-render a write causes (Glide's record). Absent = no glide. */
  motionKey?: () => string;
  /** A status section's fold state (kept in main.ts, not the note, so a write's re-render keeps it). Absent = open. */
  isSectionOpen?: (statusKey: string) => boolean;
  setSectionOpen?: (statusKey: string, open: boolean) => void;
  /** Create a new (initially empty) sub-group. Resolves false if the write was rejected. */
  onCreateSubgroup: (name: string) => Promise<boolean>;
  /** Rename a sub-group (renaming onto an existing name merges the two). Resolves false if rejected. */
  onRenameSubgroup: (oldName: string, newName: string) => Promise<boolean>;
  /** Ask the plugin to confirm + delete a sub-group (its links move to ungrouped). */
  onRequestDeleteSubgroup: (name: string, linkCount: number) => void;
  /** Ask the plugin to confirm + delete the links at the given indices. */
  onRequestBulkDelete: (indices: number[]) => void;
  /** Persist a new Mini-Group display order (from a group drag). Resolves false if rejected. */
  onReorderSubgroups: (order: string[]) => Promise<boolean>;
  /** Ask the plugin to confirm + remove this whole box: out of its library, or — for a
   * standalone box — the whole block out of the note. */
  onRemoveBox: () => void;
  /** Set by renderLibrary itself: whether the link at `index` is on screen (false = the library's search hides it). */
  isShown?: (index: number) => boolean;
  /** Cross-box drag context — present only for boxes inside a Link Library, so a drag can
   * reach sibling boxes. Absent → the drag is scoped to this single box (standalone). */
  crossBox?: CrossBoxContext;
}

/** Lets a box's row-drag reach sibling boxes in the same Link Library. */
export interface CrossBoxContext {
  /** This box's index within the container. */
  boxIndex: number;
  /** The `.vll-lib-body` element wrapping every box — scope for the cross-box zone scan. */
  containerBody: HTMLElement;
  /** Commit a move of this box's links at `indices` (one, or every picked link, in the order
   * they land) into box `toBoxIndex` under `toSubgroup` (undefined = that box's Group Layer),
   * before its link at `beforeIndex` (null = end). Resolves false if the write was rejected. */
  onMoveAcross: (
    indices: number[],
    toBoxIndex: number,
    toSubgroup: string | undefined,
    beforeIndex: number | null
  ) => Promise<boolean>;
  /** Commit a box drag: `order[k]` is the original index of the box that ends up at position k.
   * Resolves false if nothing was written. */
  onReorderBoxes: (order: number[]) => Promise<boolean>;
}

/** Something a box's "Collapse all" closes: a link row (its preview) or a Mini-Group. */
interface RowCtl {
  /** `animate`: a Mini-Group folds with the click's motion (a row's preview closes at once). */
  close(animate?: boolean): void;
}

/** A link row as seen by its accordion group: can say whether it's open, and close itself. */
export interface OpenRow {
  isOpen: () => boolean;
  close: () => void;
}

/**
 * Per window (a pop-out has its own document): the box picked in last, the one Backspace / Delete
 * asks about when two boxes hold picks. A box that empties gives it up, so a box still holding picks
 * always answers (review 2026-12-11: before, an emptied owner let Backspace through to the note).
 */
const keysOwner = new WeakMap<Document, object>();

/** Multi-select (Cmd/Ctrl+click on a row's empty part) — a row's view of the box's ephemeral selection. */
interface SelectionCtx {
  /** Pick / unpick the link at `index` and repaint the selection. */
  toggle: (index: number) => void;
  /** Shift+click: pick the run from the anchor to `index`, as the rows show (pickRange). */
  extend: (index: number) => void;
  /**
   * What an action on this row applies to (its trash, a drag of it): every picked link
   * if this row is one of them, else just itself. Ascending index order.
   */
  actsOn: (index: number) => number[];
  /** Unpick everything. */
  clear: () => void;
}

/** A row → how to close it (its preview, a live webview). A drag closes every row it carries. */
const rowClosers = new WeakMap<HTMLElement, () => void>();

/** Block-level live-webview host: caps how many run at once and tracks them for teardown. */
interface LiveHost {
  enabled: boolean;
  /** Mount a live webview for `url`, or null if at cap (a Notice is shown). */
  open(url: string): LiveWebview | null;
  /** Destroy a live webview and stop tracking it. */
  release(wv: LiveWebview): void;
}

const LIVE_CAP = 2;

/** A row's currently-open live webview teardown (null when none). Mutable so the row can close it. */
type LiveRef = { destroy: (() => void) | null };

/**
 * Render the whole library into `container`. Returns a dispose() that flips a
 * flag so any in-flight fetch resolving AFTER the el is discarded does not write
 * to detached DOM (leak-safe contract, mirrors the dashboard plugin's R3 gate),
 * and runs every registered cleanup (drag listeners now, webviews in Phase B.3).
 */
export function renderLibrary(
  container: HTMLElement,
  config: LibraryConfig,
  given: RenderDeps
): SearchTarget & {
  dispose: () => void;
  refresh: () => void;
  setCollapsed: (collapsed: boolean, opts?: { animate?: boolean; persist?: boolean }) => void;
  isCollapsed: () => boolean;
} {
  // The library's search, while one is on (search.ts). It opens boxes and sections only to show what it
  // found: none of that is saved, and Auto collapse holds still, or leaving the box would fold the results.
  let search: BoxSearch | null = null;
  const deps: RenderDeps = {
    ...given,
    autoCollapse: () => !search && given.autoCollapse?.() === true,
    setCollapsed: (on) => {
      if (!search) given.setCollapsed(on);
    },
    setSectionOpen: (key, open) => {
      if (!search) given.setSectionOpen?.(key, open);
    },
    // A redraw mid-search (a setting changed) must not put results back into a section folded before it.
    isSectionOpen: (key) => search !== null || (given.isSectionOpen?.(key) ?? true),
    isShown: (index) => !search || search.hits.has(index)
  };
  let disposed = false;
  const isDisposed = () => disposed;
  // Cleanups whose lifetime is the whole render child.
  const blockDisposers: Array<() => void> = [];
  // Cleanups for the current row set — flushed every time the rows re-render.
  let rowDisposers: Array<() => void> = [];

  // Live webviews are block-level state (capped + tracked) so they can be torn
  // down on dispose no matter which row opened them.
  const liveWebviews = new Set<LiveWebview>();
  const live: LiveHost = {
    get enabled() {
      return deps.canLiveWebview();
    },
    open(url) {
      if (deps.offline) return null;
      if (liveWebviews.size >= LIVE_CAP) {
        new Notice(`Link Library: close a live view first (max ${LIVE_CAP} open).`);
        return null;
      }
      const wv = createLiveWebview(url);
      liveWebviews.add(wv);
      return wv;
    },
    release(wv) {
      if (liveWebviews.delete(wv)) wv.destroy();
    }
  };
  blockDisposers.push(() => {
    for (const wv of liveWebviews) wv.destroy();
    liveWebviews.clear();
  });

  // Lazy favicon loading: a library with many links would otherwise fire a favicon
  // request for EVERY row the instant it renders (dozens of parallel requests +
  // decode work), the main cause of the slow first paint. Instead each row loads
  // its favicon only as it nears the viewport. One observer per block, disconnected
  // on dispose; `unobserve` after the first hit so it fires once per row.
  const faviconLoaders = new WeakMap<Element, () => void>();
  const faviconIO = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        faviconIO.unobserve(e.target);
        const load = faviconLoaders.get(e.target);
        faviconLoaders.delete(e.target);
        load?.();
      }
    },
    { rootMargin: "300px 0px" }
  );
  const lazyFavicon = (rowEl: HTMLElement, load: () => void) => {
    faviconLoaders.set(rowEl, load);
    faviconIO.observe(rowEl);
  };
  blockDisposers.push(() => faviconIO.disconnect());

  container.empty();
  container.addClass("vll-root");
  const block = container.createDiv({ cls: "vll-block" });
  // Cmd/Ctrl+V with the pointer over this box adds links here (pasteAtPointer.ts). A settings
  // preview (offline) never takes a paste.
  if (deps.offline !== true) registerPasteTarget(block, (links, subgroup) => deps.onPasteLinks(links, subgroup));

  // Learning status off = one class that hides the row pills and the header's status counts (CSS). The pill is the only
  // thing that can change a link's `status`, so with it hidden nothing here can touch one.
  // Sorted by Learning status is set here, at render, not by renderRows: a folded box never builds its
  // rows, and a drag reads the class to take no links into it (render.ts aim).
  const applyStatusShown = () => {
    block.toggleClass("vll-status-off", !deps.showStatus());
    block.toggleClass("vll-sorted", sortedByStatus(config, deps.showStatus()));
  };
  applyStatusShown();

  // Links picked with Cmd/Ctrl+click on the empty part of their row. Ephemeral (not persisted):
  // a selection only exists to be deleted, and that write re-renders the block anyway.
  const selected = new Set<number>();
  // Shift+click picks a run, as in a file list (spec 2026-12-11): from the anchor (the last row
  // picked or unpicked with Cmd/Ctrl+click) on top of what was picked when the anchor was set.
  let anchor: number | null = null;
  let base = new Set<number>();
  const keysToken = {};

  const head = block.createDiv({ cls: "vll-head" });
  // Whole-block minimize — same idea as a group's collapse, persisted so a write
  // doesn't pop the block open again.
  const blockChev = head.createEl("button", {
    cls: "vll-head-chev",
    attr: { "aria-label": "Collapse / expand this library" }
  });
  setIcon(blockChev, "chevron-right");
  // Auto collapse (spec Part 3): the pointer opens and folds, so the manual controls are off.
  // In that mode main.ts's getCollapsed already answers "folded unless the open chain names it".
  const auto = () => deps.autoCollapse?.() === true;
  let blockCollapsed = deps.getCollapsed();
  const applyCollapsed = (ease = auto()) => {
    container.toggleClass("vll-ease-head", ease); // the header's spacing eases with an animated fold
    block.toggleClass("vll-collapsed", blockCollapsed);
    // Expand all / Collapse all act on what is inside the box, and a collapsed box shows none of
    // it: they stay in place but disabled (dimmed), so the header keeps its shape instead of
    // showing a gap. Expand all opens Mini-Groups only, so it is also off in a box that has none.
    // Auto collapse turns them off too (dimmed, not hidden, by design).
    for (const btn of Array.from(head.querySelectorAll<HTMLButtonElement>(".vll-icon-btn--rows"))) {
      // (sorted by Learning status, the sections are what it opens: always some)
      btn.disabled =
        auto() || blockCollapsed || (btn.hasClass("vll-icon-btn--groups") && !config.subgroups?.length && !sortedByStatus(config, deps.showStatus()));
    }
  };
  /**
   * Fold or unfold the box. `persist: false` leaves the collapsed-state map alone (Auto collapse
   * never saves what the pointer opened); `animate` runs the fold animation. An animated fold
   * hides the rows only when it ends, and in auto mode also closes the open rows and Mini-Groups
   * (an open row does not survive its box folding there).
   */
  const setCollapsedTo = (collapsed: boolean, opts: { animate?: boolean; persist?: boolean } = {}) => {
    if (blockCollapsed === collapsed) return;
    blockCollapsed = collapsed;
    if (opts.persist !== false) deps.setCollapsed(collapsed);
    const settle = () => {
      if (!blockCollapsed) return; // reopened before the fold finished
      applyCollapsed(); // already applied for an animated fold: harmless
      if (auto()) rowCtls.forEach((c) => c.close());
    };
    const fold = !opts.animate ? { ms: 0 } : auto() ? {} : CLICK_FOLD;
    const ease = auto() || opts.animate === true;
    if (!collapsed) {
      ensureRows(); // build rows the first time this box is expanded
      applyCollapsed(ease);
      animateFold(rowsRegion, true, fold);
    } else {
      // Measure the rows first (animateFold reads their height), then flip the class: the rows
      // stay shown while they fold (`.vll-folding`) and the header's spacing eases with them.
      animateFold(rowsRegion, false, { ...fold, done: settle });
      applyCollapsed(ease);
    }
  };
  const toggleCollapsed = () => {
    if (auto()) return; // the pointer decides
    setCollapsedTo(!blockCollapsed, { animate: true });
  };
  blockChev.onclick = toggleCollapsed;
  // A click on the header's own surface (the count, the dots, the empty space) folds / unfolds
  // the box too, like a Mini-Group header. Controls on it keep their own job, so they are
  // skipped here: the title (click = rename, also while its text field is open), the chevron
  // and every other button, the pills and the tag chips.
  head.onclick = (ev) => {
    if ((ev.target as Element).closest("button, input, textarea, [role='button'], .vll-title")) return;
    toggleCollapsed();
  };
  // A link dragged from another box and held over this header opens the box.
  opensOnHold.set(head, () => {
    if (blockCollapsed) setCollapsedTo(false, { persist: !auto() });
  });
  if (deps.crossBox)
    blockDisposers.push(
      attachBoxDrag(head, container, block, deps.crossBox, isDisposed, auto, () => setCollapsedTo(true, { persist: false }))
    );
  applyCollapsed();
  const titleEl = head.createSpan({ cls: "vll-title", text: config.title ?? "Link Library" });
  makeTitleEditable(titleEl, config.title ?? "", deps);
  // Left: what the box is — title, how many links and one count pill per status in use (the counts
  // stay together, Willy 2026-12-13), then its tags.
  renderCount(head, "vll-count", config.links.length);
  renderStatusCounts(head, config.links, statusListOf(deps));
  renderGroupTags(head, deps, undefined, blockDisposers);
  // "N selected ✕": there only while links are picked; a click (or Esc) drops the selection.
  const selectedPill = head.createEl("button", {
    cls: "vll-selected-count vll-hidden",
    attr: { "aria-label": "Esc clears · Backspace or Delete deletes them" }
  });
  // Right: the Add Link pill, then the icon buttons. The pill is built once per render (not per
  // renderRows); renderHeader() refills the icon group.
  const headRight = head.createDiv({ cls: "vll-head-actions" });
  const onSetGroupBy = deps.onSetGroupBy;
  if (onSetGroupBy)
    makeSortSwitch(headRight, config.groupBy === "status", (on) => {
      // Glide: a switch of view moves every row (glide.ts); rowsRegion is built just below
      const motion = deps.motionKey?.();
      if (motion) rememberMotion(motion, rowsRegion, { whole: true });
      onSetGroupBy(on);
    });
  makeAddLinkPill(headRight, "Add one or more links to this box", () => deps.onBulkAdd());
  const headActions = headRight.createSpan({ cls: "vll-icon-group" });

  const rowsRegion = block.createDiv({ cls: "vll-rows" });
  let rowCtls: RowCtl[] = [];
  // Rows are built lazily: a collapsed box doesn't build them until first expanded.
  let rowsBuilt = false;

  // Paint the selection: the header pill, each picked row, and what a picked row's trash says.
  const syncSelection = () => {
    const n = selected.size;
    selectedPill.toggleClass("vll-hidden", n === 0);
    selectedPill.setText(n ? `${n} selected ✕` : "");
    for (const row of Array.from(rowsRegion.querySelectorAll<HTMLElement>(".vll-row"))) {
      const on = selected.has(Number(row.dataset.index));
      row.toggleClass("vll-row--selected", on);
      row
        .querySelector(".vll-trail > .vll-icon-btn--danger")
        ?.setAttr("aria-label", on && n > 1 ? `Delete the ${n} selected links` : "Delete link");
    }
  };
  // Nothing picked: no anchor to run from, and the keys go back to whichever box still holds picks.
  const forgetAnchor = () => {
    anchor = null;
    base = new Set();
    if (keysOwner.get(block.doc) === keysToken) keysOwner.delete(block.doc);
  };
  const clearSelection = () => {
    forgetAnchor();
    if (!selected.size) return;
    selected.clear();
    syncSelection();
  };
  selectedPill.onclick = clearSelection;
  // Keys while links are picked, in the capture phase: CodeMirror would otherwise take Backspace in
  // Live Preview and delete note text. Backspace / Delete asks to delete them (the trash's confirm),
  // in the box picked in last only, never from a text field or under a dialog. Any other key drops
  // the picks and does its usual job, so typing in the note never deletes a link.
  const onKey = (ev: KeyboardEvent) => {
    if (!selected.size || ev.isComposing) return;
    if (["Shift", "Meta", "Control", "Alt", "CapsLock"].includes(ev.key)) return;
    const del = ev.key === "Backspace" || ev.key === "Delete";
    // Duck-typed: a pop-out window has its own Element class, and the target may be the document.
    const t = ev.target as Element | null;
    const inField = typeof t?.closest === "function" && !!t.closest("input, textarea, select");
    const owner = keysOwner.get(block.doc);
    if (del && (!owner || owner === keysToken) && !inField && !block.doc.querySelector(".modal-container")) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      deps.onRequestBulkDelete([...selected].sort((a, b) => a - b));
      return;
    }
    if (block.doc.querySelector(".modal-container")) return; // a dialog's own keys (Esc closes it, Enter answers it)
    clearSelection();
  };
  // A press anywhere else drops the selection too: another row, a header, a button, the note
  // around the block. What does NOT drop it:
  //  - Cmd/Ctrl held: that is picking (or unpicking) one more;
  //  - Shift held on a row of this box: that is picking a run (its click does it);
  //  - a press on a picked row: dragging it carries them all and its trash deletes them all
  //    (a plain click on such a row unpicks on the click instead — see the row's onclick);
  //  - a press inside a dialog: that is the confirm for something done to the selection.
  // Capture phase, because rows and headers stop the press from bubbling (they are drag handles).
  const onPressElsewhere = (ev: PointerEvent) => {
    if (!selected.size || ev.ctrlKey || ev.metaKey) return;
    const target = ev.target;
    if (target instanceof Node && target.instanceOf(Element)) {
      if (rowsRegion.contains(target) && target.closest(".vll-row--selected")) return;
      if (ev.shiftKey && rowsRegion.contains(target) && target.closest(".vll-row")) return;
      if (target.closest(".modal-container")) return;
    }
    clearSelection();
  };
  const doc = block.doc;
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("pointerdown", onPressElsewhere, true);
  blockDisposers.push(() => {
    doc.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("pointerdown", onPressElsewhere, true);
    if (keysOwner.get(doc) === keysToken) keysOwner.delete(doc);
  });

  const flushRows = () => {
    for (const d of rowDisposers) d();
    rowDisposers = [];
    rowCtls = [];
  };

  const renderRows = () => {
    rowsBuilt = true;
    flushRows();
    rowsRegion.empty();
    // Sort by Learning status: one section per status instead of the Mini-Groups (read at every
    // render: the Learning status setting can change under a block that stays on screen).
    const sorted = sortedByStatus(config, deps.showStatus()); // (its class: applyStatusShown)

    const subgroupNames = config.subgroups ?? [];
    if (!sorted && config.links.length === 0 && subgroupNames.length === 0) {
      fillEmpty(rowsRegion.createDiv({ cls: "vll-empty" }));
      makeAddSubgroupControl(rowsRegion, deps);
      return;
    }

    // The link indices as the rows show on screen; rows in a closed Mini-Group have no box and don't count.
    const shownOrder = () =>
      Array.from(rowsRegion.querySelectorAll<HTMLElement>(".vll-row"))
        .filter((r) => r.getClientRects().length > 0)
        .map((r) => Number(r.dataset.index))
        .filter((i) => !search || search.hits.has(i)); // one the search just hid is still drawn while it shrinks
    const selectCtx: SelectionCtx = {
      toggle: (i) => {
        if (selected.has(i)) selected.delete(i);
        else selected.add(i);
        if (selected.size) {
          anchor = i;
          base = new Set(selected);
          keysOwner.set(block.doc, keysToken);
        } else forgetAnchor(); // the last pick undone: a later Shift+click starts afresh (review 2026-12-11)
        syncSelection();
      },
      extend: (i) => {
        const next = pickRange(shownOrder(), anchor, i, base);
        if (anchor === null || !shownOrder().includes(anchor)) {
          anchor = i; // the first Shift+click with nothing to start from starts here
          base = new Set(next);
        }
        selected.clear();
        for (const x of next) selected.add(x);
        keysOwner.set(block.doc, keysToken);
        syncSelection();
      },
      actsOn: (i) => (selected.has(i) ? [...selected].sort((a, b) => a - b) : [i]),
      clear: clearSelection
    };
    const rowArgs = [deps, isDisposed, rowDisposers, renderRows, live, rowsRegion, lazyFavicon, selectCtx] as const;

    if (sorted) {
      // Every section, empty ones too, and no CREATE MINI-GROUP bar: the sections are the statuses.
      for (const sec of statusSections(config.links, statusListOf(deps))) {
        renderStatusSection(rowsRegion, sec, config.links, rowCtls, ...rowArgs);
      }
      syncSelection();
      if (search) paintBoxSearch(block, search, config.links.length);
      playGlide();
      return;
    }

    // Ungrouped rows get their own wrapper so a drag has a real drop container
    // for "no sub-group" (and an empty one still has a hit area).
    const ungroupedWrap = rowsRegion.createDiv({ cls: "vll-ungrouped" });
    for (const index of ungroupedIndices(config.links, subgroupNames)) {
      rowCtls.push(renderRow(ungroupedWrap, config.links[index], index, ...rowArgs));
    }
    for (const name of subgroupNames) {
      const indices = config.links.reduce<number[]>(
        (acc, l, i) => (l.subgroup === name ? (acc.push(i), acc) : acc),
        []
      );
      renderSubgroupSection(rowsRegion, name, indices, config.links, rowCtls, ...rowArgs);
    }

    makeAddSubgroupControl(rowsRegion, deps);
    syncSelection(); // rows were just rebuilt (e.g. a refresh): repaint whatever is still picked
    if (search) paintBoxSearch(block, search, config.links.length);
    playGlide();
  };
  // The render a status click or a switch caused: play the glide recorded before the write (glide.ts).
  const playGlide = () => {
    const motion = deps.motionKey?.();
    if (motion) playMotion(motion, rowsRegion);
  };

  // Build rows on demand. A collapsed box skips row-building entirely on open, so a
  // library with 100s of links renders as just its box headers (a short, stable
  // widget CM6 can measure at once) and each box's rows are built only when expanded.
  const ensureRows = () => {
    if (!rowsBuilt) renderRows();
  };

  const renderHeader = () => {
    headActions.empty();
    // Actions on what is inside the box: disabled while it is collapsed (see applyCollapsed).
    // Expand all opens every folded Mini-Group — and only those: it does not open the links
    // (opening every preview at once is never what the button is pressed for). Collapse all
    // folds every Mini-Group and also closes any link that is open.
    const off = auto() ? " (off while Auto collapse is on)" : ""; // they stay, dimmed (applyCollapsed)
    makeIconBtn(headActions, "chevrons-up-down", `Expand all Mini-Groups${off}`, () => {
      for (const s of Array.from(rowsRegion.querySelectorAll<HTMLElement>(":scope > .vll-subgroup"))) {
        foldSection(s, true, CLICK_FOLD);
        if (s.dataset.status !== undefined) deps.setSectionOpen?.(s.dataset.status, true); // a section's fold is kept
      }
    }).addClass("vll-icon-btn--rows", "vll-icon-btn--groups");
    makeIconBtn(headActions, "chevrons-down-up", `Collapse all${off}`, () => rowCtls.forEach((c) => c.close(true))).addClass("vll-icon-btn--rows");
    // The last three sit in the same columns as every row's copy / edit / delete below.
    // Copy takes the box's own links — the ones in no Mini-Group (each Mini-Group has its own Copy).
    // Sorted by Learning status there are no Mini-Groups on screen: every link.
    // (While the library is searched: only the ones shown, like every copy icon.)
    const loose = (sortedByStatus(config, deps.showStatus()) ? config.links.map((_, i) => i) : ungroupedIndices(config.links, config.subgroups))
      .filter((i) => !search || search.hits.has(i))
      .map((i) => config.links[i]);
    makeIconBtn(headActions, "copy", "Copy the links", () =>
      void copyToClipboard(linksToUrlList(loose), copiedNotice(loose.length))
    ).disabled = loose.length === 0;
    makeIconBtn(headActions, "tag", "Edit tags", () => deps.onEditGroupTags(undefined));
    // Asks first: the plugin shows a confirm dialog before anything is removed.
    // Off while the library is searched: it would take the hidden links along.
    const remove = makeIconBtn(headActions, "trash-2", "Remove box", () => deps.onRemoveBox());
    remove.addClass("vll-icon-btn--danger");
    remove.disabled = search !== null;
    applyCollapsed(); // the two row-level buttons were just (re)built: give them the current state
  };

  renderHeader();
  if (!blockCollapsed) renderRows(); // collapsed boxes build their rows lazily on expand

  const dispose = () => {
    disposed = true;
    for (const d of rowDisposers) d();
    for (const d of blockDisposers) d();
  };
  const applySearch = (next: BoxSearch | null, folded: readonly string[] = []) => {
    if (!search && !next) return;
    clearSelection(); // a picked link must not go out of sight and still be deleted
    search = next;
    if (next) {
      if (next.hits.size) setCollapsedTo(false); // builds the rows if need be (drawn filtered: renderRows)
      if (rowsBuilt) {
        paintBoxSearch(block, next, config.links.length);
        foldSections(rowsRegion, () => true);
        // a preview still open on a hidden row would keep its web page running
        for (const r of Array.from(rowsRegion.querySelectorAll<HTMLElement>(".vll-row.vll-open.vll-search-out"))) rowClosers.get(r)?.();
      }
    } else {
      paintBoxSearch(block, null, config.links.length);
      foldSections(rowsRegion, (sec) =>
        auto()
          ? false
          : sec.dataset.status !== undefined
            ? deps.isSectionOpen?.(sec.dataset.status) ?? true
            : !folded.includes(sec.dataset.subgroup ?? "")
      );
      setCollapsedTo(deps.getCollapsed(), { persist: false });
    }
    renderHeader();
  };

  // refresh repaints header+rows in place — used when out-of-band state changes
  // (tag colours, the webview setting) without a file write to trigger a re-render.
  return {
    dispose,
    refresh: () => {
      applyStatusShown();
      renderHeader();
      // The box header's count pills are built once per render: a new status list (Manage status)
      // draws them again in place. Mini-Group headers come back with the rows.
      head.querySelector(":scope > .vll-status-counts")?.replaceWith(renderStatusCounts(head, config.links, statusListOf(deps)));
      refitTags(head); // counts shown / hidden / redrawn beside the title: the tags may (un)fold
      if (rowsBuilt) renderRows();
    },
    // Master Expand All / Collapse All on a Link Library drives this per box (box level only —
    // a box's own Mini-Groups follow its own buttons), and so does Auto collapse (animated, not
    // persisted). By default it persists, so the state survives the re-render a later write
    // triggers.
    setCollapsed: setCollapsedTo,
    isCollapsed: () => blockCollapsed,
    applySearch,
    // Under Auto collapse the pointer folded them, not the user: nothing to put back.
    foldedGroups: () =>
      auto() ? [] : Array.from(rowsRegion.querySelectorAll<HTMLElement>(".vll-subgroup[data-subgroup]:not(.vll-subgroup--open)")).map(
        (sec) => sec.dataset.subgroup ?? ""
      )
  };
}

/**
 * Icon-only action button (box header, Mini-Group header, end of a row). `label` is the
 * aria-label, which Obsidian also shows as the tooltip. The click never reaches the header
 * or row underneath (which would collapse / expand it).
 */
export function makeIconBtn(parent: HTMLElement, icon: string, label: string, onClick: () => void): HTMLButtonElement {
  const btn = parent.createEl("button", { cls: "vll-icon-btn", attr: { "aria-label": label } });
  setIcon(btn, icon);
  btn.onclick = (ev) => {
    ev.stopPropagation();
    onClick();
  };
  return btn;
}

/**
 * The Link Library frame (spec Part 1): the header band with the title, the total link count and
 * the Expand all / Collapse all buttons (plus the settings gear when `onOpenSettings` is given),
 * the body the boxes go into, and the Create Link Box bar. Notes and the settings previews both
 * draw it here, so a preview cannot drift from the real look. The caller fills `body` with boxes
 * and makes `titleEl` editable.
 */
export function renderLibraryFrame(
  el: HTMLElement,
  container: ContainerConfig,
  opts: {
    onExpandAll: () => void;
    onCollapseAll: () => void;
    onCreateBox: (title: string) => Promise<boolean>;
    onOpenSettings?: () => void;
    /** The magnifier's click (search.ts). Absent = no magnifier (a preview, a library with no links). */
    onSearch?: () => void;
  }
): {
  titleEl: HTMLElement;
  body: HTMLElement;
  syncMasterBtns: (auto: boolean) => void;
  head: HTMLElement;
  actions: HTMLElement;
  searchBtn: HTMLElement | null;
} {
  el.empty();
  el.addClass("vll-root");
  // .vll-block gives the frame the same skinned surface as a Link Box.
  const frame = el.createDiv({ cls: "vll-block vll-lib" });
  const head = frame.createDiv({ cls: "vll-lib-head" });
  const titleEl = head.createSpan({ cls: "vll-lib-title", text: container.title ?? "Link Library" });
  // Every link in the library, as a bare number like a box header's count; the tooltip says
  // "189 links in 12 boxes".
  const summary = librarySummary(container.boxes);
  head.createSpan({ cls: "vll-count", text: String(summary.total), attr: { "aria-label": summary.label } });

  // Master actions, as the same icon buttons a box header uses: open / close every box.
  const actions = head.createDiv({ cls: "vll-lib-actions" });
  const searchBtn = opts.onSearch ? makeIconBtn(actions, "search", "Search this library", opts.onSearch) : null;
  const masterLabels = ["Expand all boxes", "Collapse all boxes"];
  const masterBtns = [
    makeIconBtn(actions, "chevrons-up-down", masterLabels[0], opts.onExpandAll),
    makeIconBtn(actions, "chevrons-down-up", masterLabels[1], opts.onCollapseAll)
  ];
  // The way to the plugin's settings; Auto collapse leaves it on.
  if (opts.onOpenSettings) makeIconBtn(actions, "settings", "Open Link Library settings", opts.onOpenSettings);
  // Under Auto collapse the masters stay, dimmed and saying why (disabled, not hidden).
  const syncMasterBtns = (auto: boolean) =>
    masterBtns.forEach((b, k) => {
      b.disabled = auto;
      b.setAttr("aria-label", auto ? `${masterLabels[k]} (off while Auto collapse is on)` : masterLabels[k]);
    });

  const body = frame.createDiv({ cls: "vll-lib-body" });
  if (!container.boxes.length) {
    body.createDiv({ cls: "vll-lib-empty", text: 'No boxes yet — use "Create Link Box" below.' });
  }
  // The long bar under the last box — same control as a box's "Create Mini-Group": click it,
  // type the name in place, Enter.
  makeCreateBar(frame, {
    cls: "vll-add-box",
    label: "CREATE LINK BOX +",
    ariaLabel: "Add a Link Box to this library",
    placeholder: "Link Box name",
    onCreate: opts.onCreateBox
  });
  return { titleEl, body, syncMasterBtns, head, actions, searchBtn };
}

/**
 * Link count of a box / Mini-Group: a grey pill with the link icon and the number, spelled out for the
 * tooltip (spec "Header counts", Willy's pick Icon pills). It keeps the class it had (`vll-count` on a
 * box): harness suites click and measure it. The library frame draws its own count elsewhere.
 */
function renderCount(parent: HTMLElement, cls: string, n: number): void {
  const pill = parent.createSpan({ cls: `${cls} vll-count-pill`, attr: { "aria-label": `${n} ${n === 1 ? "link" : "links"}` } });
  setIcon(pill.createSpan({ cls: "vll-count-icon" }), "link");
  pill.createSpan({ text: String(n) });
}

/**
 * Header counts by status (spec "Header counts"): one pill per listed status in the list's order, then
 * Unknown, each with the status's icon and number in its colours; In progress counts too. All of them
 * are in the DOM and `is-zero` hides the ones not in use, so a status click can move a count in place
 * before the write lands (see `bumpCounts`).
 */
function renderStatusCounts(parent: HTMLElement, links: LinkItem[], list: readonly StatusDef[]): HTMLElement {
  const wrap = parent.createSpan({ cls: "vll-status-counts" });
  const c = countStatuses(links, list);
  const one = (k: string, def: StatusDef | null, n: number) => {
    const el = wrap.createSpan({ cls: "vll-stc", attr: { "data-k": k, "data-name": def?.name ?? "Unknown status" } });
    paintStatus(el, def);
    setIcon(el.createSpan({ cls: "vll-stc-icon" }), def?.icon ?? "help-circle");
    el.createSpan({ cls: "vll-stc-num" });
    setCount(el, n);
  };
  for (const s of list) one(s.id, s, c.byId[s.id]);
  one("unknown", null, c.unknown);
  return wrap;
}

/** A count pill's number and tooltip (`3 In progress`), hidden at 0; the group's tooltip lists the pills in use. */
function setCount(el: HTMLElement, n: number): void {
  el.querySelector(".vll-stc-num")?.setText(String(n));
  el.setAttribute("aria-label", `${n} ${el.dataset.name ?? ""}`);
  el.toggleClass("is-zero", n === 0);
  const wrap = el.parentElement;
  if (!wrap) return;
  const inUse = Array.from(wrap.querySelectorAll<HTMLElement>(".vll-stc:not(.is-zero)"));
  wrap.toggleClass("is-empty", inUse.length === 0); // no status in use at all: the wrapper goes too
  if (inUse.length) wrap.setAttribute("aria-label", inUse.map((e) => e.getAttribute("aria-label")).join(" · "));
  else wrap.removeAttribute("aria-label");
}

/** Move one link from `from` to `to` in the counts of the row's Mini-Group (if it has one) and of its box. */
function bumpCounts(row: HTMLElement, from: string, to: string): void {
  const heads = [
    row.closest(".vll-subgroup")?.querySelector(":scope > .vll-subgroup-head"),
    row.closest(".vll-block")?.querySelector(":scope > .vll-head")
  ];
  for (const head of heads) {
    for (const [k, delta] of [[from, -1], [to, 1]] as const) {
      const el = head?.querySelector<HTMLElement>(`.vll-stc[data-k="${CSS.escape(k)}"]`);
      if (el) setCount(el, Number(el.querySelector(".vll-stc-num")?.textContent ?? 0) + delta);
    }
  }
}

/**
 * Sort by Learning status, the switch before Add Link (spec; Willy's look 3 of five, 2026-12-13): the
 * layers icon and an ON / OFF badge (no words since Willy 2026-12-14), one width in both states. It shows the stored value;
 * Learning status off hides it (CSS) and the box draws its Mini-Groups while the key stays.
 */
function makeSortSwitch(parent: HTMLElement, on: boolean, onSet: (on: boolean) => void): void {
  const sw = parent.createEl("button", {
    cls: `vll-sort-switch${on ? " is-on" : ""}`,
    attr: {
      "aria-label": on
        ? "Sort by Learning status: On. Links can't be dragged while it is on."
        : "Sort by Learning status: Off. Turn on to sort this box's links by Learning status.",
      "aria-pressed": String(on)
    }
  });
  setIcon(sw.createSpan({ cls: "vll-sort-icon" }), "layers");
  // No words: the icon and the badge (Willy 2026-12-14, after trying "Status"); the tooltip above names it.
  sw.createSpan({ cls: "vll-sort-badge", text: on ? "ON" : "OFF" });
  sw.addEventListener("mousedown", (ev) => ev.stopPropagation()); // keep CM6 from placing a cursor
  sw.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation(); // a header click folds the box
    onSet(!on);
  };
}

/**
 * "Add Link" pill for box / Mini-Group headers (class `vll-paste-section`, from the pill it once
 * sat beside). Opens the dialog that takes one link or many.
 */
function makeAddLinkPill(parent: HTMLElement, ariaLabel: string, onOpen: () => void): void {
  const pill = parent.createDiv({
    cls: "vll-paste-section",
    attr: { tabindex: "0", role: "button", "aria-label": ariaLabel }
  });
  setIcon(pill.createSpan({ cls: "vll-paste-icon" }), "plus");
  pill.createSpan({ cls: "vll-paste-title", text: "Add Link" });
  const open = (ev: Event) => {
    ev.stopPropagation(); // sub-group header click toggles collapse — never both
    onOpen();
  };
  pill.addEventListener("click", open);
  pill.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      open(ev);
    }
  });
}

/** A section's copy icon: its links, or only the ones on screen while the library is searched. */
function copyShown(indices: number[], links: LinkItem[], deps: RenderDeps): void {
  const shown = indices.filter((i) => deps.isShown?.(i) ?? true).map((i) => links[i]);
  void copyToClipboard(linksToUrlList(shown), copiedNotice(shown.length));
}

async function copyToClipboard(text: string, notice: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    new Notice(notice);
  } catch {
    new Notice("Link Library: couldn't write to the clipboard");
  }
}

/**
 * Click-to-rename the block title in place (no source / edit mode). Swaps the
 * title for an input; Enter or blur saves, Escape cancels. A successful save
 * triggers a re-render that rebuilds the title from the persisted value.
 */
function makeTitleEditable(titleEl: HTMLElement, current: string, deps: RenderDeps): void {
  titleEl.addClass("vll-title--editable");
  titleEl.setAttr("aria-label", "Click to rename");
  titleEl.onclick = (ev) => {
    ev.stopPropagation();
    const input = createEl("input");
    input.type = "text";
    input.className = "vll-title-input";
    input.value = current;
    titleEl.replaceWith(input);
    input.focus();
    input.select();

    let done = false;
    const commit = (save: boolean) => {
      if (done) return;
      done = true;
      const next = input.value.trim();
      if (save && next !== current) {
        titleEl.setText(next || "Link Library");
        deps.onRename(next); // re-renders from disk; empty string removes the title
      }
      input.replaceWith(titleEl);
    };

    input.addEventListener("blur", () => commit(true));
    input.addEventListener("mousedown", (e) => e.stopPropagation());
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        commit(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        commit(false);
      }
    });
  };
}

/**
 * One sub-group section: header (chevron + name + count, rename inline, its actions;
 * also the handle to drag the section by) + its rows. Default-expanded; collapse state is ephemeral (a
 * DOM class, like row open/close) — not persisted, resets on every write.
 * Registered into the caller's `rowCtls` so Collapse all folds it too (the same
 * `close` every row implements).
 */
function renderSubgroupSection(
  parent: HTMLElement,
  name: string,
  indices: number[],
  linksArr: LinkItem[],
  rowCtls: RowCtl[],
  deps: RenderDeps,
  isDisposed: () => boolean,
  rowDisposers: Array<() => void>,
  reRender: () => void,
  live: LiveHost,
  dragRoot: HTMLElement,
  lazyFavicon: (rowEl: HTMLElement, load: () => void) => void,
  selection: SelectionCtx
): void {
  // Open by default; under Auto collapse folded, unless the open chain names this Mini-Group.
  const auto = deps.autoCollapse?.() === true;
  const startOpen = !auto || deps.autoOpenMiniGroup?.() === name;
  const section = parent.createDiv({ cls: startOpen ? "vll-subgroup vll-subgroup--open" : "vll-subgroup" });
  section.dataset.subgroup = name; // how a drag knows which Mini-Group a list or header belongs to
  const header = section.createDiv({ cls: "vll-subgroup-head" });
  // The header is the handle: press and drag it to reorder the Mini-Groups.
  attachGroupDrag(header, section, name, parent, deps, rowDisposers, reRender, isDisposed);
  opensOnHold.set(header, () => foldSection(section, true, { ms: 0 })); // a link held over it while closed
  const chev = header.createSpan({ cls: "vll-chev" });
  setIcon(chev, "chevron-right");
  const titleEl = header.createSpan({ cls: "vll-subgroup-title", text: name });
  // Same order as the box header: title, link count, status counts, tags — then the actions on the right.
  const groupLinks = indices.map((i) => linksArr[i]);
  renderCount(header, "vll-subgroup-count", indices.length);
  renderStatusCounts(header, groupLinks, statusListOf(deps));
  renderGroupTags(header, deps, name, rowDisposers);
  const right = header.createDiv({ cls: "vll-head-actions" });
  makeAddLinkPill(right, `Add one or more links to '${name}'`, () => deps.onBulkAdd(name));
  // Copy / tags / delete, in the same three columns as the rows of this group.
  const icons = right.createSpan({ cls: "vll-icon-group" });
  makeIconBtn(icons, "copy", "Copy the links", () => copyShown(indices, linksArr, deps)).disabled = groupLinks.length === 0;
  makeIconBtn(icons, "tag", "Edit tags", () => deps.onEditGroupTags(name));
  // Asks first: the plugin shows a confirm dialog before anything is deleted.
  makeIconBtn(icons, "trash-2", `Delete Mini-Group '${name}'`, () =>
    deps.onRequestDeleteSubgroup(name, indices.length)
  ).addClass("vll-icon-btn--danger");

  header.onclick = () => {
    if (deps.autoCollapse?.() === true) return; // the pointer decides
    foldSection(section, !section.hasClass("vll-subgroup--open"), CLICK_FOLD);
  };
  makeSubgroupTitleEditable(titleEl, name, deps);

  const body = section.createDiv({ cls: "vll-subgroup-body" });
  if (indices.length === 0) {
    fillEmpty(body.createDiv({ cls: "vll-subgroup-empty" })); // keeps its class: the drag-gap hide rule
  } else {
    for (const index of indices) {
      rowCtls.push(
        renderRow(body, linksArr[index], index, deps, isDisposed, rowDisposers, reRender, live, dragRoot, lazyFavicon, selection)
      );
    }
  }

  // Registered alongside its rows so Collapse all folds this section too.
  rowCtls.push({ close: (animate) => foldSection(section, false, animate ? CLICK_FOLD : { ms: 0 }) });
}

/**
 * One status section of a box sorted by Learning status (spec "Sort by Learning status"): drawn with
 * the Mini-Group section's classes, so folding, Auto collapse (key `status:<id>`), Expand / Collapse all
 * and the look come for free, but none of a Mini-Group's own controls — no rename, delete, tags,
 * reorder or Add Link. Its header: the status name, one count pill in its colour, a copy icon in the
 * rows' delete column. It carries `data-status`, never `data-subgroup` (paste and drag read that as
 * a Mini-Group to put links in). Its fold state lives in main.ts, so a write's re-render keeps it.
 */
function renderStatusSection(
  parent: HTMLElement,
  sec: { key: string; def: StatusDef | null; indices: number[] },
  linksArr: LinkItem[],
  rowCtls: RowCtl[],
  deps: RenderDeps,
  isDisposed: () => boolean,
  rowDisposers: Array<() => void>,
  reRender: () => void,
  live: LiveHost,
  dragRoot: HTMLElement,
  lazyFavicon: (rowEl: HTMLElement, load: () => void) => void,
  selection: SelectionCtx
): void {
  const auto = deps.autoCollapse?.() === true;
  const open = auto ? deps.autoOpenMiniGroup?.() === `status:${sec.key}` : deps.isSectionOpen?.(sec.key) ?? true;
  const section = parent.createDiv({ cls: `vll-subgroup vll-status-section${open ? " vll-subgroup--open" : ""}` });
  section.dataset.status = sec.key;
  const header = section.createDiv({ cls: "vll-subgroup-head" });
  setIcon(header.createSpan({ cls: "vll-chev" }), "chevron-right");
  const name = sec.def?.name ?? "Unknown status";
  header.createSpan({ cls: "vll-subgroup-title", text: name });
  const count = header.createSpan({ cls: "vll-stc vll-section-count", attr: { "aria-label": `${sec.indices.length} ${name}` } });
  paintStatus(count, sec.def);
  setIcon(count.createSpan({ cls: "vll-stc-icon" }), sec.def?.icon ?? "help-circle");
  count.createSpan({ cls: "vll-stc-num", text: String(sec.indices.length) });
  const icons = header.createDiv({ cls: "vll-head-actions" }).createSpan({ cls: "vll-icon-group" });
  makeIconBtn(icons, "copy", "Copy the links", () => copyShown(sec.indices, linksArr, deps)).disabled = sec.indices.length === 0;
  header.onclick = () => {
    if (deps.autoCollapse?.() === true) return; // the pointer decides
    const next = !section.hasClass("vll-subgroup--open");
    foldSection(section, next, CLICK_FOLD);
    deps.setSectionOpen?.(sec.key, next);
  };
  const body = section.createDiv({ cls: "vll-subgroup-body" });
  // Empty: the empty Mini-Group's dashed card (Willy 2026-12-14) with its own words — not the paste prompt,
  // since a paste here gets the default status, not this one.
  if (sec.indices.length === 0) {
    const card = body.createDiv({ cls: "vll-section-empty" });
    card.createDiv({ cls: "vll-empty-topic", text: "No links yet" });
    card.createDiv({ cls: "vll-empty-detail", text: "Click a link's status, or pick one in Edit link, to move it here." });
  }
  for (const index of sec.indices) {
    rowCtls.push(renderRow(body, linksArr[index], index, deps, isDisposed, rowDisposers, reRender, live, dragRoot, lazyFavicon, selection));
  }
  // Collapse all folds it too, and the fold is kept.
  rowCtls.push({
    close: (animate) => {
      foldSection(section, false, animate ? CLICK_FOLD : { ms: 0 });
      deps.setSectionOpen?.(sec.key, false);
    }
  });
}

/**
 * Paint a tag (`.vll-tag` or `.vll-tag-chip`) in its hue and tone: the light and dark fill / ink
 * pairs come from `tagColours` (linkOps), so one table drives the drawing and the contrast check.
 * styles.css picks the pair for the mode and keeps the fill / ink mixes (High Contrast).
 */
export function applyTagColour(el: HTMLElement, hue: number, tone: TagTone): void {
  const css = ([h, s, l]: Hsl) => `hsl(${h} ${s}% ${l}%)`;
  el.style.setProperty("--vll-tag-hue", String(hue));
  for (const mode of ["light", "dark"] as const) {
    const { fill, ink } = tagColours(hue, tone, mode);
    el.style.setProperty(`--vll-tag-fill-${mode}`, css(fill));
    el.style.setProperty(`--vll-tag-ink-${mode}`, css(ink));
  }
}

/**
 * Tag chips on a box / Mini-Group header. Click them to edit. With no tags there is nothing
 * here at all — the tag icon among the header's action icons opens the same editor.
 */
function renderGroupTags(
  parent: HTMLElement,
  deps: RenderDeps,
  subgroup: string | undefined,
  disposers: Array<() => void>
): void {
  const tags = deps.getGroupTags(subgroup).slice(0, MAX_TAGS);
  if (!tags.length) return;
  const wrap = parent.createSpan({
    cls: "vll-tags vll-group-tags",
    attr: { role: "button", tabindex: "0", "aria-label": "Edit tags" }
  });
  for (const t of tags) applyTagColour(wrap.createSpan({ cls: "vll-tag", text: t }), deps.tagHue(t), deps.tagTone(t));
  if (tags.length > 1) {
    // Not a `.vll-tag`: a count of the hidden ones, never read or painted as a tag. Its own aria-label is
    // Obsidian's tooltip for it (a `title` here showed beside the wrap's "Edit tags" tooltip).
    wrap.createSpan({ cls: "vll-tag-more", text: `+${tags.length - 1}`, attr: { "aria-label": tags.slice(1).join(", ") } });
    foldTagsToFit(parent, wrap, disposers);
  }
  const open = (e: Event) => {
    e.stopPropagation(); // a Mini-Group header click would otherwise collapse the group
    deps.onEditGroupTags(subgroup);
  };
  wrap.addEventListener("click", open);
  wrap.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open(e);
    }
  });
}

/**
 * Header tags (Willy 2026-12-14, pick B2): every tag while they stay on the title's line; when they
 * would drop to a line of their own, the first one + "+N" (`.is-folded`, CSS), and every tag again
 * once there is room. Checked whenever the header's width or the title's size changes (a skin's font):
 * a zero-height probe gives the width, since the header's own size changes when the tags fold and
 * watching it would loop ResizeObserver; the title's size never depends on the fold (the header wraps,
 * it doesn't squeeze). What changes in place beside the title (the status counts on refresh) calls
 * `refitTags(head)`. Off the page (Reading view drops far sections and puts the same elements back;
 * Obsidian builds a block before attaching it) or in a hidden tab it waits: the next size refits.
 * Disconnected by the header's own disposers (review of 070c6c7: disconnecting on the first
 * detached callback left a re-attached header never folding again).
 */
const tagFolds = new WeakMap<HTMLElement, () => void>();
const refitTags = (head: HTMLElement): void => tagFolds.get(head)?.();
function foldTagsToFit(head: HTMLElement, wrap: HTMLElement, disposers: Array<() => void>): void {
  const title = head.querySelector<HTMLElement>(":scope > .vll-title, :scope > .vll-subgroup-title");
  if (!title) return;
  const probe = head.createDiv({ cls: "vll-fold-probe" });
  let last = "";
  const fit = () => {
    // not laid out (detached, a hidden tab, the title swapped for its rename field): forget the
    // size, so whatever comes next refits
    if (!wrap.isConnected || !title.isConnected || !probe.offsetWidth) return void (last = "");
    wrap.removeClass("is-folded");
    if (wrap.offsetTop >= title.offsetTop + title.offsetHeight) wrap.addClass("is-folded"); // dropped below the title
  };
  const RO = (head.win as unknown as { ResizeObserver: typeof ResizeObserver }).ResizeObserver;
  const ro = new RO(() => {
    const size = `${probe.offsetWidth} ${title.offsetWidth}x${title.offsetHeight}`;
    if (size === last) return;
    last = size;
    fit();
  });
  ro.observe(probe);
  ro.observe(title);
  tagFolds.set(head, fit);
  disposers.push(() => ro.disconnect());
}

// The paste shortcut as this machine's keyboard has it: Cmd on a Mac, Ctrl elsewhere.
const MOD = Platform.isMacOS ? "Cmd" : "Ctrl";

/** An empty box or Mini-Group: a dashed box, centred, saying how to add a link (spec 2026-12-06). */
function fillEmpty(el: HTMLElement): void {
  el.createDiv({ cls: "vll-empty-topic", text: "No links yet" });
  el.createDiv({ cls: "vll-empty-detail", text: `Please add a link, or paste one with ${MOD}+V.` });
}

/** "+ Add sub-group" — inline create, same input-swap idiom as `makeTitleEditable`. */
function makeAddSubgroupControl(parent: HTMLElement, deps: RenderDeps): void {
  makeCreateBar(parent, {
    cls: "vll-add-subgroup",
    label: "CREATE MINI-GROUP +",
    ariaLabel: "Add Mini-Group",
    placeholder: "Mini-Group name",
    onCreate: (name) => deps.onCreateSubgroup(name)
  });
}

/**
 * The long dashed "create" bar (a Mini-Group under a box's rows, a Link Box under a library's
 * boxes). A click turns it into a text input in place: Enter, or leaving the field, saves a
 * non-empty name; Escape or an empty name puts the bar back. The bar also comes back when
 * `onCreate` resolves false (rejected, e.g. a duplicate name — its Notice is already shown).
 */
export function makeCreateBar(
  parent: HTMLElement,
  o: { cls: string; label: string; ariaLabel: string; placeholder: string; onCreate: (name: string) => Promise<boolean> }
): void {
  const btn = parent.createEl("button", { cls: o.cls, text: o.label, attr: { "aria-label": o.ariaLabel } });
  btn.onclick = () => {
    const input = createEl("input");
    input.type = "text";
    input.className = "vll-title-input vll-add-subgroup-input";
    input.placeholder = o.placeholder;
    btn.replaceWith(input);
    input.focus();

    let done = false;
    const commit = (save: boolean) => {
      if (done) return;
      done = true;
      const name = input.value.trim();
      if (save && name) {
        void o.onCreate(name).then((ok) => {
          if (!ok) input.replaceWith(btn);
        });
      } else {
        input.replaceWith(btn);
      }
    };
    input.addEventListener("blur", () => commit(true));
    input.addEventListener("mousedown", (e) => e.stopPropagation());
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        commit(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        commit(false);
      }
    });
  };
}

/** Click-to-rename a sub-group header — same idiom as `makeTitleEditable`. */
function makeSubgroupTitleEditable(titleEl: HTMLElement, current: string, deps: RenderDeps): void {
  titleEl.addClass("vll-subgroup-title--editable");
  titleEl.setAttr("aria-label", "Click to rename Mini-Group");
  titleEl.onclick = (ev) => {
    ev.stopPropagation(); // don't also toggle collapse
    const input = createEl("input");
    input.type = "text";
    input.className = "vll-title-input";
    input.value = current;
    titleEl.replaceWith(input);
    input.focus();
    input.select();

    let done = false;
    const commit = (save: boolean) => {
      if (done) return;
      done = true;
      const next = input.value.trim();
      if (save && next && next !== current) {
        void deps.onRenameSubgroup(current, next).then((ok) => {
          if (!ok) input.replaceWith(titleEl);
        });
      } else {
        input.replaceWith(titleEl);
      }
    };
    input.addEventListener("blur", () => commit(true));
    input.addEventListener("mousedown", (e) => e.stopPropagation());
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        commit(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        commit(false);
      }
    });
  };
}

/**
 * Status icon just before the trail buttons: in-progress (default) or done.
 * A <button>, so edit-mode row drag ignores it (drag skips buttons) and the
 * click never expands the row or opens the link. Works in both modes.
 */
function renderStatusToggle(rowHead: HTMLElement, link: LinkItem, index: number, deps: RenderDeps): void {
  const list = statusListOf(deps);
  const cur = statusOf(link, list);
  if (cur === "unknown") {
    // A status this version doesn't know (newer plugin version, or a typo in the JSON).
    // Say so and write nothing: cycling would overwrite a value we can't interpret.
    const raw = link.status ?? "";
    const shown = raw.length > 40 ? `${raw.slice(0, 40)}…` : raw; // the note can hold anything; keep the message short
    // No `status` key reads as In progress; once that status is gone from the list the link is Unknown,
    // and the fix is the list, not a newer plugin (Part 1 review I3).
    const label =
      link.status === undefined
        ? 'No status, and "In progress" is not in your status list. Add In progress back in Settings → Manage status, or pick a status for it in Edit Link.'
        : `Unknown status "${shown}". If a newer version of the plugin wrote it, update the plugin; otherwise fix the value in the note's source.`;
    const mark = rowHead.createEl("button", { cls: "vll-status", attr: { "aria-label": label } });
    paintStatus(mark, null);
    fillStatusPill(mark, "help-circle", "Unknown");
    mark.addEventListener("mousedown", (ev) => ev.stopPropagation()); // keep CM6 from placing a cursor
    mark.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      new Notice(`Link Library: ${label}`);
    };
    return;
  }
  const def = (id: string) => list.find((s) => s.id === id) as StatusDef; // `cur` and what follows it are listed
  // The tooltip says what the status is and what a click makes it.
  const show = (id: string) => {
    const s = def(id);
    // own entries only: a status id like "constructor" must not read Object.prototype (Part 1 review)
    const detail = Object.prototype.hasOwnProperty.call(STATUS_DETAIL, s.id) ? STATUS_DETAIL[s.id] : undefined;
    btn.setAttr("aria-label", `${s.name}${detail ? ` (${detail})` : ""} — click: ${def(nextStatusId(list, id)).name}`);
    paintStatus(btn, s);
    fillStatusPill(btn, s.icon, s.name);
  };
  const btn = rowHead.createEl("button", { cls: "vll-status" });
  show(cur);
  btn.addEventListener("mousedown", (ev) => ev.stopPropagation()); // keep CM6 from placing a cursor
  let clicked = false;
  btn.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (clicked) return; // one write per render — a 2nd click before re-render would hit the conflict guard
    clicked = true;
    // Optimistic: advance the pill + the header counts now, so the click feels done before the write lands.
    const next = nextStatusId(list, cur);
    show(next);
    bumpCounts(btn, cur, next);
    // Glide: where everything is now, for the render the write causes (glide.ts). Sorted boxes only —
    // with the switch OFF a status click draws exactly what it drew before (no glow, no glide).
    const rowsEl = btn.closest<HTMLElement>(".vll-block.vll-sorted .vll-rows");
    const motion = deps.motionKey?.();
    if (rowsEl && motion) rememberMotion(motion, rowsEl, { whole: false, url: link.url });
    deps.onToggleStatus(index); // re-renders from disk
  };
}

/**
 * Colour a status pill (a row's, or a header count's) for one status; `null` = Unknown (dashed). One of
 * the `vll-st--*` classes picks the colour in styles.css; a hue status also carries its tag colours at
 * tone Normal for both modes, so a Light / Dark switch repaints it without a re-render.
 */
export function paintStatus(el: HTMLElement, def: StatusDef | null): void {
  for (const c of Array.from(el.classList)) if (c.startsWith("vll-st--")) el.removeClass(c);
  if (!def) return el.addClass("vll-st--unknown");
  if (typeof def.colour !== "number") return el.addClass(`vll-st--${def.colour}`);
  el.addClass("vll-st--hue");
  const css = ([h, s, l]: Hsl) => `hsl(${h} ${s}% ${l}%)`;
  for (const mode of ["light", "dark"] as const) {
    const { fill, ink } = tagColours(def.colour, "normal", mode);
    el.style.setProperty(`--vll-st-fill-${mode}`, css(fill));
    el.style.setProperty(`--vll-st-ink-${mode}`, css(ink));
  }
}

/** A status pill's content: the icon on the left, then the status name. Manage status draws its pills with it too. */
export function fillStatusPill(pill: HTMLElement, icon: string, name: string): void {
  pill.empty();
  setIcon(pill.createSpan({ cls: "vll-status-icon" }), icon);
  pill.createSpan({ cls: "vll-status-label", text: name });
}

/**
 * Click the link label to rename it in place (view mode only). Empty save
 * removes the label (row falls back to the pretty URL). Ctrl/Cmd+click still
 * bubbles to the row so "open link" keeps working.
 */
function makeRowTitleEditable(titleEl: HTMLElement, link: LinkItem, index: number, deps: RenderDeps): void {
  titleEl.addClass("vll-row-title--editable");
  titleEl.setAttr("aria-label", "Click to rename label");
  titleEl.onclick = (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.shiftKey) return; // the row's click: open the link / pick
    ev.stopPropagation(); // don't also expand/collapse the row
    const current = link.label ?? "";
    const input = createEl("input");
    input.type = "text";
    input.className = "vll-row-title-input";
    input.value = link.label ?? prettyUrl(link.url);
    titleEl.replaceWith(input);
    input.focus();
    input.select();

    let done = false;
    const commit = (save: boolean) => {
      if (done) return;
      done = true;
      const next = input.value.trim();
      const unchanged = next === current || (!link.label && next === prettyUrl(link.url));
      if (save && !unchanged) {
        titleEl.setText(next || prettyUrl(link.url));
        deps.onRenameLink(index, next); // re-renders from disk
      }
      input.replaceWith(titleEl);
    };
    input.addEventListener("blur", () => commit(true));
    // Input lives inside rowHead — keep clicks/keys from toggling the row or starting a drag.
    input.addEventListener("click", (e) => e.stopPropagation());
    input.addEventListener("mousedown", (e) => e.stopPropagation());
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        commit(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        commit(false);
      }
    });
  };
}

function hostInitial(url: string): string {
  const h = hostOf(url);
  return (h[0] ?? "?").toUpperCase();
}

/**
 * Favicon as a first-party <img> (origin/favicon.ico guess, or a cached precise
 * icon), falling back to a coloured letter badge if it fails to load. The request
 * is deferred: `load()` sets the src (the caller fires it when the row nears the
 * viewport) so opening a big library doesn't request every favicon at once.
 * `update()` lets a later OG fetch swap in the page's declared <link rel=icon>.
 * `offline`: the letter badge straight away, no request at all.
 */
export function renderFavicon(
  parent: HTMLElement,
  url: string,
  cachedFavicon?: string,
  offline?: boolean
): { update: (faviconUrl?: string) => void; load: () => void } {
  if (offline) {
    parent.createSpan({ cls: "vll-favicon vll-favicon--letter", text: hostInitial(url) });
    return { load: () => {}, update: () => {} };
  }
  const img = parent.createEl("img", { cls: "vll-favicon" });
  img.setAttr("alt", "");
  img.setAttr("loading", "lazy");
  img.setAttr("draggable", "false"); // a native image drag would pointercancel the row drag
  let fellBack = false;
  let src = cachedFavicon || `${originOf(url)}/favicon.ico`;
  img.onerror = () => {
    if (fellBack) return;
    fellBack = true;
    img.replaceWith(createSpan({ cls: "vll-favicon vll-favicon--letter", text: hostInitial(url) }));
  };
  return {
    load: () => {
      if (!fellBack && !img.getAttribute("src")) img.setAttr("src", src);
    },
    update: (faviconUrl?: string) => {
      if (fellBack || !faviconUrl) return;
      src = faviconUrl;
      if (img.getAttribute("src") !== faviconUrl) img.setAttr("src", faviconUrl);
    }
  };
}

function renderRow(
  parent: HTMLElement,
  link: LinkItem,
  index: number,
  deps: RenderDeps,
  isDisposed: () => boolean,
  rowDisposers: Array<() => void>,
  reRender: () => void,
  live: LiveHost,
  dragRoot: HTMLElement,
  lazyFavicon: (rowEl: HTMLElement, load: () => void) => void,
  selection: SelectionCtx
): RowCtl {
  const row = parent.createDiv({ cls: "vll-row" });
  row.dataset.index = String(index); // also how the box finds this row to paint its selection
  row.dataset.url = link.url; // Glide finds the row again after the re-render by its link (glide.ts)

  const rowHead = row.createDiv({ cls: "vll-row-head" });
  const lead = rowHead.createDiv({ cls: "vll-lead" });
  const chev = lead.createSpan({ cls: "vll-chev" });
  setIcon(chev, "chevron-right");
  // A grip swaps in for the chevron on row hover (same slot, no layout shift): the sign that
  // the row can be dragged. The whole row head is the handle, not just this icon — and a
  // plain click on it expands the row like the chevron does.
  const grip = lead.createSpan({ cls: "vll-handle vll-row-grip", attr: { "aria-label": "Drag to move link" } });
  setIcon(grip, "grip-vertical");

  const favicon = renderFavicon(rowHead, link.url, deps.getCache(link.url)?.favicon, deps.offline);
  lazyFavicon(row, favicon.load); // request the favicon only when the row nears the viewport
  const updateFavicon = favicon.update;
  const titleEl = rowHead.createSpan({ cls: "vll-row-title", text: link.label ?? prettyUrl(link.url) });
  makeRowTitleEditable(titleEl, link, index, deps);
  // The link's one tag, after its name (spec "The link tag"): a click opens the picker, like the row's
  // tag icon. role=button: a press on it neither drags the row (drag.ts NO_DRAG) nor picks / opens it.
  // It opens at once with the tags known so far and fills in when the vault scan ends (a write
  // empties the cache, so the next scan can take a while); a re-render of the row closes it.
  let tagPicker: LinkTagPicker | null = null;
  rowDisposers.push(() => tagPicker?.close());
  const openTagPicker = (anchor: HTMLElement) => {
    const onSet = deps.onSetLinkTag;
    if (!onSet || !anchor.isConnected) return;
    const picker = (tagPicker = openLinkTagPicker(anchor, {
      current: link.tag ?? null,
      known: deps.knownTagsNow?.() ?? [],
      paint: (el, tag) => applyTagColour(el, deps.tagHue(tag), deps.tagTone(tag)),
      onPick: (tag) => onSet(index, tag),
      trapKeys: deps.trapKeys
    }));
    void deps.knownTags?.().then((known) => picker.setKnown(known));
  };
  if (link.tag) {
    const chip = rowHead.createSpan({
      cls: "vll-row-tag",
      attr: deps.onSetLinkTag ? { role: "button", tabindex: "0", "aria-label": `Tag: ${link.tag}. Change the tag` } : {}
    });
    applyTagColour(chip.createSpan({ cls: "vll-tag", text: link.tag }), deps.tagHue(link.tag), deps.tagTone(link.tag));
    if (deps.onSetLinkTag) {
      chip.onclick = (ev) => {
        ev.stopPropagation();
        openTagPicker(chip);
      };
      chip.onkeydown = (ev) => {
        if (ev.key !== "Enter" && ev.key !== " ") return;
        ev.preventDefault();
        ev.stopPropagation();
        openTagPicker(chip);
      };
    }
  }
  // Empty space: a click here bubbles to the row (expand), Cmd/Ctrl+click picks the row.
  rowHead.createSpan({ cls: "vll-row-spacer" });
  rowHead.createSpan({ cls: "vll-row-host", text: hostOf(link.url) });
  renderStatusToggle(rowHead, link, index, deps); // between host and the row's action icons

  // Every row ends with the same actions: tag (spec "The link tag": always shown, like the header's),
  // copy, edit, delete.
  const trail = rowHead.createDiv({ cls: "vll-trail" });
  if (deps.onSetLinkTag) {
    const tagBtn = makeIconBtn(trail, "tag", link.tag ? `Tag: ${link.tag}` : "Add a tag", () => openTagPicker(tagBtn));
  }
  makeIconBtn(trail, "copy", "Copy link", () => void copyToClipboard(link.url, "Link copied"));
  makeIconBtn(trail, "pencil", "Edit link", () =>
    deps.onEdit(index, () => {
      // A status picked in Edit Link moves the row like a pill click does: sorted boxes only (glide.ts)
      const rowsEl = row.closest<HTMLElement>(".vll-block.vll-sorted .vll-rows");
      const motion = deps.motionKey?.();
      if (rowsEl && motion) rememberMotion(motion, rowsEl, { whole: false, url: link.url });
    })
  );
  // Asks first (a confirm dialog) — one stray click must not lose a link. On a picked row the
  // trash takes every picked link; on any other row, just that row.
  makeIconBtn(trail, "trash-2", "Delete link", () => deps.onRequestBulkDelete(selection.actsOn(index))).addClass(
    "vll-icon-btn--danger"
  );

  const body = row.createDiv({ cls: "vll-body" });
  let loaded = false;
  // A live webview opened in this row; torn down on collapse and on re-render.
  const liveRef: LiveRef = { destroy: null };
  rowDisposers.push(() => liveRef.destroy?.());
  const ensureBody = () => {
    if (!loaded) {
      loaded = true;
      void loadBody(body, link, deps, isDisposed, updateFavicon, live, liveRef);
    }
  };

  // One collapse path for header-click, RowCtl (Collapse all) and a drag — so the
  // live-webview teardown can never be wired into only some of them.
  const open = () => {
    if (!row.hasClass("vll-open")) {
      row.addClass("vll-open");
      ensureBody();
    }
  };
  const close = () => {
    if (!row.hasClass("vll-open")) return;
    row.removeClass("vll-open");
    liveRef.destroy?.(); // don't leave an Electron guest running behind a collapsed row
  };
  const self: OpenRow = { isOpen: () => row.hasClass("vll-open"), close };
  deps.rowGroup.add(self);
  rowDisposers.push(() => deps.rowGroup.delete(self)); // rows are rebuilt on re-render — don't keep dead ones
  rowHead.onclick = (ev) => {
    // Shift (or Cmd/Ctrl+Shift) + click anywhere on the row = pick the run up to it, as in a file list.
    if (ev.shiftKey) {
      selection.extend(index);
      return;
    }
    // Ctrl/Cmd+click on the title = open the link right away, no need to expand the row first.
    // Ctrl/Cmd+click anywhere else on the row (its empty part, the domain) = pick / unpick it.
    if (ev.ctrlKey || ev.metaKey) {
      if (titleEl.contains(ev.target as Node)) window.open(link.url);
      else selection.toggle(index);
      return;
    }
    // A plain click ends a selection. On any other row the press already did (see
    // onPressElsewhere); a picked row waits for the click, because a press on it may be the
    // start of dragging the whole selection.
    selection.clear();
    if (row.hasClass("vll-open")) {
      close();
      return;
    }
    // Accordion: opening this row stops/collapses every other open row in the group.
    for (const other of deps.rowGroup) if (other !== self && other.isOpen()) other.close();
    open();
  };
  rowClosers.set(row, close);
  // Sort by Learning status on: no link drag at all (Willy 2026-12-13) — a press is still a click.
  if (!dragRoot.closest(".vll-block")?.hasClass("vll-sorted")) {
    attachRowDrag(row, rowHead, dragRoot, deps, rowDisposers, reRender, isDisposed, selection);
  }
  attachHoverPreview(rowHead, row, link, deps, isDisposed, updateFavicon, rowDisposers);

  return { close };
}

/**
 * Drag a link by its row (the mechanics live in drag.ts). It can land in any list of its box:
 * the box's own (links in no Mini-Group) or a Mini-Group's — and, inside a Link Library, in any
 * box. Aiming at a header means "into this box / Mini-Group": at the top of an open one, at the
 * end of a closed one (which opens if the card rests on it). Commits through `onMoveLinks`
 * (same box) or `onMoveAcross`; a rejected write re-renders the box from its stored order.
 *
 * A link that is one of several picked ones (Cmd/Ctrl+click) takes them all along: they land
 * together, in the order they show in the box. Any other link moves alone, picks or no picks.
 */
function attachRowDrag(
  row: HTMLElement,
  rowHead: HTMLElement,
  dragRoot: HTMLElement,
  deps: RenderDeps,
  rowDisposers: Array<() => void>,
  reRender: () => void,
  isDisposed: () => boolean,
  selection: SelectionCtx
): void {
  // Inside a Link Library a link can reach the sibling boxes; a standalone box is its own scope.
  const crossBox = deps.crossBox;
  const scope = crossBox ? crossBox.containerBody : dragRoot;
  const firstRow = (list: HTMLElement) => itemsIn(list, ".vll-row")[0] ?? null;
  // The rows that travel, top to bottom as the box shows them (a selection never leaves its box).
  const party = (): HTMLElement[] => {
    const picked = new Set(selection.actsOn(Number(row.dataset.index)));
    if (picked.size < 2) return [row];
    return Array.from(dragRoot.querySelectorAll<HTMLElement>(".vll-row")).filter((r) => picked.has(Number(r.dataset.index)));
  };

  const dispose = attachDrag({
    // The whole row head: its empty part, the name, the domain. A press that does not move is
    // still a click (expand, rename, pick), and the buttons on the row keep their own job.
    handle: rowHead,
    item: row,
    face: rowHead,
    scope,
    scopeClass: "vll-drag-links", // opens the strip that lets a link reach an empty list (styles.css)
    // An open row travels as one line (and a live preview must not ride along).
    onLift: () => party().forEach((r) => rowClosers.get(r)?.()),
    together: party,
    aim: (y, hit) => {
      // A box sorted by Learning status takes no links by drag (Willy 2026-12-13, pick A): no gap opens
      // in it, so the gap stays where it last was.
      if (hit.closest(".vll-block.vll-sorted")) return null;
      const head = hit.closest<HTMLElement>(".vll-subgroup-head, .vll-head");
      const owner = head?.parentElement;
      if (head && owner && scope.contains(head)) {
        if (head.hasClass("vll-subgroup-head")) {
          const body = owner.querySelector<HTMLElement>(":scope > .vll-subgroup-body");
          if (!body) return null;
          return owner.hasClass("vll-subgroup--open")
            ? { parent: body, before: firstRow(body), head }
            : { parent: owner, before: body, head, closed: true };
        }
        // A box header (Link Library only): into that box's own list. No list to show the gap
        // in (the box is collapsed, or has nothing in it yet) = the same as a closed one.
        const rows = owner.querySelector<HTMLElement>(":scope > .vll-rows");
        const list = owner.hasClass("vll-collapsed") ? null : rows?.querySelector<HTMLElement>(":scope > .vll-ungrouped");
        return list
          ? { parent: list, before: firstRow(list), head }
          : { parent: owner, before: rows, head, closed: true };
      }
      const list = hit.closest<HTMLElement>(".vll-ungrouped, .vll-subgroup-body");
      if (!list || !scope.contains(list)) return null;
      return { parent: list, before: firstBelow(itemsIn(list, ".vll-row"), y) };
    },
    drop: (gap, spot) => {
      const rows = party();
      const indices = rows.map((r) => Number(r.dataset.index));
      if (indices.some((i) => Number.isNaN(i))) return null;
      // Where the gap is says it all: which Mini-Group (none = the box's own list), which box,
      // and which row comes next (none, or a closed target = at the end). The rows that travel
      // are hidden and skipped, so "next" is always a link that stays.
      const subgroup = spot.parent.closest<HTMLElement>(".vll-subgroup")?.dataset.subgroup;
      const next = spot.closed ? null : itemAfter(gap);
      const beforeIndex = next?.instanceOf(HTMLElement) && next.hasClass("vll-row") ? Number(next.dataset.index) : null;
      const boxEl = spot.parent.closest<HTMLElement>(".vll-lib-box");
      const targetBox = crossBox && boxEl ? itemsIn(crossBox.containerBody, ".vll-lib-box").indexOf(boxEl) : -1;
      // Write rejected: take the rows out of wherever they landed (possibly a sibling box, which
      // this box's re-render would not reach), then rebuild from the stored order. On success
      // Obsidian re-renders the whole block from disk.
      const settle = (ok: boolean) => {
        if (ok || isDisposed()) return;
        for (const r of rows) r.remove();
        reRender();
      };
      if (!crossBox || targetBox < 0 || targetBox === crossBox.boxIndex) {
        return () => void deps.onMoveLinks(indices, subgroup, beforeIndex).then(settle);
      }
      return () => void crossBox.onMoveAcross(indices, targetBox, subgroup, beforeIndex).then(settle);
    }
  });
  rowDisposers.push(dispose);
}

/**
 * Drag a Mini-Group by its header to reorder the box's Mini-Groups (drag.ts). A press that does
 * not move is still a click (fold, rename), and the buttons, pills and tag chips on the header
 * keep their own job. Commits through `onReorderSubgroups`.
 */
function attachGroupDrag(
  header: HTMLElement,
  section: HTMLElement,
  name: string,
  container: HTMLElement,
  deps: RenderDeps,
  rowDisposers: Array<() => void>,
  reRender: () => void,
  isDisposed: () => boolean
): void {
  const dispose = attachDrag({
    handle: header,
    item: section,
    face: header, // it travels folded to its header, and opens back out as it lands
    scope: container,
    aim: (y) => ({
      parent: container,
      // Past the last Mini-Group: after it, before the "CREATE MINI-GROUP +" bar.
      before:
        firstBelow(itemsIn(container, ".vll-subgroup"), y) ??
        container.querySelector(":scope > .vll-add-subgroup, :scope > .vll-add-subgroup-input")
    }),
    drop: (gap) => {
      const order: string[] = [];
      for (const c of Array.from(container.children)) {
        if (c === gap) order.push(name);
        else if (c !== section && c.instanceOf(HTMLElement) && c.hasClass("vll-subgroup") && c.dataset.subgroup !== undefined) {
          order.push(c.dataset.subgroup);
        }
      }
      return () =>
        void deps.onReorderSubgroups(order).then((ok) => {
          if (!ok && !isDisposed()) reRender();
        });
    }
  });
  rowDisposers.push(dispose);
}

/**
 * Drag a box by its header to a new place in its Link Library (drag.ts) — only while EVERY box
 * of the library is folded; with one open, a press is just a click (fold / unfold). A press that
 * does not move is still a click, and the controls on the header keep their own job. Commits
 * through `onReorderBoxes`; a standalone box has no `CrossBoxContext` and never gets here.
 */
function attachBoxDrag(
  head: HTMLElement,
  host: HTMLElement,
  block: HTMLElement,
  crossBox: CrossBoxContext,
  isDisposed: () => boolean,
  auto: () => boolean,
  foldNow: () => void
): () => void {
  const body = crossBox.containerBody;
  return attachDrag({
    handle: head,
    item: host,
    face: block, // folded, the whole box is its header: the card looks like the box
    scope: body,
    // Every box folded. Under Auto collapse the pressed box is open (the pointer is on it), so
    // only the others count, and it folds the moment it lifts.
    when: () => {
      const open = Array.from(body.querySelectorAll(":scope > .vll-lib-box > .vll-block:not(.vll-collapsed)"));
      return auto() ? open.every((b) => b === block) : open.length === 0;
    },
    onLift: () => {
      if (auto()) foldNow();
    },
    // Never a header: a box being moved does not open others on hold.
    aim: (y) => ({ parent: body, before: firstBelow(itemsIn(body, ".vll-lib-box"), y) }),
    drop: (gap) => {
      // The boxes in their stored order: the dragged one is still in its old place, hidden.
      const hosts = Array.from(body.children).filter(
        (c): c is HTMLElement => c.instanceOf(HTMLElement) && c.hasClass("vll-lib-box")
      );
      const order: number[] = [];
      for (const c of Array.from(body.children)) {
        if (c === gap) order.push(crossBox.boxIndex);
        else if (c !== host && c.instanceOf(HTMLElement) && hosts.includes(c)) order.push(hosts.indexOf(c));
      }
      // Rejected: put every box back where it was. On success Obsidian re-renders from disk.
      return () =>
        void crossBox.onReorderBoxes(order).then((ok) => {
          if (!ok && !isDisposed()) body.append(...hosts);
        });
    }
  });
}

/* --- Hover preview: one floating card shared by every row (only one shows at a time) --- */

const HOVER_DELAY_MS = 300; // pointer must rest this long — passing over rows doesn't flash cards
const HOVER_CARD_W = 360;
let hoverCard: HTMLElement | null = null;
let hoverOwner: HTMLElement | null = null;
let hoverToken = 0; // bumps on every show/hide so a late fetch can't repaint someone else's card

function hideHoverCard(): void {
  hoverToken++;
  hoverOwner = null;
  hoverCard?.removeClass("is-visible");
}

/**
 * A fence that does not parse: the error message in Obsidian's code-block element. The element
 * becomes a `.vll-root` so the theme's tokens (danger colour, box surface) reach the message;
 * the caller applies the theme classes.
 */
export function renderParseError(el: HTMLElement, message: string): void {
  el.empty();
  el.addClass("vll-root");
  el.createDiv({ cls: "vll-error", text: message });
}

/** Plugin unload: the card lives on <body>, outside any render's cleanup. */
export function disposeHoverCard(): void {
  hideHoverCard();
  hoverCard?.remove();
  hoverCard = null;
}

function fillHoverCard(card: HTMLElement, link: LinkItem, data: OGData | undefined): void {
  card.empty();
  if (!data) {
    card.createDiv({ cls: "vll-hover-img vll-hover-img--loading" });
  } else if (data.status === "ok" && data.image) {
    const wrap = card.createDiv({ cls: "vll-hover-img" });
    const img = wrap.createEl("img", { attr: { src: data.image, alt: "" } });
    img.addEventListener("error", () => wrap.remove()); // dead og:image → text-only card, never a broken icon
  }
  const fallbackTitle = link.label ?? prettyUrl(link.url);
  card.createDiv({ cls: "vll-hover-title", text: data?.status === "ok" ? (data.title ?? fallbackTitle) : fallbackTitle });
  if (!data) {
    card.createDiv({ cls: "vll-hover-msg", text: "Loading preview…" });
  } else if (data.status === "ok") {
    if (data.description) card.createDiv({ cls: "vll-hover-desc", text: data.description });
  } else {
    // Say plainly why there's no picture rather than faking one.
    const msg =
      data.status === "blocked"
        ? "This site blocks previews"
        : data.status === "no-meta"
          ? "No preview info on this page"
          : "Couldn't load preview";
    card.createDiv({ cls: "vll-hover-msg", text: msg });
  }
  card.createDiv({ cls: "vll-hover-host", text: hostOf(link.url) });
}

/** Float the card just right of the cursor; flip left / up when it would leave the window. */
function positionHoverCard(card: HTMLElement, x: number, y: number): void {
  const win = card.ownerDocument.defaultView ?? window;
  const GAP = 18;
  let left = x + GAP;
  if (left + HOVER_CARD_W > win.innerWidth - 8) left = x - GAP - HOVER_CARD_W; // no room right → cursor's left
  const h = card.offsetHeight;
  let top = y + GAP;
  if (top + h > win.innerHeight - 8) top = y - GAP - h; // no room below → above the cursor
  card.style.left = `${Math.max(8, left)}px`;
  card.style.top = `${Math.max(8, top)}px`;
}

function attachHoverPreview(
  rowHead: HTMLElement,
  row: HTMLElement,
  link: LinkItem,
  deps: RenderDeps,
  isDisposed: () => boolean,
  updateFavicon: (faviconUrl?: string) => void,
  rowDisposers: Array<() => void>
): void {
  let timer = 0;
  let mouseX = 0;
  let mouseY = 0;
  const doc = rowHead.ownerDocument;

  const show = async () => {
    // An open row already shows the full card; a live drag must not get a card stuck to it.
    if (isDisposed() || !rowHead.isConnected || row.hasClass("vll-open") || row.hasClass("vll-drag-src")) return;
    if (!hoverCard || hoverCard.ownerDocument !== doc || !hoverCard.isConnected) {
      hoverCard?.remove(); // popout window → rebuild in that window's document
      hoverCard = doc.body.createDiv({ cls: "vll-hover-card" });
    }
    const card = hoverCard;
    // The card lives on <body>, outside every block: it takes this row's root classes (vll-root
    // and the theme's vll-skin-*) so the theme's tokens reach it, as the drag card does.
    for (const c of Array.from(card.classList)) if (c.startsWith("vll-") && c !== "vll-hover-card") card.removeClass(c);
    const root = rowHead.closest(".vll-root");
    if (root) card.addClass(...Array.from(root.classList).filter((c) => c.startsWith("vll-")));
    const token = ++hoverToken;
    hoverOwner = rowHead;
    let data = deps.getCache(link.url);
    fillHoverCard(card, link, data);
    card.addClass("is-visible");
    positionHoverCard(card, mouseX, mouseY);
    doc.addEventListener("scroll", hideHoverCard, { capture: true, once: true }); // fixed card would drift off its row
    if (data || deps.offline) return;
    const fetched = await fetchOG(link.url);
    if (isDisposed()) return;
    deps.setCache(link.url, fetched);
    data = deps.getCache(link.url) ?? fetched; // setCache keeps prior good data over a failed refetch
    updateFavicon(data.favicon);
    if (token !== hoverToken) return; // pointer moved on while fetching
    fillHoverCard(card, link, data);
    positionHoverCard(card, mouseX, mouseY); // height changed (image/text arrived) → re-fit
  };

  const onEnter = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return; // touch has no hover
    if (e.buttons !== 0) return; // a button is down: something is being dragged across this row
    mouseX = e.clientX;
    mouseY = e.clientY;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void show(), HOVER_DELAY_MS);
  };
  // Card follows the cursor while it's over this row.
  const onMove = (e: PointerEvent) => {
    mouseX = e.clientX;
    mouseY = e.clientY;
    if (hoverOwner === rowHead && hoverCard) positionHoverCard(hoverCard, mouseX, mouseY);
  };
  const onLeave = () => {
    window.clearTimeout(timer);
    if (hoverOwner === rowHead) hideHoverCard();
  };
  rowHead.addEventListener("pointerenter", onEnter);
  rowHead.addEventListener("pointerleave", onLeave);
  rowHead.addEventListener("pointermove", onMove);
  // Capture phase: the grip's drag handler stops propagation, so bubble would miss it.
  rowHead.addEventListener("pointerdown", onLeave, true); // click (expand) or grip drag → card goes away
  rowDisposers.push(() => {
    rowHead.removeEventListener("pointerenter", onEnter);
    rowHead.removeEventListener("pointerleave", onLeave);
    rowHead.removeEventListener("pointermove", onMove);
    rowHead.removeEventListener("pointerdown", onLeave, true);
    onLeave();
  });
}

async function loadBody(
  body: HTMLElement,
  link: LinkItem,
  deps: RenderDeps,
  isDisposed: () => boolean,
  updateFavicon: (faviconUrl?: string) => void,
  live: LiveHost,
  liveRef: LiveRef
): Promise<void> {
  if (link.note) body.createDiv({ cls: "vll-note", text: link.note });
  const slot = body.createDiv({ cls: "vll-slot" });

  // One path for first load AND manual refresh; `force` skips the cache.
  const render = async (force: boolean): Promise<void> => {
    liveRef.destroy?.(); // never orphan a live webview under a slot we're about to clear
    slot.empty();
    let data: OGData | undefined = force && !deps.offline ? undefined : deps.getCache(link.url);
    if (!data) {
      if (deps.offline) return; // nothing cached and no network: no card
      const skeleton = slot.createDiv({ cls: "vll-skeleton" });
      const fetched = await fetchOG(link.url);
      // disposed OR the row was rebuilt (edit toggle / reorder) while fetching → drop it
      if (isDisposed() || !slot.isConnected) return;
      deps.setCache(link.url, fetched);
      // setCache keeps prior good data over a failed refetch — prefer what it kept.
      data = deps.getCache(link.url) ?? fetched;
      skeleton.remove();
    }
    updateFavicon(data.favicon);
    renderOG(slot, link, data, live, liveRef, () => void render(true));
  };
  await render(false);
}

function renderOG(
  slot: HTMLElement,
  link: LinkItem,
  data: OGData,
  live: LiveHost,
  liveRef: LiveRef,
  onRefresh: () => void
): void {
  if (data.status === "ok") {
    const card = slot.createEl("a", { cls: "vll-card", href: link.url });
    card.setAttr("target", "_blank");
    card.setAttr("rel", "noopener");
    if (data.image) {
      const imgWrap = card.createDiv({ cls: "vll-card-img" });
      const img = imgWrap.createEl("img");
      img.setAttr("src", data.image);
      img.setAttr("loading", "lazy");
    }
    const cbody = card.createDiv({ cls: "vll-card-body" });
    if (data.title) cbody.createDiv({ cls: "vll-card-title", text: data.title });
    if (data.description) cbody.createDiv({ cls: "vll-card-desc", text: data.description });
    cbody.createDiv({ cls: "vll-card-host", text: data.host });
    if (live.enabled) renderLiveControl(slot, link.url, live, liveRef);
  } else {
    const msg = slot.createDiv({ cls: `vll-state vll-state--${data.status}` });
    const emoji =
      data.status === "blocked" ? "🚫" : data.status === "no-meta" ? "ℹ️" : "⚠️";
    msg.createSpan({ cls: "vll-state-emoji", text: emoji });
    const text =
      data.status === "blocked"
        ? "This site blocks inline preview — open it in your browser."
        : data.status === "no-meta"
          ? "No preview metadata found for this page."
          : "Couldn't load preview (offline or fetch error).";
    msg.createSpan({ cls: "vll-state-text", text });

    const open = msg.createEl("a", { cls: "vll-open-web", text: "open ↗", href: link.url });
    open.setAttr("target", "_blank");
    open.setAttr("rel", "noopener");
  }

  // Hover affordance: refetch this link's preview (stale card, dead site retry).
  const refresh = slot.createEl("button", {
    cls: "vll-refresh-btn",
    attr: { "aria-label": "Refresh preview" }
  });
  setIcon(refresh, "rotate-ccw");
  refresh.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    onRefresh();
  };
}

/**
 * "Open live" toggle under an OG card (desktop). Mounts a live <webview> below
 * the card and flips to "Close live"; closing (or row collapse / re-render via
 * liveRef) tears the webview down so no Electron guest process is left running.
 */
function renderLiveControl(slot: HTMLElement, url: string, live: LiveHost, liveRef: LiveRef): void {
  const bar = slot.createDiv({ cls: "vll-live-control" });
  const btn = bar.createEl("button", { cls: "vll-live-btn" });
  const hint = bar.createSpan({ cls: "vll-live-hint", text: "desktop only" });

  let mount: LiveWebview | null = null;

  const setLabel = (isOpen: boolean) => {
    btn.empty();
    btn.toggleClass("vll-live-btn--open", isOpen);
    setIcon(btn.createSpan({ cls: "vll-live-btn-icon" }), isOpen ? "x" : "play");
    btn.createSpan({ text: isOpen ? "STOP LIVE PREVIEW" : "LIVE PREVIEW" });
  };

  const close = () => {
    if (!mount) return;
    live.release(mount);
    mount = null;
    liveRef.destroy = null;
    setLabel(false);
    hint.show();
  };
  const open = () => {
    const wv = live.open(url);
    if (!wv) return; // at cap — Notice already shown
    mount = wv;
    liveRef.destroy = close;
    slot.appendChild(wv.el);
    setLabel(true);
    hint.hide();
  };

  setLabel(false);
  btn.onclick = () => (mount ? close() : open());
}
