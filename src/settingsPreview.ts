/**
 * Settings previews (spec Part 4): under each setting, the part of a box that setting changes,
 * drawn by the plugin's own renderer from fixed sample data, so a preview always matches the
 * real look and follows the Theme. A preview cannot reach the web (`offline`: letter favicons,
 * sample cards from `getCache`, no webview) and cannot write: every callback here is a no-op,
 * and real clicks, presses and drops never reach the sample. Only the Auto collapse preview
 * reacts, to pointer movement, so it can be tried before the setting is turned on.
 */
import { renderLibrary, renderLibraryFrame, type OpenRow, type RenderDeps } from "./render";
import { wireAutoCollapse, type AutoChain } from "./autoCollapse";
import { getGroupTags } from "./linkOps";
import { hostOf } from "./ogFetch";
import { SKINS, applySkin, type LinkLibrarySkin } from "./skins";
import type { ContainerConfig, LibraryConfig, LinkItem } from "./schema";

export type PreviewKind = "theme" | "status" | "live" | "collapse" | "auto" | "tags";

/** The setting values a preview draws with (read again on every `update()`). */
export interface PreviewSettings {
  skin: LinkLibrarySkin;
  showStatus: boolean;
  liveWebview: boolean;
  collapseBoxesByDefault: boolean;
}

// --- Sample data: made-up links under example.com (letter badges vary by subdomain) ----------
const link = (sub: string, label: string | undefined, extra: Partial<LinkItem> = {}): LinkItem => ({
  url: sub ? `https://${sub}.example.com/` : "https://example.com/",
  ...(label ? { label } : {}),
  ...extra
});
const TOOLS: LibraryConfig = { title: "Tools", links: [link("tools", "A tool I use"), link("utilities", "Another tool")] };
const THEME_LIB: ContainerConfig = {
  kind: "library",
  title: "Link Library",
  boxes: [{ title: "Reading", tags: ["Tool"], links: [link("obsidian", "Obsidian Help", { status: "done" })] }, TOOLS]
};
const STATUS_BOX: LibraryConfig = {
  title: "Reading",
  links: [
    link("articles", "An article to read", { status: "in-progress" }),
    link("ideas", "An idea to try", { status: "extracted" }),
    link("books", "A book I applied", { status: "done" })
  ]
};
const LIVE_BOX: LibraryConfig = { title: "Reading", links: [link("", undefined)] };
const COLLAPSE_LIB: ContainerConfig = {
  kind: "library",
  title: "Link Library",
  boxes: [
    { title: "Reading", links: [link("articles", "An article to read"), link("books", "A book")] },
    TOOLS,
    { title: "Videos", links: [link("videos", "A talk")] }
  ]
};
const AUTO_LIB: ContainerConfig = {
  kind: "library",
  title: "Link Library",
  boxes: [
    {
      title: "Reading",
      subgroups: ["Papers"],
      links: [link("articles", "An article to read"), link("papers", "A paper", { subgroup: "Papers" }), link("journal", "Another paper", { subgroup: "Papers" })]
    },
    TOOLS
  ]
};
const TAGS_BOX: LibraryConfig = {
  title: "Reading",
  tags: ["Tool", "Reference"],
  subgroups: ["Papers"],
  subgroupTags: { Papers: ["Research"] },
  links: [link("papers", "A paper", { subgroup: "Papers" }), link("journal", "Another paper", { subgroup: "Papers" })]
};
const TAG_HUES = new Map([["Tool", 165], ["Reference", 330], ["Research", 265]]);
const CARD_IMAGE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><defs><linearGradient id="g" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#c9d6ff"/><stop offset="1" stop-color="#e2c9ff"/></linearGradient></defs>' +
    '<rect width="160" height="90" fill="url(#g)"/></svg>'
)}`;

const LABEL: Record<PreviewKind, string> = {
  theme: "PREVIEW",
  status: "PREVIEW",
  live: "PREVIEW",
  collapse: "PREVIEW · WHEN A NOTE OPENS",
  auto: "PREVIEW · TRY IT: MOVE THE POINTER OVER THE BOXES",
  tags: "PREVIEW"
};
const NOTE: Record<PreviewKind, string> = {
  theme: "Changes every colour of the block, in light and dark mode.",
  status: "Off hides the status pills on links and headers. Saved statuses are kept.",
  live: "On adds this button to an open link. This is a drawing: nothing loads.",
  collapse: "On: boxes open folded. Off: they open expanded.",
  auto: "Works here even while the setting is off.",
  tags: "Tags sit on boxes and Mini-Groups. One tag keeps one colour everywhere."
};

/** Renderer callbacks that do nothing, read only the sample, and never touch the network. */
function sampleDeps(box: LibraryConfig, s: PreviewSettings, over: Partial<RenderDeps> = {}): RenderDeps {
  const no = () => Promise.resolve(false);
  const none = () => {};
  return {
    offline: true,
    getCache: (url) => ({
      status: "ok",
      title: box.links.find((l) => l.url === url)?.label ?? "Example page",
      description: "The preview card every link already has.",
      host: hostOf(url),
      image: CARD_IMAGE,
      fetchedAt: 0
    }),
    setCache: none,
    tagHue: (tag) => TAG_HUES.get(tag) ?? 220,
    tagTone: () => "normal", // the previews' sample tags keep today's look
    onBulkAdd: none,
    onPasteLinks: none,
    onRename: none,
    onRenameLink: none,
    onToggleStatus: none,
    rowGroup: new Set<OpenRow>(),
    getGroupTags: (subgroup) => getGroupTags(box, subgroup),
    onEditGroupTags: none,
    onEdit: none,
    onMoveLinks: no,
    getCollapsed: () => false,
    setCollapsed: none,
    canLiveWebview: () => false,
    showStatus: () => s.showStatus,
    onCreateSubgroup: no,
    onRenameSubgroup: no,
    onRequestDeleteSubgroup: none,
    onRequestBulkDelete: none,
    onReorderSubgroups: no,
    onRemoveBox: none,
    ...over
  };
}

type Handle = ReturnType<typeof renderLibrary>;

/** A sample library in the real frame; `deps(i)` adds per-box callbacks. */
function sampleLibrary(root: HTMLElement, lib: ContainerConfig, s: PreviewSettings, deps: (i: number) => Partial<RenderDeps>) {
  const none = () => {};
  const { body, syncMasterBtns } = renderLibraryFrame(root, lib, {
    onExpandAll: none,
    onCollapseAll: none,
    onCreateBox: () => Promise.resolve(false),
    onOpenSettings: none
  });
  const rowGroup = new Set<OpenRow>(); // one accordion per library, as in a note
  const hosts: HTMLElement[] = [];
  const handles: Handle[] = lib.boxes.map((box, i) => {
    const host = body.createDiv({ cls: "vll-lib-box" });
    hosts.push(host);
    return renderLibrary(host, box, sampleDeps(box, s, { rowGroup, ...deps(i) }));
  });
  return { hosts, handles, syncMasterBtns };
}

/** Draw `kind`'s sample into `root`; returns what disposes it. */
function drawSample(kind: PreviewKind, root: HTMLElement, s: PreviewSettings): () => void {
  const disposeAll = (hs: Handle[]) => () => hs.forEach((h) => h.dispose());
  switch (kind) {
    case "theme":
      return disposeAll(sampleLibrary(root, THEME_LIB, s, (i) => ({ getCollapsed: () => i !== 0 })).handles);
    case "collapse":
      return disposeAll(sampleLibrary(root, COLLAPSE_LIB, s, () => ({ getCollapsed: () => s.collapseBoxesByDefault })).handles);
    case "auto": {
      // The same wiring as a note under Auto collapse, always on, with its own open chain.
      const store = new Map<string, AutoChain>();
      const lib = sampleLibrary(root, AUTO_LIB, s, (i) => ({
        getCollapsed: () => store.get("pv")?.box !== i,
        autoCollapse: () => true,
        autoOpenMiniGroup: () => {
          const c = store.get("pv");
          return c && c.box === i ? c.miniGroup : null;
        }
      }));
      lib.syncMasterBtns(true);
      const wire = wireAutoCollapse({
        root,
        store,
        key: () => "pv",
        on: true,
        boxes: () => lib.handles.map((handle, i) => ({ el: lib.hosts[i], handle, saved: () => true }))
      });
      return () => {
        wire.dispose();
        disposeAll(lib.handles)();
      };
    }
    case "live": {
      const h = renderLibrary(root, LIVE_BOX, sampleDeps(LIVE_BOX, s, { canLiveWebview: () => s.liveWebview }));
      root.querySelector<HTMLElement>(".vll-row-head")?.click(); // open the row (an untrusted click passes the guard)
      return () => h.dispose();
    }
    case "status":
      return disposeAll([renderLibrary(root, STATUS_BOX, sampleDeps(STATUS_BOX, s))]);
    case "tags":
      return disposeAll([renderLibrary(root, TAGS_BOX, sampleDeps(TAGS_BOX, s))]);
  }
}

/** What a person can do to a sample: none of it may reach the renderer's handlers. Keys pass,
 * so Escape still closes Settings; a key that would activate a button arrives as a click. */
const GUARDED = ["click", "dblclick", "auxclick", "contextmenu", "pointerdown", "mousedown", "paste", "dragstart", "dragover", "drop"];
const guard = (e: Event) => {
  if (!e.isTrusted) return; // the preview's own set-up (opening the Live sample's row)
  e.stopPropagation();
  if (e.type !== "dragover") e.preventDefault(); // dragover stays un-prevented: nothing can be dropped here
};

const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]';
/** Take every focusable element under `root` out of the Tab order (the renderer sets tabindex only on creation). */
const untab = (root: HTMLElement) => {
  for (const el of Array.from(root.querySelectorAll(FOCUSABLE))) if (el.getAttribute("tabindex") !== "-1") el.setAttr("tabindex", "-1");
};

/**
 * Append the preview for one setting to `parent`: a label, the sample (ringed in red where the
 * setting acts, CSS `.vll-pv--<kind>`), one line of explanation. `update()` redraws it from
 * `settings()`; `dispose()` removes it and everything it started.
 */
export function renderSettingPreview(
  parent: HTMLElement,
  kind: PreviewKind,
  settings: () => PreviewSettings
): { update: () => void; dispose: () => void } {
  const wrap = parent.createDiv({ cls: `vll-setting-preview vll-pv--${kind}` });
  for (const t of GUARDED) wrap.addEventListener(t, guard, true);
  let undraw = () => {};
  const draw = () => {
    undraw();
    wrap.empty();
    const s = settings();
    const theme = SKINS.find((sk) => sk.value === s.skin)?.label ?? "Classic";
    wrap.createDiv({ cls: "vll-pv-label", text: kind === "theme" ? `${LABEL.theme} · ${theme.toUpperCase()}` : LABEL[kind] });
    const root = wrap.createDiv({ cls: "vll-pv-sample" });
    const undrawSample = drawSample(kind, root, s);
    for (const r of [root, ...Array.from(root.querySelectorAll<HTMLElement>(".vll-root"))]) applySkin(r, s.skin);
    // A sample is a picture: out of every Tab order and hidden from screen readers. Obsidian 1.13+
    // walks the focusable elements of a setting row itself and cannot focus an inert one, so a
    // focusable sample would stop Tab dead. Rows the Auto collapse sample builds later are caught too.
    root.setAttr("aria-hidden", "true");
    untab(root);
    const watch = new MutationObserver(() => untab(root));
    watch.observe(root, { childList: true, subtree: true });
    undraw = () => {
      watch.disconnect();
      undrawSample();
    };
    // Static samples are inert too (no hover card); the guard alone keeps them safe on an
    // Electron without `inert`.
    if (kind !== "auto") root.setAttr("inert", "");
    wrap.createDiv({ cls: "vll-pv-note", text: NOTE[kind] });
  };
  draw();
  return {
    update: draw,
    dispose: () => {
      undraw();
      undraw = () => {};
      wrap.remove();
    }
  };
}
