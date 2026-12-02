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
  editorLivePreviewField
} from "obsidian";
import { cursorGuard } from "./cursorGuard";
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
  BoxPickModal,
  TagConfigModal,
  GroupTagsModal,
  type TagAdmin
} from "./modal";
import { writeLibrary, removeLibrary } from "./persist";
import { keepScroll } from "./scrollKeep";
import { rememberBlock, forgetBlock, holdBlock } from "./renderKeep";
import {
  moveLinks,
  moveLinksAcross,
  reorderBoxes,
  parsePasteLinks,
  getGroupTags,
  setGroupTags,
  renameSubgroupTags,
  allGroupTags,
  renameTagInGroups,
  cycleLinkStatus,
  webMediaOnly
} from "./linkOps";
import { hostOf, type OGData } from "./ogFetch";
import { SKINS, applySkin, readFenceSkin, type LinkLibrarySkin } from "./skins";
import { wireAutoCollapse, chainAfter, type AutoChain, type ChainChange } from "./autoCollapse";
import { renderSettingPreview, type PreviewKind, type PreviewSettings } from "./settingsPreview";

const FENCE = "link-library";
/** Fresh global matcher for ```link-library fences (fresh instance = no lastIndex reuse). */
const fenceRe = () => /```link-library[ \t]*\r?\n([\s\S]*?)\r?\n```/g;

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
  /** Live <webview> previews are opt-in — OG cards stay the default experience. */
  enableWebview: boolean;
  /** Boxes inside a Link Library open collapsed (headers only) — fast with many
   * links, especially in edit mode. Users who prefer boxes open can turn this off. */
  collapseBoxesByDefault: boolean;
  /**
   * Learning status (the pill on every link + the dots on box / Mini-Group headers) is opt-in.
   * This is a DISPLAY switch only: off hides the pill and the dots and nothing else. A `status`
   * already saved in a note is never read differently, stripped or rewritten because of it, so
   * turning it back on shows every status exactly as it was.
   */
  showLearningStatus: boolean;
  /** Auto collapse (spec Part 3): the box or Mini-Group the pointer rests on opens, the rest
   * fold. Off by default. Nothing the pointer opens is saved. */
  autoCollapse: boolean;
}
const DEFAULT_DATA: PluginData = {
  ogCache: {},
  defaultSkin: "default",
  tagColors: {},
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
  private tagCache: { list: string[]; counts: Map<string, number> } | null = null;
  /**
   * Per-block collapsed (minimized) state, keyed `sourcePath:fenceLineStart:boxIndex`. Any
   * write makes Obsidian re-run the processor with a fresh closure — without this a box
   * would pop back to its default on every action.
   */
  private collapsedState = new Map<string, boolean>();
  /**
   * Auto collapse: what the pointer has open in each block, keyed `sourcePath:fenceLineStart`.
   * Session-only, never saved; a write's re-render reads it so the hovered box stays open.
   */
  private autoOpen = new Map<string, AutoChain>();
  /** Live blocks on screen, so a Theme-setting change can re-skin them in place. */
  private instances = new Set<SkinInstance>();

  async onload(): Promise<void> {
    const saved = (await this.loadData()) as Partial<PluginData> | null; // null on first run
    this.data = { ...DEFAULT_DATA, ...saved };
    // A saved skin this build doesn't have (removed in 1.0, or a hand-edit) has nothing to draw
    // with; "default" follows the Obsidian theme and is what the settings dropdown then shows.
    this.data.defaultSkin = readFenceSkin(this.data.defaultSkin) ?? "default";
    this.pruneOgCache();
    this.addSettingTab(new LinkLibrarySettingTab(this.app, this));
    // In Live Preview the cursor steps over a rendered block instead of opening its JSON source.
    this.registerEditorExtension(cursorGuard((state) => state.field(editorLivePreviewField, false) ?? false));

    // Palette command: prompt for a title, then drop a fresh fence at the cursor.
    // Obsidian prefixes the plugin name in the palette ("Link Library: …"),
    // so the name must not repeat it (community review guideline).
    this.addCommand({
      id: "insert-link-box",
      name: "Insert link box",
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
      name: "Insert library", // the palette shows "Link Library: Insert library"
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
          { heading: "Insert library", placeholder: "library name (optional)" }
        ).open();
      }
    });

    // Palette command: append a link to any link component in this note — no need
    // to scroll to it or enter edit mode. Scans the note for every Link Box (and
    // every box inside a Link Library); if there's more than one, a picker asks
    // which. Pairs with "Insert link box" / "Insert library".
    this.addCommand({
      id: "add-link-to-box",
      name: "Add link",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) void this.addLinkViaCommand(file);
        return true;
      }
    });

    // Palette command: tag manager is also reachable without opening the add-link form.
    this.addCommand({
      id: "manage-tags",
      name: "Manage tags",
      callback: () => this.openTagManager()
    });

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
    const restoreScroll = keepScroll(el); // re-render after the write resets scroll — put it back
    rememberBlock(ctx.sourcePath, el, nextSource, restoreScroll); // no collapse on re-render
    const res = await writeLibrary(this.app, ctx, el, nextFence, source);
    if (!res.ok) {
      forgetBlock(ctx.sourcePath);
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
    const { titleEl, body, syncMasterBtns } = renderLibraryFrame(el, container, {
      onExpandAll: () => handles.forEach((h) => h.setCollapsed(false)),
      onCollapseAll: () => handles.forEach((h) => h.setCollapsed(true)),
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

    const stopEditBtnWatch = hideEditBlockButton(el);
    ctx.addChild(
      new LibraryRenderChild(el, () => {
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
      const input = titleEl.doc.createElement("input");
      input.type = "text";
      input.className = "vll-title-input";
      input.value = container.title ?? "";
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
    return {
      rowGroup,
      getCache: (url) => {
        const hit = this.data.ogCache[url];
        // Expired entries read as a miss so the row refetches (stale-preview fix). The media gate
        // runs here too, for entries a build without it saved in data.json.
        return hit && Date.now() - hit.fetchedAt < OG_TTL_MS ? webMediaOnly(hit) : undefined;
      },
      setCache: (url, d) => {
        const prev = this.data.ogCache[url];
        // A failed refetch never clobbers good data — keep it, just bump the clock.
        this.data.ogCache[url] =
          prev?.status === "ok" && d.status !== "ok" ? { ...prev, fetchedAt: d.fetchedAt } : d;
        this.scheduleSave();
      },
      tagHue: (tag) => this.getTagHue(tag),
      onAdd: (subgroup) =>
        new LinkModal(
          this.app,
          null,
          (link) => void commit({ ...box, links: [...box.links, link] }),
          box.subgroups ?? [],
          subgroup,
          () => box.links.map((l) => l.url)
        ).open(),
      onBulkAdd: (subgroup) =>
        new BulkAddModal(
          this.app,
          (added) => {
            // Drop anything already in the box, and dupes within the paste itself.
            const seen = new Set(box.links.map((l) => l.url));
            const fresh = added.filter((l) => !seen.has(l.url) && (seen.add(l.url), true));
            const dropped = added.length - fresh.length;
            if (dropped) new Notice(`Link Library: skipped ${dropped} duplicate link${dropped === 1 ? "" : "s"}`);
            if (!fresh.length) return;
            void commit({
              ...box,
              links: [...box.links, ...(subgroup ? fresh.map((l) => ({ ...l, subgroup })) : fresh)]
            });
          },
          subgroup
        ).open(),
      onDirectPaste: async (text, subgroup) => {
        const { links, skipped } = parsePasteLinks(text);
        if (!links.length) {
          new Notice("Link Library: Only web links (URLs) are accepted");
          return { added: 0, skipped };
        }
        const seen = new Set(box.links.map((l) => l.url));
        const fresh = links.filter((l) => !seen.has(l.url) && (seen.add(l.url), true));
        const dupes = links.length - fresh.length;
        if (!fresh.length) {
          if (dupes) new Notice(`Link Library: skipped ${dupes} duplicate link${dupes === 1 ? "" : "s"}`);
          return { added: 0, skipped: skipped + dupes };
        }
        const targetName = subgroup ? `Mini-Group '${subgroup}'` : (box.title ? `'${box.title}'` : "box");
        const ok = await commit({
          ...box,
          links: [...box.links, ...(subgroup ? fresh.map((l) => ({ ...l, subgroup })) : fresh)]
        });
        if (ok) {
          new Notice(`Link Library: Added ${fresh.length} link${fresh.length === 1 ? "" : "s"} to ${targetName}`);
        }
        if (dupes) {
          new Notice(`Link Library: skipped ${dupes} duplicate link${dupes === 1 ? "" : "s"}`);
        }
        return { added: ok ? fresh.length : 0, skipped };
      },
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
        const links = cycleLinkStatus(box.links, index);
        if (links !== box.links) void commit({ ...box, links }); // same array = unknown status, nothing to write
      },
      onEdit: (index) =>
        new LinkModal(
          this.app,
          box.links[index],
          (link) => void commit({ ...box, links: box.links.map((l, i) => (i === index ? link : l)) }),
          box.subgroups ?? [],
          undefined,
          () => box.links.map((l) => l.url)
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
      canLiveWebview: () => Platform.isDesktopApp && this.data.enableWebview,
      showStatus: () => this.data.showLearningStatus,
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
      onEditGroupTags: (subgroup) =>
        new GroupTagsModal(
          this.app,
          subgroup ?? box.title ?? "Link Library",
          getGroupTags(box, subgroup),
          (tags) => void commit(setGroupTags(box, subgroup, tags)),
          popularTags,
          (tag) => this.getTagHue(tag),
          (onDone) => this.openTagManager(onDone)
        ).open(),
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

  /** Usage-ranked tag list + counts, from one vault scan (session-cached). */
  private async ensureTagStats(): Promise<{ list: string[]; counts: Map<string, number> }> {
    if (this.tagCache) return this.tagCache;
    const tally = new Map<string, number>();
    for (const file of this.app.vault.getMarkdownFiles()) {
      let text: string;
      try {
        text = await this.app.vault.cachedRead(file);
      } catch {
        continue;
      }
      if (!text.includes("```" + FENCE)) continue;
      for (const json of extractLibraryBlocks(text)) {
        try {
          // boxesOf flattens a library into its boxes, so tags inside a Link
          // Library are counted just like tags in a standalone Link Box. Tags live on
          // a box or a Mini-Group only (links carry none).
          for (const box of boxesOf(parseFence(json))) {
            for (const t of allGroupTags(box)) {
              const key = t.trim();
              if (key) tally.set(key, (tally.get(key) ?? 0) + 1);
            }
          }
        } catch {
          /* skip a malformed block */
        }
      }
    }
    const list = [...tally.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([t]) => t);
    this.tagCache = { list, counts: tally };
    return this.tagCache;
  }

  /** Open the tag manager; `onDone` (optional) lets a calling modal refresh its chips. */
  openTagManager(onDone?: () => void): void {
    new TagConfigModal(this.app, this.tagAdmin(), onDone).open();
  }

  /** Callback bundle for TagConfigModal — keeps modal.ts decoupled from this class. */
  private tagAdmin(): TagAdmin {
    return {
      palette: TAG_HUES.map((hue, i) => ({ hue, name: TAG_HUE_NAMES[i] })),
      stats: async () => {
        const { list, counts } = await this.ensureTagStats();
        return list.map((tag) => ({ tag, count: counts.get(tag) ?? 0, hue: this.getTagHue(tag) }));
      },
      setHue: (tag, hue) => this.setTagHue(tag, hue),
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
          return boxesOf(parseFence(json)).some((b) => allGroupTags(b).includes(oldName));
        } catch {
          return false;
        }
      });
      if (!hasTag) continue;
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
    this.tagCache = null;
    this.refreshInstances();
    return { files, links, merged };
  }

  /**
   * "Add link" command: find EVERY target in the note — each standalone Link Box,
   * and each box inside a Link Library — let the user pick one when there are
   * several, then reuse LinkModal (Mini-Group dropdown included).
   */
  private async addLinkViaCommand(file: TFile): Promise<void> {
    let text: string;
    try {
      text = await this.app.vault.cachedRead(file);
    } catch (e) {
      new Notice(`Link Library: ${String(e)}`);
      return;
    }
    const targets = parseNoteTargets(text);
    if (!targets.length) {
      new Notice('Link Library: nothing to add to — run "Insert link box" or "Insert library" first.');
      return;
    }
    const proceed = (t: AddTarget) =>
      new LinkModal(
        this.app,
        null,
        (link) => void this.appendLinkToTarget(file, link, t.ordinal, t.boxIndex, t.expected),
        t.config.subgroups ?? [],
        undefined,
        () => t.config.links.map((l) => l.url)
      ).open();
    if (targets.length === 1) proceed(targets[0]);
    else new BoxPickModal(this.app, targets, proceed).open();
  }

  /**
   * Append `link` to a target box, atomically. The target is addressed by fence
   * `ordinal` (position among ALL fences) + `boxIndex` (null = a standalone box
   * fence; a number = that box inside a library). Own write path (the block may
   * not be rendered); the fence is re-located and re-parsed INSIDE vault.process,
   * so a concurrent edit can't be clobbered. Obsidian re-runs the processor after
   * the write, refreshing any open view.
   */
  private async appendLinkToTarget(
    file: TFile,
    link: LinkItem,
    ordinal: number,
    boxIndex: number | null,
    expected: string
  ): Promise<void> {
    // `as`, not an annotation: the callback below assigns this, and an annotated
    // `= null` would be narrowed to `null` (so `never`) by the time it is read.
    let failure = null as string | null;
    await this.app.vault.process(file, (data) => {
      const re = fenceRe();
      let m: RegExpExecArray | null = null;
      for (let i = 0; (m = re.exec(data)) !== null; i++) if (i === ordinal) break;
      if (!m) {
        failure = "the target disappeared — nothing written";
        return data;
      }
      // The fence at this ordinal must still be the one we picked — guards against a
      // fence being inserted/reordered (Sync, another pane) while the modal was open.
      if (normFence(m[1] || "") !== normFence(expected)) {
        failure = "the note changed — reopen the note and try again";
        return data;
      }
      let fence: FenceData;
      try {
        fence = parseFence(m[1] || "{}");
      } catch {
        failure = "config no longer parses — nothing written";
        return data;
      }
      let nextFence: unknown;
      if (boxIndex === null) {
        if (fence.kind !== "box") {
          failure = "the target changed — reopen the note and try again";
          return data;
        }
        if (fence.box.links.some((l) => l.url === link.url)) {
          failure = "that URL is already in the box";
          return data;
        }
        nextFence = { ...fence.box, links: [...fence.box.links, link] };
      } else {
        if (fence.kind !== "library" || !fence.library.boxes[boxIndex]) {
          failure = "the target changed — reopen the note and try again";
          return data;
        }
        const box = fence.library.boxes[boxIndex];
        if (box.links.some((l) => l.url === link.url)) {
          failure = "that URL is already in the box";
          return data;
        }
        nextFence = {
          ...fence.library,
          boxes: fence.library.boxes.map((b, j) => (j === boxIndex ? { ...b, links: [...b.links, link] } : b))
        };
      }
      const next = serializeFence(nextFence);
      return data.slice(0, m.index) + "```" + FENCE + "\n" + next + "\n```" + data.slice(m.index + m[0].length);
    });
    if (failure) {
      new Notice(`Link Library: ${failure}`);
    } else {
      this.tagCache = null;
      new Notice("Link Library: link added");
    }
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

    const status = new Setting(containerEl)
      .setName("Learning status")
      .setDesc(
        "Show a status on every link (In progress, Extracted, Done, Archived) and how many links have each " +
          "on the box and Mini-Group headers. Turning this off only hides it: statuses already saved in your " +
          "notes are kept and come back when you turn it on again."
      )
      .addToggle((t) =>
        t.setValue(this.plugin.learningStatusShown).onChange((v) => {
          void this.plugin.setLearningStatusShown(v);
          refresh();
        })
      );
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

/** One place a link can be added, addressed by fence position (+ box index) for write-back. */
interface AddTarget {
  /** Position among ALL fences in the note — the write counts fences the same way. */
  ordinal: number;
  /** null = a standalone Link Box fence; a number = that box inside a Link Library. */
  boxIndex: number | null;
  /** The target box (for the Mini-Group dropdown + the duplicate-URL check). */
  config: LibraryConfig;
  /** The fence's inner JSON at scan time — a snapshot guard so a note that drifted
   * (Sync / another pane) between the pick and the write can't send the link to a
   * shifted-in fence of the same shape. */
  expected: string;
  /** Picker line, e.g. `Coding Tools — 4 links` or `My Library › Coding Tools — 4 links`. */
  label: string;
}

/** Normalise fence inner text for snapshot comparison (tolerate CRLF + edge whitespace). */
function normFence(s: string): string {
  return s.replace(/\r/g, "").trim();
}

/** Every add target in `text`: each standalone box, and each box within a library. */
function parseNoteTargets(text: string): AddTarget[] {
  const out: AddTarget[] = [];
  const re = fenceRe();
  let m: RegExpExecArray | null;
  const count = (n: number) => `${n} link${n === 1 ? "" : "s"}`;
  for (let i = 0; (m = re.exec(text)) !== null; i++) {
    const inner = m[1] || "";
    let fence: FenceData;
    try {
      fence = parseFence(inner);
    } catch {
      continue; // unparseable fence: not offered as a target
    }
    if (fence.kind === "library") {
      const lib = fence.library.title ?? "Link Library";
      fence.library.boxes.forEach((box, bi) => {
        out.push({
          ordinal: i,
          boxIndex: bi,
          config: box,
          expected: inner,
          label: `${lib} › ${box.title ?? "Untitled box"} — ${count(box.links.length)}`
        });
      });
    } else {
      out.push({
        ordinal: i,
        boxIndex: null,
        config: fence.box,
        expected: inner,
        label: `${fence.box.title ?? "Untitled box"} — ${count(fence.box.links.length)}`
      });
    }
  }
  return out;
}
