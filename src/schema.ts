// Namespace import on purpose: `import { z } from "zod"` keeps the whole library in the
// bundle (main.js grows by about 390 KB); this form lets esbuild drop what isn't used.
import * as z from "zod";

/**
 * FORMAT CONTRACT — the JSON in a ```link-library fence is read and re-written by
 * every plugin version that opens the note (other devices, older installs), so:
 *
 *  1. Changes are ADDITIVE ONLY. Never change the type or the meaning of an
 *     existing key; add a new key instead.
 *  2. Keys this version doesn't know are KEPT at every level (link, box, library):
 *     each schema is `.loose()` and every write spreads the parsed object,
 *     so a newer version's fields survive an edit made here. scripts/selfcheck.mjs
 *     guards both halves.
 *  3. A `status` this version doesn't know is kept verbatim and shown as unknown —
 *     never guessed, never overwritten (see `statusOf` in linkOps.ts).
 *  4. A change that can't be additive ships as a NEW `kind` value — on the fence,
 *     or on one box inside a library. A version that doesn't know a `kind` refuses
 *     the block (see `parseFence`) instead of misreading it, so no separate version
 *     field is needed. This holds for every published version (1.0 and later). The
 *     unpublished 0.x builds predate the guard and read an unknown kind as a box;
 *     if they still matter when a new kind ships, also give it `"links": null`,
 *     which those builds reject.
 */

/** Max tags shown/stored on a box or a Mini-Group. */
export const MAX_TAGS = 3;

/**
 * One saved link. `url` is the only required field, and must be http/https —
 * blocks javascript:/file:/data: at the single point that feeds every sink
 * (anchor href, <webview> src, requestUrl). A bad scheme fails the whole block
 * loudly rather than rendering a dangerous link.
 *
 * A link carries at most one tag, `tag` (spec 2026-12-10 "The link tag"). A `tags` array written
 * by a build from before 1.0 is not declared here, so it is neither shown nor validated — it
 * just rides along like any other key this version doesn't know (contract rule 2).
 */
const LinkShape = z.object({
  // No `.url()` here: since zod 4 that check also rewrites the value (trims it, strips tabs
  // and newlines), so just reading a fence would change what the next write stores. The
  // refine is the whole rule: `new URL` must parse it and the scheme must be http/https.
  url: z.string().refine(
    (u) => {
      try {
        return /^https?:$/i.test(new URL(u).protocol);
      } catch {
        return false;
      }
    },
    { error: "Only http/https URLs are allowed" }
  ),
  label: z.string().optional(),
  note: z.string().optional(),
  /** Name of the sub-group this link belongs to; unset/unrecognized = ungrouped. */
  subgroup: z.string().optional(),
  /** The link's one tag, from the vault's tag list (absent = none). Set from the row's tag icon. */
  tag: z.string().optional(),
  /**
   * Learning status: in-progress (default) → extracted (learned, essence pulled out,
   * not applied yet) → done (applied/used) → archived (not used, kept as reference /
   * shareable knowledge). Absent = "in-progress", so old fences and
   * new links need no migration. Lives on the link object, so rename/move/bulk-edit
   * (which all spread `...link`) carry it along.
   *
   * Any string parses: a closed enum made ONE status from a newer version fail the
   * whole block. `statusOf` (linkOps.ts) decides what a value means here.
   */
  status: z.string().optional()
});
/** The fields this version knows. Unknown keys ride along at runtime (contract rule 2). */
export type LinkItem = z.infer<typeof LinkShape>;
export const LinkSchema: z.ZodType<LinkItem, unknown> = LinkShape.loose();

/**
 * One "Link Box" — the JSON inside a ```link-library fence (or one entry of a
 * library's `boxes`). The `subgroup` key is the stored name for a "Mini-Group"
 * (the UI term); the wire format stays `subgroup` for backward compatibility.
 */
const BoxShape = z.object({
  /** Absent or "box". Anything else is a box type from a newer version: refused (contract rule 4). */
  kind: z
    .literal("box", { error: "Unknown kind for a box. It may come from a newer version of the plugin." })
    .optional(),
  title: z.string().optional(),
  /** Optional per-block skin override (validated against the SKINS registry at use). */
  skin: z.string().optional(),
  links: z.array(LinkSchema).default([]),
  /** Ordered Mini-Group names for this box (supports empty Mini-Groups + display order). */
  subgroups: z.array(z.string()).optional(),
  /** Tags on the box itself (shown in the box header). Max MAX_TAGS. */
  tags: z.array(z.string()).optional(),
  /** Tags per Mini-Group, keyed by name (kept beside `subgroups` so old fences stay valid). */
  subgroupTags: z.record(z.string(), z.array(z.string())).optional(),
  /** "status" = the box shows its links in one section per Learning status (Sort by Learning status, spec
   * 2026-12-10). Absent = Mini-Groups. Any other value is kept and read as Mini-Groups (contract rule 2). */
  groupBy: z.string().optional()
});
export type LibraryConfig = z.infer<typeof BoxShape>;
export const LibraryConfigSchema: z.ZodType<LibraryConfig, unknown> = BoxShape.loose();

/**
 * A "Link Library" — a ```link-library fence marked `"kind": "library"` that
 * wraps several Link Boxes under one outer frame with master Expand/Collapse All.
 * A fence WITHOUT `kind` (or `kind: "box"`) is a single Link Box (backward compat).
 */
const ContainerShape = z.object({
  kind: z.literal("library"),
  title: z.string().optional(),
  skin: z.string().optional(),
  boxes: z.array(LibraryConfigSchema).default([])
});
export type ContainerConfig = z.infer<typeof ContainerShape>;
export const ContainerConfigSchema: z.ZodType<ContainerConfig, unknown> = ContainerShape.loose();

/** A parsed fence: either a single box or a library of boxes. */
export type FenceData =
  | { kind: "box"; box: LibraryConfig }
  | { kind: "library"; library: ContainerConfig };

/** Parse a fence's inner JSON, dispatching on `kind`. Throws on invalid shape. */
export function parseFence(source: string): FenceData {
  const raw: unknown = JSON.parse(source.trim() || "{}"); // an empty or blank fence is an empty box
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  // A `kind` this version doesn't know is refused, not guessed (contract rule 4).
  // Reading it as a box or a library would misinterpret it, and the next write
  // would then stamp the wrong kind over a newer version's data. Throwing renders
  // the block as an error only, so nothing here can write to it.
  if (obj.kind !== undefined && obj.kind !== "box" && obj.kind !== "library") {
    throw new Error(
      `Unknown block kind ${JSON.stringify(obj.kind)}. It may have been written by a newer version of the plugin; update the plugin to use this block.`
    );
  }
  // With NO `kind`, a `boxes` array still means a library (a hand-edit dropped the
  // key) — otherwise it would fall through to the box branch and hide every box.
  // Coerce `kind` so it re-serializes right. An explicit `kind` always wins.
  if (obj.kind === "library" || (obj.kind === undefined && Array.isArray(obj.boxes))) {
    return { kind: "library", library: ContainerConfigSchema.parse({ ...obj, kind: "library" }) };
  }
  return { kind: "box", box: LibraryConfigSchema.parse(raw) };
}

/** Every Link Box a fence contains (one for a box, N for a library) — for vault scans. */
export function boxesOf(fence: FenceData): LibraryConfig[] {
  return fence.kind === "library" ? fence.library.boxes : [fence.box];
}

/**
 * Once a fence holds more than this many links it is stored as compact (single-line)
 * JSON instead of pretty-printed. A large library pretty-printed is hundreds of
 * source lines, and Obsidian's Live Preview defers rendering such a tall code block
 * until it is scrolled into view (the widget isn't created up front); collapsing the
 * source to one line lets CM6 render the widget immediately. Small fences stay
 * pretty-printed so the raw JSON is readable and git-diff-friendly.
 */
export const COMPACT_LINK_THRESHOLD = 20;

/** Total links a fence holds — summed across a library's boxes, or a single box's links. */
function fenceLinkCount(data: unknown): number {
  const d = data as { boxes?: Array<{ links?: unknown[] }>; links?: unknown[] } | null;
  if (!d || typeof d !== "object") return 0;
  if (Array.isArray(d.boxes)) return d.boxes.reduce((n, b) => n + (b?.links?.length ?? 0), 0);
  return d.links?.length ?? 0;
}

/**
 * Serialize a fence's inner JSON for writing back to the note: compact once the fence
 * is large (see COMPACT_LINK_THRESHOLD), pretty-printed while small. Used at every
 * write path so a fence's stored format is consistent no matter what changed it.
 */
export function serializeFence(data: unknown): string {
  return fenceLinkCount(data) > COMPACT_LINK_THRESHOLD
    ? JSON.stringify(data)
    : JSON.stringify(data, null, 2);
}
