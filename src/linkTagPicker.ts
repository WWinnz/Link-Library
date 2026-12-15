import { setIcon } from "obsidian";
import { linkTagFromTyped } from "./linkOps";

/**
 * The link tag picker (spec "The link tag (one per link)", mockup `openPicker`): a small popover under a
 * row's tag icon or its chip — every tag in the vault as chips (the current one ✓), a field for a new
 * tag (Enter sets it, Edit Tags' rule), Remove tag. A pick writes at once (the caller's `onPick`); Esc,
 * a click outside or a scroll of the note close it without a change. One open at a time.
 * Drawn in the dialogs' look (`vll-modal` maps the tokens to Obsidian's; `vll-tags-dialog` gives Edit
 * Tags' chips, their hover included), on the row's own document (pop-out windows).
 */
export interface LinkTagPickerOpts {
  current: string | null;
  /** The tags known now (most used first); `setKnown` brings the full list when the vault scan ends. */
  known: readonly string[];
  /** Paint a chip in the tag's colours (render.ts applyTagColour with the plugin's hue and tone). */
  paint: (el: HTMLElement, tag: string) => void;
  onPick: (tag: string | null) => void;
  /**
   * While open, take the keys (main.ts: an Obsidian Scope pushed on the keymap, Esc registered). Without
   * it Obsidian's focus trap (Keymap.onFocusIn: a scope's tabFocusContainerEl) blurs the field the moment
   * it takes focus — measured in Live Preview: typing went nowhere. Returns the release. Absent = harness.
   */
  trapKeys?: (onEscape: () => void) => () => void;
}

export interface LinkTagPicker {
  close(): void;
  /** Draw the chips again from a fuller list (the vault scan finished after the picker opened). */
  setKnown(known: readonly string[]): void;
}

let closeOpen: (() => void) | null = null;

/** Is a link tag picker open (in any window)? Auto collapse holds still while one is (autoCollapse.ts busy). */
export const linkTagPickerOpen = (): boolean => closeOpen !== null;

export function openLinkTagPicker(anchor: HTMLElement, opts: LinkTagPickerOpts): LinkTagPicker {
  closeOpen?.();
  const doc = anchor.doc;
  const win = anchor.win;
  const pop = doc.body.createDiv({ cls: "vll-modal vll-tags-dialog vll-tag-picker", attr: { role: "dialog", "aria-label": "Tag for this link" } });
  pop.createDiv({ cls: "vll-tp-title", text: "Tag for this link" });
  pop.createDiv({ cls: "vll-tp-sub", text: "One tag per link. Click one, or type a new one." });

  let closed = false;
  let release: (() => void) | null = null;
  const close = () => {
    if (closed) return;
    closed = true;
    release?.();
    pop.remove();
    doc.removeEventListener("pointerdown", onOutside, true);
    doc.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("scroll", onScroll, true);
    if (closeOpen === close) closeOpen = null;
  };
  const pick = (tag: string | null) => {
    close();
    if (tag !== opts.current) opts.onPick(tag);
  };

  const chips = pop.createDiv({ cls: "vll-tp-chips" });
  let tags: string[] = [];
  const drawChips = (known: readonly string[]) => {
    // The current tag first if the list does not have it (a tag just typed elsewhere, or not scanned yet).
    tags = opts.current && !known.includes(opts.current) ? [opts.current, ...known] : [...known];
    chips.empty();
    for (const tag of tags) {
      const on = tag === opts.current;
      const chip = chips.createEl("button", { cls: `vll-tag-chip${on ? " is-selected is-on" : ""}`, attr: { title: tag, "aria-pressed": String(on) } });
      opts.paint(chip, tag);
      if (on) setIcon(chip.createSpan({ cls: "vll-tp-check" }), "check");
      chip.createSpan({ cls: "vll-tags-name", text: tag });
      chip.onclick = () => pick(tag);
    }
    if (!tags.length) chips.createDiv({ cls: "vll-tp-none", text: "No tags yet in this vault." });
  };
  drawChips(opts.known);

  const input = pop.createEl("input", { cls: "vll-tp-input", attr: { type: "text", placeholder: "A new tag…", "aria-label": "A new tag" } });
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    const tag = linkTagFromTyped(input.value, tags);
    if (tag) pick(tag);
  });

  if (opts.current) {
    const remove = pop.createEl("button", { cls: "vll-tp-remove" });
    setIcon(remove.createSpan({ cls: "vll-tp-remove-icon" }), "x");
    remove.createSpan({ text: "Remove tag" });
    remove.onclick = () => pick(null);
  }

  // Under the anchor with its right edge at the anchor's (the picker is wider than the icon), kept
  // inside the window; above the anchor when there is no room below. Fixed to the window: a scroll
  // of the note closes it (onScroll).
  const place = () => {
    const a = anchor.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const left = Math.max(8, Math.min(a.left, a.right - w, win.innerWidth - w - 8));
    const below = a.bottom + 8;
    const top = Math.max(8, below + h <= win.innerHeight - 8 ? below : a.top - 8 - h);
    pop.setCssStyles({ left: `${Math.round(left)}px`, top: `${Math.round(top)}px` });
  };
  place();

  const onOutside = (e: PointerEvent) => {
    if (!pop.contains(e.target as Node)) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation(); // not Obsidian's own Esc (the box's Esc clears its picks too: it listens first)
    close();
  };
  const onScroll = (e: Event) => {
    if (!pop.contains(e.target as Node)) close();
  };
  doc.addEventListener("pointerdown", onOutside, true);
  doc.addEventListener("keydown", onKey, true);
  doc.addEventListener("scroll", onScroll, true);
  closeOpen = close;
  release = opts.trapKeys?.(close) ?? null;
  win.setTimeout(() => input.focus(), 0);
  return {
    close,
    setKnown: (known) => {
      if (closed) return;
      drawChips(known);
      place(); // a taller list may need to open above
    }
  };
}
