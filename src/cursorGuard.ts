import { EditorSelection, EditorState, type Extension, type Text } from "@codemirror/state";
import { linkLibraryBlockAt } from "./linkOps";

/**
 * Keeps the text cursor out of a rendered ```link-library block in Live Preview.
 *
 * Live Preview swaps a block for its raw source the moment the cursor lands inside it, so one
 * press of Down from the line above replaces the whole library with a wall of JSON. A library
 * is meant to be edited through its own UI, so cursor moves step OVER the block instead: from
 * above they land on the line below it, from below on the line above it.
 *
 * Deliberately narrow, so nothing gets trapped or lost:
 *  - Live Preview only. In Source mode the cursor goes in as usual — that is how the JSON is
 *    edited by hand.
 *  - Only moves of the cursor. A transaction that changes the document is never touched.
 *  - A cursor that is already inside (it got there some other way) moves freely and can leave.
 *  - A block with no line before / after it lets the cursor in on that side: there is nowhere
 *    else to put it, and the user must still be able to add a line there.
 *
 * `isLivePreview` is passed in (the plugin reads Obsidian's editorLivePreviewField) so this file
 * depends on CodeMirror alone and scripts/selfcheck.mjs can run it for real.
 *
 * ponytail: finds the block by scanning the note's lines from the top on every cursor move —
 * linear in the note's length, unnoticeable for notes of a few thousand lines. Cache the block
 * ranges per document if it ever shows up in a profile.
 */
export function cursorGuard(isLivePreview: (state: EditorState) => boolean): Extension {
  return EditorState.transactionFilter.of((tr) => {
    if (!tr.selection || tr.docChanged) return tr;
    if (!isLivePreview(tr.startState)) return tr;
    if (tr.newSelection.ranges.length !== 1) return tr;

    const { anchor, head } = tr.newSelection.main;
    const doc = tr.newDoc;
    const block = blockAt(doc, head);
    if (!block) return tr;

    const inside = (pos: number) => pos >= block.from && pos <= block.to;
    const prev = tr.startState.selection.main.head;
    // Already in there (the cursor, or the fixed end of a selection being extended): never trap it.
    if (inside(prev) || (anchor !== head && inside(anchor))) return tr;

    const fromAbove = prev < block.from;
    const landingLine = fromAbove ? block.last + 1 : block.first - 1;
    if (landingLine < 1 || landingLine > doc.lines) return tr; // nothing on that side of the block

    const line = doc.line(landingLine);
    // A step sideways (Right from the end of the line above, Left from the start of the line
    // below) lands at the near end of the line beyond the block; a step up / down keeps its column.
    const sideways = fromAbove ? prev === block.from - 1 && head === block.from : prev === block.to + 1 && head === block.to;
    const column = prev - doc.lineAt(prev).from;
    const target = sideways ? (fromAbove ? line.from : line.to) : line.from + Math.min(column, line.length);

    return [tr, { selection: anchor === head ? EditorSelection.cursor(target) : EditorSelection.range(anchor, target) }];
  });
}

/** The link-library block around `pos`, in document offsets (whole lines, both fences included) and line numbers. */
function blockAt(doc: Text, pos: number): { from: number; to: number; first: number; last: number } | null {
  const lines = linkLibraryBlockAt(doc.lines, (n) => doc.line(n).text, doc.lineAt(pos).number);
  return lines && { ...lines, from: doc.line(lines.first).from, to: doc.line(lines.last).to };
}
