import type { App, MarkdownPostProcessorContext, TFile } from "obsidian";
import { serializeFence } from "./schema";
import { withoutLines } from "./linkOps";

export type WriteResult = { ok: true } | { ok: false; message: string };

/**
 * Shown when the block can't be found where it was drawn. Two causes share it, so it names
 * both: a block nested in a callout or a list (Obsidian gives no usable position for it, and
 * reloading never helps — it has to move), and a note that changed under us (reloading does).
 */
export const CANT_LOCATE =
  "This block can't be saved from where it is. If it is inside a callout or a list, move it out to the top level of the note; otherwise reload the note and try again.";

function isFile(f: unknown): f is TFile {
  return typeof f === "object" && f !== null && "stat" in f && "extension" in f;
}

/**
 * The one place that touches the note: find the ```link-library block, check it is still the
 * block that was rendered, then let `rewrite` produce the note's new lines.
 *
 * Locates the block with `ctx.getSectionInfo(el)` INSIDE the `vault.process`
 * callback (so the line range is read against the same snapshot we write), then
 * verifies the open/close fences still look right — a cheap conflict guard that
 * aborts rather than clobbering a block whose position shifted.
 *
 * `expected` is the fence's inner source as it was when the block rendered. If the
 * on-disk content no longer matches (a hand-edit in another pane, or a rapid second
 * action before re-render), we abort rather than clobber — compared raw (trimmed) so
 * an empty block and whitespace/formatting differences are handled correctly.
 */
async function editFence(
  app: App,
  ctx: MarkdownPostProcessorContext,
  el: HTMLElement,
  expected: string,
  rewrite: (lines: string[], lineStart: number, lineEnd: number) => string[]
): Promise<WriteResult> {
  const file = app.vault.getAbstractFileByPath(ctx.sourcePath);
  if (!file || !isFile(file)) {
    return { ok: false, message: `File not found: ${ctx.sourcePath}` };
  }
  try {
    let failure: string | null = null;
    await app.vault.process(file, (data) => {
      const section = ctx.getSectionInfo(el);
      if (!section) {
        failure = CANT_LOCATE;
        return data;
      }
      const lines = data.split("\n");
      if (section.lineStart < 0 || section.lineEnd >= lines.length) {
        failure = "Block out of bounds — reload the note and try again.";
        return data;
      }
      const openLine = lines[section.lineStart];
      const closeLine = lines[section.lineEnd];
      if (!openLine?.includes("```link-library") || closeLine?.trim() !== "```") {
        failure = CANT_LOCATE;
        return data;
      }
      const diskInner = lines.slice(section.lineStart + 1, section.lineEnd).join("\n");
      const norm = (s: string) => s.replace(/\r/g, "").trim(); // tolerate CRLF + edge whitespace
      if (norm(diskInner) !== norm(expected)) {
        failure = "Note changed on disk — reload before editing.";
        return data;
      }
      return rewrite(lines, section.lineStart, section.lineEnd).join("\n");
    });
    return failure ? { ok: false, message: failure } : { ok: true };
  } catch (e) {
    return { ok: false, message: String(e) };
  }
}

/** Atomically rewrite the ```link-library fence's inner JSON (the fence lines themselves stay). */
export async function writeLibrary(
  app: App,
  ctx: MarkdownPostProcessorContext,
  el: HTMLElement,
  nextValue: unknown,
  expected: string
): Promise<WriteResult> {
  let nextJson: string;
  try {
    nextJson = serializeFence(nextValue);
  } catch (e) {
    return { ok: false, message: String(e) }; // a value JSON can't serialize becomes a message, not an unhandled rejection
  }
  return editFence(app, ctx, el, expected, (lines, lineStart, lineEnd) => [
    ...lines.slice(0, lineStart + 1),
    ...nextJson.split("\n"),
    ...lines.slice(lineEnd)
  ]);
}

/**
 * Take the whole block out of the note — both fence lines and everything between. Same guards
 * as a write, so a block that moved or changed since it was rendered is left alone. The
 * caller confirms with the user first.
 */
export async function removeLibrary(
  app: App,
  ctx: MarkdownPostProcessorContext,
  el: HTMLElement,
  expected: string
): Promise<WriteResult> {
  return editFence(app, ctx, el, expected, withoutLines);
}
