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
  moveLinks, moveLinksAcross, reorderBoxes, librarySummary, linksToUrlList, parsePasteLinks, isWebUrl, normalizeUrl,
  getGroupTags, setGroupTags, renameSubgroupTags, allGroupTags, renameTagInGroups,
  statusOf, nextStatus, cycleLinkStatus, ungroupedIndices, countStatuses, withoutLines, linkLibraryBlockAt, webMediaOnly
} = await import(outFile);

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
      'export { cursorGuard } from "./src/cursorGuard";\nexport { EditorState, EditorSelection } from "@codemirror/state";',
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
const { cursorGuard, EditorState, EditorSelection } = await import(guardFile);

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

check("parsePasteLinks: single plain url and bare domain", () => {
  const r1 = parsePasteLinks("https://example.com");
  assert.equal(r1.links.length, 1);
  assert.equal(r1.links[0].url, "https://example.com");

  const r2 = parsePasteLinks("github.com/someone");
  assert.equal(r2.links.length, 1);
  assert.equal(r2.links[0].url, "https://github.com/someone");
});

check("parsePasteLinks: markdown link format", () => {
  const r = parsePasteLinks("[Obsidian](https://obsidian.md)");
  assert.equal(r.links.length, 1);
  assert.equal(r.links[0].url, "https://obsidian.md");
  assert.equal(r.links[0].label, "Obsidian");
});

check("parsePasteLinks: pipe format is URL | Label; an old third column (per-link tags) is ignored, not stored", () => {
  const r = parsePasteLinks("https://news.ycombinator.com | Hacker News | tech, news");
  assert.deepEqual(r.links, [{ url: "https://news.ycombinator.com", label: "Hacker News" }]);
});

check("parsePasteLinks: multiple lines with valid links and non-links", () => {
  const text = `https://a.com
not a valid link here
[B Site](https://b.com)
c.org/doc | C
random text file.pdf`;
  const r = parsePasteLinks(text);
  assert.equal(r.links.length, 3);
  assert.equal(r.links[0].url, "https://a.com");
  assert.equal(r.links[1].url, "https://b.com");
  assert.equal(r.links[1].label, "B Site");
  assert.equal(r.links[2].url, "https://c.org/doc");
  assert.equal(r.links[2].label, "C");
  assert.equal(r.skipped, 2);
});

check("parsePasteLinks: ignores non-urls", () => {
  const r = parsePasteLinks("some text without any links");
  assert.equal(r.links.length, 0);
  assert.equal(r.skipped, 1);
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

check("cycleLinkStatus: in-progress -> extracted -> done -> archived -> in-progress, other fields + links untouched", () => {
  const links = [
    { url: "https://a.com", label: "A", tags: ["t"], subgroup: "S" },
    { url: "https://b.com", status: "done" }
  ];
  assert.equal(statusOf(links[0]), "in-progress"); // absent status = in-progress
  const s1 = cycleLinkStatus(links, 0);
  assert.deepEqual(s1[0], { url: "https://a.com", label: "A", tags: ["t"], subgroup: "S", status: "extracted" });
  assert.equal(s1[1], links[1]); // untouched link keeps identity
  const s2 = cycleLinkStatus(s1, 0);
  assert.equal(s2[0].status, "done");
  const s3 = cycleLinkStatus(s2, 0);
  assert.equal(s3[0].status, "archived");
  const s4 = cycleLinkStatus(s3, 0);
  assert.deepEqual(s4[0], links[0]); // wrap back to default removes the key entirely
  assert.equal("status" in s4[0], false);
  assert.deepEqual(cycleLinkStatus(links, 1)[1], { url: "https://b.com", status: "archived" }); // done -> archived
  assert.deepEqual(cycleLinkStatus([{ url: "https://d.com", status: "archived" }], 0)[0], { url: "https://d.com" }); // archived wraps to default
  assert.equal(links[0].status, undefined); // input not mutated
  assert.equal(nextStatus("extracted"), "done");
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
  assert.equal(statusOf({ url: "https://a.com" }), "in-progress");
  assert.equal(statusOf({ url: "https://a.com", status: "done" }), "done");
  assert.equal(statusOf({ url: "https://a.com", status: "reviewed" }), "unknown");
  assert.equal(statusOf({ url: "https://a.com", status: "" }), "unknown");
});
check("cycleLinkStatus: a status this version doesn't know is never overwritten (same array back)", () => {
  const links = [{ url: "https://a.com", status: "reviewed" }, { url: "https://b.com" }];
  assert.equal(cycleLinkStatus(links, 0), links);
  assert.equal(links[0].status, "reviewed");
});
check("link transforms carry unknown keys: moveLink, moveLinkAcross, cycleLinkStatus", () => {
  const X = { url: "https://a.com", futureLinkKey: 7 };
  assert.equal(moveLink([X, L("b")], 0, "g", null)[1].futureLinkKey, 7);
  assert.equal(moveLinkAcross([B([X]), B([])], 0, 0, 1, undefined, null)[1].links[0].futureLinkKey, 7);
  assert.equal(cycleLinkStatus([X], 0)[0].futureLinkKey, 7);
});
check("a link's `tags` from an older note: no longer part of the format, so it rides along untouched and is not validated", () => {
  const old = { links: [{ url: "https://a.com", tags: ["tool", "ref"], status: "done" }] };
  assert.deepEqual(roundTrip(old), old); // kept through a write, never stripped
  const parsed = parseFence(JSON.stringify(old)).box.links;
  assert.deepEqual(cycleLinkStatus(parsed, 0)[0].tags, ["tool", "ref"]); // and through an edit of that link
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
  assert.equal(statusOf(f.box.links[0]), "in-progress");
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
  const next = cycleLinkStatus(links, 1);
  assert.equal(next[0], links[0]); // untouched, same object
  assert.equal(next[1].status, "extracted"); // an explicitly stored in-progress advances like an absent one
  assert.equal(cycleLinkStatus(links, 99), links); // out of range: nothing to write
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
check("countStatuses: in progress (absent or explicit) has no dot; an unknown status is counted apart", () => {
  const links = [
    { url: "https://a.com" },
    { url: "https://b.com", status: "in-progress" },
    { url: "https://c.com", status: "done" },
    { url: "https://d.com", status: "done" },
    { url: "https://e.com", status: "archived" },
    { url: "https://f.com", status: "reviewed" }
  ];
  assert.deepEqual(countStatuses(links), { extracted: 0, done: 2, archived: 1, unknown: 1 });
  assert.deepEqual(countStatuses([]), { extracted: 0, done: 0, archived: 0, unknown: 0 });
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
check("every plugin modal carries vll-modal (its tokens map to the Obsidian look)", () => {
  const src = readFileSync(path.join(process.cwd(), "src/modal.ts"), "utf8");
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
        "success-fill": `color-mix(in srgb, ${t.success} 12%, ${t["bg-card"]})` // .vll-paste-section.is-success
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
        ["accent-text", ["bg-box", "pill"]], ["accent-text", ["bg-box", "bg-mg", "pill"]], // active Paste Link title
        ["on-accent", ["bg-box", "accent"]], // picked-count pill, favicon letter
        ["danger", ["bg-box"]], ["danger", ["bg-box", "bg-card"]],
        ["success-text", ["bg-box"]], ["success-text", ["success-fill"]], // "● live", pasted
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

console.log(`\n${passed} checks passed${failed.length ? `, ${failed.length} FAILED` : ""}.`);
if (failed.length) process.exit(1);
