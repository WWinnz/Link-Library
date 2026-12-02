import { MAX_TAGS, type LinkItem, type LibraryConfig } from "./schema";

/**
 * Pure transforms used by drag-and-drop, group tags, status and the write path. Kept
 * free of Obsidian imports so they're easy to unit-test in isolation (see
 * scripts/selfcheck.mjs) — the places most likely to silently corrupt data
 * if an index off-by-one sneaks in.
 */

/**
 * A Link Library box drag: `order[k]` is the ORIGINAL index of the item that ends up at
 * position k. Null unless `order` names every item exactly once — anything else would lose or
 * copy a box, so the caller writes nothing.
 */
export function reorderBoxes<T>(items: T[], order: number[]): T[] | null {
  if (order.length !== items.length) return null;
  const seen = new Set<number>();
  for (const i of order) {
    if (!Number.isInteger(i) || i < 0 || i >= items.length || seen.has(i)) return null;
    seen.add(i);
  }
  return order.map((i) => items[i]);
}

/** The Link Library header's count: every link of every box (Mini-Group links included). */
export function librarySummary(boxes: ReadonlyArray<{ links: readonly unknown[] }>): { total: number; label: string } {
  const total = boxes.reduce((n, b) => n + b.links.length, 0);
  const label = `${total} ${total === 1 ? "link" : "links"} in ${boxes.length} ${boxes.length === 1 ? "box" : "boxes"}`;
  return { total, label };
}

/** `indices` without repeats and without anything that is not a link of `links`, order kept. */
function validIndices(links: unknown[], indices: number[]): number[] {
  return indices.filter((i, n) => Number.isInteger(i) && links[i] !== undefined && indices.indexOf(i) === n);
}

/**
 * Commit a drag: move the links at `fromIndices` (one, or a whole multi-selection) into
 * `targetSubgroup` (undefined = ungrouped) and put them, together and in the order given,
 * before the link whose ORIGINAL index is `beforeIndex` (null = at the end, which displays
 * last in its group — display order within a group is array order). Handles same-group
 * reorder and cross-group moves with one code path.
 *
 * `beforeIndex` naming a link that is itself moving means "before the next link that stays".
 * Returns the input itself when nothing would change (bad indices, or everything already there).
 */
export function moveLinks<T extends { subgroup?: string }>(
  links: T[],
  fromIndices: number[],
  targetSubgroup: string | undefined,
  beforeIndex: number | null
): T[] {
  const picked = validIndices(links, fromIndices);
  if (!picked.length) return links;
  const moving = new Set(picked);
  let anchor = beforeIndex;
  while (anchor !== null && moving.has(anchor)) anchor = anchor + 1 < links.length ? anchor + 1 : null;

  // The new order, as original indices: the links that stay keep their order, the moving ones
  // go in as one run in front of the anchor (or at the end, when there is none).
  const order: number[] = [];
  let placed = false;
  links.forEach((_, i) => {
    if (i === anchor) {
      order.push(...picked);
      placed = true;
    }
    if (!moving.has(i)) order.push(i);
  });
  if (!placed) order.push(...picked);

  const unchanged = order.every((o, i) => o === i) && picked.every((i) => links[i].subgroup === targetSubgroup);
  return unchanged ? links : order.map((i) => (moving.has(i) ? { ...links[i], subgroup: targetSubgroup } : links[i]));
}

/**
 * Move links ACROSS boxes in a Link Library: take the links at `fromIndices` out of
 * `boxes[fromBox]` and insert them, in the order given, into `boxes[toBox]` under
 * `toSubgroup` (undefined = that box's Group Layer / ungrouped), before the TARGET box's
 * link at `beforeIndex` (null = end of the group). Returns a new boxes array; any no-op
 * (bad index) returns the input unchanged.
 *
 * A same-box move (fromBox === toBox) defers to `moveLinks` so the removal-shift math
 * lives in one place. For a true cross-box move the removal is in a DIFFERENT box, so
 * the target's indices don't shift — `beforeIndex` is used as-is (no −1 adjustment).
 */
export function moveLinksAcross(
  boxes: LibraryConfig[],
  fromBox: number,
  fromIndices: number[],
  toBox: number,
  toSubgroup: string | undefined,
  beforeIndex: number | null
): LibraryConfig[] {
  const from = boxes[fromBox];
  const to = boxes[toBox];
  if (from === undefined || to === undefined) return boxes;

  if (fromBox === toBox) {
    const nextLinks = moveLinks(from.links, fromIndices, toSubgroup, beforeIndex);
    if (nextLinks === from.links) return boxes; // no-op — keep referential identity
    return boxes.map((b, i) => (i === fromBox ? { ...b, links: nextLinks } : b));
  }

  const picked = validIndices(from.links, fromIndices);
  if (!picked.length) return boxes;
  const moving = new Set(picked);
  const moved: LinkItem[] = picked.map((i) => ({ ...from.links[i], subgroup: toSubgroup }));
  return boxes.map((b, i) => {
    if (i === fromBox) return { ...b, links: b.links.filter((_, j) => !moving.has(j)) };
    if (i === toBox) {
      const next = b.links.slice();
      const at = beforeIndex === null ? next.length : Math.max(0, Math.min(beforeIndex, next.length));
      next.splice(at, 0, ...moved);
      return { ...b, links: next };
    }
    return b;
  });
}

/** Plain URL list, one per line — the share-friendly format for "Copy group". */
export function linksToUrlList(links: Pick<LinkItem, "url">[]): string {
  return links.map((l) => l.url).join("\n");
}

/**
 * Indices of the links that sit in no Mini-Group (the box's own Group Layer): `subgroup`
 * unset, or naming a group the box doesn't list — a stale name shows up here rather than
 * vanishing. One definition for the rows drawn there and for the box's Copy button.
 */
export function ungroupedIndices(links: Array<{ subgroup?: string }>, subgroups: string[] | undefined): number[] {
  const names = new Set(subgroups ?? []);
  return links.reduce<number[]>((acc, l, i) => (!l.subgroup || !names.has(l.subgroup) ? (acc.push(i), acc) : acc), []);
}

/**
 * A note's lines with the block at `lineStart..lineEnd` taken out (both fence lines included).
 * If that leaves two blank lines touching, one goes too, so the note doesn't grow a gap where
 * the block was. Pure index math on purpose: an off-by-one here deletes the wrong lines.
 */
export function withoutLines(lines: string[], lineStart: number, lineEnd: number): string[] {
  const before = lines.slice(0, lineStart);
  const after = lines.slice(lineEnd + 1);
  if (before.length && after.length && before[before.length - 1].trim() === "" && after[0].trim() === "") after.shift();
  return [...before, ...after];
}

/**
 * The ```link-library block that line `target` (1-based) belongs to, as its first and last line
 * numbers (both fence lines included), or null. Walks the note's fences from the top, so a
 * ```link-library line that sits INSIDE another code block (documentation showing an example)
 * is not taken for a block, and neither is a fence that is never closed.
 */
export function linkLibraryBlockAt(
  lineCount: number,
  lineAt: (n: number) => string,
  target: number
): { first: number; last: number } | null {
  let open: { line: number; mark: string; ours: boolean } | null = null;
  for (let n = 1; n <= lineCount; n++) {
    const text = lineAt(n);
    if (!open) {
      if (n > target) return null; // past the line we care about, and not inside any block
      const m = /^ {0,3}(`{3,}|~{3,})\s*(\S*)/.exec(text);
      if (m) open = { line: n, mark: m[1], ours: m[2] === "link-library" };
    } else {
      const m = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(text);
      if (m && m[1][0] === open.mark[0] && m[1].length >= open.mark.length) {
        if (open.ours && open.line <= target && target <= n) return { first: open.line, last: n };
        open = null;
      }
    }
  }
  return null;
}

/** True only for http(s) URLs with a valid hostname. */
export function isWebUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (!/^https?:$/i.test(u.protocol)) return false;
    return u.hostname === "localhost" || u.hostname.includes(".");
  } catch {
    return false;
  }
}

/**
 * A fetched page picks its own og:image and icon addresses, so they pass the same http(s) gate
 * as a link before reaching an <img>: file:, app: and the like would show a file from this
 * computer in a preview card. Returns the same object when nothing needs dropping.
 */
export function webMediaOnly<T extends { image?: string; favicon?: string }>(d: T): T {
  const image = d.image !== undefined && !isWebUrl(d.image);
  const favicon = d.favicon !== undefined && !isWebUrl(d.favicon);
  if (!image && !favicon) return d;
  const out = { ...d };
  if (image) delete out.image;
  if (favicon) delete out.favicon;
  return out;
}

/** Prepend https:// when raw URL has no scheme. */
export function normalizeUrl(raw: string): string {
  const s = raw.trim();
  if (!s) return s;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;
  if (s.startsWith("//")) return `https:${s}`;
  return `https://${s}`;
}

/** Parse pasted text or drag-and-drop data into valid web links. */
export function parsePasteLinks(text: string): { links: LinkItem[]; skipped: number } {
  const links: LinkItem[] = [];
  let skipped = 0;
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  for (const line of lines) {
    // 1. Markdown link: [Label](URL)
    const mdMatch = line.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (mdMatch) {
      links.push({ url: mdMatch[2], label: mdMatch[1] });
      continue;
    }
    // 2. Bulk format: URL | Label (anything after a second "|" is ignored — it used to be
    //    per-link tags, which links no longer carry)
    if (line.includes("|")) {
      const [urlPart, labelPart] = line.split("|").map((p) => p.trim());
      const url = normalizeUrl(urlPart);
      if (isWebUrl(url)) {
        const item: LinkItem = { url };
        if (labelPart) item.label = labelPart;
        links.push(item);
        continue;
      }
    }
    // 3. Direct URL or bare host (e.g. https://example.com or example.com/path)
    const clean = line.replace(/^[<"']+|[>"']+$/g, "").trim();
    const directUrl = normalizeUrl(clean);
    if (isWebUrl(directUrl)) {
      links.push({ url: directUrl });
      continue;
    }
    // 4. Any embedded URLs in the line (e.g. "Check out https://example.com here")
    const matches = line.match(/https?:\/\/[^\s)<>"']+/g);
    if (matches && matches.length > 0) {
      for (const raw of matches) {
        const m = raw.replace(/[.,;]+$/, "");
        if (isWebUrl(m)) links.push({ url: m });
      }
      continue;
    }
    skipped++;
  }
  return { links, skipped };
}


// --- Group tags: tags that live on a box (`tags`) or a Mini-Group (`subgroupTags[name]`) ---

/**
 * Own-property lookup in a name-keyed map. A plain `map[name]` also finds what
 * Object.prototype provides, so a Mini-Group named "constructor" or "toString"
 * would read back a function instead of "no tags".
 */
function ownEntry<T>(map: Record<string, T> | undefined, key: string): T | undefined {
  return map && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

/** Tags of the box itself (`subgroup` undefined) or of one Mini-Group. */
export function getGroupTags(box: LibraryConfig, subgroup?: string): string[] {
  return (subgroup === undefined ? box.tags : ownEntry(box.subgroupTags, subgroup)) ?? [];
}

/** Set the tags of the box / a Mini-Group — trims, dedupes, caps at MAX_TAGS; empty removes the key entirely. */
export function setGroupTags(box: LibraryConfig, subgroup: string | undefined, tags: string[]): LibraryConfig {
  const clean = [...new Set(tags.map((t) => t.trim()).filter(Boolean))].slice(0, MAX_TAGS);
  if (subgroup === undefined) {
    const { tags: _old, ...rest } = box;
    return clean.length ? { ...rest, tags: clean } : rest;
  }
  const { [subgroup]: _drop, ...others } = box.subgroupTags ?? {};
  const map = clean.length ? { ...others, [subgroup]: clean } : others;
  const { subgroupTags: _s, ...rest } = box;
  return Object.keys(map).length ? { ...rest, subgroupTags: map } : rest;
}

/** Mini-Group rename (or merge into an existing one): move its tags along, existing tags first. */
export function renameSubgroupTags(box: LibraryConfig, oldName: string, newName: string): LibraryConfig {
  const moved = ownEntry(box.subgroupTags, oldName);
  if (!moved) return box;
  const merged = [...getGroupTags(box, newName), ...moved];
  return setGroupTags(setGroupTags(box, oldName, []), newName, merged);
}

/** Every tag carried by the box or any of its Mini-Groups (with repeats, for usage counts). */
export function allGroupTags(box: LibraryConfig): string[] {
  return [...(box.tags ?? []), ...Object.values(box.subgroupTags ?? {}).flat()];
}

/** Rename a tag on the box + its Mini-Groups. `count` = how many groups changed (0 = untouched, same `box`). */
export function renameTagInGroups(
  box: LibraryConfig,
  oldName: string,
  newName: string
): { box: LibraryConfig; count: number } {
  let count = 0;
  const swap = (tags: string[]) => {
    if (!tags.includes(oldName)) return tags;
    count++;
    return [...new Set(tags.map((t) => (t === oldName ? newName : t)))];
  };
  const tags = box.tags ? swap(box.tags) : box.tags;
  const subgroupTags = box.subgroupTags
    ? Object.fromEntries(Object.entries(box.subgroupTags).map(([k, v]) => [k, swap(v)]))
    : box.subgroupTags;
  if (!count) return { box, count: 0 };
  return { box: { ...box, ...(tags ? { tags } : {}), ...(subgroupTags ? { subgroupTags } : {}) }, count };
}

export type LinkStatus = "in-progress" | "extracted" | "done" | "archived";
/** Click order of the status button; wraps from the last back to the first. */
export const STATUS_CYCLE: LinkStatus[] = ["in-progress", "extracted", "done", "archived"];

/**
 * Effective status. Absent = in-progress (the default). A value this version
 * doesn't know — written by a newer version, or a hand-edit typo — is "unknown":
 * reporting it as in-progress would be silently wrong, and the next click would
 * overwrite it. The stored value itself is left alone (see `cycleLinkStatus`).
 */
export function statusOf(link: LinkItem): LinkStatus | "unknown" {
  if (link.status === undefined) return "in-progress";
  return (STATUS_CYCLE as readonly string[]).includes(link.status) ? (link.status as LinkStatus) : "unknown";
}

/** Statuses that get a dot in a box / Mini-Group header, in display order. In progress is the default and has none. */
export const STATUS_DOTS = ["extracted", "done", "archived", "unknown"] as const;
export type DotStatus = (typeof STATUS_DOTS)[number];

/** How many of `links` carry each dotted status. An unknown status is counted apart, never as a known one. */
export function countStatuses(links: LinkItem[]): Record<DotStatus, number> {
  const counts: Record<DotStatus, number> = { extracted: 0, done: 0, archived: 0, unknown: 0 };
  for (const l of links) {
    const s = statusOf(l);
    if (s !== "in-progress") counts[s]++;
  }
  return counts;
}

/** The status one click after `s`. */
export function nextStatus(s: LinkStatus): LinkStatus {
  return STATUS_CYCLE[(STATUS_CYCLE.indexOf(s) + 1) % STATUS_CYCLE.length];
}

/**
 * Advance the link at `index` one step: in-progress → extracted → done → archived → in-progress.
 * In-progress is stored by REMOVING the key (absent = default), so the JSON stays
 * minimal and old fences never need a migration. Every other field is kept untouched.
 *
 * A status this version doesn't know is NOT advanced: the input array comes back
 * as-is, so the caller writes nothing and the newer value stays on disk.
 */
export function cycleLinkStatus(links: LinkItem[], index: number): LinkItem[] {
  const target = links[index];
  const cur = target ? statusOf(target) : "unknown";
  if (cur === "unknown") return links;
  const next = nextStatus(cur);
  return links.map((l, i) => {
    if (i !== index) return l;
    const { status: _old, ...rest } = l;
    return next === "in-progress" ? rest : { ...rest, status: next };
  });
}
