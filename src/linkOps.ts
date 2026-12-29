import { MAX_TAGS, boxesOf, parseFence, serializeFence, type LinkItem, type LibraryConfig } from "./schema";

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

// --- Library search (spec 2026-12-23) ---

/** Why a link matched, when nothing on its row shows it. */
export interface SearchReason {
  label: "Page title" | "Address" | "Note" | "Mini-Group";
  text: string;
}
/** The matching links of one box: ORIGINAL index → reasons (empty when the row or a title shows them all). */
export type BoxHits = Map<number, SearchReason[]>;
export interface SearchResult {
  words: string[];
  total: number;
  /** One entry per box, in the library's order. */
  boxes: BoxHits[];
}

/** Lower case, one UTF-16 unit for one, so a place found in the folded text is the same place in the text. */
const foldCase = (s: string) =>
  s.replace(/[^ -~]|[A-Z]/g, (c) => {
    const l = c.toLowerCase();
    return l.length === c.length ? l : c;
  });

/** The words of a query. A pasted address loses what a row never shows: the scheme, `www.`, the last slash. */
export function searchWords(query: string): string[] {
  const words = query
    .normalize("NFC")
    .split(/\s+/)
    .map((w) => foldCase(w).replace(/^(?:https?:\/\/)?(?:www\.)?/, "").replace(/(.)\/$/, "$1"))
    .filter(Boolean);
  return [...new Set(words)];
}

/**
 * The whole address without its scheme, to be found by either way of writing it: percent-escapes read
 * as text (a Thai path shows as %E0… on the row), and as they are (an address pasted from a browser).
 */
function plainAddress(url: string): string[] {
  const bare = url.replace(/^https?:\/\/(www\.)?/i, "");
  try {
    return [decodeURIComponent(bare), bare];
  } catch {
    return [bare]; // a stray % in the address
  }
}

/**
 * The links of a library that match `query`: every word has to be found somewhere — on the row (name,
 * host, tag), in the box title or Mini-Group name, or in what the row does not show (the address behind
 * a name, the cached page title, the note). Plain text, case ignored. Null = nothing to search for.
 * It only reads: the indices are the box's own, so an action on a shown link hits that link.
 */
export function searchLibrary(
  boxes: readonly LibraryConfig[],
  query: string,
  opts: { titleOf?: (url: string) => string | undefined; showStatus?: boolean } = {}
): SearchResult | null {
  const words = searchWords(query);
  if (!words.length) return null;
  let total = 0;
  const out = boxes.map((box) => {
    const hits: BoxHits = new Map();
    // Sorted by Learning status, a box draws no Mini-Groups: their names are not on screen.
    const groupsShown = !sortedByStatus(box, opts.showStatus ?? true);
    box.links.forEach((link, index) => {
      const shownUrl = prettyUrl(link.url);
      const group = link.subgroup !== undefined && box.subgroups?.includes(link.subgroup) ? link.subgroup : undefined;
      const seen = [link.label ?? shownUrl, shownUrl.split("/")[0], link.tag, box.title, groupsShown ? group : undefined]
        .filter((s): s is string => !!s)
        .map(foldCase);
      const unseen: SearchReason[] = [];
      const add = (label: SearchReason["label"], text: string | undefined) => {
        if (text) unseen.push({ label, text });
      };
      add("Page title", opts.titleOf?.(link.url));
      add("Mini-Group", groupsShown ? undefined : group);
      add("Note", link.note);
      for (const a of plainAddress(link.url)) add("Address", a);
      const why = new Set<SearchReason>();
      for (const w of words) {
        if (seen.some((s) => s.includes(w))) continue;
        const r = unseen.find((u) => foldCase(u.text).includes(w));
        if (!r) return; // this word is nowhere: not a match
        why.add(r);
      }
      hits.set(index, [...why]);
    });
    total += hits.size;
    return hits;
  });
  return { words, total, boxes: out };
}

/** Where `words` are in `text`: [start, end) pairs in order, overlapping and touching ones joined. */
export function matchRanges(text: string, words: readonly string[]): Array<[number, number]> {
  const hay = foldCase(text);
  const all: Array<[number, number]> = [];
  for (const w of words) {
    if (!w) continue;
    for (let i = hay.indexOf(w); i >= 0; i = hay.indexOf(w, i + w.length)) all.push([i, i + w.length]);
  }
  all.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Array<[number, number]> = [];
  for (const [from, to] of all) {
    const last = out[out.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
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

// --- Paste where the pointer is (spec 2026-12-06): "only links", the same-link key, duplicates ---

/** Every ```link-library fence; group 1 is its inner JSON. A fresh regex per call (it is /g). */
export const fenceRe = (): RegExp => /```link-library[ \t]*\r?\n([\s\S]*?)\r?\n```/g;

// Any line break a clipboard may hold. Built from char codes: a raw U+2028 / U+2029 inside a
// regex literal is a syntax error, and an editor may not show one at all.
const LINE_BREAK = new RegExp(`\\r\\n|\\r|\\n|${String.fromCharCode(0x2028)}|${String.fromCharCode(0x2029)}`);
const textLines = (text: string): string[] => text.split(LINE_BREAK).map((l) => l.trim()).filter(Boolean);
// `- `, `* `, `+ `, `1. `, `1) `, then an optional task box `[ ] ` / `[x] `: a list copied from a note.
const LIST_MARKER = /^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;

/** http or https, whatever the host (an address typed with its scheme may be `http://nas:5000`). */
function hasWebScheme(url: string): boolean {
  try {
    return /^https?:$/i.test(new URL(url).protocol);
  } catch {
    return false;
  }
}

/**
 * One line as a link (after a list marker): `[Label](URL)`, `URL | Label`, `<URL>`, or a bare URL /
 * host. `addressOnly` (a paste under the pointer): a line with no http(s):// must start with www.
 * or have a path, so a copied file name (README.md, notes.txt) is not taken for a website.
 */
export function readLinkLine(line: string, addressOnly = false): LinkItem | null {
  const s = line.trim().replace(LIST_MARKER, "");
  // A tab title may hold brackets and parentheses ("[Bug]: …", "Foo (bar) - Wikipedia"), escaped or
  // not. A label holding "](" is two links on one line, not one.
  const md = s.match(/^\[(.+)\]\((https?:\/\/\S+)\)$/);
  if (md) {
    if (md[1].includes("](") || !hasWebScheme(md[2])) return null;
    return { url: md[2], label: md[1].replace(/\\([[\]()])/g, "$1") };
  }
  // Anything after a second "|" is ignored (it used to be per-link tags).
  const [urlPart, labelPart] = s.split("|").map((p) => p.trim());
  const bare = urlPart.replace(/^[<"']+|[>"']+$/g, "");
  if (!bare || /\s/.test(bare)) return null;
  const url = normalizeUrl(bare);
  // Typed with http(s):// = meant as an address, so a home-lab or intranet host (no dot) passes.
  // Without a scheme the host must look real (a dot with something on both sides, or localhost),
  // so a single word or a relative path (./README.md) is not a link.
  if (/^https?:\/\//i.test(bare)) {
    if (!hasWebScheme(url)) return null;
  } else {
    if (!isWebUrl(url) || new URL(url).hostname.split(".").some((part) => !part)) return null;
    if (addressOnly && !/^www\./i.test(bare) && !bare.includes("/")) return null;
  }
  return labelPart ? { url, label: labelPart } : { url };
}

/** All of `text` as links (a paste under the pointer: addresses only), or the first line that is
 * not one (`""` = no text at all). */
export function readOnlyLinks(text: string): { links: LinkItem[] } | { bad: string } {
  const lines = textLines(text);
  if (!lines.length) return { bad: "" };
  const links: LinkItem[] = [];
  for (const line of lines) {
    const link = readLinkLine(line, true);
    if (!link) return { bad: line };
    links.push(link);
  }
  return { links };
}

/** The lines of `text` that are links, and how many were not (the Add Link dialog is lenient). */
export function readSomeLinks(text: string): { links: LinkItem[]; skipped: number } {
  const links: LinkItem[] = [];
  let skipped = 0;
  for (const line of textLines(text)) {
    const link = readLinkLine(line);
    if (link) links.push(link);
    else skipped++;
  }
  return { links, skipped };
}

/** The Notice when a paste is refused: it names the first line that is not a link. */
export function notLinkNotice(bad: string): string {
  if (!bad) return "Link Library: nothing added. Only web links can be pasted here, one per line.";
  return `Link Library: nothing added. This line is not a link: "${bad.length > 40 ? `${bad.slice(0, 40)}…` : bad}"`;
}

/** The same link even when written a little differently: no scheme, no `www.`, no trailing `/`, no `#…`. */
export function sameLinkKey(url: string): string {
  try {
    const u = new URL(url.trim());
    return u.host.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "") + u.search;
  } catch {
    return url.trim();
  }
}

/** Where a saved link is: its note (path), library (boxes in a library only), box and listed Mini-Group. */
export interface SavedPlace {
  note: string;
  library?: string;
  box: string;
  subgroup?: string;
  url: string;
  label?: string;
}

/** Every link saved in `text` (one note), with its place. A malformed fence is skipped. */
export function linkPlaces(note: string, text: string): SavedPlace[] {
  const out: SavedPlace[] = [];
  const re = fenceRe();
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    let fence: ReturnType<typeof parseFence>;
    try {
      fence = parseFence(m[1] || "");
    } catch {
      continue;
    }
    const library = fence.kind === "library" ? (fence.library.title ?? "Link Library") : undefined;
    for (const box of fence.kind === "library" ? fence.library.boxes : [fence.box]) {
      for (const l of box.links) {
        const p: SavedPlace = { note, box: box.title ?? "Untitled box", url: l.url };
        if (library !== undefined) p.library = library;
        // A Mini-Group the box does not list renders as ungrouped, so it is not named.
        if (l.subgroup && box.subgroups?.includes(l.subgroup)) p.subgroup = l.subgroup;
        if (l.label) p.label = l.label;
        out.push(p);
      }
    }
  }
  return out;
}

/** The parts of a place the popup shows on one line: the note's name only when it is another
 * note; the library is left to the full path (`placeLabel`) in the tooltip. */
export function shortPlace(p: Pick<SavedPlace, "note" | "box" | "subgroup">, fromNote: string): { note?: string; box: string; subgroup?: string } {
  const out: { note?: string; box: string; subgroup?: string } = { box: p.box };
  if (p.note !== fromNote) out.note = (p.note.split("/").pop() ?? p.note).replace(/\.md$/i, "");
  if (p.subgroup) out.subgroup = p.subgroup;
  return out;
}

/** `Box: … › Mini-Group: …`; a place in another note starts with `Note: … › Library: …`. */
export function placeLabel(p: Pick<SavedPlace, "note" | "library" | "box" | "subgroup">, fromNote: string): string {
  const parts: string[] = [];
  const short = shortPlace(p, fromNote);
  if (short.note !== undefined) {
    parts.push(`Note: ${short.note}`);
    if (p.library !== undefined) parts.push(`Library: ${p.library}`);
  }
  parts.push(`Box: ${p.box}`);
  if (p.subgroup) parts.push(`Mini-Group: ${p.subgroup}`);
  return parts.join(" › ");
}

/**
 * Sort links being added: already in the target box (`here`), saved somewhere else (`elsewhere`,
 * per `savedAt`), or new (`fresh`). A repeat within `incoming` keeps its first copy; order is kept.
 */
export function splitDuplicates<P>(
  incoming: LinkItem[],
  target: LinkItem[],
  savedAt: (key: string) => P[]
): { fresh: LinkItem[]; here: Array<{ link: LinkItem; saved: LinkItem }>; elsewhere: Array<{ link: LinkItem; places: P[] }> } {
  const mine = new Map<string, LinkItem>();
  for (const l of target) {
    const k = sameLinkKey(l.url);
    if (!mine.has(k)) mine.set(k, l);
  }
  const seen = new Set<string>();
  const fresh: LinkItem[] = [];
  const here: Array<{ link: LinkItem; saved: LinkItem }> = [];
  const elsewhere: Array<{ link: LinkItem; places: P[] }> = [];
  for (const link of incoming) {
    const k = sameLinkKey(link.url);
    if (seen.has(k)) continue;
    seen.add(k);
    const saved = mine.get(k);
    if (saved) {
      here.push({ link, saved });
      continue;
    }
    const places = savedAt(k);
    if (places.length) elsewhere.push({ link, places });
    else fresh.push(link);
  }
  return { fresh, here, elsewhere };
}

const countLinks = (n: number) => `${n} ${n === 1 ? "link" : "links"}`;

/** The paste popup's line under its title: `1 new, 1 in another box, 1 already here`. */
export function pasteSummary(fresh: number, elsewhere: number, here: number): string {
  return [
    fresh && `${fresh} new`,
    elsewhere && `${elsewhere} in ${elsewhere === 1 ? "another box" : "other boxes"}`,
    here && `${here} already here`
  ].filter(Boolean).join(", ");
}

/** The paste popup's button: what it will add (`Add 0 links`, greyed, when nothing is ticked:
 * Cancel sits beside it, so a `Done` there would be a second way to close). */
export function addButton(n: number): string {
  return `Add ${countLinks(n)}`;
}

/**
 * The scroll net's test (spec 2026-12-12): after a save, did the note jump to the very bottom by
 * itself? Yes when the scroll lands within 2 px of the bottom, from more than half a screen above
 * it, nobody gave scroll input in the 300 ms before (wheel, touch, a key, a press) and Auto collapse
 * did not move it, and the page did not get shorter (that is the browser clamping, not a jump).
 */
export function isScrollJump(s: {
  prevTop: number;
  top: number;
  max: number;
  prevMax: number;
  view: number;
  msSinceInput: number;
  msSinceShift: number;
}): boolean {
  if (s.msSinceInput < 300 || s.msSinceShift < 300) return false;
  if (s.max < s.prevMax - 4) return false;
  return s.max - s.top <= 2 && s.max - s.prevTop > s.view / 2;
}

/**
 * Shift+click on a row, as in a file list: what is picked afterwards. `order` = the link indices as
 * the rows show on screen; `base` = what was picked when `anchor` was set, so a second Shift+click
 * from the same anchor redraws the run (it can shrink). No anchor on screen: just `target` is added.
 */
export function pickRange(order: number[], anchor: number | null, target: number, base: Iterable<number>): Set<number> {
  const out = new Set(base);
  const to = order.indexOf(target);
  if (to < 0) return out;
  const from = anchor === null ? -1 : order.indexOf(anchor);
  if (from < 0) return out.add(target);
  for (const i of order.slice(Math.min(from, to), Math.max(from, to) + 1)) out.add(i);
  return out;
}

/** The Notice after links are added, the same for every way of adding. */
export function addedNotice(n: number, boxTitle: string | undefined, subgroup?: string): string {
  const into = subgroup ? `Mini-Group '${subgroup}'` : boxTitle ? `'${boxTitle}'` : "box";
  return `Link Library: Added ${countLinks(n)} to ${into}`;
}

// --- Tag colours (spec 2026-12-10): a hue and a tone; this table drives the CSS and the checks ---

export type TagTone = "soft" | "normal" | "strong";
export type Hsl = [number, number, number];
type ToneModes = Record<"dark" | "light", { fill: [number, number]; ink: [number, number] }>;

/** [saturation, lightness] of a tag's fill and ink, per tone and mode. Normal is the 1.0 formula. */
export const TAG_TONES: Record<TagTone, ToneModes> = {
  soft: { dark: { fill: [14, 21], ink: [38, 78] }, light: { fill: [32, 94], ink: [32, 32] } },
  normal: { dark: { fill: [28, 25], ink: [70, 82] }, light: { fill: [60, 90], ink: [55, 30] } },
  strong: { dark: { fill: [52, 27], ink: [90, 91] }, light: { fill: [80, 84], ink: [75, 24] } }
};

/**
 * A tag's fill and ink as hsl triples. Normal in Light dips under 4.5:1 for yellow (hues 56–76,
 * lowest 4.27:1), which the rainbow bar can reach: its ink lightness is 27% there (lowest 5.06:1).
 */
export function tagColours(hue: number, tone: TagTone, mode: "light" | "dark"): { fill: Hsl; ink: Hsl } {
  const t = TAG_TONES[tone][mode];
  const yellowFix = tone === "normal" && mode === "light" && hue >= 56 && hue <= 76;
  return { fill: [hue, t.fill[0], t.fill[1]], ink: [hue, t.ink[0], yellowFix ? 27 : t.ink[1]] };
}

const HUE_NAMES = ["Red", "Vermilion", "Orange", "Amber", "Yellow", "Lime", "Chartreuse", "Leaf", "Green", "Emerald", "Jade", "Mint",
  "Teal", "Cyan", "Sky", "Azure", "Blue", "Indigo", "Violet", "Purple", "Magenta", "Fuchsia", "Pink", "Rose"];

/** A name for a hue, one per 15°. */
export function hueName(hue: number): string {
  return HUE_NAMES[Math.round(hue / 15) % HUE_NAMES.length];
}

/** The hex code of a hue's colour, `hsl(hue 65% 55%)` (the colour bar's and the dots' colour). */
export function hueHex(hue: number): string {
  const s = 0.65, l = 0.55;
  const k = (n: number) => (n + hue / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
  return "#" + [0, 8, 4].map((n) => channel(n).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** A tag's tone from `data.json` `tagTones`: only its own "soft" / "strong" count; anything else is Normal. */
export function toneOf(tones: Record<string, unknown>, tag: string): TagTone {
  const v = ownEntry(tones, tag);
  return v === "soft" || v === "strong" ? v : "normal";
}

// --- Edit Tags as one field of pills, and where each tag is used (spec 2026-12-10) ---

/**
 * Add what was typed (Enter or a comma) to the picked tags: split on commas, trimmed, a known tag
 * keeps its spelling, a tag already picked is not added twice, and nothing goes past `max`.
 * `left` is what did not fit (kept in the field), "" when everything fit.
 */
export function commitTypedTags(picked: string[], typed: string, known: string[], max: number = MAX_TAGS): { picked: string[]; left: string } {
  const out = [...picked];
  const left: string[] = [];
  for (const part of typed.split(",").map((s) => s.trim()).filter(Boolean)) {
    const name = known.find((k) => k.toLowerCase() === part.toLowerCase()) ?? part;
    if (out.some((p) => p.toLowerCase() === name.toLowerCase())) continue;
    if (out.length >= max) left.push(part);
    else out.push(name);
  }
  return { picked: out, left: left.join(", ") };
}

/** The tags whose name contains what was typed (case ignored); all of them for an empty field. */
export function matchingTags(all: string[], typed: string): string[] {
  const q = typed.trim().toLowerCase();
  return q ? all.filter((t) => t.toLowerCase().includes(q)) : all;
}

/** The picked tags after renames / merges made in Manage tags, in order; a merge leaves one. */
export function renamePicked(picked: string[], renames: Array<[string, string]>): string[] {
  let out = picked;
  for (const [from, to] of renames) out = out.map((t) => (t === from ? to : t));
  return [...new Set(out)];
}

/** The other tag a rename to `typed` would merge into (case ignored); never `current` itself, so a
 * case-only rename (Tool → tool) is a rename. */
export function mergeTarget(tags: string[], current: string, typed: string): string | null {
  const q = typed.trim().toLowerCase();
  return tags.find((t) => t !== current && t.toLowerCase() === q) ?? null;
}

/** One box, Mini-Group or link that carries a tag. `link` = the link's name, for a link tag. */
export interface TagPlace {
  tag: string;
  note: string;
  box: string;
  subgroup?: string;
  link?: string;
}

/** A link's name on screen when it has no label: host without `www.` + path without the trailing slash. */
export function prettyUrl(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/$/, "");
  } catch {
    return url;
  }
}

/**
 * Set a link's one tag (spec "The link tag"): trimmed; `null` or blank removes the key. Other keys
 * kept; the same array back when nothing changes (no write).
 */
export function withLinkTag(links: LinkItem[], index: number, tag: string | null): LinkItem[] {
  const link = links[index];
  if (!link) return links;
  const next = tag?.trim() || null;
  if ((link.tag ?? null) === next) return links;
  const { tag: _old, ...rest } = link;
  const out = [...links];
  out[index] = next ? { ...rest, tag: next } : rest;
  return out;
}

/** What the picker's field sets as the link's tag: Edit Tags' rule (commitTypedTags) for one tag; null = nothing. */
export function linkTagFromTyped(typed: string, known: string[]): string | null {
  return commitTypedTags([], typed, known, 1).picked[0] ?? null;
}

/** Every box, Mini-Group and link tag in one note, fence by fence. A malformed fence is skipped. */
export function tagPlaces(note: string, text: string): TagPlace[] {
  const out: TagPlace[] = [];
  const re = fenceRe();
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    let fence: ReturnType<typeof parseFence>;
    try {
      fence = parseFence(m[1] || "");
    } catch {
      continue;
    }
    for (const box of fence.kind === "library" ? fence.library.boxes : [fence.box]) {
      const title = box.title ?? "Untitled box";
      for (const tag of box.tags ?? []) out.push({ tag, note, box: title });
      for (const [subgroup, tags] of Object.entries(box.subgroupTags ?? {})) {
        for (const tag of tags) out.push({ tag, note, box: title, subgroup });
      }
      for (const l of box.links) if (l.tag) out.push({ tag: l.tag, note, box: title, link: l.label ?? prettyUrl(l.url) });
    }
  }
  return out;
}

/**
 * A top-level fence only: it opens at a line start and closes on a line that is exactly the fence.
 * fenceRe is not anchored, so a block nested in a callout (`> ```…`) or a list (an indented
 * closing fence) runs on and swallows the next block (final review I1).
 * ponytail: only Edit Tags' live save uses it; fenceRe's other users (rename, counts, the duplicate
 * scan) keep the old blind spot until they move to this one.
 */
const topFenceRe = (): RegExp => /^```link-library[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*\r?$/gm;

/** Which top-level fence of the note (0-based, in order) opens on line `lineStart` (0-based); -1 if none. */
export function fenceOrdinalAt(text: string, lineStart: number): number {
  const re = topFenceRe();
  let m: RegExpExecArray | null;
  for (let i = 0; (m = re.exec(text)) !== null; i++) {
    if (text.slice(0, m.index).split("\n").length - 1 === lineStart) return i;
  }
  return -1;
}

const BOX_MOVED = "the box moved or was removed — reopen the tags and try again";

/**
 * Set the tags of a box / Mini-Group in the note as it is now (Edit Tags' Save): re-read fence
 * `at.ordinal`, check the box at `at.boxIndex` (null = a standalone box) still has the title it
 * had when the dialog opened, and rewrite only that fence. Anything else is refused, never guessed.
 */
export function applyGroupTagsInNote(
  text: string,
  at: { ordinal: number; boxIndex: number | null; title: string | undefined },
  subgroup: string | undefined,
  tags: string[]
): { text: string; source: string } | { error: string } {
  const re = topFenceRe();
  let m: RegExpExecArray | null;
  for (let i = 0; (m = re.exec(text)) !== null; i++) {
    if (i !== at.ordinal) continue;
    let fence: ReturnType<typeof parseFence>;
    try {
      fence = parseFence(m[1] || "");
    } catch {
      return { error: "the block no longer parses — nothing written" };
    }
    let next: unknown;
    if (at.boxIndex === null) {
      if (fence.kind === "library" || fence.box.title !== at.title) return { error: BOX_MOVED };
      next = setGroupTags(fence.box, subgroup, tags);
    } else {
      if (fence.kind !== "library") return { error: BOX_MOVED };
      const boxes = fence.library.boxes;
      // ponytail: the title is the check; two boxes with one title swapped meanwhile would pass.
      // A box id in the fence would close that, at the cost of a format change.
      if (at.boxIndex >= boxes.length || boxes[at.boxIndex].title !== at.title) return { error: BOX_MOVED };
      next = { ...fence.library, boxes: boxes.map((b, j) => (j === at.boxIndex ? setGroupTags(b, subgroup, tags) : b)) };
    }
    const source = serializeFence(next); // the new inner JSON (main.ts keeps the block's height across the re-render with it)
    return { text: text.slice(0, m.index) + "```link-library\n" + source + "\n```" + text.slice(m.index + m[0].length), source };
  }
  return { error: BOX_MOVED };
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

/** Every tag in the box: its own, its Mini-Groups' and its links' (with repeats). */
export function allTagsInBox(box: LibraryConfig): string[] {
  return [...allGroupTags(box), ...box.links.flatMap((l) => (l.tag ? [l.tag] : []))];
}

/**
 * Rename a tag on the box, its Mini-Groups and its links (a link's `tag`; an old `tags` array is
 * left alone). `count` = how many groups and links changed (0 = untouched, same `box`).
 */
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
  const links = box.links.map((l) => {
    if (l.tag !== oldName) return l;
    count++;
    return { ...l, tag: newName };
  });
  if (!count) return { box, count: 0 };
  return { box: { ...box, links, ...(tags ? { tags } : {}), ...(subgroupTags ? { subgroupTags } : {}) }, count };
}

// --- Learning statuses: one list (spec 2026-12-10 "Manage status"), kept in data.json ---

/** One of the four original colours (today's tokens, the same in every theme) or a hue 0–359 drawn like a tag at tone Normal. */
export type StatusColour = "blue" | "yellow" | "green" | "grey" | number;
/** A Learning status. `id` is what a link stores in `status` and never changes; the rest is display. */
export interface StatusDef {
  id: string;
  name: string;
  icon: string;
  colour: StatusColour;
}

/** Today's four, in today's click order. In progress is also what a link with no `status` key has. */
export const BUILTIN_STATUSES: readonly StatusDef[] = [
  { id: "in-progress", name: "In progress", icon: "loader", colour: "blue" },
  { id: "extracted", name: "Extracted", icon: "lightbulb", colour: "yellow" },
  { id: "done", name: "Done", icon: "check", colour: "green" },
  { id: "archived", name: "Archived", icon: "archive", colour: "grey" }
];
/** Edit Link shows the statuses four to a row: eight is two full rows. */
export const MAX_STATUSES = 8;

const COLOUR_NAMES = ["blue", "yellow", "green", "grey"];
const isStatusColour = (c: unknown): c is StatusColour =>
  (typeof c === "string" && COLOUR_NAMES.includes(c)) || (Number.isInteger(c) && (c as number) >= 0 && (c as number) <= 359);

/**
 * The status list from `data.json` `statuses`. A hand-edit can leave anything there, so only whole,
 * valid entries are kept (in order, the first of a repeated id or name, at most MAX_STATUSES), and
 * `unknown` is never an id: it is what `statusOf` answers for a value it does not know. Nothing
 * valid = today's four (a copy, so editing the result never touches the built-ins).
 */
export function readStatusList(raw: unknown): StatusDef[] {
  const out: StatusDef[] = [];
  for (const e of Array.isArray(raw) ? raw : []) {
    if (out.length >= MAX_STATUSES) break;
    if (!e || typeof e !== "object") continue;
    const { id, name, icon, colour } = e as Record<string, unknown>;
    if (typeof id !== "string" || !id || id === "unknown" || out.some((s) => s.id === id)) continue;
    if (typeof name !== "string" || !name.trim() || out.some((s) => s.name.toLowerCase() === name.trim().toLowerCase())) continue;
    if (typeof icon !== "string" || !icon || !isStatusColour(colour)) continue;
    out.push({ id, name: name.trim(), icon, colour });
  }
  return out.length ? out : BUILTIN_STATUSES.map((s) => ({ ...s }));
}

/** The status new links get: the saved one while it is listed, else In progress while listed, else the first. */
export function readDefaultStatus(list: readonly StatusDef[], raw: unknown): string {
  if (typeof raw === "string" && list.some((s) => s.id === raw)) return raw;
  return list.some((s) => s.id === "in-progress") ? "in-progress" : list[0].id;
}

/**
 * Effective status: an id from `list`, or "unknown". Absent = in-progress, but only while that status
 * is in the list: once it is deleted, a keyless link is unknown, never taken to be the default (which
 * would be silently wrong). A value the list doesn't have — written by a newer version, a status
 * deleted while its note could not be rewritten, or a hand-edit typo — is "unknown" too: reporting it
 * as something else would be wrong, and the next click would overwrite it. The stored value itself is
 * left alone (see `cycleLinkStatus`).
 */
export function statusOf(link: LinkItem, list: readonly StatusDef[]): string {
  const id = link.status ?? "in-progress";
  return list.some((s) => s.id === id) ? id : "unknown";
}

/** The status one click after `id`, in the list's order, wrapping; an id not listed goes to the first. */
export function nextStatusId(list: readonly StatusDef[], id: string): string {
  const i = list.findIndex((s) => s.id === id);
  return list[(i + 1) % list.length].id;
}

/** How many of `links` carry each listed status (every id present, zeros too), how many are unknown, and the total. */
export function countStatuses(
  links: LinkItem[],
  list: readonly StatusDef[]
): { total: number; byId: Record<string, number>; unknown: number } {
  const byId: Record<string, number> = Object.fromEntries(list.map((s) => [s.id, 0]));
  let unknown = 0;
  for (const l of links) {
    const s = statusOf(l, list);
    if (s === "unknown") unknown++;
    else byId[s]++;
  }
  return { total: links.length, byId, unknown };
}

/**
 * Advance the link at `index` one step down `list`, wrapping. In-progress is stored by REMOVING the
 * key (absent = default), so the JSON stays minimal and old fences never need a migration. Every
 * other field is kept untouched.
 *
 * A status the list doesn't have is NOT advanced: the input array comes back as-is, so the caller
 * writes nothing and the value stays on disk.
 */
export function cycleLinkStatus(links: LinkItem[], index: number, list: readonly StatusDef[]): LinkItem[] {
  const target = links[index];
  const cur = target ? statusOf(target, list) : "unknown";
  if (cur === "unknown") return links;
  const next = nextStatusId(list, cur);
  if (next === cur) return links; // a one-status list: nothing to change, nothing to write
  return links.map((l, i) => {
    if (i !== index) return l;
    const { status: _old, ...rest } = l;
    return next === "in-progress" ? rest : { ...rest, status: next };
  });
}

/** Set a link's status (Edit Link's Status buttons) by the store rule: In progress = no key. Same link back when unchanged. */
export function withLinkStatus(link: LinkItem, id: string): LinkItem {
  if ((link.status ?? "in-progress") === id) return link;
  const { status: _old, ...rest } = link;
  return id === "in-progress" ? rest : { ...rest, status: id };
}

/** A new link takes the default status, written in; In progress is the absent key (today's notes stay as they are). */
export function withNewLinkStatus(link: LinkItem, defaultId: string): LinkItem {
  if (link.status !== undefined || defaultId === "in-progress") return link;
  return { ...link, status: defaultId };
}

// --- Sort by Learning status (spec "Sort by Learning status") ---

/** The box shows one section per status: stored as sorted, and Learning status is on (off shows its Mini-Groups, key kept). */
export function sortedByStatus(box: LibraryConfig, showStatus: boolean): boolean {
  return showStatus && box.groupBy === "status";
}

/** The switch: ON stores `groupBy: "status"`, OFF removes the key; every other key kept. */
export function withGroupBy(box: LibraryConfig, on: boolean): LibraryConfig {
  const { groupBy: _old, ...rest } = box;
  return on ? { ...rest, groupBy: "status" } : rest;
}

/**
 * The sections of a box sorted by status: one per listed status in the list's order (empty ones too),
 * each with its links' indices in array order; then Unknown, only when a link's status is not listed.
 */
export function statusSections(
  links: LinkItem[],
  list: readonly StatusDef[]
): Array<{ key: string; def: StatusDef | null; indices: number[] }> {
  const byKey = new Map<string, number[]>([...list.map((s) => [s.id, [] as number[]] as const), ["unknown", []]]);
  links.forEach((l, i) => byKey.get(statusOf(l, list))?.push(i));
  const out: Array<{ key: string; def: StatusDef | null; indices: number[] }> = list.map((s) => ({ key: s.id, def: s, indices: byKey.get(s.id) ?? [] }));
  const unknown = byKey.get("unknown") ?? [];
  if (unknown.length) out.push({ key: "unknown", def: null, indices: unknown });
  return out;
}

/**
 * Per-box UI state keyed `${prefix}:${box}:${rest}` (main.ts's section folds) after the boxes of one
 * library were removed or moved: `newOf(old)` = where box `old` is now, -1 = gone. Other blocks' keys
 * are left alone. Mutates `map`.
 */
export function remapBoxKeys<V>(map: Map<string, V>, prefix: string, newOf: (old: number) => number): void {
  const head = `${prefix}:`;
  const mine: Array<[number, string, V]> = [];
  for (const [k, v] of map) {
    const m = k.startsWith(head) ? /^(\d+):(.*)$/s.exec(k.slice(head.length)) : null;
    if (m) mine.push([Number(m[1]), m[2], v]);
  }
  for (const [box, rest] of mine) map.delete(`${head}${box}:${rest}`);
  for (const [box, rest, v] of mine) {
    const to = newOf(box);
    if (to >= 0) map.set(`${head}${to}:${rest}`, v);
  }
}

// --- Manage status (spec "Manage status"): ids from names, what a note holds, the rewrite on delete ---

/** A status id from its name: lower case, letters of any script with their marks and digits kept, the rest `-`. */
export function slugStatusId(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "") || "status"
  );
}

/**
 * The id a status gets at its first Save. A built-in made again after it was deleted (its name slugs to
 * its id and the list no longer has it) gets that id back (Willy 2026-12-13): the links still holding it
 * — or for In progress, holding no status — are its links again, and an older build reads the id the
 * same way. Any other name never takes a built-in id, `unknown`, an id in the list, or a `status` value
 * found in the notes (so a link left with an old id never takes on a new meaning).
 */
export function newStatusId(name: string, listIds: Iterable<string>, noteValues: Iterable<string>): string {
  const listed = new Set(listIds);
  const base = slugStatusId(name);
  if (BUILTIN_STATUSES.some((s) => s.id === base) && !listed.has(base)) return base;
  const used = new Set([...listed, ...noteValues, ...BUILTIN_STATUSES.map((s) => s.id), "unknown"]);
  let id = base;
  for (let k = 2; used.has(id); k++) id = `${base}-${k}`;
  return id;
}

/**
 * A line that opens a link-library block: the fence alone on its line, at the start or after what a
 * callout (`>`) or a list (`-`, `1.`, indent) puts before it. Prose that names the fence inside a
 * sentence (Willy's links note does) is not a block.
 */
const blockOpenRe = (): RegExp => /^[ \t]*(?:>[ \t]?)*[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?```link-library[ \t]*\r?$/gm;

/** Every link-library block in a note the top-level scan does not read: nested (in a callout or a list), or not parsing. */
function blindBlocks(text: string, parsed: Set<number>): string[] {
  const out: string[] = [];
  const re = blockOpenRe();
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (parsed.has(m.index)) continue;
    const close = text.indexOf("```", m.index + m[0].length);
    out.push(text.slice(m.index, close === -1 ? text.length : close + 3));
  }
  return out;
}

/** Each top-level block of a note: where it starts, its source, and its parsed fence (null when it does not parse). */
function topBlocks(text: string): Array<{ at: number; whole: string; fence: ReturnType<typeof parseFence> | null }> {
  const out: Array<{ at: number; whole: string; fence: ReturnType<typeof parseFence> | null }> = [];
  const re = topFenceRe();
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    let fence: ReturnType<typeof parseFence> | null = null;
    try {
      fence = parseFence(m[1] || "");
    } catch {
      fence = null;
    }
    out.push({ at: m.index, whole: m[0], fence });
  }
  return out;
}

/**
 * What one note holds by status, over its top-level blocks: how many links store each `status` value
 * and how many store none. `blind` = the raw text of every block it cannot read (nested in a callout
 * or a list, which the top-level scan skips, or not parsing): a delete must not trust those.
 */
export function noteStatusUse(text: string): { byValue: Record<string, number>; keyless: number; blind: string[] } {
  // A Map, not an object: a status written as "constructor" or "__proto__" must count as itself.
  const byValue = new Map<string, number>();
  let keyless = 0;
  const blocks = topBlocks(text);
  for (const b of blocks) {
    for (const box of b.fence ? boxesOf(b.fence) : []) {
      for (const l of box.links) {
        if (l.status === undefined) keyless++;
        else byValue.set(l.status, (byValue.get(l.status) ?? 0) + 1);
      }
    }
  }
  const read = new Set(blocks.filter((b) => b.fence).map((b) => b.at));
  return { byValue: Object.fromEntries(byValue), keyless, blind: blindBlocks(text, read) };
}

/**
 * Delete status `id` in one note: every link storing it (and every keyless link when `id` is
 * in-progress, the absent key's meaning) gets `toId`, in-progress by removing the key; other keys kept;
 * only blocks that change are rewritten. `{ blind: true }` and nothing changed when a block this scan
 * cannot read may hold the status (it names `"id"`, or any blind block for in-progress): the status then
 * stays in the list and the note is named, never a link left on a deleted status unseen.
 */
export function deleteStatusInNote(text: string, id: string, toId: string): { text: string; moved: number } | { blind: true } {
  const blocks = topBlocks(text);
  const blind = blindBlocks(text, new Set(blocks.filter((b) => b.fence).map((b) => b.at)));
  if (id === "in-progress" ? blind.length > 0 : blind.some((b) => b.includes(JSON.stringify(id)))) return { blind: true };
  let moved = 0;
  const move = (box: LibraryConfig): LibraryConfig => {
    let n = 0;
    const links = box.links.map((l) => {
      if (l.status !== id && !(id === "in-progress" && l.status === undefined)) return l;
      n++;
      const { status: _old, ...rest } = l;
      return toId === "in-progress" ? rest : { ...rest, status: toId };
    });
    moved += n;
    return n ? { ...box, links } : box;
  };
  let out = "";
  let last = 0;
  for (const b of blocks) {
    if (!b.fence) continue;
    const before = moved;
    const next = b.fence.kind === "library" ? { ...b.fence.library, boxes: b.fence.library.boxes.map(move) } : move(b.fence.box);
    if (moved === before) continue;
    out += text.slice(last, b.at) + "```link-library\n" + serializeFence(next) + "\n```";
    last = b.at + b.whole.length;
  }
  return moved ? { text: out + text.slice(last), moved } : { text, moved: 0 };
}
