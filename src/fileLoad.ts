import type { Transaction } from "@codemirror/state";

/**
 * Obsidian loading a file's new text into an open editor (our save, a sync, an edit made elsewhere):
 * one document change tagged userEvent "set" — seen over CDP 2026-12-13. Only this takes the scroll
 * anchor (scrollAnchor.ts): a keystroke or another plugin's edit must not. Its own file so selfcheck
 * can test it with CodeMirror's state alone (scrollAnchor.ts needs @codemirror/view, a DOM).
 */
export const isFileLoad = (transactions: readonly Transaction[]): boolean =>
  transactions.some((t) => t.docChanged && t.isUserEvent("set"));
