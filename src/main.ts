import {
  App,
  Plugin,
  PluginSettingTab,
  Setting,
  Platform,
  MarkdownRenderChild,
  MarkdownPostProcessorContext,
  Notice,
  TFile,
  MarkdownView,
  Scope,
  editorLivePreviewField
} from "obsidian";
import { cursorGuard } from "./cursorGuard";
import { EditorView } from "@codemirror/view";
import { anchorScroll, dropScrollAnchor, scrollAnchor } from "./scrollAnchor";
import { wirePasteAtPointer } from "./pasteAtPointer";
import {
  parseFence,
  boxesOf,
  serializeFence,
  type LibraryConfig,
  type ContainerConfig,
  type FenceData,
  type LinkItem
} from "./schema";
import type { Editor } from "obsidian";
import {
  renderLibrary,
  renderLibraryFrame,
  disposeHoverCard,
  renderParseError,
  type RenderDeps,
  type CrossBoxContext,
  type OpenRow
} from "./render";
import {
  LinkModal,
  BulkAddModal,
  ConfirmModal,
  InsertBoxModal,
  DuplicateModal,
  type DuplicateHit,
  type PasteRow
} from "./modal";
import { GroupTagsModal, TagConfigModal, type TagAdmin } from "./tagDialogs";
import { StatusConfigModal, type StatusAdmin, type StatusUse } from "./statusDialog";
import { writeLibrary, removeLibrary, CANT_LOCATE } from "./persist";
import { keepScroll } from "./scrollKeep";
import { rememberBlock, forgetBlock, holdBlock, stopScrollNets } from "./renderKeep";
import {
  moveLinks,
  moveLinksAcross,
  reorderBoxes,
  getGroupTags,
  setGroupTags,
  renameSubgroupTags,
  allTagsInBox,
  renameTagInGroups,
  cycleLinkStatus,
  readStatusList,
  readDefaultStatus,
  withNewLinkStatus,
  withGroupBy,
  withLinkTag,
  remapBoxKeys,
  noteStatusUse,
  deleteStatusInNote,
  type StatusDef,
  webMediaOnly,
  fenceRe,
  fenceOrdinalAt,
  applyGroupTagsInNote,
  sameLinkKey,
  linkPlaces,
  placeLabel,
  shortPlace,
  splitDuplicates,
  addedNotice,
  toneOf,
  tagPlaces,
  type TagTone,
  type TagPlace,
  type SavedPlace
} from "./linkOps";
import { hostOf, type OGData } from "./ogFetch";
import { SKINS, applySkin, readFenceSkin, type LinkLibrarySkin } from "./skins";
import { hiddenBySearch, wireSearch, type SearchState } from "./search";
import { wireAutoCollapse, chainAfter, type AutoChain, type ChainChange } from "./autoCollapse";
import { renderSettingPreview, type PreviewKind, type PreviewSettings } from "./settingsPreview";

const FENCE = "link-library";

interface SkinInstance {
  el: HTMLElement;
  /** Skin pinned by this fence's "skin" key; null = follow the global default. */
  fenceSkin: LinkLibrarySkin | null;
  /** Repaint the block in place — tag colours / webview toggle changes apply live. */
  refresh: () => void;
  /** Switch Auto collapse on or off for this block, live (block-level instances only). */
  setAuto?: (on: boolean) => void;
}

/** Curated vivid hues; CSS adapts the lightness per light/dark theme. */
const TAG_HUES = [0, 25, 45, 140, 170, 200, 222, 260, 290, 320];
/** Human names for TAG_HUES (same order) — swatch labels + the hue readout. */
const TAG_HUE_NAMES = ["Red", "Orange", "Amber", "Green", "Teal", "Sky", "Blue", "Indigo", "Purple", "Pink"];
function tagHashHue(tag: string): number {
  let h = 0;
  for (let i = 0; i < tag.length; i++) h = (h * 31 + tag.charCodeAt(i)) >>> 0;
  return TAG_HUES[h % TAG_HUES.length];
}

/** Persisted plugin data: OG metadata cache + the global default skin + tag colours. */
interface PluginData {
  ogCache: Record<string, OGData>;
  defaultSkin: LinkLibrarySkin;
  /** Vault-wide tag → hue registry so a tag keeps one colour across every block. */
  tagColors: Record<string, number>;
  /** Tag → tone, only for Soft / Strong (a tag without an entry is Normal). A key of its own, so an
   * older build that does not know it reads `tagColors` unchanged. */
  tagTones: Record<string, "soft" | "strong">;
  /** Live <webview> previews are opt-in — OG cards stay the default experience. */
  enableWebview: boolean;
  /** Boxes inside a Link Library open collapsed (headers only) — fast with many
   * links, especially in edit mode. Users who prefer boxes open can turn this off. */
  collapseBoxesByDefault: boolean;
  /**
   * Learning status (the pill on every link + the status counts on box / Mini-Group headers) is opt-in.
   * This is a DISPLAY switch only: off hides the pill and the status counts and nothing else. A `status`
   * already saved in a note is never read differently, stripped or rewritten because of it, so
   * turning it back on shows every status exactly as it was.
   */
  showLearningStatus: boolean;
  /** The Learning status list (spec 2026-12-10 "Manage status"): `[{ id, name, icon, colour }]` in click
   * order. Absent = today's four. Read only through `readStatusList`, which takes whatever a hand-edit
   * left here; not in DEFAULT_DATA, so it is only saved once someone changes the list. */
  statuses?: unknown;
  /** The id of the status new links get. Absent / not listed = In progress (or the list's first). */
  defaultStatus?: unknown;
  /** Auto collapse (spec Part 3): the box or Mini-Group the pointer rests on opens, the rest
   * fold. Off by default. Nothing the pointer opens is saved. */
  autoCollapse: boolean;
}

const DEFAULT_DATA: PluginData = {
  ogCache: {},
  defaultSkin: "default",
  tagColors: {},
  tagTones: {},
  enableWebview: false,
  collapseBoxesByDefault: true,
  showLearningStatus: false,
  autoCollapse: false
};

/** OG entries older than this read as a cache miss, so stale previews self-heal. */
const OG_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Cap on persisted OG entries; the oldest are dropped on load (bounds data.json). */
const OG_CACHE_MAX = 500;

/**
 * Obsidian overlays a native "Edit this block" flair (`div.edit-block-button`,
 * the `</>` icon — confirmed via DevTools inspection) on every rendered fence
 * with a registered code-block processor, letting the user jump to source.
 * Users can already see/edit the raw JSON via source mode, so hide it for our
 * blocks only (never touching other code blocks in the vault). It's injected
 * asynchronously relative to our processor callback, so watch for it with a
 * MutationObserver rather than a one-shot querySelector. Returns a disconnect
 * function to call on block dispose.
 */
function hideEditBlockButton(el: HTMLElement): () => void {
  const host = el.parentElement;
  if (!host) return () => {};
  const SEL = ".edit-block-button, [aria-label='Edit this block']";
  // A class, not an inline style, so themes and snippets can still override it (styles.css).
  const HIDE = "vll-native-edit-hidden";
  const hideIn = (root: ParentNode) => root.querySelectorAll<HTMLElement>(SEL).forEach((f) => f.addClass(HIDE));
  hideIn(host);
  // Only inspect the nodes each mutation ADDS — not the whole (potentially large)
  // block subtree on every favicon load / card render / row toggle, which is a lot
  // of wasted querySelectorAll churn in a library with many links.
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of Array.from(m.addedNodes)) {
        if (!node.instanceOf(HTMLElement)) continue;
        if (node.matches(SEL)) node.addClass(HIDE);
        else hideIn(node);
      }
    }
  });
  observer.observe(host, { childList: true, subtree: true });
  return () => observer.disconnect();
}

/**
 * Runs cleanup when Obsidian discards the el (e.g. a re-render into a fresh el).
 * Keeps in-flight fetches from writing to detached DOM — same pattern the
 * dashboard plugin uses for its leak gate.
 */
class LibraryRenderChild extends MarkdownRenderChild {
  constructor(el: HTMLElement, private cleanup: () => void) {
    super(el);
  }
  onunload(): void {
    this.cleanup();
  }
}

export default class VaultLinkLibraryPlugin extends Plugin {
  private data: PluginData = DEFAULT_DATA;
  private saveTimer: number | null = null;
  /** Session cache of popular tags; null = recompute on next request. */
  private tagCache: { list: string[]; counts: Map<string, number>; places: Map<string, TagPlace[]> } | null = null;
  /** The last tag list a scan made, kept when a write empties tagCache: the link tag picker opens with it. */
  private lastTagList: string[] = [];
  /** Every saved link in the vault by `sameLinkKey` (the duplicate check); null = rescan on next use. */
  private linkIndex: Map<string, SavedPlace[]> | null = null;
  /** Bumped by every vault change, so a scan that a change overtook is not cached. */
  private vaultChanges = 0;
  /**
   * Per-block collapsed (minimized) state, keyed `sourcePath:fenceLineStart:boxIndex`. Any
   * write makes Obsidian re-run the processor with a fresh closure — without this a box
   * would pop back to its default on every action.
   */
  private collapsedState = new Map<string, boolean>();
  /** A status section's fold (Sort by Learning status), keyed `box key:status id`; absent = open (spec: all open). */
  private sectionOpen = new Map<string, boolean>();
  /**
   * Auto collapse: what the pointer has open in each block, keyed `sourcePath:fenceLineStart`.
   * Session-only, never saved; a write's re-render reads it so the hovered box stays open.
   */
  private autoOpen = new Map<string, AutoChain>();
  /**
   * Each library's search (search.ts), keyed like `autoOpen`. Session-only, never saved.
   * ponytail: keyed by block like every other per-block state here, so a second pane on the same note
   * picks the search up at its next re-render; a per-pane key if that ever bothers anyone.
   */
  private searches = new Map<string, SearchState>();
  /** Per library on screen: puts its search under the block's current line, right before a write redraws it. */
  private searchRekey = new WeakMap<HTMLElement, () => void>();
  /** Live blocks on screen, so a Theme-setting change can re-skin them in place. */
  private instances = new Set<SkinInstance>();

  async onload(): Promise<void> {
    const saved = (await this.loadData()) as Partial<PluginData> | null; // null on first run
    this.data = { ...DEFAULT_DATA, ...saved };
    // A saved skin this build doesn't have (removed in 1.0, or a hand-edit) has nothing to draw
    // with; "default" follows the Obsidian theme and is what the settings dropdown then shows.
    this.data.defaultSkin = readFenceSkin(this.data.defaultSkin) ?? "default";
    this.pruneOgCache();
    // The scroll net watches one note: another note opened in the tab ends it (review 2026-12-12).
    this.registerEvent(this.app.workspace.on("file-open", () => stopScrollNets()));
    this.addSettingTab(new LinkLibrarySettingTab(this.app, this));
    // The duplicate check must see notes changed outside the plugin too (a hand edit, Sync).
    const vaultChanged = () => {
      this.linkIndex = null;
      this.vaultChanges++;
    };
    this.registerEvent(this.app.vault.on("modify", vaultChanged));
    this.registerEvent(this.app.vault.on("create", vaultChanged)); // a note that arrives whole (Sync, a copy)
    this.registerEvent(this.app.vault.on("delete", vaultChanged));
    this.registerEvent(this.app.vault.on("rename", vaultChanged));
    // Cmd/Ctrl+V with the pointer over a box adds links there, in this window and every pop-out.
    // `fileOf` is how a paste typed into another note's editor is told apart (it keeps its paste).
    const fileOf = (el: Element): string | null => {
      for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
        if (leaf.view instanceof MarkdownView && leaf.view.containerEl.contains(el)) return leaf.view.file?.path ?? null;
      }
      return null;
    };
    // Each window once: two listeners in one window would add a pasted link twice.
    const wired = new WeakSet<Window>();
    const wire = (win: Window) => {
      if (wired.has(win)) return;
      wired.add(win);
      this.register(wirePasteAtPointer(win, { fileOf }));
    };
    wire(window);
    // ponytail: a closed pop-out's removal stays registered until unload; it does nothing then.
    this.registerEvent(this.app.workspace.on("window-open", (_w, win) => wire(win)));
    // Pop-outs already open when the plugin loads (turned on, or reloaded, with one open) get no
    // window-open: wire them too (deferred minor M5). At startup they open later, via window-open.
    this.app.workspace.onLayoutReady(() => this.app.workspace.iterateAllLeaves((leaf) => wire(leaf.view.containerEl.win)));
    // In Live Preview the cursor steps over a rendered block instead of opening its JSON source.
    this.registerEditorExtension(cursorGuard((state) => state.field(editorLivePreviewField, false) ?? false));
    // A save keeps Live Preview on the same content (scrollAnchor.ts; spec 2026-12-13-scroll-anchor-design.md).
    this.registerEditorExtension(scrollAnchor);

    // Palette command: prompt for a title, then drop a fresh fence at the cursor.
    // Obsidian prefixes the plugin name in the palette ("Link Library: …"),
    // so the name must not repeat it (community review guideline).
    this.addCommand({
      id: "insert-link-box",
      name: "Insert link box (Single Box)", // Willy 2026-12-11: says it is one box, beside "Insert library box"
      editorCallback: (editor) => {
        new InsertBoxModal(this.app, (title) => {
          const config: LibraryConfig = title ? { title, links: [] } : { links: [] };
          this.insertFenceAtCursor(editor, config);
        }).open();
      }
    });

    // Insert a Link Library: an outer frame that holds several Link Boxes with a
    // master Expand All / Collapse All. Starts with one named box.
    this.addCommand({
      id: "insert-library", // a command id must not repeat the plugin id (Obsidian adds it as a prefix)
      name: "Insert library box", // the palette shows "Link Library: Insert library box"
      editorCallback: (editor) => {
        new InsertBoxModal(
          this.app,
          (title) => {
            const config: ContainerConfig = {
              kind: "library",
              ...(title ? { title } : {}),
              boxes: [{ title: "New box", links: [] }]
            };
            this.insertFenceAtCursor(editor, config);
          },
          { heading: "Insert library box", placeholder: "library name (optional)", icon: "library" }
        ).open();
      }
    });

    // ponytail: two commands only (Willy 2026-12-11 dropped "Add link" and "Manage tags": a box's
    // Add Link button and Settings → Manage tags do the same).
    this.registerMarkdownCodeBlockProcessor(FENCE, (source, el, ctx) => {
      const release = holdBlock(ctx.sourcePath, el, source); // keep height if our own write caused this
      let fence: FenceData;
      try {
        fence = parseFence(source);
      } catch (e) {
        renderParseError(el, `Invalid link-library config: ${e instanceof Error ? e.message : String(e)}`);
        applySkin(el, this.data.defaultSkin); // a broken fence has no skin key we can trust
        release();
        return;
      }
      if (fence.kind === "library") this.renderContainerBlock(el, ctx, fence.library, source);
      else this.renderSingleBox(el, ctx, fence.box, source);
      release();
    });
  }

  /** Insert a fresh fence at the editor cursor (a fence renders only from line start). */
  private insertFenceAtCursor(editor: Editor, config: object): void {
    const block = "```" + FENCE + "\n" + serializeFence(config) + "\n```\n";
    const line = editor.getLine(editor.getCursor().line);
    editor.replaceSelection((line.trim() ? "\n" : "") + block);
  }

  /**
   * Edit Tags' Save (spec 2026-12-10): set the tags on the box as the note holds it NOW. Manage
   * tags, opened on top of Edit Tags, may have rewritten the note (a rename or a merge), so the box
   * captured at render time is stale: writeFence's snapshot guard would refuse it, or the old name
   * would be written back. A box that moved or vanished is refused with a Notice, never guessed.
   */
  private async saveGroupTags(
    ctx: MarkdownPostProcessorContext,
    el: HTMLElement,
    at: { ordinal: number; boxIndex: number | null; title: string | undefined },
    subgroup: string | undefined,
    tags: string[]
  ): Promise<void> {
    // Not found as a top-level block when the dialog opened (inside a callout or a list): reopening
    // never helps, so say what does — the words writeLibrary used for this box before the redesign.
    if (at.ordinal < 0) {
      new Notice(`Link Library: ${CANT_LOCATE}`);
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
    if (!(file instanceof TFile)) {
      new Notice("Link Library: the note is gone — nothing written");
      return;
    }
    this.searchRekey.get(el)?.();
    const { anchored, held, restoreScroll } = this.holdScroll(ctx.sourcePath, el);
    const out: { error?: string } = {};
    await this.app.vault.process(file, (data) => {
      const r = applyGroupTagsInNote(data, at, subgroup, tags);
      if ("error" in r) {
        out.error = r.error;
        return data;
      }
      rememberBlock(ctx.sourcePath, el, r.source, restoreScroll, held); // no collapse on re-render
      return r.text;
    });
    if (out.error !== undefined) {
      forgetBlock(ctx.sourcePath);
      dropScrollAnchor(anchored);
      new Notice(`Link Library: ${out.error}`);
      return;
    }
    restoreScroll();
    this.tagCache = null; // the tag set changed
  }

  /**
   * Before a write: the scroll anchor for every editor on this note (scrollAnchor.ts), and the pixel
   * holders for `el`'s own screen (keepScroll here, the guard and the net in rememberBlock). The holders
   * stand down only once the anchor actually takes that editor over (`held`); a snapshot never used
   * leaves them exactly as before (review of c3b3c10, Important 1).
   */
  private holdScroll(sourcePath: string, el: HTMLElement): { anchored: EditorView[]; held: () => boolean; restoreScroll: () => void } {
    let taken = false;
    const held = () => taken;
    const anchored = this.editorsShowing(sourcePath);
    anchorScroll(anchored, (v) => {
      if (v.scrollDOM.contains(el)) taken = true;
    });
    return { anchored, held, restoreScroll: keepScroll(el, held) }; // re-render after the write resets scroll — put it back
  }

  /**
   * Every CodeMirror editor showing this note (all panes, pop-out windows), for scrollAnchor.ts.
   * `editor.cm` is not in Obsidian's typings: read it, keep it only if it is an EditorView.
   */
  private editorsShowing(path: string): EditorView[] {
    const out: EditorView[] = [];
    this.app.workspace.iterateAllLeaves((leaf) => {
      const v = leaf.view;
      if (!(v instanceof MarkdownView) || v.file?.path !== path || v.getMode() !== "source") return;
      const cm = (v.editor as unknown as { cm?: unknown }).cm;
      if (cm instanceof EditorView) out.push(cm);
    });
    return out;
  }

  /**
   * Write a whole fence (box OR library) back to disk with the shared conflict
   * guard, invalidating the tag cache. `el` is the ROOT block element (so
   * getSectionInfo resolves the fence); `source` is the fence's rendered inner
   * JSON, used as the expected snapshot.
   */
  private async writeFence(
    ctx: MarkdownPostProcessorContext,
    el: HTMLElement,
    nextFence: unknown,
    source: string
  ): Promise<boolean> {
    let nextSource: string;
    try {
      nextSource = serializeFence(nextFence);
    } catch (e) {
      // e.g. a pathologically nested value in the note: say so instead of failing silently
      new Notice(`Link Library: could not save this block (${e instanceof Error ? e.message : String(e)}).`);
      return false;
    }
    this.searchRekey.get(el)?.();
    const { anchored, held, restoreScroll } = this.holdScroll(ctx.sourcePath, el);
    rememberBlock(ctx.sourcePath, el, nextSource, restoreScroll, held); // no collapse on re-render
    const res = await writeLibrary(this.app, ctx, el, nextFence, source);
    if (!res.ok) {
      forgetBlock(ctx.sourcePath);
      dropScrollAnchor(anchored);
      new Notice(`Link Library: ${res.message}`);
      return false;
    }
    restoreScroll();
    this.tagCache = null; // any write may change the tag set
    return true;
  }

  /** Render a standalone Link Box into its own fence element. */
  private renderSingleBox(
    el: HTMLElement,
    ctx: MarkdownPostProcessorContext,
    box: LibraryConfig,
    source: string
  ): void {
    const fenceSkin = readFenceSkin(box.skin);
    const inst: SkinInstance = { el, fenceSkin, refresh: () => {} };
    this.instances.add(inst);

    const key = () => `${ctx.sourcePath}:${ctx.getSectionInfo(el)?.lineStart ?? 0}:0`;
    const commit = (next: LibraryConfig) => this.writeFence(ctx, el, next, source);
    // A standalone box is its whole block, so removing the box takes the block out of the note.
    const onRemoveBox = () =>
      new ConfirmModal(
        this.app,
        `Remove "${box.title ?? "this box"}"?`,
        `This deletes the whole block and its ${box.links.length} link${box.links.length === 1 ? "" : "s"} from this note.`,
        () => {
          void removeLibrary(this.app, ctx, el, source).then((res) => {
            if (res.ok) this.tagCache = null;
            else new Notice(`Link Library: ${res.message}`);
          });
        },
        "Remove"
      ).open();
    const view = renderLibrary(
      el,
      box,
      this.boxDeps({ ctx, el, box, key, commit, onRemoveBox, rowGroup: new Set() })
    );

    inst.refresh = view.refresh;
    applySkin(el, fenceSkin ?? this.data.defaultSkin);
    const stopEditBtnWatch = hideEditBlockButton(el);

    // Auto collapse: the standalone box is its block's only box.
    const auto = wireAutoCollapse({
      root: el,
      store: this.autoOpen,
      key: () => key().replace(/:\d+$/, ""),
      on: this.data.autoCollapse,
      boxes: () => [{ el, handle: view, saved: () => this.collapsedState.get(key()) ?? false }]
    });
    inst.setAuto = auto.setAuto;

    ctx.addChild(
      new LibraryRenderChild(el, () => {
        auto.dispose();
        view.dispose();
        stopEditBtnWatch();
        this.instances.delete(inst);
      })
    );
  }

  /**
   * Render a Link Library: an outer frame with master Add / Expand All / Collapse
   * All, wrapping each inner box via the same box renderer. Master collapse acts
   * at the BOX level only (a box's Mini-Groups follow the box's own buttons).
   */
  private renderContainerBlock(
    el: HTMLElement,
    ctx: MarkdownPostProcessorContext,
    container: ContainerConfig,
    source: string
  ): void {
    const libSkin = readFenceSkin(container.skin);
    const handles: Array<ReturnType<typeof renderLibrary>> = [];
    const hosts: HTMLElement[] = [];
    let search: ReturnType<typeof wireSearch> | null = null;
    const { titleEl, body, syncMasterBtns, head, actions, searchBtn } = renderLibraryFrame(el, container, {
      onSearch: container.boxes.some((b) => b.links.length) ? () => search?.toggle() : undefined,
      onExpandAll: () => handles.forEach((h) => h.setCollapsed(false, { animate: true })),
      onCollapseAll: () => handles.forEach((h) => h.setCollapsed(true, { animate: true })),
      onCreateBox: (title) =>
        this.writeFence(ctx, el, { ...container, boxes: [...container.boxes, { title, links: [] }] }, source),
      onOpenSettings: this.settingsOpener()
    });
    // Skin the outer element so the frame (a .vll-block) picks up the active skin's
    // panel surface — same colour as the inner boxes, and it follows theme changes.
    const libInst: SkinInstance = { el, fenceSkin: libSkin, refresh: () => {} };
    this.instances.add(libInst);
    applySkin(el, libSkin ?? this.data.defaultSkin);
    this.makeLibTitleEditable(titleEl, container, ctx, el, source);
    syncMasterBtns(this.data.autoCollapse);
    const blockKey = () => `${ctx.sourcePath}:${ctx.getSectionInfo(el)?.lineStart ?? 0}`;

    const insts: SkinInstance[] = [];
    const rowGroup = new Set<OpenRow>(); // one accordion for the whole library, across its boxes
    container.boxes.forEach((box, i) => {
      const host = body.createDiv({ cls: "vll-lib-box" });
      hosts.push(host);
      const boxSkin = readFenceSkin(box.skin) ?? libSkin; // box override, else the library's skin
      const inst: SkinInstance = { el: host, fenceSkin: boxSkin, refresh: () => {} };
      this.instances.add(inst);
      insts.push(inst);

      const key = () => `${ctx.sourcePath}:${ctx.getSectionInfo(el)?.lineStart ?? 0}:${i}`;
      const commit = (next: LibraryConfig) =>
        this.writeFence(ctx, el, { ...container, boxes: container.boxes.map((b, j) => (j === i ? next : b)) }, source);
      const onRemoveBox = () =>
        new ConfirmModal(
          this.app,
          `Remove "${box.title ?? "this box"}"?`,
          `This removes the box and its ${box.links.length} link${box.links.length === 1 ? "" : "s"} from the library.`,
          () => {
            // Per-box collapsed state is keyed by positional index, so a removal
            // must shift the surviving boxes' state down — otherwise the box that
            // slides into this slot inherits stale state. Remap only after the
            // write actually lands.
            const prefix = `${ctx.sourcePath}:${ctx.getSectionInfo(el)?.lineStart ?? 0}`;
            void this.moveChain(prefix, { kind: "removeBox", box: i }, () =>
              this.writeFence(ctx, el, { ...container, boxes: container.boxes.filter((_, j) => j !== i) }, source)
            ).then((ok) => {
              if (ok) this.shiftBoxStateDown(prefix, i, container.boxes.length);
            });
          },
          "Remove"
        ).open();

      // Cross-box drag: a link dragged out of this box into a sibling box rewrites the
      // whole container in one write (remove from box i, insert into the target box).
      const crossBox: CrossBoxContext = {
        boxIndex: i,
        containerBody: body,
        onMoveAcross: (indices, toBoxIndex, toSubgroup, beforeIndex) =>
          this.moveChain(blockKey(), { kind: "moveLinks", toBox: toBoxIndex, toMiniGroup: toSubgroup ?? null }, () =>
            this.writeFence(
              ctx,
              el,
              { ...container, boxes: moveLinksAcross(container.boxes, i, indices, toBoxIndex, toSubgroup, beforeIndex) },
              source
            )
          ),
        // A box dragged to a new place: one write, only the order of `boxes` changes. The saved
        // collapsed states are keyed by box index, so they move with their boxes once the write
        // lands (under Auto collapse they can differ between boxes). Auto collapse's open chain
        // is dropped: the dragged box folded when it lifted.
        onReorderBoxes: (order) => {
          const boxes = reorderBoxes(container.boxes, order);
          if (!boxes) return Promise.resolve(false);
          this.autoOpen.delete(blockKey());
          return this.writeFence(ctx, el, { ...container, boxes }, source).then((ok) => {
            if (ok) this.reorderBoxState(blockKey(), order);
            return ok;
          });
        }
      };
      const view = renderLibrary(
        host,
        box,
        this.boxDeps({
          ctx,
          el,
          box,
          key,
          commit,
          onRemoveBox,
          defaultCollapsed: this.data.collapseBoxesByDefault,
          crossBox,
          rowGroup
        })
      );
      inst.refresh = view.refresh;
      applySkin(host, boxSkin ?? this.data.defaultSkin);
      handles.push(view);
    });

    // Auto collapse for the whole library: one controller over its boxes, switchable live.
    const auto = wireAutoCollapse({
      root: el,
      store: this.autoOpen,
      key: blockKey,
      on: this.data.autoCollapse,
      boxes: () =>
        handles.map((h, i) => ({
          el: hosts[i],
          handle: h,
          saved: () => this.collapsedState.get(`${blockKey()}:${i}`) ?? this.data.collapseBoxesByDefault
        })),
      onModeChange: syncMasterBtns
    });
    libInst.setAuto = auto.setAuto;

    // Last: a search that was on before this re-render filters the boxes just built.
    if (searchBtn)
      search = wireSearch({
        root: el,
        head,
        actions,
        button: searchBtn,
        body,
        boxes: container.boxes,
        targets: handles,
        hosts,
        store: this.searches,
        key: blockKey,
        // Past its 7 days too (unlike cachedOG): an old title still finds the page.
        titleOf: (url) => this.data.ogCache[url]?.title,
        showStatus: () => this.data.showLearningStatus,
        onActive: (on) => {
          auto.setPaused(on);
          syncMasterBtns(!on && this.data.autoCollapse);
        }
      });
    if (search) {
      this.searchRekey.set(el, search.rekey);
      libInst.refresh = search.reapply; // runs before the boxes' own: this instance was added first
    }

    const stopEditBtnWatch = hideEditBlockButton(el);
    ctx.addChild(
      new LibraryRenderChild(el, () => {
        search?.dispose();
        auto.dispose();
        for (const h of handles) h.dispose();
        for (const inst of insts) this.instances.delete(inst);
        this.instances.delete(libInst);
        stopEditBtnWatch();
      })
    );
  }

  /**
   * What the gear on a library's header does: open Obsidian's settings on this plugin's tab.
   * `app.setting` is not in Obsidian's public typings (it has been there for years and plugins
   * rely on it); when a future version lacks it, there is no gear rather than a dead one.
   */
  private settingsOpener(): (() => void) | undefined {
    const setting = (this.app as unknown as { setting?: { open?: () => void; openTabById?: (id: string) => unknown } })
      .setting;
    if (typeof setting?.open !== "function" || typeof setting.openTabById !== "function") return undefined;
    return () => {
      setting.open?.();
      setting.openTabById?.(this.manifest.id);
    };
  }

  /** Click-to-rename a Link Library's outer title (empty removes it). */
  private makeLibTitleEditable(
    titleEl: HTMLElement,
    container: ContainerConfig,
    ctx: MarkdownPostProcessorContext,
    el: HTMLElement,
    source: string
  ): void {
    titleEl.addClass("vll-lib-title--editable");
    titleEl.setAttr("aria-label", "Click to rename library");
    titleEl.onclick = () => {
      // Made inside the title (so in its window's document, pop-outs included), then put in its place.
      const input = titleEl.createEl("input", { type: "text", cls: "vll-title-input", value: container.title ?? "" });
      titleEl.replaceWith(input);
      input.focus();
      input.select();
      let done = false;
      const commit = (save: boolean) => {
        if (done) return;
        done = true;
        const next = input.value.trim();
        input.replaceWith(titleEl);
        if (save && next !== (container.title ?? "")) {
          const nextContainer = { ...container };
          if (next) nextContainer.title = next;
          else delete nextContainer.title;
          void this.writeFence(ctx, el, nextContainer, source);
        }
      };
      input.addEventListener("blur", () => commit(true));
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
   * Build the full RenderDeps for one box, given how to read it (`box`) and write
   * it back into its fence (`commit`). Shared by standalone boxes and library
   * boxes — only `commit` and the state `key` differ.
   */
  private boxDeps(params: {
    ctx: MarkdownPostProcessorContext;
    el: HTMLElement;
    box: LibraryConfig;
    key: () => string;
    commit: (next: LibraryConfig) => Promise<boolean>;
    /** Confirm + remove this box (from its library, or — standalone — its block from the note). */
    onRemoveBox: () => void;
    /** Collapsed state to use when the user hasn't touched this box yet. */
    defaultCollapsed?: boolean;
    /** Cross-box drag context (container boxes only). */
    crossBox?: CrossBoxContext;
    /** Accordion scope for link rows — shared by every box of one fence. */
    rowGroup: Set<OpenRow>;
  }): RenderDeps {
    const { box, key, commit, onRemoveBox, defaultCollapsed, crossBox, rowGroup } = params;
    // Auto collapse reads the block's open chain: the block key is the box key minus its index.
    const blockKey = () => key().replace(/:\d+$/, "");
    const boxIndex = crossBox?.boxIndex ?? 0;
    const popularTags = () => this.getPopularTags();
    const addTo = (links: LinkItem[], subgroup?: string) => {
      const state = this.searches.get(blockKey()); // now: after the write this element is off the page
      void this.addLinks({
        notePath: params.ctx.sourcePath,
        box,
        subgroup,
        links,
        commit,
        hidden: (added) => hiddenBySearch(state, box, added, subgroup, (url) => this.data.ogCache[url]?.title)
      });
    };
    return {
      rowGroup,
      getCache: (url) => this.cachedOG(url),
      setCache: (url, d) => {
        const prev = this.data.ogCache[url];
        // A failed refetch never clobbers good data — keep it, just bump the clock.
        this.data.ogCache[url] =
          prev?.status === "ok" && d.status !== "ok" ? { ...prev, fetchedAt: d.fetchedAt } : d;
        this.scheduleSave();
      },
      tagHue: (tag) => this.getTagHue(tag),
      tagTone: (tag) => this.getTagTone(tag),
      onBulkAdd: (subgroup) =>
        new BulkAddModal(
          this.app,
          (added) => addTo(added, subgroup),
          addTargetName(box, subgroup)
        ).open(),
      onPasteLinks: addTo,
      onRename: (title) => {
        const next = { ...box };
        if (title) next.title = title;
        else delete next.title;
        void commit(next);
      },
      onRenameLink: (index, label) =>
        void commit({
          ...box,
          links: box.links.map((l, i) => {
            if (i !== index) return l;
            const { label: _old, ...rest } = l;
            return label ? { ...rest, label } : rest;
          })
        }),
      onToggleStatus: (index) => {
        const links = cycleLinkStatus(box.links, index, this.statusList());
        if (links !== box.links) void commit({ ...box, links }); // same array = unknown status, nothing to write
      },
      onEdit: (index, beforeStatusWrite) =>
        new LinkModal(
          this.app,
          box.links[index],
          (link) => {
            if ((link.status ?? null) !== (box.links[index].status ?? null)) beforeStatusWrite?.();
            void commit({ ...box, links: box.links.map((l, i) => (i === index ? link : l)) });
          },
          box.subgroups ?? [],
          (url) => this.findDuplicate(params.ctx.sourcePath, box, url),
          // The Status row (spec "Edit Link"): only with Learning status on
          this.data.showLearningStatus ? this.statusList() : undefined
        ).open(),
      onMoveLinks: (indices, targetSubgroup, beforeIndex) =>
        this.moveChain(blockKey(), { kind: "moveLinks", toBox: boxIndex, toMiniGroup: targetSubgroup ?? null }, () =>
          commit({ ...box, links: moveLinks(box.links, indices, targetSubgroup, beforeIndex) })
        ),
      onReorderSubgroups: (order) => commit(this.reorderedSubgroups(box, order)),
      // Under Auto collapse a box is folded unless the block's open chain names it (so a write's
      // re-render keeps the hovered box open); otherwise its saved state, else the default.
      getCollapsed: () =>
        this.data.autoCollapse
          ? this.autoOpen.get(blockKey())?.box !== boxIndex
          : this.collapsedState.get(key()) ?? defaultCollapsed ?? false,
      autoCollapse: () => this.data.autoCollapse,
      autoOpenMiniGroup: () => {
        const chain = this.autoOpen.get(blockKey());
        return chain && chain.box === boxIndex ? chain.miniGroup : null;
      },
      // Store the explicit choice (not delete-on-false): when boxes default to
      // collapsed, an "expanded" choice must be recorded, else absence reads back
      // as the default (collapsed) and the box would re-collapse on re-render.
      setCollapsed: (on) => this.collapsedState.set(key(), on),
      motionKey: () => key(),
      isSectionOpen: (statusKey) => this.sectionOpen.get(`${key()}:${statusKey}`) ?? true,
      setSectionOpen: (statusKey, open) => this.sectionOpen.set(`${key()}:${statusKey}`, open),
      canLiveWebview: () => Platform.isDesktopApp && this.data.enableWebview,
      showStatus: () => this.data.showLearningStatus,
      statuses: () => this.statusList(),
      onSetGroupBy: (on) => void commit(withGroupBy(box, on)),
      // The link's one tag (spec "The link tag"): the picker's pick, written at once.
      onSetLinkTag: (index, tag) => {
        const links = withLinkTag(box.links, index, tag);
        if (links !== box.links) void commit({ ...box, links });
      },
      knownTags: popularTags,
      knownTagsNow: () => this.tagCache?.list ?? this.lastTagList,
      // A popover's own key scope, as Obsidian's menus have: the current scope's focus trap would blur
      // the picker's field the moment it takes focus (Keymap.onFocusIn); Esc closes the popover.
      trapKeys: (onEscape) => {
        const scope = new Scope(this.app.scope);
        scope.register([], "Escape", () => {
          onEscape();
          return false;
        });
        this.app.keymap.pushScope(scope);
        return () => this.app.keymap.popScope(scope);
      },
      onCreateSubgroup: (name) => {
        const trimmed = name.trim();
        if (!trimmed) return Promise.resolve(false);
        if ((box.subgroups ?? []).includes(trimmed)) {
          new Notice(`Link Library: Mini-Group "${trimmed}" already exists`);
          return Promise.resolve(false);
        }
        return commit({ ...box, subgroups: [...(box.subgroups ?? []), trimmed] });
      },
      onRenameSubgroup: (oldName, newName) => {
        const trimmed = newName.trim();
        if (!trimmed || trimmed === oldName) return Promise.resolve(false);
        const existing = box.subgroups ?? [];
        const merging = existing.includes(trimmed);
        const nextSubgroups = merging
          ? existing.filter((n) => n !== oldName)
          : existing.map((n) => (n === oldName ? trimmed : n));
        const nextLinks = box.links.map((l) => (l.subgroup === oldName ? { ...l, subgroup: trimmed } : l));
        // Mini-Group tags follow the rename (a merge unions them).
        const renamed = renameSubgroupTags({ ...box, subgroups: nextSubgroups, links: nextLinks }, oldName, trimmed);
        const change: ChainChange = { kind: "renameMiniGroup", box: boxIndex, from: oldName, to: trimmed };
        return this.moveChain(blockKey(), change, () => commit(renamed)).then((ok) => {
          if (ok && merging) new Notice(`Link Library: merged into existing Mini-Group "${trimmed}"`);
          return ok;
        });
      },
      onRequestDeleteSubgroup: (name, linkCount) =>
        new ConfirmModal(
          this.app,
          `Delete "${name}"?`,
          `Its ${linkCount} link${linkCount === 1 ? "" : "s"} will move to Ungrouped.`,
          () => {
            const nextSubgroups = (box.subgroups ?? []).filter((n) => n !== name);
            const nextLinks = box.links.map((l) => (l.subgroup === name ? { ...l, subgroup: undefined } : l));
            void commit(setGroupTags({ ...box, subgroups: nextSubgroups, links: nextLinks }, name, []));
          }
        ).open(),
      getGroupTags: (subgroup) => getGroupTags(box, subgroup),
      onEditGroupTags: (subgroup) => {
        // Where the box is, taken now: Save writes to it as the note holds it then (Manage tags,
        // opened on top, may rename or merge tags and rewrite this note meanwhile).
        const info = params.ctx.getSectionInfo(params.el);
        const at = {
          ordinal: info ? fenceOrdinalAt(info.text, info.lineStart) : -1,
          boxIndex: crossBox ? crossBox.boxIndex : null,
          title: box.title
        };
        new GroupTagsModal(this.app, {
          groupName: subgroup ?? box.title ?? "Link Library",
          isMiniGroup: subgroup !== undefined,
          initial: getGroupTags(box, subgroup),
          allTags: popularTags,
          tagHue: (tag) => this.getTagHue(tag),
          tagTone: (tag) => this.getTagTone(tag),
          onSave: (tags) => void this.saveGroupTags(params.ctx, params.el, at, subgroup, tags),
          onManageTags: (onDone) => this.openTagManager(onDone)
        }).open();
      },
      onRequestBulkDelete: (indices) => {
        // One link (row trash button, or a single selection) is named; several are counted.
        const one = indices.length === 1 ? box.links[indices[0]] : undefined;
        new ConfirmModal(
          this.app,
          one ? `Delete "${one.label || hostOf(one.url)}"?` : `Delete ${indices.length} links?`,
          one ? "It will be removed from this box." : "They will be removed from this box.",
          () => {
            const drop = new Set(indices);
            void commit({ ...box, links: box.links.filter((_, i) => !drop.has(i)) });
          }
        ).open();
      },
      onRemoveBox,
      crossBox
    };
  }

  /** Pure reorder of a box's Mini-Group display order (never drops a group). */
  private reorderedSubgroups(box: LibraryConfig, order: string[]): LibraryConfig {
    const known = box.subgroups ?? [];
    const knownSet = new Set(known);
    const seen = new Set<string>();
    const next = order.filter((n) => knownSet.has(n) && !seen.has(n) && (seen.add(n), true));
    for (const n of known) if (!seen.has(n)) next.push(n);
    return { ...box, subgroups: next };
  }

  onunload(): void {
    disposeHoverCard();
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
      void this.saveData(this.data); // flush the pending debounced save; Obsidian doesn't await onunload
    }
  }

  /**
   * Resolve a tag's colour from the vault-wide registry. First use of a word picks
   * its hashed hue (or the next free hue if that one is already taken by another
   * tag) and persists it — so the same tag reads the same colour in every block.
   */
  getTagHue(tag: string): number {
    const existing: unknown = this.data.tagColors[tag];
    if (typeof existing === "number") return existing; // typeof, so a tag named "constructor" can't read Object.prototype
    const used = new Set(Object.values(this.data.tagColors));
    let hue = tagHashHue(tag);
    if (used.size < TAG_HUES.length && used.has(hue)) {
      let i = TAG_HUES.indexOf(hue);
      while (used.has(TAG_HUES[i % TAG_HUES.length])) i++;
      hue = TAG_HUES[i % TAG_HUES.length];
    }
    this.data.tagColors[tag] = hue;
    this.scheduleSave();
    return hue;
  }

  /** The Learning status list every box reads (today's four unless `data.json` holds another). */
  statusList(): StatusDef[] {
    return readStatusList(this.data.statuses);
  }

  /** The status new links get. */
  defaultStatusId(): string {
    return readDefaultStatus(this.statusList(), this.data.defaultStatus);
  }

  /** Open Manage status; `onDone` (optional) runs when it closes (Settings redraws its line). */
  openStatusManager(onDone?: () => void): void {
    new StatusConfigModal(this.app, this.statusAdmin(), onDone).open();
  }

  /** Callback bundle for StatusConfigModal — keeps statusDialog.ts free of the plugin class. */
  statusAdmin(): StatusAdmin {
    return {
      palette: TAG_HUES.map((hue, i) => ({ hue, name: TAG_HUE_NAMES[i] })),
      list: () => this.statusList(),
      defaultId: () => this.defaultStatusId(),
      use: () => this.statusUse(),
      save: (list, defaultId) => this.saveStatusList(list, defaultId),
      remove: (id, toId) => this.removeStatus(id, toId)
    };
  }

  /** Keep the status list and the default in data.json and repaint every open block right away. */
  private saveStatusList(list: StatusDef[], defaultId: string): void {
    this.data.statuses = list.map((s) => ({ ...s }));
    this.data.defaultStatus = defaultId;
    this.scheduleSave();
    this.refreshInstances();
  }

  /**
   * One vault scan for Manage status: per listed status its links and notes (keyless links count as In
   * progress while it is listed), and every status value found in the notes.
   * ponytail: O(N) cachedRead scan per dialog open, like the tag scan.
   */
  private async statusUse(): Promise<{ byId: Record<string, StatusUse>; values: Set<string> }> {
    const list = this.statusList();
    const byId = new Map<string, StatusUse>(list.map((s) => [s.id, { links: 0, notes: 0, where: [] }]));
    const values = new Set<string>();
    for (const file of this.app.vault.getMarkdownFiles()) {
      let text: string;
      try {
        text = await this.app.vault.cachedRead(file);
      } catch {
        continue;
      }
      if (!text.includes("```" + FENCE)) continue;
      const u = noteStatusUse(text);
      const inNote = new Map<string, number>();
      const add = (id: string, n: number) => {
        const s = byId.get(id);
        if (!s || !n) return;
        s.links += n;
        inNote.set(id, (inNote.get(id) ?? 0) + n);
      };
      for (const [v, n] of Object.entries(u.byValue)) {
        values.add(v);
        add(v, n);
      }
      add("in-progress", u.keyless);
      for (const [id, n] of inNote) {
        const s = byId.get(id)!;
        s.notes++;
        s.where.push({ note: file.path, links: n });
      }
    }
    return { byId: Object.fromEntries(byId), values };
  }

  /**
   * Delete status `id`: every note that holds it gets `toId` instead (one vault.process per note), then
   * the status leaves the list — unless a note could not be rewritten (a block it cannot read may hold
   * the status): those notes are named and the status stays, so no link is left on a deleted status unseen.
   */
  private async removeStatus(id: string, toId: string | null): Promise<{ moved: number; notes: number; blocked: string[] }> {
    let moved = 0;
    let notes = 0;
    const blocked: string[] = [];
    const targets: TFile[] = [];
    // First pass, nothing written: all or nothing (Willy 2026-12-13). A block this scan can't read may
    // hold the status (its id in it, or any for in-progress): never guessed — the note is named and no
    // note is changed. So is a note that holds it when no status was picked for its links (the dialog
    // counted none; a note changed since).
    for (const file of this.app.vault.getMarkdownFiles()) {
      let text: string;
      try {
        text = await this.app.vault.cachedRead(file);
      } catch {
        continue;
      }
      if (!text.includes("```" + FENCE)) continue;
      const u = noteStatusUse(text);
      const has = Object.prototype.hasOwnProperty.call(u.byValue, id) || (id === "in-progress" && u.keyless > 0);
      const blindHit = id === "in-progress" ? u.blind.length > 0 : u.blind.some((b) => b.includes(JSON.stringify(id)));
      if (blindHit || (has && toId === null)) blocked.push(file.path);
      else if (has) targets.push(file);
    }
    if (blocked.length) {
      this.refreshInstances();
      return { moved: 0, notes: 0, blocked };
    }
    // Then the writes, each re-checked on the note as it is at that moment (vault.process).
    for (const file of toId === null ? [] : targets) {
      const to = toId as string;
      let refused = false;
      // An open editor of this note stays on the same content (scrollAnchor.ts; real Obsidian: a rewrite
      // dropped the library off the screen). No block element here, so no pixel holders to stand down.
      anchorScroll(this.editorsShowing(file.path), () => {});
      try {
        await this.app.vault.process(file, (data) => {
          const r = deleteStatusInNote(data, id, to);
          if ("blind" in r) {
            refused = true;
            return data;
          }
          if (r.moved) {
            moved += r.moved;
            notes++;
          }
          return r.text;
        });
      } catch {
        // The note went away or was renamed meanwhile (a sync, another window): it is named and the
        // status stays; the run goes on with the other notes (final review M5).
        refused = true;
      }
      if (refused) blocked.push(file.path);
    }
    if (!blocked.length) {
      const list = this.statusList().filter((s) => s.id !== id);
      this.saveStatusList(list, readDefaultStatus(list, this.data.defaultStatus));
    } else this.refreshInstances();
    return { moved, notes, blocked };
  }

  /** A tag's tone: Soft / Strong from `tagTones`, else Normal (never reads Object.prototype). */
  getTagTone(tag: string): TagTone {
    return toneOf(this.data.tagTones, tag);
  }

  /** Set a tag's tone (Normal removes the entry) and repaint every open block right away. */
  setTagTone(tag: string, tone: TagTone): void {
    if (tone === "normal") delete this.data.tagTones[tag];
    else this.data.tagTones[tag] = tone;
    this.scheduleSave();
    this.refreshInstances();
  }

  /** Global default skin (read by the settings tab). */
  get skin(): LinkLibrarySkin {
    return this.data.defaultSkin;
  }

  /** Persist a new global default skin and re-skin on-screen blocks immediately. */
  async setSkin(skin: LinkLibrarySkin): Promise<void> {
    this.data.defaultSkin = skin;
    await this.saveData(this.data);
    for (const inst of this.instances) {
      if (inst.fenceSkin === null) applySkin(inst.el, skin); // per-fence skins keep their override
    }
  }

  /** Whether live <webview> previews are enabled (read by the settings tab). */
  get webviewEnabled(): boolean {
    return this.data.enableWebview;
  }

  /** Persist the live-preview toggle and apply it to every open block immediately. */
  async setWebviewEnabled(on: boolean): Promise<void> {
    this.data.enableWebview = on;
    await this.saveData(this.data);
    this.refreshInstances();
  }

  /** Whether new Link Library boxes open collapsed (read by the settings tab). */
  get collapseBoxesDefault(): boolean {
    return this.data.collapseBoxesByDefault;
  }

  /** Persist the collapse-by-default preference (takes effect on the next note open). */
  async setCollapseBoxesDefault(on: boolean): Promise<void> {
    this.data.collapseBoxesByDefault = on;
    await this.saveData(this.data);
  }

  /** Whether Auto collapse is on (read by the settings tab). */
  get autoCollapseOn(): boolean {
    return this.data.autoCollapse;
  }

  /** Persist Auto collapse and switch every block on screen at once. */
  async setAutoCollapse(on: boolean): Promise<void> {
    this.data.autoCollapse = on; // first: the renderer reads it while each block switches
    await this.saveData(this.data);
    for (const inst of this.instances) inst.setAuto?.(on);
  }

  /** Whether learning status is shown (read by the settings tab). */
  get learningStatusShown(): boolean {
    return this.data.showLearningStatus;
  }

  /** Persist the learning-status switch and apply it to every open block immediately. */
  async setLearningStatusShown(on: boolean): Promise<void> {
    this.data.showLearningStatus = on;
    await this.saveData(this.data);
    this.refreshInstances();
  }

  /** Repaint every on-screen block in place (tag colours, webview toggle, learning status). */
  private refreshInstances(): void {
    for (const inst of this.instances) inst.refresh();
  }

  /**
   * After box `removed` is deleted from a library fence, shift every higher box's
   * collapsed state down one index (new index k = old index k+1) and drop the
   * now-vacated top slot. Keeps positional state keys aligned with the boxes.
   * `count` is the box count BEFORE removal.
   */
  private shiftBoxStateDown(prefix: string, removed: number, count: number): void {
    const map = this.collapsedState;
    for (let k = removed; k < count - 1; k++) {
      const v = map.get(`${prefix}:${k + 1}`);
      if (v === undefined) map.delete(`${prefix}:${k}`);
      else map.set(`${prefix}:${k}`, v);
    }
    map.delete(`${prefix}:${count - 1}`);
    remapBoxKeys(this.sectionOpen, prefix, (old) => (old < removed ? old : old === removed ? -1 : old - 1));
  }

  /**
   * After the boxes of a library were reordered (`order[k]` = the old index of the box now at k),
   * move every box's saved collapsed state with it — reorderBoxes does the permutation.
   */
  private reorderBoxState(prefix: string, order: number[]): void {
    const map = this.collapsedState;
    const moved = reorderBoxes(
      order.map((_, j) => map.get(`${prefix}:${j}`)),
      order
    );
    moved?.forEach((v, k) => {
      if (v === undefined) map.delete(`${prefix}:${k}`);
      else map.set(`${prefix}:${k}`, v);
    });
    if (moved) remapBoxKeys(this.sectionOpen, prefix, (old) => order.indexOf(old));
  }

  /**
   * Under Auto collapse, a write that moves what the pointer is on moves the block's open chain
   * with it first (the write's re-render reads it), and puts it back if the write is rejected.
   */
  private moveChain(block: string, change: ChainChange, write: () => Promise<boolean>): Promise<boolean> {
    if (!this.data.autoCollapse) return write();
    const set = (c: AutoChain | undefined) => (c ? this.autoOpen.set(block, c) : this.autoOpen.delete(block));
    const before = this.autoOpen.get(block);
    set(chainAfter(before, change));
    return write().then((ok) => {
      if (!ok) set(before);
      return ok;
    });
  }

  /** Drop the oldest OG entries past the cap — keeps data.json bounded. */
  private pruneOgCache(): void {
    const entries = Object.entries(this.data.ogCache);
    if (entries.length <= OG_CACHE_MAX) return;
    entries.sort((a, b) => b[1].fetchedAt - a[1].fetchedAt);
    this.data.ogCache = Object.fromEntries(entries.slice(0, OG_CACHE_MAX));
    this.scheduleSave();
  }

  /**
   * Tags the user actually uses, ranked by how many links carry them, gathered
   * from every ```link-library block in the vault. Cached for the session and
   * invalidated after a write.
   *
   * ponytail: O(N) cachedRead scan, fine for a personal vault. If it ever drags,
   * maintain an incremental tally in saveData instead of rescanning.
   */
  async getPopularTags(): Promise<string[]> {
    return (await this.ensureTagStats()).list;
  }

  /**
   * Usage-ranked tag list, counts and places, from one vault scan (session-cached). A count is the
   * boxes, Mini-Groups and links that carry the tag (a link carries one); the places feed Manage tags'
   * "Used in". tagPlaces walks a library's boxes like standalone boxes and skips a malformed block.
   */
  private async ensureTagStats(): Promise<{ list: string[]; counts: Map<string, number>; places: Map<string, TagPlace[]> }> {
    if (this.tagCache) return this.tagCache;
    const places = new Map<string, TagPlace[]>();
    for (const file of this.app.vault.getMarkdownFiles()) {
      let text: string;
      try {
        text = await this.app.vault.cachedRead(file);
      } catch {
        continue;
      }
      if (!text.includes("```" + FENCE)) continue;
      for (const p of tagPlaces(file.path, text)) {
        const key = p.tag.trim();
        if (!key) continue;
        const at = places.get(key);
        if (at) at.push(p);
        else places.set(key, [p]);
      }
    }
    const counts = new Map([...places].map(([t, at]) => [t, at.length] as const));
    const list = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([t]) => t);
    this.tagCache = { list, counts, places };
    this.lastTagList = list;
    return this.tagCache;
  }

  /**
   * Every saved link in the vault, keyed by `sameLinkKey`, from one scan of the notes that hold a
   * fence. Rebuilt after any vault change (see onload); a scan that a change overtook is not kept.
   *
   * ponytail: O(N) cachedRead scan, like the tag scan. If it ever drags, update the index per
   * changed file instead of dropping it.
   */
  private async ensureLinkIndex(): Promise<Map<string, SavedPlace[]>> {
    if (this.linkIndex) return this.linkIndex;
    const changesAtStart = this.vaultChanges;
    const index = new Map<string, SavedPlace[]>();
    for (const file of this.app.vault.getMarkdownFiles()) {
      let text: string;
      try {
        text = await this.app.vault.cachedRead(file);
      } catch {
        continue;
      }
      if (!text.includes("```" + FENCE)) continue;
      for (const place of linkPlaces(file.path, text)) {
        const key = sameLinkKey(place.url);
        const at = index.get(key);
        if (at) at.push(place);
        else index.set(key, [place]);
      }
    }
    if (changesAtStart === this.vaultChanges) this.linkIndex = index;
    return index;
  }

  /** Where `url` is already saved, for the single-link dialog: in `box` itself, else the first
   * place in the vault (written from `notePath`), else null. */
  private async findDuplicate(notePath: string, box: LibraryConfig, url: string): Promise<DuplicateHit | null> {
    const key = sameLinkKey(url);
    const mine = box.links.find((l) => sameLinkKey(l.url) === key);
    if (mine) {
      return { here: true, place: mine.subgroup && box.subgroups?.includes(mine.subgroup) ? `Mini-Group: ${mine.subgroup}` : "" };
    }
    const first = (await this.ensureLinkIndex()).get(key)?.[0];
    return first ? { here: false, place: placeLabel(first, notePath) } : null;
  }

  /**
   * Add `links` to `box` (into `subgroup`) after the vault-wide duplicate check (spec 2026-12-06):
   * one already in this box is never added; one saved in another box or note only when ticked in
   * the popup. One write, in the order given; the Notice says how many went where.
   */
  private async addLinks(p: {
    notePath: string;
    box: LibraryConfig;
    subgroup?: string;
    links: LinkItem[];
    commit: (next: LibraryConfig) => Promise<boolean>;
    /** How many of the links just added the library's search keeps off the screen. */
    hidden: (added: LinkItem[]) => number;
  }): Promise<void> {
    const { notePath, box, subgroup, links, commit } = p;
    const index = await this.ensureLinkIndex();
    const { fresh, here, elsewhere } = splitDuplicates(links, box.links, (key) => index.get(key) ?? []);
    const write = async (chosen: Set<LinkItem>) => {
      // A new link takes the default status, written in (nothing for In progress, today's rule).
      const status = this.defaultStatusId();
      const add = links.filter((l) => chosen.has(l)).map((l) => withNewLinkStatus(l, status));
      if (!add.length) return;
      const ok = await commit({ ...box, links: [...box.links, ...(subgroup ? add.map((l) => ({ ...l, subgroup })) : add)] });
      if (!ok) return;
      const out = p.hidden(add);
      const why = out ? ` (${out === add.length ? "" : `${out} `}hidden by the search: clear it to see ${out === 1 ? "it" : "them"})` : "";
      new Notice(addedNotice(add.length, box.title, subgroup) + why);
    };
    if (!here.length && !elsewhere.length) return write(new Set(fresh));

    const listed = (sg?: string) => (sg && box.subgroups?.includes(sg) ? sg : undefined);
    // The saved copy's label first (it is what the user sees in that box), then the pasted one.
    const name = (l: LinkItem, saved?: string) => saved ?? l.label ?? l.url.replace(/^https?:\/\//, "");
    // The icon is looked up by the saved copy's URL: that is the one the plugin has read.
    const icon = (url: string) => this.cachedOG(url)?.favicon;
    const rows: Array<PasteRow & { link: LinkItem }> = [
      ...fresh.map((link) => ({ link, kind: "new" as const, name: name(link), url: link.url, favicon: icon(link.url) })),
      ...elsewhere.map(({ link, places }) => ({
        link,
        kind: "else" as const,
        name: name(link, places[0].label),
        url: link.url,
        favicon: icon(places[0].url),
        where: { ...shortPlace(places[0], notePath), full: placeLabel(places[0], notePath) }
      })),
      ...here.map(({ link, saved }) => ({
        link,
        kind: "here" as const,
        name: name(link, saved.label),
        url: link.url,
        favicon: icon(saved.url),
        inGroup: listed(saved.subgroup)
      }))
    ];
    new DuplicateModal(this.app, {
      target: addTargetName(box, subgroup),
      // What the header counts: the Mini-Group's own links when the paste goes into one.
      count: subgroup ? box.links.filter((l) => l.subgroup === subgroup).length : box.links.length,
      rows,
      onDone: (chosen) => void write(new Set(chosen.map((i) => rows[i].link)))
    }).open();
  }

  /** The cached preview of `url`. Expired entries read as a miss so the row refetches (stale-preview
   * fix); the media gate runs here too, for entries a build without it saved in data.json. */
  private cachedOG(url: string): OGData | undefined {
    const hit = this.data.ogCache[url];
    return hit && Date.now() - hit.fetchedAt < OG_TTL_MS ? webMediaOnly(hit) : undefined;
  }

  /** Open Manage tags; `onDone` (optional) gets the renames / merges saved there (Edit Tags follows them). */
  openTagManager(onDone?: (renames: Array<[string, string]>) => void): void {
    new TagConfigModal(this.app, this.tagAdmin(), onDone).open();
  }

  /** Callback bundle for TagConfigModal — keeps tagDialogs.ts decoupled from this class. */
  private tagAdmin(): TagAdmin {
    return {
      palette: TAG_HUES.map((hue, i) => ({ hue, name: TAG_HUE_NAMES[i] })),
      stats: async () => {
        const { list, counts, places } = await this.ensureTagStats();
        return list.map((tag) => ({
          tag,
          count: counts.get(tag) ?? 0,
          hue: this.getTagHue(tag),
          tone: this.getTagTone(tag),
          places: places.get(tag) ?? []
        }));
      },
      setHue: (tag, hue) => this.setTagHue(tag, hue),
      setTone: (tag, tone) => this.setTagTone(tag, tone),
      rename: (oldName, newName) => this.renameTagEverywhere(oldName, newName)
    };
  }

  /** Recolour `tag` and repaint every open block right away. */
  setTagHue(tag: string, hue: number): void {
    this.data.tagColors[tag] = hue;
    this.scheduleSave();
    this.refreshInstances();
  }

  /**
   * Rename a tag across EVERY link box in the vault (merging into `newName` if it
   * already exists), move its colour over, then repaint open blocks. Each file is
   * rewritten atomically via vault.process; only fences that actually change are
   * touched, and unparseable fences are left alone.
   */
  private async renameTagEverywhere(
    oldName: string,
    newName: string
  ): Promise<{ files: number; links: number; merged: boolean }> {
    const merged = (await this.ensureTagStats()).counts.has(newName);
    let files = 0;
    let links = 0;
    for (const file of this.app.vault.getMarkdownFiles()) {
      let text: string;
      try {
        text = await this.app.vault.cachedRead(file);
      } catch {
        continue;
      }
      if (!text.includes("```" + FENCE)) continue;
      const hasTag = extractLibraryBlocks(text).some((json) => {
        try {
          return boxesOf(parseFence(json)).some((b) => allTagsInBox(b).includes(oldName)); // links' tags too
        } catch {
          return false;
        }
      });
      if (!hasTag) continue;
      // An open editor of this note stays on the same content (scrollAnchor.ts; real Obsidian, Live Preview:
      // a rename with the library above the screen left the screen past it). No pixel holders here.
      anchorScroll(this.editorsShowing(file.path), () => {});
      await this.app.vault.process(file, (data) => {
        const re = fenceRe();
        let m: RegExpExecArray | null;
        let out = "";
        let last = 0;
        let changed = false;
        // Rename the tag on one box and its Mini-Groups; flips `changed`/`links` as a side effect
        // (`links` is the "items updated" count in the Notice: one per box / Mini-Group changed).
        const renameInBox = (b: LibraryConfig): LibraryConfig => {
          const g = renameTagInGroups(b, oldName, newName);
          if (g.count) {
            changed = true;
            links += g.count;
          }
          return g.box;
        };
        while ((m = re.exec(data)) !== null) {
          let fence: FenceData;
          try {
            fence = parseFence(m[1] || "{}");
          } catch {
            continue;
          }
          const linksBefore = links;
          const nextFence =
            fence.kind === "library"
              ? { ...fence.library, boxes: fence.library.boxes.map(renameInBox) }
              : renameInBox(fence.box);
          if (links === linksBefore) continue; // this fence had no match
          changed = true;
          const json = serializeFence(nextFence);
          out += data.slice(last, m.index) + "```" + FENCE + "\n" + json + "\n```";
          last = m.index + m[0].length;
        }
        if (!changed) return data;
        files++;
        return out + data.slice(last);
      });
    }
    const colors = this.data.tagColors;
    if (colors[oldName] !== undefined) {
      // Merging into an existing tag keeps the target's colour; a fresh name inherits it.
      if (colors[newName] === undefined) colors[newName] = colors[oldName];
      delete colors[oldName];
      this.scheduleSave();
    }
    // The tone goes the same way: a fresh name inherits it, a merge keeps the target's.
    const tones = this.data.tagTones;
    if (Object.prototype.hasOwnProperty.call(tones, oldName)) {
      if (!merged) tones[newName] = tones[oldName];
      delete tones[oldName];
      this.scheduleSave();
    }
    this.tagCache = null;
    this.refreshInstances();
    return { files, links, merged };
  }

  /** Debounced save — many rows can fill the OG cache in one render burst. */
  private scheduleSave(): void {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.saveData(this.data);
    }, 500);
  }
}

/**
 * Settings tab. Under every setting a live preview of what it changes (spec Part 4,
 * settingsPreview.ts): any change redraws all of them (each follows the Theme), and they are
 * disposed when the tab closes (the Auto collapse preview listens on the document).
 */
class LinkLibrarySettingTab extends PluginSettingTab {
  private previews: Array<{ update: () => void; dispose: () => void }> = [];

  constructor(app: App, private plugin: VaultLinkLibraryPlugin) {
    super(app, plugin);
  }

  private disposePreviews(): void {
    for (const p of this.previews) p.dispose();
    this.previews = [];
  }

  hide(): void {
    this.disposePreviews();
    super.hide();
  }

  display(): void {
    const { containerEl } = this;
    this.disposePreviews();
    containerEl.empty();
    // The setters change the plugin's data before they save, so a redraw right after one reads the new value.
    const now = (): PreviewSettings => ({
      skin: this.plugin.skin,
      showStatus: this.plugin.learningStatusShown,
      liveWebview: this.plugin.webviewEnabled,
      collapseBoxesByDefault: this.plugin.collapseBoxesDefault
    });
    const preview = (setting: Setting, kind: PreviewKind) => {
      setting.settingEl.addClass("vll-setting-with-preview");
      this.previews.push(renderSettingPreview(setting.settingEl, kind, now));
    };
    const refresh = () => this.previews.forEach((p) => p.update());

    const theme = new Setting(containerEl)
      .setName("Theme")
      .setDesc('The look of every link library, in light and dark mode. A block\'s own "skin" key overrides it.')
      .addDropdown((dd) => {
        for (const sk of SKINS) dd.addOption(sk.value, sk.label);
        dd.setValue(this.plugin.skin);
        dd.onChange((v) => {
          void this.plugin.setSkin(v as LinkLibrarySkin);
          refresh();
        });
      });
    preview(theme, "theme");

    // Spec "Manage status → Settings": the description, then a line with how many statuses there are and
    // the default; the toggle, then Manage status (which works with the toggle off too).
    const list = this.plugin.statusList();
    const def = list.find((s) => s.id === this.plugin.defaultStatusId());
    const status = new Setting(containerEl)
      .setName("Learning status")
      .setDesc(
        createFragment((f) => {
          f.appendText(
            "Show a status on every link and how many links have each on the box and Mini-Group headers. " +
              "Turning this off only hides it: statuses already saved in your notes are kept and come back when you turn it on again."
          );
          f.createEl("br");
          f.appendText(`${list.length} ${list.length === 1 ? "status" : "statuses"} · new links get "${def?.name ?? ""}"`);
        })
      )
      .addToggle((t) =>
        t.setValue(this.plugin.learningStatusShown).onChange((v) => {
          void this.plugin.setLearningStatusShown(v);
          refresh();
        })
      )
      .addButton((b) => b.setButtonText("Manage status").onClick(() => this.plugin.openStatusManager(() => this.display())));
    preview(status, "status");

    const live = new Setting(containerEl)
      .setName("Live web previews")
      .setDesc(
        "Show a LIVE PREVIEW button under link cards that embeds the page in a sandboxed webview. " +
          "Desktop only; loads the full remote page. Off = OG cards only."
      )
      .addToggle((t) =>
        t.setValue(this.plugin.webviewEnabled).onChange((v) => {
          void this.plugin.setWebviewEnabled(v);
          refresh();
        })
      );
    preview(live, "live");

    // Greyed out while Auto collapse is on: then the pointer decides and this has no effect.
    const collapseDefault = new Setting(containerEl)
      .setName("Collapse boxes by default")
      .setDesc(
        "Boxes inside a Link Library open collapsed (headers only), so a library with many links " +
          "renders fast — especially in edit mode. Turn off to open boxes expanded. Reopen the note to apply."
      )
      .addToggle((t) =>
        t.setValue(this.plugin.collapseBoxesDefault).onChange((v) => {
          void this.plugin.setCollapseBoxesDefault(v);
          refresh();
        })
      );
    collapseDefault.setDisabled(this.plugin.autoCollapseOn);
    preview(collapseDefault, "collapse");

    const auto = new Setting(containerEl)
      .setName("Auto collapse")
      .setDesc(
        "A box or Mini-Group opens while the pointer rests on it and folds when the pointer leaves. " +
          "Expand all and Collapse all are off while this is on."
      )
      .addToggle((t) =>
        t.setValue(this.plugin.autoCollapseOn).onChange((v) => {
          collapseDefault.setDisabled(v);
          void this.plugin.setAutoCollapse(v);
        })
      );
    preview(auto, "auto");

    const tags = new Setting(containerEl)
      .setName("Tags")
      .setDesc("Rename or recolour tags used across your link boxes.")
      .addButton((b) => b.setButtonText("Manage tags").onClick(() => this.plugin.openTagManager()));
    preview(tags, "tags");
  }
}

/** Extract the inner JSON of every ```link-library fenced block in `text`. */
function extractLibraryBlocks(text: string): string[] {
  const out: string[] = [];
  const re = fenceRe();
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push(m[1]);
  return out;
}

/** Where an add goes, as the Add links dialog and the paste popup title it: `box` or `box › Mini-Group`. */
function addTargetName(box: LibraryConfig, subgroup?: string): string {
  const title = box.title ?? "Untitled box";
  return subgroup ? `${title} › ${subgroup}` : title;
}
