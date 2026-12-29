// Self-check for src/linkOps.ts — the pure reorder/bulk-edit transforms, the
// highest-risk logic in the sub-group + bulk-edit features (index math that
// would silently corrupt data if wrong). No framework: bundle with esbuild
// (already a devDependency) and assert with node:assert/strict.
import esbuild from "esbuild";
import { writeFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";

const result = esbuild.buildSync({
  entryPoints: [path.join(process.cwd(), "src/linkOps.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  target: "node18"
});

const dir = mkdtempSync(path.join(tmpdir(), "vll-selfcheck-"));
const outFile = path.join(dir, "linkOps.mjs");
writeFileSync(outFile, result.outputFiles[0].text);
const {
  moveLinks, moveLinksAcross, reorderBoxes, librarySummary, linksToUrlList, isWebUrl, normalizeUrl,
  getGroupTags, setGroupTags, renameSubgroupTags, allGroupTags, renameTagInGroups, withLinkTag, linkTagFromTyped, allTagsInBox, prettyUrl, withLinkStatus,
  statusOf, nextStatusId, cycleLinkStatus, ungroupedIndices, countStatuses, withoutLines, linkLibraryBlockAt, webMediaOnly,
  BUILTIN_STATUSES, readStatusList, readDefaultStatus, withNewLinkStatus,
  slugStatusId, newStatusId, noteStatusUse, deleteStatusInNote, sortedByStatus, withGroupBy, statusSections, remapBoxKeys,
  readOnlyLinks, readSomeLinks, readLinkLine, notLinkNotice, sameLinkKey, linkPlaces, placeLabel, splitDuplicates,
  pasteSummary, addButton, shortPlace, addedNotice, pickRange, isScrollJump,
  tagColours, hueHex, hueName, toneOf,
  commitTypedTags, matchingTags, renamePicked, mergeTarget, tagPlaces,
  fenceRe, fenceOrdinalAt, applyGroupTagsInNote,
  searchWords, searchLibrary, matchRanges
} = await import(outFile);
const BUILT = BUILTIN_STATUSES; // today's four statuses, the list every status check below reads

// schema.ts too — serializeFence's compact-when-large branch decides the stored
// format that keeps a big fence rendering in Live Preview, so it's worth guarding.
const schemaBuild = esbuild.buildSync({
  entryPoints: [path.join(process.cwd(), "src/schema.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  target: "node18"
});
const schemaFile = path.join(dir, "schema.mjs");
writeFileSync(schemaFile, schemaBuild.outputFiles[0].text);
const { serializeFence, parseFence, COMPACT_LINK_THRESHOLD } = await import(schemaFile);

// skins.ts — the Theme registry: which stored values exist and what a removed one falls back to.
const skinsBuild = esbuild.buildSync({
  entryPoints: [path.join(process.cwd(), "src/skins.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  target: "node18"
});
const skinsFile = path.join(dir, "skins.mjs");
writeFileSync(skinsFile, skinsBuild.outputFiles[0].text);
const { SKINS, skinClasses, readFenceSkin } = await import(skinsFile);

// autoCollapse.ts — DOM-only, but chainAfter (where the open chain goes after a write) is pure.
const autoBuild = esbuild.buildSync({
  entryPoints: [path.join(process.cwd(), "src/autoCollapse.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  target: "node18"
});
const autoFile = path.join(dir, "autoCollapse.mjs");
writeFileSync(autoFile, autoBuild.outputFiles[0].text);
const { chainAfter } = await import(autoFile);

// cursorGuard.ts — a CodeMirror transaction filter. Bundled together with CodeMirror's own
// EditorState (one copy for both, or the filter's facet would not be the state's facet), so
// the checks below drive it with real editor states and real selection transactions.
const guardBuild = esbuild.buildSync({
  stdin: {
    contents:
      'export { cursorGuard } from "./src/cursorGuard";\nexport { isFileLoad } from "./src/fileLoad";\nexport { EditorState, EditorSelection } from "@codemirror/state";',
    resolveDir: process.cwd(),
    loader: "ts"
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  target: "node18"
});
const guardFile = path.join(dir, "cursorGuard.mjs");
writeFileSync(guardFile, guardBuild.outputFiles[0].text);
const { cursorGuard, isFileLoad, EditorState, EditorSelection } = await import(guardFile);

// Every check runs even after a failure, so one run shows everything that is broken.
let passed = 0;
const failed = [];
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (e) {
    failed.push(name);
    console.log(`NOT OK - ${name}\n    ${String(e instanceof Error ? e.message : e).split("\n")[0]}`);
  }
}

// moveLinks(links, fromIndices, targetSubgroup, beforeIndex) — beforeIndex is an ORIGINAL index (null = end).
// One link is the plain drag; several is a multi-selection dragged together. The single-link
// checks below go through the same function, as a list of one.
const moveLink = (links, fromIndex, targetSubgroup, beforeIndex) => moveLinks(links, [fromIndex], targetSubgroup, beforeIndex);
const moveLinkAcross = (boxes, fromBox, fromIndex, toBox, toSubgroup, beforeIndex) =>
  moveLinksAcross(boxes, fromBox, [fromIndex], toBox, toSubgroup, beforeIndex);
const L = (url, subgroup) => (subgroup === undefined ? { url } : { url, subgroup });

// The scroll anchor (scrollAnchor.ts) is taken only by Obsidian loading the saved text into the editor:
// one doc change tagged userEvent "set" (seen over CDP 2026-12-13). A keystroke, another plugin's edit
// or a selection move must not take it (review of c3b3c10, Important 1).
check("isFileLoad: only a document change tagged 'set' takes the scroll anchor", () => {
  const s = EditorState.create({ doc: "a\nb" });
  const change = { changes: { from: 0, insert: "x" } };
  assert.equal(isFileLoad([s.update({ ...change, userEvent: "set" })]), true);
  assert.equal(isFileLoad([s.update({ ...change, userEvent: "input.type" })]), false);
  assert.equal(isFileLoad([s.update(change)]), false);
  assert.equal(isFileLoad([s.update({ selection: { anchor: 1 }, userEvent: "set" })]), false); // no change
  assert.equal(isFileLoad([s.update({ ...change, userEvent: "input.type" }), s.update({ ...change, userEvent: "set" })]), true);
});

check("moveLink: same-list reorder, move first to the end", () => {
  const next = moveLink([L("a"), L("b"), L("c")], 0, undefined, null);
  assert.deepEqual(next.map((l) => l.url), ["b", "c", "a"]);
});

check("moveLink: reorder before an earlier index", () => {
  const next = moveLink([L("a"), L("b"), L("c")], 2, undefined, 0);
  assert.deepEqual(next.map((l) => l.url), ["c", "a", "b"]);
});

check("moveLink: beforeIndex after fromIndex is adjusted for the removal", () => {
  const next = moveLink([L("a"), L("b"), L("c")], 0, undefined, 2);
  assert.deepEqual(next.map((l) => l.url), ["b", "a", "c"]); // a sits right before c
});

check("moveLink: cross-group move stamps the target sub-group", () => {
  const next = moveLink([L("a", "g1"), L("b", "g2")], 0, "g2", null);
  assert.equal(next[1].url, "a");
  assert.equal(next[1].subgroup, "g2");
});

check("moveLink: moving to ungrouped clears the sub-group", () => {
  const next = moveLink([L("a", "g1")], 0, undefined, null);
  assert.equal(next[0].subgroup, undefined);
});

check("moveLink: out-of-range index is a no-op", () => {
  const links = [L("a")];
  assert.deepEqual(moveLink(links, 5, "g", null), links);
});

// reorderBoxes(items, order) — a Link Library box drag. order[k] = the ORIGINAL index of the box
// that ends up at position k; anything that is not a full permutation would lose or copy a box.
check("reorderBoxes: a permutation reorders", () => {
  assert.deepEqual(reorderBoxes(["a", "b", "c", "d"], [2, 0, 1, 3]), ["c", "a", "b", "d"]);
  assert.deepEqual(reorderBoxes(["a", "b"], [0, 1]), ["a", "b"]);
});
check("reorderBoxes: anything that would lose or copy a box is refused", () => {
  const four = ["a", "b", "c", "d"];
  assert.equal(reorderBoxes(four, [0, 1, 2]), null); // one missing
  assert.equal(reorderBoxes(four, [0, 1, 2, 3, 3]), null); // too long
  assert.equal(reorderBoxes(four, [0, 1, 1, 3]), null); // a repeat
  assert.equal(reorderBoxes(four, [0, 1, 2, 4]), null); // out of range
  assert.equal(reorderBoxes(four, [0, 1, 2, -1]), null);
  assert.equal(reorderBoxes(four, [0, 1, 2, 2.5]), null); // not an integer
  assert.equal(reorderBoxes(four, [0, 1, 2, NaN]), null);
});

// Several links at once (a multi-selection dragged together).
const urls = (links) => links.map((l) => l.url).join("");
check("moveLinks: scattered links land together, in the order given, before the target", () => {
  const links = ["a", "b", "c", "d", "e", "f"].map((u) => L(u));
  assert.equal(urls(moveLinks(links, [1, 3, 5], undefined, 0)), "bdface"); // to the top
  assert.equal(urls(moveLinks(links, [1, 3, 5], undefined, null)), "acebdf"); // to the end
  assert.equal(urls(moveLinks(links, [0, 4], undefined, 3)), "bcaedf"); // before "d": both removals are accounted for
  assert.equal(urls(moveLinks(links, [4, 0], undefined, 3)), "bceadf"); // the order given is the order they land in
  assert.equal(links.length, 6); // the input is not touched
  assert.equal(urls(links), "abcdef");
});
check("moveLinks: every moved link gets the target Mini-Group, links that stay keep theirs", () => {
  const links = [L("a"), L("b", "g1"), L("c", "g2"), L("d", "g1")];
  const next = moveLinks(links, [0, 2], "g1", 3); // into g1, before "d"
  assert.equal(urls(next), "bacd");
  assert.deepEqual(next.map((l) => l.subgroup), ["g1", "g1", "g1", "g1"]);
  const out = moveLinks(links, [1, 3], undefined, null); // out of g1, to the end of the box's own list
  assert.equal(urls(out), "acbd");
  assert.deepEqual(out.map((l) => l.subgroup), [undefined, "g2", undefined, undefined]);
});
check("moveLinks: a target that is itself moving means the next link that stays", () => {
  const links = ["a", "b", "c", "d"].map((u) => L(u));
  assert.equal(urls(moveLinks(links, [0, 2], undefined, 2)), "bacd"); // "before c", and c moves: before d
  assert.equal(urls(moveLinks(links, [0, 3], undefined, 3)), "bcad"); // "before d", d moves, nothing after it: the end
});
check("moveLinks: bad or repeated indices are dropped; nothing to do returns the input itself", () => {
  const links = ["a", "b", "c"].map((u) => L(u));
  assert.equal(urls(moveLinks(links, [2, 9, 2, -1, 1.5], undefined, 0)), "cab");
  assert.equal(moveLinks(links, [], undefined, 0), links);
  assert.equal(moveLinks(links, [7, 8], undefined, 0), links);
  assert.equal(moveLinks(links, [0, 1], undefined, 2), links); // already there, in that order
  assert.equal(moveLinks(links, [1, 2], undefined, null), links); // already the last two
  assert.notEqual(moveLinks(links, [1, 2], "g", null), links); // same places, but a new Mini-Group is a change
});

// moveLinksAcross(boxes, fromBox, fromIndices, toBox, toSubgroup, beforeIndex) — cross-Box drag.
const B = (links) => ({ links });

check("moveLinksAcross: several links leave their box and land together in the other one", () => {
  const boxes = [B([L("a"), L("b", "g1"), L("c"), L("d")]), B([L("x"), L("y")])];
  const next = moveLinksAcross(boxes, 0, [0, 1, 3], 1, "g9", 1); // before "y"
  assert.equal(urls(next[0].links), "c");
  assert.equal(urls(next[1].links), "xabdy");
  assert.deepEqual(next[1].links.map((l) => l.subgroup), [undefined, "g9", "g9", "g9", undefined]);
  assert.equal(urls(boxes[0].links) + urls(boxes[1].links), "abcdxy"); // the input is not touched
  assert.equal(urls(moveLinksAcross(boxes, 0, [3, 0], 1, undefined, null)[1].links), "xyda"); // order given, at the end
  assert.equal(moveLinksAcross(boxes, 0, [8, 9], 1, undefined, null), boxes); // nothing valid to move
});

check("moveLinkAcross: cross-box append to target Group Layer (ungrouped)", () => {
  const next = moveLinkAcross([B([L("a"), L("b")]), B([L("c")])], 0, 0, 1, undefined, null);
  assert.deepEqual(next[0].links.map((l) => l.url), ["b"]); // removed from source box
  assert.deepEqual(next[1].links.map((l) => l.url), ["c", "a"]); // appended to target box
  assert.equal(next[1].links[1].subgroup, undefined); // landed ungrouped
});

check("moveLinkAcross: cross-box insert before the target index (no −1 shift)", () => {
  const next = moveLinkAcross([B([L("a")]), B([L("c"), L("d")])], 0, 0, 1, undefined, 0);
  assert.deepEqual(next[1].links.map((l) => l.url), ["a", "c", "d"]); // before "c"
});

check("moveLinkAcross: cross-box stamps the target Mini-Group + clears source", () => {
  const next = moveLinkAcross([B([L("a", "g1")]), B([L("c")])], 0, 0, 1, "g2", null);
  assert.equal(next[1].links[1].url, "a");
  assert.equal(next[1].links[1].subgroup, "g2");
  assert.equal(next[0].links.length, 0);
});

check("moveLinkAcross: same box (fromBox===toBox) defers to moveLink", () => {
  const next = moveLinkAcross([B([L("a"), L("b"), L("c")])], 0, 0, 0, undefined, null);
  assert.deepEqual(next[0].links.map((l) => l.url), ["b", "c", "a"]);
});

check("moveLinkAcross: out-of-range index/box is a no-op", () => {
  const boxes = [B([L("a")]), B([L("c")])];
  assert.equal(moveLinkAcross(boxes, 5, 0, 1, undefined, null), boxes);
  assert.equal(moveLinkAcross(boxes, 0, 9, 1, undefined, null), boxes);
  assert.equal(moveLinkAcross(boxes, 0, 0, 9, undefined, null), boxes);
});

check("linksToUrlList: one URL per line", () => {
  assert.equal(
    linksToUrlList([{ url: "https://a.com", label: "A" }, { url: "https://b.com" }]),
    "https://a.com\nhttps://b.com"
  );
});

check("readOnlyLinks: URL | Label; an old third column (per-link tags) is ignored, not stored", () => {
  const r = readOnlyLinks("https://news.ycombinator.com | Hacker News | tech, news");
  assert.deepEqual(r.links, [{ url: "https://news.ycombinator.com", label: "Hacker News" }]);
});

// Paste where the pointer is (spec 2026-12-06): "only links", the same-link key, and the duplicate split.
check("readOnlyLinks: every line format is a link", () => {
  const S = String.fromCharCode(0x2028);
  const r = readOnlyLinks(`- <https://a.com/>\r* https://b.com/${S}1. c.com/x | C\n- [ ] [D](https://d.com)\n+ [x] www.e.com\n  \n`);
  assert.deepEqual(r.links.map((l) => l.url), ["https://a.com/", "https://b.com/", "https://c.com/x", "https://d.com", "https://www.e.com"]);
  assert.equal(r.links[2].label, "C"); assert.equal(r.links[3].label, "D");
});
check("readOnlyLinks: prose with a URL is mixed; the first bad line comes back", () => {
  assert.deepEqual(readOnlyLinks("https://obsidian.md/\nRead this later: https://obsidian.md/ it is good"), { bad: "Read this later: https://obsidian.md/ it is good" });
  assert.deepEqual(readOnlyLinks("  \n \r\n"), { bad: "" });
  assert.deepEqual(readOnlyLinks(""), { bad: "" });
});
check("notLinkNotice: cut to 40 characters; no text has its own line", () => {
  assert.equal(notLinkNotice("Read this later: https://obsidian.md/ it is good"), 'Link Library: nothing added. This line is not a link: "Read this later: https://obsidian.md/ it…"');
  assert.equal(notLinkNotice("short"), 'Link Library: nothing added. This line is not a link: "short"');
  assert.equal(notLinkNotice(""), "Link Library: nothing added. Only web links can be pasted here, one per line.");
});
check("readLinkLine: Markdown links whose title has brackets or parentheses (real tab titles)", () => {
  const cases = [
    ["[[Bug]: crash on start · org/repo](https://github.com/org/repo/issues/1)", "https://github.com/org/repo/issues/1", "[Bug]: crash on start · org/repo"],
    ["[\\[Bug\\]: escaped](https://github.com/o/r/issues/2)", "https://github.com/o/r/issues/2", "[Bug]: escaped"],
    ["[[1706.03762] Attention Is All You Need](https://arxiv.org/abs/1706.03762)", "https://arxiv.org/abs/1706.03762", "[1706.03762] Attention Is All You Need"],
    ["[Foo (bar) - Wikipedia](https://en.wikipedia.org/wiki/Foo_(bar))", "https://en.wikipedia.org/wiki/Foo_(bar)", "Foo (bar) - Wikipedia"]
  ];
  for (const [line, url, label] of cases) assert.deepEqual(readLinkLine(line), { url, label }, line);
  assert.equal(readLinkLine("[a](https://a.com) and [b](https://b.com)"), null, "two links on one line are not one link");
});
check("readLinkLine: a typed http(s):// host needs no dot (home lab, intranet); a bare word does; other schemes never", () => {
  for (const u of ["http://homeassistant:8123", "http://nas:5000/photo", "http://router/", "http://[::1]:8080/"]) assert.equal(readLinkLine(u)?.url, u, u);
  assert.deepEqual(readLinkLine("https://intranet/wiki | Wiki"), { url: "https://intranet/wiki", label: "Wiki" });
  assert.equal(readLinkLine("intranet"), null);
  for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "[x](javascript:alert(1))", "<javascript:alert(1)>", "ftp://a.com"])
    assert.equal(readLinkLine(bad), null, bad);
});
// Deferred minor M3 (2026-12-09): a copied file name pasted under the pointer became a link
// (README.md → https://README.md). .md is also a real domain (obsidian.md), so no list of file
// endings can tell them apart: under the pointer, a line with no http(s):// needs www. or a path.
check("readOnlyLinks: without http(s)://, only www.… or host/path is a link, so a file name never is", () => {
  for (const t of ["README.md", "notes.txt", "main.ts", "obsidian.md", "example.com", "README.md:12", "localhost:3000",
    "./README.md", "../docs/a.md", "src/main.ts", "notes/README.md", "- README.md"])
    assert.deepEqual(readOnlyLinks(t), { bad: t }, t);
  assert.deepEqual(readOnlyLinks("github.com/x\nwww.example.com\nexample.com/ | Ex\nhttps://obsidian.md\nhttp://nas:5000").links,
    [{ url: "https://github.com/x" }, { url: "https://www.example.com" }, { url: "https://example.com/", label: "Ex" }, { url: "https://obsidian.md" }, { url: "http://nas:5000" }]);
});
check("readSomeLinks (the Add Link dialog, typed on purpose): a bare host still counts; ./path never does", () => {
  const r = readSomeLinks("example.com\nobsidian.md\n./README.md\n../a.md");
  assert.deepEqual([r.links.map((l) => l.url), r.skipped], [["https://example.com", "https://obsidian.md"], 2]);
});
check("readSomeLinks: good lines kept, bad ones counted", () => {
  const r = readSomeLinks("https://a.com\nnot a link\n[B](https://b.com)");
  assert.deepEqual([r.links.length, r.skipped], [2, 1]);
});
check("sameLinkKey: scheme, www., trailing /, #part are the same; ?part and path case differ", () => {
  const k = sameLinkKey;
  assert.equal(k("http://example.com/a"), k("https://www.example.com/a/#top"));
  assert.equal(k("https://example.com"), k("https://example.com/"));
  assert.equal(k("https://EXAMPLE.com/a"), k("https://example.com/a"));
  assert.notEqual(k("https://youtube.com/watch?v=1"), k("https://youtube.com/watch?v=2"));
  assert.notEqual(k("https://example.com/a"), k("https://example.com/A"));
});
check("linkPlaces: library and single box, listed Mini-Groups only, malformed fence skipped", () => {
  const f = (o) => "```link-library\n" + JSON.stringify(o) + "\n```";
  const text = [f({ title: "Reference", subgroups: ["Videos"], links: [{ url: "https://a.com", subgroup: "Videos" }, { url: "https://b.com", subgroup: "Gone", label: "B" }] }),
    "```link-library\n{ not json\n```", f({ kind: "library", boxes: [{ links: [{ url: "https://c.com" }] }] })].join("\n\n");
  assert.deepEqual(linkPlaces("n/Note.md", text), [
    { note: "n/Note.md", box: "Reference", subgroup: "Videos", url: "https://a.com" },
    { note: "n/Note.md", box: "Reference", url: "https://b.com", label: "B" },
    { note: "n/Note.md", library: "Link Library", box: "Untitled box", url: "https://c.com" }
  ]);
});
check("placeLabel: labels on every part; note and library only for another note", () => {
  assert.equal(placeLabel({ note: "a.md", box: "Reading", subgroup: "ทดสอบ" }, "a.md"), "Box: Reading › Mini-Group: ทดสอบ");
  assert.equal(placeLabel({ note: "x/05 Showcase.md", library: "Media", box: "Videos" }, "a.md"), "Note: 05 Showcase › Library: Media › Box: Videos");
  assert.equal(placeLabel({ note: "01 Single box.md", box: "Reference" }, "a.md"), "Note: 01 Single box › Box: Reference");
});
check("splitDuplicates: here / elsewhere / fresh, first copy of a repeat, incoming order", () => {
  const r = splitDuplicates([{ url: "http://www.a.com" }, { url: "https://b.com" }, { url: "https://c.com" }, { url: "https://b.com/" }],
    [{ url: "https://a.com/", subgroup: "S" }], (key) => (key === "c.com" ? ["X"] : []));
  assert.deepEqual(r.fresh.map((l) => l.url), ["https://b.com"]);
  assert.deepEqual(r.here.map((h) => [h.link.url, h.saved.subgroup]), [["http://www.a.com", "S"]]);
  assert.deepEqual(r.elsewhere.map((e) => [e.link.url, e.places]), [["https://c.com", ["X"]]]);
});
// The paste popup as a checklist (Willy picked it 2026-12-09, mockups/duplicate-popup-styles.html).
check("pasteSummary + addButton: the popup's line under its title, and its button", () => {
  assert.equal(pasteSummary(1, 1, 1), "1 new, 1 in another box, 1 already here");
  assert.equal(pasteSummary(9, 2, 1), "9 new, 2 in other boxes, 1 already here");
  assert.equal(pasteSummary(0, 1, 2), "1 in another box, 2 already here");
  assert.equal(addButton(0), "Add 0 links");
  assert.equal(addButton(1), "Add 1 link");
  assert.equal(addButton(9), "Add 9 links");
});

// Shift+click on a row (spec 2026-12-11-pick-a-range-and-delete-key-design.md, Willy's Finder example).
check("pickRange: Shift+click picks from the anchor to the row, like a file list", () => {
  const order = [5, 3, 9, 1, 7];
  const sorted = (s) => [...s].sort((a, b) => a - b);
  assert.deepEqual(sorted(pickRange(order, 3, 1, [])), [1, 3, 9]);
  assert.deepEqual(sorted(pickRange(order, 1, 3, [])), [1, 3, 9]); // upwards too
  assert.deepEqual(sorted(pickRange(order, 3, 9, [])), [3, 9]); // a second click from the same anchor shrinks it
  assert.deepEqual(sorted(pickRange(order, null, 9, [])), [9]); // nothing picked yet: just that row
  assert.deepEqual(sorted(pickRange(order, 4, 9, [7])), [7, 9]); // anchor no longer on screen
  assert.deepEqual(sorted(pickRange(order, 3, 1, [7])), [1, 3, 7, 9]); // keeps what was picked before
  assert.deepEqual(sorted(pickRange(order, 3, 42, [7])), [7]); // a row not on screen
});

// The scroll net (spec 2026-12-12-scroll-net-and-recorder-design.md): what counts as a jump after a save.
check("isScrollJump: to the very bottom, from far above, with nobody scrolling", () => {
  const s = { prevTop: 2636, top: 5440, max: 5440, prevMax: 5440, view: 890, msSinceInput: 9999, msSinceShift: 9999 };
  assert.equal(isScrollJump(s), true);
  assert.equal(isScrollJump({ ...s, top: 5439 }), true); // within 2 px of the bottom
  assert.equal(isScrollJump({ ...s, msSinceInput: 100 }), false); // the user is scrolling
  assert.equal(isScrollJump({ ...s, msSinceShift: 100 }), false); // Auto collapse moved it on purpose
  assert.equal(isScrollJump({ ...s, top: 5400 }), false); // not at the bottom
  assert.equal(isScrollJump({ ...s, prevTop: 5100 }), false); // it was already near the bottom
  assert.equal(isScrollJump({ ...s, max: 4000, top: 4000 }), false); // the page got shorter: a clamp, not a jump
});
check("shortPlace: the note only when it is another note; the library is left to the full path", () => {
  assert.deepEqual(shortPlace({ note: "x/05 Showcase.md", library: "Learning hub", box: "Web development" }, "a.md"), { note: "05 Showcase", box: "Web development" });
  assert.deepEqual(shortPlace({ note: "a.md", library: "Media", box: "Tools", subgroup: "CLI" }, "a.md"), { box: "Tools", subgroup: "CLI" });
});
// Edit Tags as one field of pills, and the places that carry a tag (spec 2026-12-10).
check("commitTypedTags: Enter / comma / paste, known spelling, no repeat, the limit", () => {
  const K = ["Tool", "Knowledge"];
  assert.deepEqual(commitTypedTags(["Tool"], "Fonts", K), { picked: ["Tool", "Fonts"], left: "" });
  assert.deepEqual(commitTypedTags(["Tool"], "knowledge", K), { picked: ["Tool", "Knowledge"], left: "" });
  assert.deepEqual(commitTypedTags([], " a, b ,, c ", []), { picked: ["a", "b", "c"], left: "" });
  assert.deepEqual(commitTypedTags(["Tool"], "tool", K), { picked: ["Tool"], left: "" });
  assert.deepEqual(commitTypedTags(["A", "B", "C"], "D", []), { picked: ["A", "B", "C"], left: "D" });
  assert.deepEqual(commitTypedTags(["A", "B"], "C, D, E", []), { picked: ["A", "B", "C"], left: "D, E" });
  assert.deepEqual(commitTypedTags(["A"], "   ", []), { picked: ["A"], left: "" });
});
check("matchingTags, renamePicked, mergeTarget (a case-only rename is not a merge)", () => {
  assert.deepEqual(matchingTags(["Tool", "App", "Knowledge"], "O"), ["Tool", "Knowledge"]);
  assert.deepEqual(matchingTags(["Tool", "App"], ""), ["Tool", "App"]);
  assert.deepEqual(renamePicked(["Tool", "App"], [["App", "Tool"]]), ["Tool"]);
  assert.deepEqual(renamePicked(["Tool"], [["Tool", "Tools"], ["Tools", "Kit"]]), ["Kit"]);
  assert.equal(mergeTarget(["Tool", "App"], "Tool", "app"), "App");
  assert.equal(mergeTarget(["Tool", "App"], "Tool", "tool"), null);
  assert.equal(mergeTarget(["Tool", "App"], "Tool", "Kit"), null);
});
check("tagPlaces: box and Mini-Group tags of every fence; a malformed fence is skipped", () => {
  const f = (o) => "```link-library\n" + JSON.stringify(o) + "\n```";
  const text = [f({ title: "Reading", tags: ["Tool"], subgroups: ["Articles"], subgroupTags: { Articles: ["Tool", "App"] }, links: [] }),
    "```link-library\n{ broken\n```", f({ kind: "library", boxes: [{ tags: ["App"], links: [] }] })].join("\n\n");
  assert.deepEqual(tagPlaces("n/Note.md", text), [
    { tag: "Tool", note: "n/Note.md", box: "Reading" },
    { tag: "Tool", note: "n/Note.md", box: "Reading", subgroup: "Articles" },
    { tag: "App", note: "n/Note.md", box: "Reading", subgroup: "Articles" },
    { tag: "App", note: "n/Note.md", box: "Untitled box" }
  ]);
});
check("fenceOrdinalAt and applyGroupTagsInNote: the box as the note holds it now; a moved box is refused", () => {
  const f = (o) => "```link-library\n" + JSON.stringify(o) + "\n```";
  const lib = { kind: "library", boxes: [{ title: "A", tags: ["Old"], links: [] }, { title: "B", links: [] }] };
  const text = "intro\n\n" + f({ title: "Solo", links: [] }) + "\n\n" + f(lib);
  assert.equal(fenceOrdinalAt(text, 2), 0);
  assert.equal(fenceOrdinalAt(text, 6), 1);
  assert.equal(fenceOrdinalAt(text, 3), -1);
  // serializeFence pretty-prints a small fence over several lines: read the fences back to compare.
  const fences = (t) => [...t.matchAll(fenceRe())].map((m) => parseFence(m[1]));
  const ok = applyGroupTagsInNote(text, { ordinal: 1, boxIndex: 0, title: "A" }, undefined, ["New"]);
  assert.ok("text" in ok);
  assert.deepEqual(fences(ok.text)[1].library.boxes[0].tags, ["New"]);
  assert.equal(ok.text.split("```link-library")[1], text.split("```link-library")[1], "the other fence is untouched");
  assert.deepEqual(applyGroupTagsInNote(text, { ordinal: 1, boxIndex: 0, title: "B" }, undefined, ["New"]), { error: "the box moved or was removed — reopen the tags and try again" });
  assert.deepEqual(applyGroupTagsInNote(text, { ordinal: 1, boxIndex: 5, title: "A" }, undefined, ["New"]), { error: "the box moved or was removed — reopen the tags and try again" });
  const solo = applyGroupTagsInNote(text, { ordinal: 0, boxIndex: null, title: "Solo" }, undefined, ["X"]);
  assert.ok("text" in solo);
  assert.deepEqual(fences(solo.text)[0].box.tags, ["X"]);
});
check("applyGroupTagsInNote: a block nested in a callout or a list above does not hide the next block (final review I1)", () => {
  const f = (o) => "```link-library\n" + JSON.stringify(o) + "\n```";
  const callout = "> [!note]\n> ```link-library\n> " + JSON.stringify({ title: "In callout", links: [] }) + "\n> ```";
  const list = "- item\n  ```link-library\n  " + JSON.stringify({ title: "In list", links: [] }) + "\n  ```";
  for (const above of [callout, list]) {
    const text = above + "\n\n" + f({ title: "Top", tags: ["Old"], links: [] }) + "\n";
    const line = text.split("\n").indexOf("```link-library");
    const ord = fenceOrdinalAt(text, line);
    assert.notEqual(ord, -1, "the top-level block is found");
    const r = applyGroupTagsInNote(text, { ordinal: ord, boxIndex: null, title: "Top" }, undefined, ["New"]);
    assert.ok("text" in r, JSON.stringify(r));
    assert.ok(r.text.startsWith(above + "\n\n```link-library\n"), "the nested block is untouched");
    assert.deepEqual(parseFence(r.text.split("```link-library\n").pop().split("\n```")[0]).box.tags, ["New"]);
  }
});
check("addedNotice: the same words for every way a link is added", () => {
  assert.equal(addedNotice(1, "Reading"), "Link Library: Added 1 link to 'Reading'");
  assert.equal(addedNotice(2, "Reading", "Articles"), "Link Library: Added 2 links to Mini-Group 'Articles'");
  assert.equal(addedNotice(3, undefined), "Link Library: Added 3 links to box");
});

check("serializeFence: small fence stays pretty-printed (readable JSON)", () => {
  const s = serializeFence({ links: [{ url: "https://a" }, { url: "https://b" }] });
  assert.ok(s.includes("\n"), "expected multi-line pretty JSON");
});
check("serializeFence: fence past the threshold is compact (single line)", () => {
  const links = Array.from({ length: COMPACT_LINK_THRESHOLD + 1 }, (_, i) => ({ url: `https://a${i}` }));
  const s = serializeFence({ links });
  assert.ok(!s.includes("\n"), "expected compact single-line JSON above the threshold");
});
check("serializeFence: library counts links across all boxes for the threshold", () => {
  const box = (n, p) => ({ links: Array.from({ length: n }, (_, i) => ({ url: `https://${p}${i}` })) });
  const s = serializeFence({ kind: "library", boxes: [box(11, "x"), box(11, "y")] }); // 22 > 20
  assert.ok(!s.includes("\n"), "expected compact for a 22-link library");
});

// --- group tags (box `tags` + `subgroupTags[name]`) ---
const GB = { links: [], subgroups: ["A", "B"], tags: ["Tool"], subgroupTags: { A: ["x", "y"] } };

check("parseFence keeps box tags + subgroupTags (zod must not strip them — a write would lose them)", () => {
  const f = parseFence(JSON.stringify(GB));
  assert.deepEqual(f.box.tags, ["Tool"]);
  assert.deepEqual(f.box.subgroupTags, { A: ["x", "y"] });
});
check("parseFence: an old fence without group tags still parses", () => {
  const f = parseFence(JSON.stringify({ links: [{ url: "https://a.com" }] }));
  assert.equal(f.box.tags, undefined);
  assert.equal(f.box.subgroupTags, undefined);
});
check("getGroupTags: box vs Mini-Group vs missing", () => {
  assert.deepEqual(getGroupTags(GB), ["Tool"]);
  assert.deepEqual(getGroupTags(GB, "A"), ["x", "y"]);
  assert.deepEqual(getGroupTags(GB, "B"), []);
});
check("setGroupTags: trims, dedupes, caps at 3; empty removes the key (and the empty map)", () => {
  const t = setGroupTags(GB, "B", [" a ", "a", "b", "c", "d"]);
  assert.deepEqual(t.subgroupTags.B, ["a", "b", "c"]);
  const cleared = setGroupTags({ ...GB, subgroupTags: { A: ["x"] } }, "A", []);
  assert.equal("subgroupTags" in cleared, false);
  assert.equal("tags" in setGroupTags(GB, undefined, []), false);
  assert.deepEqual(setGroupTags(GB, undefined, ["n"]).tags, ["n"]);
});
check("setGroupTags: never mutates the input box", () => {
  const before = JSON.stringify(GB);
  setGroupTags(GB, "A", ["z"]);
  setGroupTags(GB, undefined, []);
  assert.equal(JSON.stringify(GB), before);
});
check("renameSubgroupTags: tags follow a plain rename", () => {
  const r = renameSubgroupTags(GB, "A", "C");
  assert.deepEqual(r.subgroupTags, { C: ["x", "y"] });
});
check("renameSubgroupTags: merging into an existing group unions (existing first, capped)", () => {
  const box = { links: [], subgroupTags: { A: ["x", "y"], B: ["y", "z"] } };
  const r = renameSubgroupTags(box, "A", "B");
  assert.deepEqual(r.subgroupTags, { B: ["y", "z", "x"] });
});
check("renameSubgroupTags: group without tags is a no-op (same reference)", () => {
  assert.equal(renameSubgroupTags(GB, "B", "C"), GB);
});
check("allGroupTags: box + every Mini-Group, repeats kept for counting", () => {
  assert.deepEqual(allGroupTags({ links: [], tags: ["a"], subgroupTags: { A: ["a", "b"] } }), ["a", "a", "b"]);
  assert.deepEqual(allGroupTags({ links: [] }), []);
});
check("renameTagInGroups: renames on box + groups, counts groups, dedupes on merge", () => {
  const box = { links: [], tags: ["old"], subgroupTags: { A: ["old", "new"], B: ["keep"] } };
  const { box: next, count } = renameTagInGroups(box, "old", "new");
  assert.equal(count, 2);
  assert.deepEqual(next.tags, ["new"]);
  assert.deepEqual(next.subgroupTags, { A: ["new"], B: ["keep"] });
});
check("renameTagInGroups: no match returns the same box with count 0", () => {
  const r = renameTagInGroups(GB, "nope", "x");
  assert.equal(r.count, 0);
  assert.equal(r.box, GB);
});

// Part 4 — the link tag (spec "The link tag (one per link)"): one string `tag` on a link.
check("link tag: `tag` round-trips; a pre-1.0 `tags` array rides along untouched", () => {
  const out = JSON.parse(serializeFence(parseFence(JSON.stringify({ title: "B", links: [{ url: "https://a.com/", tag: "Agent", tags: ["old", "older"] }] })).box));
  assert.equal(out.links[0].tag, "Agent");
  assert.deepEqual(out.links[0].tags, ["old", "older"]);
});
check("withLinkTag: sets (trimmed), replaces, removes (null or empty); other keys kept; no change = same array", () => {
  const links = [{ url: "https://a.com/", futureKey: 1 }, { url: "https://b.com/", tag: "Old" }];
  const set = withLinkTag(links, 0, "  Agent ");
  assert.equal(set[0].tag, "Agent");
  assert.equal(set[0].futureKey, 1);
  assert.equal(set[1], links[1]);
  assert.equal(withLinkTag(links, 1, "New")[1].tag, "New");
  assert.equal("tag" in withLinkTag(links, 1, null)[1], false);
  assert.equal("tag" in withLinkTag(links, 1, "  ")[1], false);
  assert.equal(withLinkTag(links, 1, "Old"), links);
  assert.equal(withLinkTag(links, 0, null), links);
  assert.equal(withLinkTag(links, 9, "X"), links);
});
check("linkTagFromTyped: Edit Tags' rule for one tag — trimmed, a known tag keeps its spelling, a comma ends it", () => {
  assert.equal(linkTagFromTyped("  agent ", ["Agent", "Tool"]), "Agent");
  assert.equal(linkTagFromTyped("Research", ["Agent"]), "Research");
  assert.equal(linkTagFromTyped("tool, app", ["Tool"]), "Tool");
  assert.equal(linkTagFromTyped("   ", ["Tool"]), null);
  assert.equal(linkTagFromTyped(",", []), null);
});
check("tagPlaces lists a link tag with the link's name (label, else the pretty URL)", () => {
  const text = "```link-library\n" + JSON.stringify({ title: "Repos", tags: ["Tool"], links: [
    { url: "https://github.com/obra/superpowers", tag: "Agent" }, { url: "https://x.com/", label: "X home", tag: "Tool" }, { url: "https://y.com/" }] }) + "\n```";
  assert.deepEqual(tagPlaces("Links.md", text), [
    { tag: "Tool", note: "Links.md", box: "Repos" },
    { tag: "Agent", note: "Links.md", box: "Repos", link: "github.com/obra/superpowers" },
    { tag: "Tool", note: "Links.md", box: "Repos", link: "X home" }
  ]);
});
check("allTagsInBox: box, Mini-Group and link tags (repeats kept); allGroupTags stays box + Mini-Groups", () => {
  const box = { links: [{ url: "https://a.com/", tag: "a" }, { url: "https://b.com/" }, { url: "https://c.com/", tag: "c" }], tags: ["a"], subgroupTags: { A: ["b"] } };
  assert.deepEqual(allTagsInBox(box), ["a", "b", "a", "c"]);
  assert.deepEqual(allGroupTags(box), ["a", "b"]);
});
check("renameTagInGroups also renames link tags and counts them; old `tags` arrays untouched", () => {
  const box = { tags: ["old"], links: [{ url: "https://a.com/", tag: "old", tags: ["old"] }, { url: "https://b.com/", tag: "keep" }, { url: "https://c.com/" }] };
  const { box: next, count } = renameTagInGroups(box, "old", "new");
  assert.equal(count, 2);
  assert.deepEqual(next.tags, ["new"]);
  assert.equal(next.links[0].tag, "new");
  assert.deepEqual(next.links[0].tags, ["old"]);
  assert.equal(next.links[1], box.links[1]);
  const onlyLink = { links: [{ url: "https://a.com/", tag: "old" }] };
  const r = renameTagInGroups(onlyLink, "old", "new");
  assert.equal(r.count, 1);
  assert.equal(r.box.links[0].tag, "new");
  assert.equal("tags" in r.box, false);
});
// Part 5 — Edit Link's Status buttons store a pick by the same rule as a pill click.
check("withLinkStatus: In progress removes the key, another id sets it, every other key kept", () => {
  const l = { url: "https://a.com/", status: "done", futureKey: 1, tag: "Agent" };
  assert.deepEqual(withLinkStatus(l, "in-progress"), { url: "https://a.com/", futureKey: 1, tag: "Agent" });
  assert.deepEqual(withLinkStatus(l, "reading"), { url: "https://a.com/", status: "reading", futureKey: 1, tag: "Agent" });
  assert.deepEqual(withLinkStatus({ url: "https://b.com/" }, "extracted"), { url: "https://b.com/", status: "extracted" });
  assert.equal(withLinkStatus(l, "done"), l); // the same status: the same link, no change
});
check("prettyUrl: host without www + path without the trailing slash", () => {
  assert.equal(prettyUrl("https://www.github.com/obra/superpowers/"), "github.com/obra/superpowers");
  assert.equal(prettyUrl("https://x.com/"), "x.com");
});

check("cycleLinkStatus: in-progress -> extracted -> done -> archived -> in-progress, other fields + links untouched", () => {
  const links = [
    { url: "https://a.com", label: "A", tags: ["t"], subgroup: "S" },
    { url: "https://b.com", status: "done" }
  ];
  assert.equal(statusOf(links[0], BUILT), "in-progress"); // absent status = in-progress
  const s1 = cycleLinkStatus(links, 0, BUILT);
  assert.deepEqual(s1[0], { url: "https://a.com", label: "A", tags: ["t"], subgroup: "S", status: "extracted" });
  assert.equal(s1[1], links[1]); // untouched link keeps identity
  const s2 = cycleLinkStatus(s1, 0, BUILT);
  assert.equal(s2[0].status, "done");
  const s3 = cycleLinkStatus(s2, 0, BUILT);
  assert.equal(s3[0].status, "archived");
  const s4 = cycleLinkStatus(s3, 0, BUILT);
  assert.deepEqual(s4[0], links[0]); // wrap back to default removes the key entirely
  assert.equal("status" in s4[0], false);
  assert.deepEqual(cycleLinkStatus(links, 1, BUILT)[1], { url: "https://b.com", status: "archived" }); // done -> archived
  assert.deepEqual(cycleLinkStatus([{ url: "https://d.com", status: "archived" }], 0, BUILT)[0], { url: "https://d.com" }); // archived wraps to default
  assert.equal(links[0].status, undefined); // input not mutated
});

// --- the status list (spec 2026-12-10 "Manage status"; Part 1 plan 2026-12-13) ---
const sdef = (id, name, colour = "blue", icon = "circle") => ({ id, name, icon, colour });
check("readStatusList: missing or garbled = today's four; bad entries skipped; ids and names unique; never 'unknown'; at most 8", () => {
  assert.deepEqual(readStatusList(undefined), BUILT);
  assert.deepEqual(readStatusList("x"), BUILT);
  assert.deepEqual(readStatusList([]), BUILT);
  const custom = [sdef("reading", "Reading", 200, "book-open"), sdef("in-progress", "In progress", "blue", "loader")];
  assert.deepEqual(readStatusList(custom), custom);
  const junk = [...custom, sdef("reading", "Again"), sdef("r2", "READING"), sdef("unknown", "Unknown"), sdef("x", "X", 360), sdef("y", "Y", "pink"),
    sdef("z", "Z", 12.5), sdef("", "Empty"), sdef("w", "  "), { id: "v", name: "V", colour: "blue" }, null, 7];
  assert.deepEqual(readStatusList(junk).map((s) => s.id), ["reading", "in-progress"]);
  assert.equal(readStatusList(Array.from({ length: 9 }, (_, i) => sdef(`s${i}`, `S${i}`))).length, 8);
  assert.notEqual(readStatusList(undefined), BUILT); // a copy: editing it never changes the built-ins
  assert.deepEqual(BUILT.map((s) => [s.id, s.name, s.icon, s.colour]), [
    ["in-progress", "In progress", "loader", "blue"], ["extracted", "Extracted", "lightbulb", "yellow"],
    ["done", "Done", "check", "green"], ["archived", "Archived", "archive", "grey"]
  ]);
});
check("readDefaultStatus: the saved id if listed, else in-progress if listed, else the first", () => {
  assert.equal(readDefaultStatus(BUILT, "done"), "done");
  assert.equal(readDefaultStatus(BUILT, "gone"), "in-progress");
  assert.equal(readDefaultStatus(BUILT, undefined), "in-progress");
  assert.equal(readDefaultStatus([sdef("reading", "Reading"), sdef("done", "Done")], undefined), "reading");
});
check("statusOf: absent = in-progress only while it is listed; a listed id = itself; anything else = unknown", () => {
  const L2 = [sdef("reading", "Reading"), sdef("done", "Done")];
  assert.equal(statusOf({ url: "https://a.com" }, BUILT), "in-progress");
  assert.equal(statusOf({ url: "https://a.com" }, L2), "unknown");
  assert.equal(statusOf({ url: "https://a.com", status: "reading" }, L2), "reading");
  assert.equal(statusOf({ url: "https://a.com", status: "extracted" }, L2), "unknown");
});
check("nextStatusId: the list's order, wrapping; an id not listed goes to the first", () => {
  assert.equal(nextStatusId(BUILT, "extracted"), "done");
  assert.equal(nextStatusId(BUILT, "archived"), "in-progress");
  assert.equal(nextStatusId(BUILT, "nope"), "in-progress");
});
check("cycleLinkStatus follows a custom list and wraps; in-progress is stored by removing the key", () => {
  const L3 = [sdef("in-progress", "In progress"), sdef("reading", "Reading", 200), sdef("done", "Done", "green")];
  const a = [{ url: "https://a.com", label: "A", subgroup: "S" }];
  const s1 = cycleLinkStatus(a, 0, L3);
  assert.deepEqual(s1[0], { url: "https://a.com", label: "A", subgroup: "S", status: "reading" });
  const s2 = cycleLinkStatus(s1, 0, L3);
  assert.equal(s2[0].status, "done");
  const s3 = cycleLinkStatus(s2, 0, L3);
  assert.deepEqual(s3[0], a[0]);
  assert.equal("status" in s3[0], false);
  const unknown = [{ url: "https://u.com", status: "extracted" }];
  assert.equal(cycleLinkStatus(unknown, 0, L3), unknown); // not in this list: same array, nothing to write
});
check("withNewLinkStatus: the default is written in, except In progress (absent key) and a link that has a status", () => {
  const l = { url: "https://a.com", label: "A" };
  assert.equal(withNewLinkStatus(l, "in-progress"), l);
  assert.deepEqual(withNewLinkStatus(l, "reading"), { url: "https://a.com", label: "A", status: "reading" });
  const has = { url: "https://b.com", status: "done" };
  assert.equal(withNewLinkStatus(has, "reading"), has);
});

// --- Manage status (Part 2 plan 2026-12-13): ids from names, what a note holds, the rewrite on delete ---
check("slugStatusId / newStatusId: any script kept, a deleted built-in comes back under its own id, others numbered", () => {
  assert.equal(slugStatusId("Reading"), "reading");
  assert.equal(slugStatusId("  To read! "), "to-read");
  assert.equal(slugStatusId("กำลังอ่าน"), "กำลังอ่าน"); // Thai letters and their marks kept
  assert.equal(slugStatusId("!!!"), "status");
  // Willy 2026-12-13 (pick A): a built-in made again after it was deleted gets its own id back, so the links
  // still holding it (or, for In progress, holding no status) are its links again; an older build reads it the same
  assert.equal(newStatusId("Extracted", ["in-progress"], ["extracted"]), "extracted");
  assert.equal(newStatusId("In progress", ["done"], []), "in-progress");
  assert.equal(newStatusId("Extracted", ["extracted"], []), "extracted-2"); // still listed: never taken twice
  assert.equal(newStatusId("Reading", ["reading", "reading-2"], []), "reading-3");
  assert.equal(newStatusId("Reading", [], ["reading"]), "reading-2"); // a value left in the notes is never reused
  assert.equal(newStatusId("Unknown", [], []), "unknown-2");
  assert.equal(newStatusId("Reading!", ["reading"], []), "reading-2"); // two names that slug the same stay apart
});
const libNote = (links) => "# Note\n\n```link-library\n" + JSON.stringify({ kind: "library", boxes: [{ title: "A", links }] }, null, 2) + "\n```\n";
const firstFenceStatuses = (t) => parseFence(/^```link-library\n([\s\S]*?)\n```$/m.exec(t)[1]).library.boxes[0].links.map((l) => l.status);
const USE_NOTE = libNote([{ url: "https://a.com" }, { url: "https://b.com", status: "done" },
  { url: "https://c.com", status: "done", futureKey: 1 }, { url: "https://d.com", status: "reviewed" }]);
const NESTED = '\n> ```link-library\n> {"links":[{"url":"https://e.com","status":"done"}]}\n> ```\n';
const BROKEN = "\n```link-library\n{bad json\n```\n";
check("noteStatusUse: counts values and keyless links over top-level blocks; nested and broken blocks are blind", () => {
  assert.deepEqual(noteStatusUse(USE_NOTE), { byValue: { done: 2, reviewed: 1 }, keyless: 1, blind: [] });
  const u = noteStatusUse(USE_NOTE + NESTED + BROKEN);
  assert.equal(u.blind.length, 2);
  // prose that names the fence is not a block (Willy's links note says "fence ` ```link-library `"); a block in a list is
  assert.deepEqual(noteStatusUse(USE_NOTE + "\nAdd one with the fence ` ```link-library ` and Edit.\n").blind, []);
  assert.equal(noteStatusUse(USE_NOTE + '\n- item\n  ```link-library\n  {"links":[]}\n  ```\n').blind.length, 1);
  assert.deepEqual([u.byValue, u.keyless], [{ done: 2, reviewed: 1 }, 1]); // the blind blocks are not counted
});
check("deleteStatusInNote: moves exactly that status, keyless too for In progress, keeps unknown keys, blind refuses", () => {
  const done = deleteStatusInNote(USE_NOTE, "done", "archived");
  assert.equal(done.moved, 2);
  assert.deepEqual(firstFenceStatuses(done.text), [undefined, "archived", "archived", "reviewed"]);
  assert.equal(parseFence(/^```link-library\n([\s\S]*?)\n```$/m.exec(done.text)[1]).library.boxes[0].links[2].futureKey, 1);
  const ip = deleteStatusInNote(USE_NOTE, "in-progress", "reading");
  assert.equal(ip.moved, 1);
  assert.equal(firstFenceStatuses(ip.text)[0], "reading");
  const back = deleteStatusInNote(libNote([{ url: "https://a.com", status: "reading" }]), "reading", "in-progress");
  assert.deepEqual(firstFenceStatuses(back.text), [undefined]); // In progress = the key removed
  assert.deepEqual(deleteStatusInNote(USE_NOTE + NESTED, "done", "archived"), { blind: true }); // a nested block holds "done"
  assert.deepEqual(deleteStatusInNote(USE_NOTE + BROKEN, "in-progress", "reading"), { blind: true }); // any blind block may hold keyless links
  assert.equal(deleteStatusInNote(USE_NOTE + NESTED + BROKEN, "reviewed", "done").moved, 1); // blind blocks that never name it don't stop it
  assert.deepEqual(deleteStatusInNote(USE_NOTE, "extracted", "done"), { text: USE_NOTE, moved: 0 });
});
check("cycleLinkStatus: a one-status list writes nothing", () => {
  const one = [{ url: "https://a.com" }];
  assert.equal(cycleLinkStatus(one, 0, [sdef("in-progress", "In progress")]), one);
});

// --- forward compatibility ---
// The fence JSON is a contract shared by every plugin version that opens the note.
// A fence written by a NEWER version must survive being read and re-written here:
// fields this version doesn't know are kept, a status it doesn't know is never
// guessed or overwritten, and a block kind it doesn't know is refused outright.
const FUTURE_BOX = {
  title: "T",
  futureBoxKey: { a: 1 },
  links: [
    { url: "https://a.com", label: "A", futureLinkKey: [1, 2], status: "reviewed" },
    { url: "https://b.com" }
  ]
};
/** Parse then serialize, exactly as a write does (main.ts builds the next fence from the parsed value). */
const roundTrip = (obj) => {
  const f = parseFence(JSON.stringify(obj));
  return JSON.parse(serializeFence(f.kind === "library" ? f.library : f.box));
};

check("parseFence keeps unknown keys on a box and on its links through a write", () => {
  const out = roundTrip(FUTURE_BOX);
  assert.deepEqual(out.futureBoxKey, { a: 1 });
  assert.deepEqual(out.links[0].futureLinkKey, [1, 2]);
});
check("parseFence keeps unknown keys on a library, its boxes and their links through a write", () => {
  const out = roundTrip({ kind: "library", title: "L", futureLibKey: true, boxes: [FUTURE_BOX] });
  assert.equal(out.futureLibKey, true);
  assert.deepEqual(out.boxes[0].futureBoxKey, { a: 1 });
  assert.deepEqual(out.boxes[0].links[0].futureLinkKey, [1, 2]);
});
check("parseFence accepts a status this version doesn't know and keeps it verbatim", () => {
  assert.equal(parseFence(JSON.stringify(FUTURE_BOX)).box.links[0].status, "reviewed");
  assert.equal(roundTrip(FUTURE_BOX).links[0].status, "reviewed");
});
check("statusOf: absent = in-progress, known = itself, anything else = unknown (never guessed)", () => {
  assert.equal(statusOf({ url: "https://a.com" }, BUILT), "in-progress");
  assert.equal(statusOf({ url: "https://a.com", status: "done" }, BUILT), "done");
  assert.equal(statusOf({ url: "https://a.com", status: "reviewed" }, BUILT), "unknown");
  assert.equal(statusOf({ url: "https://a.com", status: "" }, BUILT), "unknown");
});
check("cycleLinkStatus: a status this version doesn't know is never overwritten (same array back)", () => {
  const links = [{ url: "https://a.com", status: "reviewed" }, { url: "https://b.com" }];
  assert.equal(cycleLinkStatus(links, 0, BUILT), links);
  assert.equal(links[0].status, "reviewed");
});
check("link transforms carry unknown keys: moveLink, moveLinkAcross, cycleLinkStatus", () => {
  const X = { url: "https://a.com", futureLinkKey: 7 };
  assert.equal(moveLink([X, L("b")], 0, "g", null)[1].futureLinkKey, 7);
  assert.equal(moveLinkAcross([B([X]), B([])], 0, 0, 1, undefined, null)[1].links[0].futureLinkKey, 7);
  assert.equal(cycleLinkStatus([X], 0, BUILT)[0].futureLinkKey, 7);
});
check("a link's `tags` from an older note: no longer part of the format, so it rides along untouched and is not validated", () => {
  const old = { links: [{ url: "https://a.com", tags: ["tool", "ref"], status: "done" }] };
  assert.deepEqual(roundTrip(old), old); // kept through a write, never stripped
  const parsed = parseFence(JSON.stringify(old)).box.links;
  assert.deepEqual(cycleLinkStatus(parsed, 0, BUILT)[0].tags, ["tool", "ref"]); // and through an edit of that link
  assert.equal(parseFence(JSON.stringify({ links: [{ url: "https://a.com", tags: 5 }] })).kind, "box"); // junk there no longer fails the block
});
check("box transforms carry unknown keys: setGroupTags, renameTagInGroups, moveLinkAcross", () => {
  const box = { links: [{ url: "https://a.com" }], tags: ["old"], futureBoxKey: 1 };
  assert.equal(setGroupTags(box, undefined, ["n"]).futureBoxKey, 1);
  assert.equal(setGroupTags(box, "A", ["n"]).futureBoxKey, 1);
  assert.equal(renameTagInGroups(box, "old", "new").box.futureBoxKey, 1);
  assert.equal(moveLinkAcross([box, B([])], 0, 0, 1, undefined, null)[0].futureBoxKey, 1);
});
check("parseFence refuses a kind it doesn't know, with or without boxes (never coerced)", () => {
  assert.throws(() => parseFence(JSON.stringify({ kind: "board", links: [] })), /board/);
  assert.throws(() => parseFence(JSON.stringify({ kind: "board", boxes: [] })), /board/);
});
check("parseFence back-compat: no kind = box, kind box = box, boxes without kind = library, empty = box", () => {
  assert.equal(parseFence(JSON.stringify({ links: [] })).kind, "box");
  assert.equal(parseFence(JSON.stringify({ kind: "box", links: [] })).kind, "box");
  assert.equal(parseFence(JSON.stringify({ boxes: [] })).kind, "library");
  assert.equal(parseFence("").kind, "box");
});
check("parseFence back-compat: a 0.7.0-shaped fence reads and writes back unchanged", () => {
  const v070 = {
    title: "My Resources",
    subgroups: ["S"],
    tags: ["t"],
    subgroupTags: { S: ["x"] },
    links: [{ url: "https://a.com", label: "A", tags: ["t"], note: "n", subgroup: "S", status: "done" }, { url: "https://b.com" }]
  };
  assert.deepEqual(roundTrip(v070), v070);
});
check("parseFence still rejects real corruption: a non-string status, a non-web URL", () => {
  assert.throws(() => parseFence(JSON.stringify({ links: [{ url: "https://a.com", status: 5 }] })));
  assert.throws(() => parseFence(JSON.stringify({ links: [{ url: "javascript:alert(1)" }] })));
  assert.throws(() => parseFence(JSON.stringify({ links: [{ url: "file:///etc/passwd" }] })));
});
check("parseFence: the http/https gate also holds for links inside a library's boxes", () => {
  const lib = (url) => JSON.stringify({ kind: "library", boxes: [{ links: [{ url }] }] });
  assert.throws(() => parseFence(lib("javascript:alert(1)")));
  assert.throws(() => parseFence(lib("data:text/html,x")));
  assert.equal(parseFence(lib("https://a.com")).library.boxes[0].links[0].url, "https://a.com");
});
check("parseFence: an explicit kind wins — kind box with a stray boxes array stays a box, links intact", () => {
  const src = { kind: "box", links: [{ url: "https://a.com" }], boxes: [] };
  const f = parseFence(JSON.stringify(src));
  assert.equal(f.kind, "box");
  assert.equal(f.box.links.length, 1);
  assert.deepEqual(roundTrip(src), src); // kind is not re-stamped, the stray key is kept
});
check("parseFence refuses a null kind, and a box inside a library whose kind it doesn't know", () => {
  assert.throws(() => parseFence(JSON.stringify({ kind: null, links: [] })));
  assert.throws(() => parseFence(JSON.stringify({ kind: "library", boxes: [{ kind: "board" }] })));
  assert.equal(parseFence(JSON.stringify({ kind: "library", boxes: [{ kind: "box", links: [] }] })).kind, "library");
});
check("parseFence: an unknown box kind in a library throws an Error carrying our own message (the block shows e.message)", () => {
  // Guards the validator library: an option it stops reading would swap this text for a generic one, silently.
  let err;
  try {
    parseFence(JSON.stringify({ kind: "library", boxes: [{ kind: "board", links: [] }] }));
  } catch (e) {
    err = e;
  }
  assert.ok(err instanceof Error);
  assert.match(err.message, /Unknown kind for a box\. It may come from a newer version of the plugin\./);
  assert.throws(() => parseFence(JSON.stringify({ links: [{ url: "javascript:alert(1)" }] })), /Only http\/https URLs are allowed/);
});
check("parseFence keeps a url byte for byte (reading must never change what the next write stores)", () => {
  // The validator's own URL check trims and strips tabs/newlines from the value; ours must not.
  for (const url of [" https://a.com ", "https://a.com/x\ty", "https://A.com/Path?q=1#h"]) {
    assert.equal(parseFence(JSON.stringify({ links: [{ url }] })).box.links[0].url, url);
  }
});
check("parseFence: a fence holding only whitespace is an empty box, like an empty fence", () => {
  assert.equal(parseFence("  \n").kind, "box");
  assert.deepEqual(parseFence("  \n").box.links, []);
});
check("parseFence: __proto__ keys neither pollute Object.prototype nor survive a write", () => {
  const src = '{"__proto__":{"title":"x"},"links":[{"url":"https://a.com","__proto__":{"status":"done"}}]}';
  const f = parseFence(src);
  assert.equal({}.status, undefined);
  assert.equal({}.title, undefined);
  assert.equal(f.box.title, undefined);
  assert.equal(statusOf(f.box.links[0], BUILT), "in-progress");
  assert.equal(serializeFence(f.box).includes("__proto__"), false);
});
check("library write path: parse -> cross-box move -> serialize keeps unknown keys at every level", () => {
  const lib = {
    kind: "library",
    futureLibKey: 1,
    boxes: [
      { title: "A", futureBoxKey: 2, links: [{ url: "https://a.com", futureLinkKey: 3, status: "reviewed" }] },
      { title: "B", links: [] }
    ]
  };
  const parsed = parseFence(JSON.stringify(lib)).library;
  const out = JSON.parse(serializeFence({ ...parsed, boxes: moveLinkAcross(parsed.boxes, 0, 0, 1, undefined, null) }));
  assert.equal(out.futureLibKey, 1);
  assert.equal(out.boxes[0].futureBoxKey, 2);
  assert.deepEqual(out.boxes[1].links[0], { url: "https://a.com", futureLinkKey: 3, status: "reviewed" });
});
check("cycleLinkStatus: cycling a link leaves a neighbour's unknown status alone; bad index and explicit in-progress", () => {
  const links = [{ url: "https://a.com", status: "reviewed" }, { url: "https://b.com", status: "in-progress" }];
  const next = cycleLinkStatus(links, 1, BUILT);
  assert.equal(next[0], links[0]); // untouched, same object
  assert.equal(next[1].status, "extracted"); // an explicitly stored in-progress advances like an absent one
  assert.equal(cycleLinkStatus(links, 99, BUILT), links); // out of range: nothing to write
});
check("ungroupedIndices: no Mini-Groups = every link; a listed group is left out; a stale group name counts as ungrouped", () => {
  const links = [L("https://a.com"), L("https://b.com", "A"), L("https://c.com", "Gone"), L("https://d.com", "B")];
  assert.deepEqual(ungroupedIndices(links, undefined), [0, 1, 2, 3]);
  assert.deepEqual(ungroupedIndices(links, []), [0, 1, 2, 3]);
  assert.deepEqual(ungroupedIndices(links, ["A", "B"]), [0, 2]);
  assert.deepEqual(ungroupedIndices([], ["A"]), []);
});
check("withoutLines: removes exactly the block (fence lines included), nothing before or after it", () => {
  const note = ["# Title", "", "```link-library", '{"links":[]}', "```", "", "after"];
  assert.deepEqual(withoutLines(note, 2, 4), ["# Title", "", "after"]); // the two blank lines it leaves become one
  assert.deepEqual(withoutLines(["a", "```link-library", "{}", "```", "b"], 1, 3), ["a", "b"]);
  assert.deepEqual(withoutLines(["```link-library", "{}", "```", "b"], 0, 2), ["b"]); // block first in the note
  assert.deepEqual(withoutLines(["a", "", "```link-library", "{}", "```"], 2, 4), ["a", ""]); // block last in the note
  assert.deepEqual(withoutLines(["```link-library", "{}", "```"], 0, 2), []); // the note was only the block
  // two blocks: removing the first leaves the second whole
  const two = ["```link-library", '{"title":"A"}', "```", "", "```link-library", '{"title":"B"}', "```"];
  assert.deepEqual(withoutLines(two, 0, 2), ["", "```link-library", '{"title":"B"}', "```"]);
  assert.deepEqual(withoutLines(two, 4, 6), ["```link-library", '{"title":"A"}', "```", ""]);
});
check("linkLibraryBlockAt: finds the block a line belongs to; other code blocks, examples inside one, and unclosed fences are not blocks", () => {
  const at = (lines, n) => linkLibraryBlockAt(lines.length, (i) => lines[i - 1], n);
  const note = ["above", "```link-library", '{"links":[]}', "```", "below"];
  assert.equal(at(note, 1), null);
  assert.deepEqual([2, 3, 4].map((n) => at(note, n)), Array(3).fill({ first: 2, last: 4 }));
  assert.equal(at(note, 5), null);
  assert.equal(at(["```js", "x", "```"], 2), null); // some other code block
  assert.equal(at(["````markdown", "```link-library", "{}", "```", "````"], 3), null); // an example quoted in a longer fence
  assert.equal(at(["```link-library", "{}"], 2), null); // never closed: Obsidian doesn't render it as a block
  assert.deepEqual(at(["```link-library", "{}", "```", "", "```link-library", "{}", "```"], 6), { first: 5, last: 7 }); // the second of two
  assert.deepEqual(at(["```link-library  ", "{}", "```  "], 2), { first: 1, last: 3 }); // trailing spaces on the fence lines
});
// The editor guard, driven through real CodeMirror states. `|` marks where the cursor is put.
const guardDoc = (lines) => lines.join("\n");
const GUARD_NOTE = guardDoc(["above line", "```link-library", '{"links":[]}', "```", "below line", "end"]);
const editor = (doc, pos, live = true) => EditorState.create({ doc, selection: { anchor: pos }, extensions: [cursorGuard(() => live)] });
const posOf = (doc, line, col) => doc.split("\n").slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0) + col;
const where = (state) => {
  const l = state.doc.lineAt(state.selection.main.head);
  return `${l.number}:${state.selection.main.head - l.from}`;
};
const moveTo = (state, pos) => state.update({ selection: { anchor: pos } }).state;
check("cursor guard: in Live Preview a move down into the block lands on the line below it, a move up on the line above", () => {
  const down = moveTo(editor(GUARD_NOTE, posOf(GUARD_NOTE, 1, 4)), posOf(GUARD_NOTE, 2, 4)); // Down from "above line", column 4
  assert.equal(where(down), "5:4");
  const up = moveTo(editor(GUARD_NOTE, posOf(GUARD_NOTE, 5, 7)), posOf(GUARD_NOTE, 4, 3)); // Up from "below line", column 7
  assert.equal(where(up), "1:7");
  const far = moveTo(editor(GUARD_NOTE, posOf(GUARD_NOTE, 6, 0)), posOf(GUARD_NOTE, 3, 5)); // a jump from further down into the JSON line
  assert.equal(where(far), "1:0");
  const short = moveTo(editor(guardDoc(["a long line above", "```link-library", "{}", "```", "x"]), 15), 20); // column past the end of the landing line
  assert.equal(where(short), "5:1");
});
check("cursor guard: Right from the end of the line above goes to the start of the line below, Left the other way", () => {
  const right = moveTo(editor(GUARD_NOTE, posOf(GUARD_NOTE, 1, 10)), posOf(GUARD_NOTE, 2, 0));
  assert.equal(where(right), "5:0");
  const left = moveTo(editor(GUARD_NOTE, posOf(GUARD_NOTE, 5, 0)), posOf(GUARD_NOTE, 4, 3));
  assert.equal(where(left), "1:10");
});
check("cursor guard: Source mode, other code blocks and a cursor already inside are left alone", () => {
  const source = moveTo(editor(GUARD_NOTE, posOf(GUARD_NOTE, 1, 4), false), posOf(GUARD_NOTE, 2, 4));
  assert.equal(where(source), "2:4"); // Source mode: this is how the JSON is edited by hand
  const js = guardDoc(["above", "```js", "let x", "```", "below"]);
  assert.equal(where(moveTo(editor(js, 2), posOf(js, 3, 1))), "3:1");
  const inside = moveTo(editor(GUARD_NOTE, posOf(GUARD_NOTE, 3, 2)), posOf(GUARD_NOTE, 3, 6)); // already in: moves freely…
  assert.equal(where(inside), "3:6");
  assert.equal(where(moveTo(inside, posOf(GUARD_NOTE, 5, 1))), "5:1"); // …and can leave
  const quoted = guardDoc(["above", "````markdown", "```link-library", "{}", "```", "````", "below"]);
  assert.equal(where(moveTo(editor(quoted, 2), posOf(quoted, 3, 2))), "3:2"); // an example inside another block is plain text
});
check("cursor guard: a block with nothing above or below it lets the cursor in on that side (nowhere else to go)", () => {
  const last = guardDoc(["above", "```link-library", "{}", "```"]);
  assert.equal(where(moveTo(editor(last, 2), posOf(last, 4, 3))), "4:3"); // e.g. Cmd+Down to the end of the note
  const first = guardDoc(["```link-library", "{}", "```", "below"]);
  assert.equal(where(moveTo(editor(first, posOf(first, 4, 2)), 0)), "1:0");
});
check("cursor guard: extending a selection across the block takes the whole block; edits to the note are never redirected", () => {
  const s = editor(GUARD_NOTE, posOf(GUARD_NOTE, 1, 2));
  const sel = s.update({ selection: EditorSelection.range(posOf(GUARD_NOTE, 1, 2), posOf(GUARD_NOTE, 2, 2)) }).state.selection.main; // Shift+Down
  assert.equal(sel.anchor, posOf(GUARD_NOTE, 1, 2));
  assert.equal(sel.head, posOf(GUARD_NOTE, 5, 2));
  const typed = s.update({ changes: { from: posOf(GUARD_NOTE, 3, 1), insert: "x" }, selection: { anchor: posOf(GUARD_NOTE, 3, 2) } }).state;
  assert.equal(where(typed), "3:2"); // a change with its own cursor position (a paste, the plugin's write) stays where it says
  assert.equal(typed.doc.line(3).text, '{x"links":[]}');
});
check("countStatuses: every listed status counted (zeros too, In progress absent or explicit), unknown apart, and the total", () => {
  const links = [
    { url: "https://a.com" },
    { url: "https://b.com", status: "in-progress" },
    { url: "https://c.com", status: "done" },
    { url: "https://d.com", status: "done" },
    { url: "https://e.com", status: "archived" },
    { url: "https://f.com", status: "reviewed" }
  ];
  assert.deepEqual(countStatuses(links, BUILT), { total: 6, byId: { "in-progress": 2, extracted: 0, done: 2, archived: 1 }, unknown: 1 });
  assert.deepEqual(countStatuses([], BUILT), { total: 0, byId: { "in-progress": 0, extracted: 0, done: 0, archived: 0 }, unknown: 0 });
  // a list without In progress: keyless links are unknown, never the default
  assert.deepEqual(countStatuses([{ url: "https://a.com" }], [sdef("reading", "Reading")]), { total: 1, byId: { reading: 0 }, unknown: 1 });
});

// --- Sort by Learning status (Part 3 plan 2026-12-13) ---
check("groupBy: kept through a write, any value; only \"status\" sorts; an off switch removes the key", () => {
  assert.equal(roundTrip({ links: [], groupBy: "status" }).groupBy, "status");
  assert.equal(roundTrip({ links: [], groupBy: "tag" }).groupBy, "tag"); // a newer build's value rides along
  assert.equal(sortedByStatus({ links: [], groupBy: "status" }, true), true);
  assert.equal(sortedByStatus({ links: [], groupBy: "status" }, false), false); // Learning status off: Mini-Groups
  assert.equal(sortedByStatus({ links: [], groupBy: "tag" }, true), false);
  const box = { title: "B", links: [], groupBy: "status", futureKey: 1 };
  const off = withGroupBy(box, false);
  assert.equal("groupBy" in off, false);
  assert.equal(off.futureKey, 1);
  assert.equal(withGroupBy({ links: [] }, true).groupBy, "status");
  // an older build's library still reads the box (no kind change) and keeps the key through its write
  assert.equal(parseFence(JSON.stringify({ kind: "library", boxes: [{ links: [], groupBy: "status" }] })).library.boxes[0].groupBy, "status");
});
check("statusSections: list order, empty sections kept, unknown last and only when needed", () => {
  const links = [{ url: "https://a.com" }, { url: "https://b.com", status: "done" }, { url: "https://c.com", status: "reviewed" }, { url: "https://d.com", status: "done" }];
  assert.deepEqual(statusSections(links, BUILT).map((s) => [s.key, s.indices]),
    [["in-progress", [0]], ["extracted", []], ["done", [1, 3]], ["archived", []], ["unknown", [2]]]);
  assert.equal(statusSections(links, BUILT)[0].def.name, "In progress");
  assert.equal(statusSections(links, BUILT)[4].def, null);
  assert.deepEqual(statusSections([links[0], links[1]], BUILT).map((s) => s.key), ["in-progress", "extracted", "done", "archived"]);
  assert.deepEqual(statusSections([links[0]], [sdef("reading", "Reading"), sdef("done", "Done")]).map((s) => [s.key, s.indices]),
    [["reading", []], ["done", []], ["unknown", [0]]]);
});
check("remapBoxKeys: a box's section folds follow it when a box is removed or the boxes move (review I2)", () => {
  const P = "n.md:3";
  const fresh = () => new Map([[`${P}:0:done`, false], [`${P}:1:done`, true], [`${P}:2:archived`, false], [`${P}:2:done`, false], ["n.md:30:1:done", false], ["n.md:3x:1:done", false]]);
  const removed = fresh();
  remapBoxKeys(removed, P, (old) => (old < 1 ? old : old === 1 ? -1 : old - 1)); // box 1 removed
  assert.deepEqual([...removed.entries()].sort(), [
    [`${P}:0:done`, false], [`${P}:1:archived`, false], [`${P}:1:done`, false], ["n.md:30:1:done", false], ["n.md:3x:1:done", false]
  ].sort()); // (both sides sorted the same way: the order means nothing)
  const moved = fresh();
  const order = [2, 0, 1]; // the box now at k was at order[k]
  remapBoxKeys(moved, P, (old) => order.indexOf(old));
  assert.deepEqual([...moved.entries()].sort(), [
    [`${P}:0:archived`, false], [`${P}:0:done`, false], [`${P}:1:done`, false], [`${P}:2:done`, true], ["n.md:30:1:done", false], ["n.md:3x:1:done", false]
  ].sort());
});
check("group tags: a Mini-Group named like an Object.prototype member reads as untagged, never as a function", () => {
  const box = { links: [], subgroupTags: { A: ["x"] } };
  assert.deepEqual(getGroupTags(box, "constructor"), []);
  assert.deepEqual(getGroupTags(box, "toString"), []);
  assert.equal(renameSubgroupTags(box, "toString", "B"), box); // no tags to move: same box, no throw
});

check("librarySummary: counts every link of every box, Mini-Group links included", () => {
  const boxes = [{ links: [{}, { subgroup: "A" }, {}] }, { links: [{ subgroup: "B" }] }];
  assert.deepEqual(librarySummary(boxes), { total: 4, label: "4 links in 2 boxes" });
});
check("librarySummary: singular forms", () => {
  assert.equal(librarySummary([{ links: [{}] }]).label, "1 link in 1 box");
  assert.equal(librarySummary([{ links: [{}] }, { links: [] }]).label, "1 link in 2 boxes");
});
check("librarySummary: an empty library", () => {
  assert.deepEqual(librarySummary([]), { total: 0, label: "0 links in 0 boxes" });
});

check("SKINS: the six themes, in the order the Theme dropdown shows them", () => {
  assert.deepEqual(SKINS.map((s) => s.label), ["Classic", "Sci-Fi", "Minimal", "Aurora", "Cozy", "High Contrast"]);
  assert.deepEqual(SKINS.map((s) => s.value), ["default", "scifi", "minimal", "aurora", "cozy", "contrast"]);
});
check("readFenceSkin: a removed or unknown skin follows the setting (null)", () => {
  assert.equal(readFenceSkin("scifi-calm"), null);
  assert.equal(readFenceSkin(42), null);
  assert.equal(readFenceSkin("minimal"), "minimal"); // the pre-1.0 "minimal" now names the new Minimal
  assert.equal(readFenceSkin("default"), "default");
});
// Auto collapse: a write that moves what the pointer is on must move the stored open chain with
// it, or the re-render shows it folded under the pointer (Part 3 final review I5).
check("chainAfter: renaming the open Mini-Group keeps it open under its new name", () => {
  const c = { box: 1, miniGroup: "Tools" };
  assert.deepEqual(chainAfter(c, { kind: "renameMiniGroup", box: 1, from: "Tools", to: "Kit" }), { box: 1, miniGroup: "Kit" });
  assert.deepEqual(chainAfter(c, { kind: "renameMiniGroup", box: 1, from: "Other", to: "Kit" }), c); // not the open one
  assert.deepEqual(chainAfter(c, { kind: "renameMiniGroup", box: 2, from: "Tools", to: "Kit" }), c); // another box
});
check("chainAfter: a link dropped somewhere opens where it was dropped (the pointer is there)", () => {
  assert.deepEqual(chainAfter({ box: 0, miniGroup: null }, { kind: "moveLinks", toBox: 2, toMiniGroup: "Tools" }), { box: 2, miniGroup: "Tools" });
  assert.deepEqual(chainAfter(undefined, { kind: "moveLinks", toBox: 1, toMiniGroup: null }), { box: 1, miniGroup: null });
});
check("chainAfter: removing a box drops it from the chain and shifts the boxes after it", () => {
  assert.deepEqual(chainAfter({ box: 2, miniGroup: null }, { kind: "removeBox", box: 2 }), { box: null, miniGroup: null });
  assert.deepEqual(chainAfter({ box: 3, miniGroup: "Tools" }, { kind: "removeBox", box: 1 }), { box: 2, miniGroup: "Tools" });
  assert.deepEqual(chainAfter({ box: 0, miniGroup: null }, { kind: "removeBox", box: 1 }), { box: 0, miniGroup: null });
  assert.equal(chainAfter(undefined, { kind: "removeBox", box: 1 }), undefined);
});

check("skinClasses: Classic has none, every other theme one class", () => {
  assert.deepEqual(skinClasses("default"), []);
  assert.deepEqual(skinClasses("cozy"), ["vll-skin-cozy"]);
  assert.deepEqual(skinClasses("contrast"), ["vll-skin-contrast"]);
});

// ---------------------------------------------------------------------------------------------
// Themes (Part 2 plan). styles.css draws every colour from tokens: per-theme ones in one block
// per theme and mode, and fixed ones (status, danger) only on `.vll-root`. These checks read the
// blocks back and hold every theme in THEMED to completeness and 4.5:1 contrast. Each theme's
// task adds its value to THEMED before writing its CSS.
// ---------------------------------------------------------------------------------------------
const THEMED = ["default", "scifi", "minimal", "aurora", "cozy", "contrast"];
const THEME_TOKENS = [
  "bg-frame", "bg-box", "bg-mg", "bg-card", "bg-hover", "bg-selected", "bg-selected-hover", "bg-chip",
  "border", "border-mg", "line", "border-strong",
  "text", "text-head", "text-muted", "text-faint", "accent", "accent-text", "accent-soft", "on-accent",
  "shadow-box", "shadow-mg", "shadow-float", "radius-frame", "radius-box", "radius-mg", "border-w", "font-title", "title-weight"
];
const FIXED_TOKENS = [
  "st-blue", "st-yellow", "st-green", "st-base",
  "st-words-in-progress", "st-words-extracted", "st-words-done", "st-words-archived",
  "st-archived-border", "st-archived-fill", "st-archived-dot", "danger", "success", "warning",
  "success-text", "live-bg", "live-stop-bg", "live-text"
];
// src/main.ts:111 — the hues tags are given; the tag formula must read on every one of them.
const TAG_HUES = [0, 25, 45, 140, 170, 200, 222, 260, 290, 320];
const MODAL_START = "/* === Modals: Obsidian look === */";
const MODAL_END = "/* === End modals === */";

const cssText = readFileSync(path.join(process.cwd(), "styles.css"), "utf8");
/** styles.css without comments and without the modal section (modals keep Obsidian's look). */
function cssOutsideModals() {
  const a = cssText.indexOf(MODAL_START), b = cssText.indexOf(MODAL_END);
  const cut = a >= 0 && b > a ? cssText.slice(0, a) + cssText.slice(b + MODAL_END.length) : cssText;
  return cut.replace(/\/\*[\s\S]*?\*\//g, "");
}
/** The `--vll-*` declarations of the top-level rule whose selector is exactly `selector`. */
function tokenBlock(selector) {
  const css = cssOutsideModals();
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m, out = null;
  while ((m = re.exec(css))) {
    if (m[1].trim().replace(/\s+/g, " ") !== selector) continue;
    out ??= {};
    for (const d of m[2].matchAll(/--vll-([a-z0-9-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  }
  return out;
}
const sel = (skin, mode) =>
  (mode === "dark" ? "body.theme-dark " : "") + (skin === "default" ? ".vll-root" : `.vll-root.vll-skin-${skin}`);
/** Every token a skin sees in a mode: the fixed ones from Classic's block, then its own. */
function themeTokens(skin, mode) {
  const own = tokenBlock(sel(skin, mode));
  if (!own) return null;
  const base = tokenBlock(sel("default", mode)) ?? {};
  const fixed = Object.fromEntries(FIXED_TOKENS.filter((k) => k in base).map((k) => [k, base[k]]));
  return { ...fixed, ...own };
}

// Colour maths: values are #rrggbb, rgb()/rgba(), an RGB triple ("42, 110, 245"), var(--vll-x)
// or color-mix(in srgb, A p%, B) — what the plan allows for colour tokens.
function parseColour(v, toks, depth = 0) {
  v = v.trim();
  assert.ok(depth < 10, `colour reference loop at ${v}`);
  let m;
  if ((m = v.match(/^#([0-9a-f]{6})$/i))) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  if ((m = v.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/))) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  if ((m = v.match(/^([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)$/))) return [+m[1], +m[2], +m[3], 1];
  if (v === "transparent") return [0, 0, 0, 0];
  if ((m = v.match(/^var\(--vll-([a-z0-9-]+)\)$/))) {
    assert.ok(toks[m[1]] !== undefined, `--vll-${m[1]} is not defined`);
    return parseColour(toks[m[1]], toks, depth + 1);
  }
  if ((m = v.match(/^color-mix\(in srgb,\s*(.+?)\s+([\d.]+)%\s*,\s*(.+)\)$/))) {
    const a = parseColour(m[1], toks, depth + 1), b = parseColour(m[3], toks, depth + 1), p = +m[2] / 100;
    if (b[3] === 0) return [a[0], a[1], a[2], a[3] * p];
    return a.map((x, i) => x * p + b[i] * (1 - p));
  }
  throw new Error(`cannot read colour "${v}"`);
}
/** `fg` (possibly translucent) laid over the opaque `bg`. */
const over = (fg, bg) => fg.slice(0, 3).map((x, i) => x * fg[3] + bg[i] * (1 - fg[3])).concat(1);
const lum = (c) => {
  const l = c.slice(0, 3).map((x) => (x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
};
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const hsl = (h, s, l) => { // CSS hsl() → rgb
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  return [0, 8, 4].map((n) => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))).concat(1);
};

// Tag tones (spec 2026-12-10 Edit Tags and Manage tags redesign): Normal is today's formula, the
// rainbow bar reaches every hue, so every hue × tone × mode must read.
check("tagColours: Normal is today's formula; Light hues 56–76 get ink 27%", () => {
  assert.deepEqual(tagColours(25, "normal", "light"), { fill: [25, 60, 90], ink: [25, 55, 30] });
  assert.deepEqual(tagColours(25, "normal", "dark"), { fill: [25, 28, 25], ink: [25, 70, 82] });
  for (const [h, l] of [[55, 30], [56, 27], [60, 27], [76, 27], [77, 30]]) assert.equal(tagColours(h, "normal", "light").ink[2], l, `hue ${h}`);
  assert.deepEqual(tagColours(60, "normal", "dark").ink, [60, 70, 82]);
  assert.deepEqual(tagColours(60, "soft", "light"), { fill: [60, 32, 94], ink: [60, 32, 32] });
  assert.deepEqual(tagColours(200, "strong", "dark"), { fill: [200, 52, 27], ink: [200, 90, 91] });
});
check("tags read at 4.5:1 for every hue, tone and mode", () => {
  const bad = [];
  for (const tone of ["soft", "normal", "strong"]) for (const mode of ["light", "dark"]) for (let h = 0; h < 360; h++) {
    const { fill, ink } = tagColours(h, tone, mode);
    const r = ratio(hsl(...ink), hsl(...fill));
    if (r < 4.5) bad.push(`${tone} ${mode} ${h} ${r.toFixed(2)}`);
  }
  assert.deepEqual(bad, []);
});
check("hueHex and hueName", () => {
  assert.deepEqual([0, 25, 158, 222, 359].map(hueHex), ["#D74242", "#D78042", "#42D7A0", "#426ED7", "#D74244"]);
  assert.deepEqual([0, 25, 158, 222, 359].map(hueName), ["Red", "Orange", "Mint", "Azure", "Red"]);
});
check("toneOf: own soft/strong only; anything else (constructor, junk) is Normal", () => {
  assert.equal(toneOf({ Tool: "soft" }, "Tool"), "soft");
  assert.equal(toneOf({}, "Tool"), "normal");
  assert.equal(toneOf({}, "constructor"), "normal");
  assert.equal(toneOf({ X: "loud" }, "X"), "normal");
});

check("no Obsidian colour variable outside the modal section", () => {
  const left = cssOutsideModals().match(/var\(--(background|text|interactive|color|shadow)[a-z0-9-]*/g) ?? [];
  assert.equal(left.length, 0, `${left.length} left, e.g. ${[...new Set(left)].slice(0, 5).join(", ")}`);
});
check("every theme in SKINS has a Light and a Dark token block, and THEMED covers them all", () => {
  const missing = [];
  for (const { value } of SKINS)
    for (const mode of ["light", "dark"]) if (!tokenBlock(sel(value, mode))) missing.push(`${value} ${mode}`);
  assert.deepEqual(missing, [], `missing: ${missing.join(", ")}`);
  assert.deepEqual([...THEMED].sort(), SKINS.map((s) => s.value).sort());
});
// Part 4: the settings preview panel draws its own label and note line — readable in both modes,
// and the red ring (#e5484d, spec Part 4) visible on the panel (3:1, a non-text mark).
check("settings previews: label and note read on the panel, the ring shows (Light and Dark)", () => {
  for (const [mode, s] of [["light", ".vll-setting-preview"], ["dark", "body.theme-dark .vll-setting-preview"]]) {
    const t = tokenBlock(s);
    assert.ok(t, `no "${s}" token block`);
    const panel = parseColour(t["pv-panel"], t);
    for (const k of ["pv-label", "pv-note"]) {
      const r = ratio(over(parseColour(t[k], t), panel), panel);
      assert.ok(r >= 4.5, `${mode} --vll-${k}: ${r.toFixed(2)}:1`);
    }
    const ring = ratio(parseColour("#e5484d", t), panel);
    assert.ok(ring >= 3, `${mode} ring: ${ring.toFixed(2)}:1`);
  }
});
// Sort by Learning status: the ON badge is the accent mixed with black (Willy: 75%); a dark theme whose
// accent is light mixes in more black (--vll-badge-on-mix) so its white "ON" reads at 4.5:1 (review I4, Willy B).
check("the ON badge's white reads at 4.5:1 in every theme and mode, at 75% accent wherever that reads", () => {
  const css = readFileSync(path.join(process.cwd(), "styles.css"), "utf8");
  assert.match(css, /\.vll-sort-switch\.is-on \.vll-sort-badge \{\s*background: color-mix\(in srgb, var\(--vll-accent\) var\(--vll-badge-on-mix\), #000\);\s*color: #fff;/);
  const bad = [];
  for (const { value } of SKINS) for (const mode of ["light", "dark"]) {
    const t = themeTokens(value, mode) ?? {};
    const mix = t["badge-on-mix"] ?? tokenBlock(sel("default", mode))?.["badge-on-mix"];
    assert.ok(mix, `${value} ${mode}: no --vll-badge-on-mix`);
    const p = parseFloat(mix) / 100, accent = parseColour(t.accent, t);
    const r = ratio([255, 255, 255, 1], accent.map((x, i) => (i < 3 ? x * p : 1)));
    if (r < 4.5) bad.push(`${value} ${mode} ${mix} ${r.toFixed(2)}`);
    if (r >= 4.5 && p < 0.75 && ratio([255, 255, 255, 1], accent.map((x, i) => (i < 3 ? x * 0.75 : 1))) >= 4.5) bad.push(`${value} ${mode}: ${mix} where 75% reads`);
  }
  assert.deepEqual(bad, []);
});
check("every plugin modal carries vll-modal (its tokens map to the Obsidian look)", () => {
  const src = ["src/modal.ts", "src/tagDialogs.ts"].map((f) => readFileSync(path.join(process.cwd(), f), "utf8")).join("\n");
  const modals = (src.match(/extends Modal\b/g) ?? []).length;
  const tagged = (src.match(/modalEl\.addClass\("vll-modal"/g) ?? []).length;
  assert.ok(modals > 0 && tagged === modals, `${modals} Modal subclasses, ${tagged} add vll-modal`);
});
for (const mode of ["light", "dark"]) {
  check(`Classic (${mode}) defines the fixed tokens`, () => {
    const t = tokenBlock(sel("default", mode)) ?? {};
    const missing = FIXED_TOKENS.filter((k) => !(k in t));
    assert.deepEqual(missing, [], `missing: ${missing.join(", ")}`);
  });
  check(`status words and tags read at 4.5:1 (${mode})`, () => {
    const t = themeTokens("default", mode) ?? {};
    const base = parseColour(t["st-base"], t), bad = [];
    for (const s of ["in-progress", "extracted", "done"]) {
      const st = parseColour(t[`st-${{ "in-progress": "blue", extracted: "yellow", done: "green" }[s]}`], t);
      const fill = over([...st.slice(0, 3), 0.14], base), r = ratio(parseColour(t[`st-words-${s}`], t), fill);
      if (r < 4.5) bad.push(`${s} ${r.toFixed(2)}`);
    }
    const ar = ratio(parseColour(t["st-words-archived"], t), parseColour(t["st-archived-fill"], t));
    if (ar < 4.5) bad.push(`archived ${ar.toFixed(2)}`);
    for (const h of TAG_HUES) {
      const r = mode === "light" ? ratio(hsl(h, 55, 30), hsl(h, 60, 90)) : ratio(hsl(h, 70, 82), hsl(h, 28, 25));
      if (r < 4.5) bad.push(`tag hue ${h} ${r.toFixed(2)}`);
    }
    assert.equal(bad.length, 0, bad.join("; "));
  });
  for (const skin of THEMED) {
    check(`theme ${skin} (${mode}) defines every token`, () => {
      const own = tokenBlock(sel(skin, mode));
      assert.ok(own, `no ${mode} block for ${skin} (selector "${sel(skin, mode)}")`);
      const missing = THEME_TOKENS.filter((k) => !(k in own));
      assert.deepEqual(missing, [], `missing: ${missing.join(", ")}`);
    });
    check(`theme ${skin} (${mode}) reads at 4.5:1`, () => {
      const t = themeTokens(skin, mode);
      assert.ok(t, `no ${mode} block for ${skin}`);
      // Surfaces the CSS paints but has no token of its own for (kept in step with styles.css):
      const extra = {
        pill: `color-mix(in srgb, ${t.accent} 5%, transparent)`, // .vll-paste-section fill
        "empty-fill": `color-mix(in srgb, ${t.accent} 4%, transparent)` // .vll-empty / .vll-subgroup-empty
      };
      const c = (k) => parseColour(extra[k] ?? t[k], t);
      /** The colour a stack of layers (bottom first, over white paper) ends up as. */
      const stack = (layers) => layers.reduce((bg, k) => over(c(k), bg), [255, 255, 255, 1]);
      // Every [text, surface stack] pair the CSS actually draws. A new rule that puts text on a
      // new surface has to be added here.
      const PAIRS = [
        ...["text", "text-head", "text-muted", "accent-text"].flatMap((fg) => [
          [fg, ["bg-box"]], [fg, ["bg-box", "bg-mg"]], [fg, ["bg-box", "bg-frame"]], [fg, ["bg-box", "bg-card"]]
        ]),
        ...["text", "text-muted"].flatMap((fg) => [
          [fg, ["bg-box", "bg-hover"]], [fg, ["bg-box", "bg-mg", "bg-hover"]], // a hovered row
          [fg, ["bg-box", "bg-selected"]], [fg, ["bg-box", "bg-mg", "bg-selected"]], // a picked row
          [fg, ["bg-box", "bg-selected-hover"]], [fg, ["bg-box", "bg-mg", "bg-selected-hover"]] // picked + hovered
        ]),
        ["text", ["bg-box", "bg-chip"]], // CREATE bars, chevron chip
        ["accent-text", ["bg-box", "bg-hover"]], ["accent-text", ["bg-box", "bg-frame", "bg-hover"]], // CREATE bar hover
        ["accent-text", ["bg-box", "pill"]], ["accent-text", ["bg-box", "bg-mg", "pill"]], // Add Link "+" icon
        ["on-accent", ["bg-box", "accent"]], // picked-count pill, favicon letter
        ...["text", "text-muted"].flatMap((fg) => [[fg, ["bg-box", "empty-fill"]], [fg, ["bg-box", "bg-mg", "empty-fill"]]]), // empty box / Mini-Group
        ["danger", ["bg-box"]], ["danger", ["bg-box", "bg-card"]],
        ["success-text", ["bg-box"]], // "● live"
        ["live-text", ["live-bg"]], ["live-text", ["live-stop-bg"]], // LIVE PREVIEW button
        ...["glow-a", "glow-b"].filter((g) => t[g]).map((g) => ["text-head", ["bg-box", g]])
      ];
      const bad = [];
      for (const [fg, layers] of PAIRS) {
        const bg = stack(layers), r = ratio(over(c(fg), bg), bg);
        if (r < 4.5) bad.push(`${fg} on ${layers.join("+")} ${r.toFixed(2)}`);
      }
      assert.equal(bad.length, 0, bad.join("; "));
    });
  }
}

// A fetched page chooses its og:image and icon addresses, so they get the same http(s) gate as links:
// file:, app: and the like would make a preview card show a file from this computer.
check("webMediaOnly drops a page-supplied image / icon that is not http(s)", () => {
  const og = { status: "ok", host: "a.com", fetchedAt: 1, title: "t", image: "file:///etc/x.png", favicon: "app://local/x.ico" };
  const out = webMediaOnly(og);
  assert.equal(out.image, undefined);
  assert.equal(out.favicon, undefined);
  assert.equal(out.title, "t");
  assert.equal(og.image, "file:///etc/x.png", "input left untouched");
  for (const bad of ["javascript:alert(1)", "data:image/png;base64,AAAA", "obsidian://open", "not a url"])
    assert.equal(webMediaOnly({ ...og, image: bad }).image, undefined, bad);
  const web = { ...og, image: "https://cdn.a.com/i.png", favicon: "http://a.com/f.ico" };
  assert.equal(webMediaOnly(web), web, "a clean entry comes back as the same object");
  const none = { status: "error", host: "a.com", fetchedAt: 1 };
  assert.equal(webMediaOnly(none), none);
});

// --- Library search (spec 2026-12-23): the indices it returns drive edits and deletes ---
const LIB = [
  { title: "Design Resource", links: [
    { url: "https://www.figma.com/community" },
    { url: "https://example.com/abc", label: "Icons", note: "free set", tag: "Assets" },
    { url: "https://dribbble.com/" }
  ] },
  { title: "Github Repo", subgroups: ["Agent Skills"], links: [
    { url: "https://github.com/a/figma-mcp", subgroup: "Agent Skills" },
    { url: "https://github.com/a/other" },
    { url: "https://example.com/%E0%B9%81%E0%B8%A1%E0%B8%A7?v=Q1" }
  ] },
  { links: [{ url: "https://x.dev/", subgroup: "Gone" }] }
];
const TITLES = { "https://dribbble.com/": "Dribbble - Discover the World's Top Designers", "https://example.com/abc": "Best Plugins of 2026" };
const find = (q, opts = {}, lib = LIB) => {
  const r = searchLibrary(lib, q, { titleOf: (u) => TITLES[u], ...opts });
  return r && r.boxes.map((h) => [...h.keys()]);
};
const why = (q, box, i, opts = {}, lib = LIB) =>
  searchLibrary(lib, q, { titleOf: (u) => TITLES[u], ...opts }).boxes[box].get(i).map((r) => `${r.label}: ${r.text}`);

check("search: original indices, case ignored, every word needed", () => {
  assert.deepEqual(find("FIGMA"), [[0], [0], []]);
  assert.deepEqual(find("figma mcp"), [[], [0], []]);
  assert.deepEqual(find("figma nowhere"), [[], [], []]);
  assert.equal(searchLibrary(LIB, "figma").total, 2);
});
check("search: a box title or Mini-Group name brings its links, one more word narrows them", () => {
  assert.deepEqual(find("design resource"), [[0, 1, 2], [], []]);
  assert.deepEqual(find("design figma"), [[0], [], []]);
  assert.deepEqual(find("agent"), [[], [0], []]);
  assert.deepEqual(find("gone"), [[], [], []], "a Mini-Group the box does not list is not a name on screen");
  assert.deepEqual(find("link library"), [[], [], []], "an untitled box's stand-in title is not its name");
});
check("search: names, tags, notes, page titles and addresses are searched; the scheme is not", () => {
  assert.deepEqual(find("icons"), [[1], [], []]);
  assert.deepEqual(find("assets"), [[1], [], []]);
  assert.deepEqual(find("free"), [[1], [], []]);
  assert.deepEqual(find("designers"), [[2], [], []]);
  assert.deepEqual(find("https"), [[], [], []]);
});
check("search: a pasted address, a Thai path, markup and patterns are plain text", () => {
  assert.deepEqual(find("https://www.github.com/a/other/"), [[], [1], []]);
  assert.deepEqual(find("www.figma.com"), [[0], [], []], "www. without the scheme");
  const thai = "https://th.wikipedia.org/wiki/%E0%B9%81%E0%B8%A1%E0%B8%A7";
  const named = [{ links: [{ url: thai, label: "Cat" }, { url: thai }] }];
  for (const q of [thai, "แมว", "https://th.wikipedia.org/wiki/แมว"]) assert.deepEqual(find(q, {}, named), [[0, 1]], q);
  assert.deepEqual(find("แมว"), [[], [2], []]);
  assert.deepEqual(find("v=q1"), [[], [2], []]);
  assert.deepEqual(find("<b>"), [[], [], []]);
  assert.deepEqual(find(".*"), [[], [], []]);
  assert.deepEqual(find("100%", {}, [{ links: [{ url: "https://a.com/100%" }] }]), [[0]]);
});
check("search: a reason only for what the row does not show", () => {
  assert.deepEqual(why("icons", 0, 1), []);
  assert.deepEqual(why("example.com", 0, 1), []);
  assert.deepEqual(why("abc", 0, 1), ["Address: example.com/abc"]);
  assert.deepEqual(why("plugins free", 0, 1), ["Page title: Best Plugins of 2026", "Note: free set"]);
  assert.deepEqual(why("agent", 1, 0), []);
  const sorted = LIB.map((b) => ({ ...b, groupBy: "status" }));
  assert.deepEqual(why("agent", 1, 0, {}, sorted), ["Mini-Group: Agent Skills"]);
  assert.deepEqual(why("agent", 1, 0, { showStatus: false }, sorted), [], "Learning status off draws the Mini-Groups");
});
check("search: nothing to look for is null, and the library is only read", () => {
  for (const q of ["", "   ", "https://"]) assert.equal(searchLibrary(LIB, q), null, q);
  const before = JSON.stringify(LIB);
  find("design figma");
  assert.equal(JSON.stringify(LIB), before);
  assert.deepEqual(searchWords(" A a  b "), ["a", "b"]);
});
check("search: marks are joined, in order, at the places of the original text", () => {
  assert.deepEqual(matchRanges("GitHub git", ["git", "hub"]), [[0, 6], [7, 10]]);
  assert.deepEqual(matchRanges("aaaa", ["aa"]), [[0, 4]]);
  assert.deepEqual(matchRanges("İx Figma", ["figma"]), [[3, 8]], "a letter that grows in lower case shifts nothing");
  assert.deepEqual(matchRanges("none", ["x"]), []);
});

console.log(`\n${passed} checks passed${failed.length ? `, ${failed.length} FAILED` : ""}.`);
if (failed.length) process.exit(1);
