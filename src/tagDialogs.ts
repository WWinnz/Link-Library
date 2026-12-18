import { App, Modal, Notice, setIcon } from "obsidian";
import { MAX_TAGS } from "./schema";
import {
  commitTypedTags,
  matchingTags,
  renamePicked,
  mergeTarget,
  hueHex,
  hueName,
  type TagPlace,
  type TagTone
} from "./linkOps";
import { applyTagColour } from "./render";
import { ConfirmModal } from "./modal";

/** What Edit Tags needs from the plugin (main.ts builds it per box / Mini-Group). */
export interface GroupTagsOpts {
  groupName: string;
  isMiniGroup: boolean;
  initial: string[];
  /** Every tag in the vault, most used first. */
  allTags: () => Promise<string[]>;
  tagHue: (tag: string) => number;
  tagTone: (tag: string) => TagTone;
  onSave: (tags: string[]) => void;
  /** Open Manage tags on top; `onDone` gets the renames / merges made there, in order. */
  onManageTags: (onDone: (renames: Array<[string, string]>) => void) => void;
}

/**
 * Edit the tags of a box or a Mini-Group (spec 2026-12-10, Willy's pick B): one field holds the
 * picked tags as pills and the typing. Enter or a comma adds, Backspace on an empty field removes
 * the last pill, Enter on an empty field or Cmd/Ctrl+Enter saves. The paste popup's look.
 */
export class GroupTagsModal extends Modal {
  private picked: string[];
  /** True once the list changed. Untouched = Save writes nothing (never trims a hand-edited note). */
  private edited = false;
  private done = false;
  private all: string[] = [];
  private input!: HTMLInputElement;
  private field!: HTMLElement;
  private countEl!: HTMLElement;
  private clearBtn!: HTMLButtonElement;
  private hintEl!: HTMLElement;
  private labelEl!: HTMLElement;
  private chipsEl!: HTMLElement;

  constructor(app: App, private opts: GroupTagsOpts) {
    super(app);
    this.modalEl.addClass("vll-modal", "vll-dialog", "vll-tags-dialog"); // styles.css maps the plugin's tokens to Obsidian's look here
    this.picked = [...opts.initial];
  }

  onOpen(): void {
    const { groupName, isMiniGroup } = this.opts;
    this.titleEl.empty();
    setIcon(this.titleEl.createSpan({ cls: "vll-dialog-icon" }), "tag");
    const heading = this.titleEl.createDiv({ cls: "vll-dialog-heading" });
    heading.createDiv({ text: `Tags — ${groupName}` });
    heading.createDiv({ cls: "vll-dialog-sub", text: `Up to ${MAX_TAGS} tags for this ${isMiniGroup ? "Mini-Group" : "box"}.` });

    const c = this.contentEl;
    const head = c.createDiv({ cls: "vll-tags-label" });
    head.createSpan({ text: "Tags" });
    this.countEl = head.createSpan({ cls: "vll-tags-count" });
    this.clearBtn = this.linkButton(head, "rotate-ccw", "Clear all", () => {
      this.setPicked([]);
      this.input.focus();
    });

    this.field = c.createDiv({ cls: "vll-tags-field" });
    this.field.addEventListener("click", (e) => {
      if (!(e.target as Element).closest("button")) this.input.focus();
    });
    this.input = this.field.createEl("input", { cls: "vll-tags-input", type: "text" });
    this.input.addEventListener("keydown", (e) => this.onKey(e));
    // A comma adds what was typed (a paste of "a, b" adds two); not while an IME is composing.
    this.input.addEventListener("input", (e) => {
      if (!("isComposing" in e && e.isComposing) && this.input.value.includes(",")) this.addTyped();
      else this.drawSuggestions();
    });
    this.input.addEventListener("compositionend", () => {
      if (this.input.value.includes(",")) this.addTyped();
    });
    this.hintEl = c.createDiv({ cls: "vll-tags-hint", attr: { "aria-live": "polite" } });

    const sHead = c.createDiv({ cls: "vll-tags-label vll-tags-suggest-head" });
    this.labelEl = sHead.createSpan({ cls: "vll-tags-suggest-label" });
    this.linkButton(sHead, "settings-2", "Manage tags", () =>
      this.opts.onManageTags((renames) => {
        // Manage tags already rewrote the notes; the pills follow, the list is not "edited" by it.
        this.picked = renamePicked(this.picked, renames);
        void this.loadTags();
      })
    ).addClass("vll-tags-manage");
    this.chipsEl = c.createDiv({ cls: "vll-tags-chips" });

    const foot = c.createDiv({ cls: "vll-dialog-foot" });
    foot.createSpan({ cls: "vll-dialog-note", text: "Leave it empty to remove every tag." });
    const buttons = foot.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    const save = buttons.createEl("button", { cls: "mod-cta" });
    const label = save.createSpan({ cls: "vll-dialog-btn" });
    setIcon(label.createSpan(), "check");
    label.createSpan({ text: "Save tags" });
    save.addEventListener("click", () => this.save());
    // Cmd/Ctrl+Enter saves from anywhere in the dialog.
    this.scope.register(["Mod"], "Enter", () => {
      this.save();
      return false;
    });

    this.draw();
    window.setTimeout(() => this.input.focus(), 0);
    void this.loadTags();
  }

  private linkButton(parent: HTMLElement, icon: string, text: string, onClick: () => void): HTMLButtonElement {
    const b = parent.createEl("button", { cls: "vll-tags-link" });
    setIcon(b.createSpan(), icon);
    b.createSpan({ text });
    b.addEventListener("click", onClick);
    return b;
  }

  private async loadTags(): Promise<void> {
    this.all = await this.opts.allTags();
    this.draw();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.isComposing) return; // an IME is composing: its Enter is not ours
    if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      if (this.input.value.trim()) this.addTyped();
      else this.save();
    } else if (e.key === "Backspace" && !this.input.value && this.picked.length) {
      e.preventDefault();
      this.setPicked(this.picked.slice(0, -1));
    }
  }

  /** Add the typed text; what does not fit stays in the field. False when something did not fit. */
  private addTyped(): boolean {
    const { picked, left } = commitTypedTags(this.picked, this.input.value, this.all);
    this.input.value = left;
    this.setPicked(picked);
    return !left;
  }

  private setPicked(next: string[]): void {
    if (next.join("\n") !== this.picked.join("\n")) this.edited = true;
    this.picked = next;
    this.draw();
  }

  private toggle(tag: string): void {
    if (this.picked.includes(tag)) return this.setPicked(this.picked.filter((t) => t !== tag));
    if (this.picked.length >= MAX_TAGS) return; // dimmed; the Maximum line says why
    this.input.value = ""; // a picked match ends the search (and is not saved again as typed text)
    this.setPicked([...this.picked, tag]);
  }

  private save(): void {
    if (this.done) return;
    // Typed but not added: add it first, as Enter would. A full list keeps it and stays open.
    if (this.input.value.trim() && !this.addTyped()) return void this.input.focus();
    this.done = true;
    if (this.edited) this.opts.onSave(this.picked.slice(0, MAX_TAGS)); // setGroupTags also trims / dedupes / removes when empty
    this.close();
  }

  private chip(parent: HTMLElement, tag: string, cls: string, tagName: "span" | "button" = "button"): HTMLElement {
    const el = parent.createEl(tagName, { cls: `vll-tag-chip ${cls}`, attr: { title: tag } });
    applyTagColour(el, this.opts.tagHue(tag), this.opts.tagTone(tag));
    return el;
  }

  private draw(): void {
    const n = this.picked.length;
    const full = n >= MAX_TAGS;
    this.field.querySelectorAll(".vll-tags-pill").forEach((p) => p.remove());
    for (const tag of this.picked) {
      const pill = this.chip(this.field, tag, "is-selected vll-tags-pill", "span");
      pill.createSpan({ cls: "vll-tags-name", text: tag });
      const x = pill.createEl("button", { cls: "vll-tags-x", attr: { "aria-label": `Remove ${tag}` } });
      setIcon(x, "x");
      x.addEventListener("click", () => {
        this.setPicked(this.picked.filter((t) => t !== tag));
        this.input.focus();
      });
      this.field.insertBefore(pill, this.input);
    }
    this.input.placeholder = full ? "" : n ? "Add another…" : "Type a tag and press Enter";
    this.countEl.setText(`${n} / ${MAX_TAGS}`);
    this.countEl.toggleClass("is-full", full);
    this.clearBtn.disabled = !n;
    this.hintEl.empty();
    this.hintEl.toggleClass("is-warn", full);
    if (full) {
      setIcon(this.hintEl.createSpan(), "alert-circle");
      this.hintEl.createSpan({
        text:
          n > MAX_TAGS
            ? `Only the first ${MAX_TAGS} tags are kept once you change this list.`
            : `Maximum ${MAX_TAGS} tags. Remove one to add another.`
      });
    } else this.hintEl.setText("Enter or a comma adds the tag · Backspace removes the last one");
    this.drawSuggestions();
  }

  /** Popular tags (the 16 most used) with an empty field; while typing, every tag that matches. */
  private drawSuggestions(): void {
    const typed = this.input.value.trim().replace(/,+$/, "").trim();
    const full = this.picked.length >= MAX_TAGS;
    this.labelEl.setText(typed ? "Matching tags" : "Popular tags");
    this.chipsEl.empty();
    const lower = (t: string) => t.toLowerCase();
    const isNew = typed && !this.all.some((t) => lower(t) === lower(typed)) && !this.picked.some((t) => lower(t) === lower(typed));
    if (isNew) {
      const add = this.chipsEl.createEl("button", { cls: `vll-tag-chip vll-tags-add${full ? " is-dim" : ""}`, attr: { title: typed } });
      setIcon(add.createSpan(), "plus");
      add.createSpan({ cls: "vll-tags-name", text: `Add "${typed}"` });
      add.addEventListener("click", () => {
        if (!full) this.addTyped();
        this.input.focus();
      });
    }
    const list = typed ? matchingTags(this.all, typed) : this.all.slice(0, 16);
    for (const tag of list) {
      const on = this.picked.includes(tag);
      const el = this.chip(this.chipsEl, tag, `${on ? "is-selected" : ""}${!on && full ? " is-dim" : ""}`);
      el.setAttr("aria-pressed", String(on));
      if (on) setIcon(el.createSpan(), "check");
      el.createSpan({ cls: "vll-tags-name", text: tag });
      el.addEventListener("click", () => {
        this.toggle(tag);
        this.input.focus();
      });
    }
    if (!this.chipsEl.childElementCount)
      this.chipsEl.createSpan({ cls: "vll-tags-none", text: typed ? "No tag matches." : "No tags in this vault yet." });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** One tag as Manage tags lists it. */
export interface TagStat {
  tag: string;
  /** Boxes and Mini-Groups that carry it (links carry no tags). */
  count: number;
  hue: number;
  tone: TagTone;
  places: TagPlace[];
}

/** What Manage tags needs from the plugin (main.ts `tagAdmin()`): keeps this file free of the plugin class. */
export interface TagAdmin {
  /** Today's 10 suggested colours, shared with the colour a new tag gets on its own. */
  palette: Array<{ hue: number; name: string }>;
  /** Every tag, most used first, with its colour, tone and places (one vault scan). */
  stats(): Promise<TagStat[]>;
  /** Vault-wide rename (merges into `newName` if it already exists). */
  rename(oldName: string, newName: string): Promise<{ files: number; links: number; merged: boolean }>;
  /** Recolour a tag; repaints every open block. */
  setHue(tag: string, hue: number): void;
  /** Set a tag's tone; repaints every open block. */
  setTone(tag: string, tone: TagTone): void;
}

const TONES: Array<[TagTone, string]> = [
  ["soft", "Soft"],
  ["normal", "Normal"],
  ["strong", "Strong"]
];
/** The bar's dot radius: its centre runs from one radius in to one radius short of the far end. */
const THUMB_R = 13;
// Counts mean boxes, Mini-Groups and links (spec "The link tag": a link carries one tag too).
const carries = (n: number) => `${n} ${n === 1 ? "box, Mini-Group or link carries" : "boxes, Mini-Groups and links carry"} this tag`;
const groups = (n: number) => `${n} ${n === 1 ? "box, Mini-Group or link" : "boxes, Mini-Groups and links"}`;

/**
 * Unsaved changes in Manage tags, asked on top of it (Willy 2026-12-10: a popup, not a line):
 * Cancel goes back to editing, Discard drops the changes and goes on (close, or switch to the tag
 * clicked), Save saves them and goes on. Esc = Cancel, Enter = Save.
 */
export class UnsavedTagModal extends Modal {
  constructor(
    app: App,
    // `tag` is the name in the title (a status's too: Manage status asks with this popup); `sub` replaces
    // the "You changed its …" line (a status that was never saved).
    private opts: { tag: string; what: string; sub?: string; switching: boolean; canSave: boolean; onDiscard: () => void; onSave: () => void }
  ) {
    super(app);
    this.modalEl.addClass("vll-modal", "vll-dialog", "vll-unsaved-dialog"); // styles.css maps the plugin's tokens to Obsidian's look here
  }

  onOpen(): void {
    const { tag, what, sub, switching, canSave, onDiscard, onSave } = this.opts;
    this.titleEl.empty();
    setIcon(this.titleEl.createSpan({ cls: "vll-dialog-icon is-warn" }), "alert-triangle");
    const heading = this.titleEl.createDiv({ cls: "vll-dialog-heading" });
    heading.createDiv({ text: `Unsaved changes to "${tag}"` });
    heading.createDiv({ cls: "vll-dialog-sub", text: sub ?? `You changed its ${what}.` });
    let done = false; // one answer only (a click and an Enter together must not save twice)
    const go = (fn: () => void) => () => {
      if (done) return;
      done = true;
      this.close();
      fn();
    };
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    buttons
      .createEl("button", { cls: "mod-warning", text: switching ? "Discard and switch" : "Discard changes" })
      .addEventListener("click", go(onDiscard));
    if (!canSave) return; // an empty name cannot be saved: Cancel or Discard only
    const save = buttons.createEl("button", { cls: "mod-cta" });
    const label = save.createSpan({ cls: "vll-dialog-btn" });
    setIcon(label.createSpan(), "check");
    label.createSpan({ text: switching ? "Save and switch" : "Save changes" });
    save.addEventListener("click", go(onSave));
    this.scope.register([], "Enter", () => {
      go(onSave)();
      return false;
    });
    // The focus ring on the button Enter presses (Obsidian puts it on the first button, Cancel).
    window.setTimeout(() => save.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * Manage tags (spec 2026-12-10, Willy's pick 2): every tag on the left, the chosen one on the
 * right with a real-size preview, its name, today's dots plus a rainbow bar, a tone, the hex
 * code and where it is used. Nothing is kept until Save changes; unsaved changes stop a switch
 * or a close at a line with Discard. `onDone` gets every rename / merge saved while it was open.
 */
export class TagConfigModal extends Modal {
  private stats: TagStat[] = [];
  private cur: TagStat | null = null;
  private name = "";
  private hue = 0;
  private tone: TagTone = "normal";
  private filter = "";
  private busy = false;
  /** Done / Esc / × pressed while a Save was still running: close once it is done. */
  private closeWhenSaved = false;
  private renames: Array<[string, string]> = [];
  private listEl!: HTMLElement;
  private prevTag!: HTMLElement;
  private nameInput!: HTMLInputElement;
  private mergeEl!: HTMLElement;
  private dots: HTMLButtonElement[] = [];
  private bar!: HTMLElement;
  private thumb!: HTMLElement;
  private toneBtns: HTMLButtonElement[] = [];
  private readout!: HTMLElement;
  private hexEl!: HTMLElement;
  private placesEl!: HTMLElement;
  private undoBtn!: HTMLButtonElement;
  private saveBtn!: HTMLButtonElement;

  constructor(
    app: App,
    private admin: TagAdmin,
    private onDone?: (renames: Array<[string, string]>) => void
  ) {
    super(app);
    this.modalEl.addClass("vll-modal", "vll-dialog", "vll-mt-dialog"); // styles.css maps the plugin's tokens to Obsidian's look here
  }

  async onOpen(): Promise<void> {
    this.titleEl.empty();
    setIcon(this.titleEl.createSpan({ cls: "vll-dialog-icon" }), "tags");
    const heading = this.titleEl.createDiv({ cls: "vll-dialog-heading" });
    heading.createDiv({ text: "Manage tags" });
    heading.createDiv({ cls: "vll-dialog-sub", text: "Pick a tag on the left to rename it or change its colour." });

    const c = this.contentEl;
    this.stats = await this.admin.stats();
    if (!this.stats.length) {
      const empty = c.createDiv({ cls: "vll-mt-empty" });
      setIcon(empty.createSpan({ cls: "vll-mt-empty-icon" }), "tags");
      empty.createDiv({ text: "No tags in use yet." });
      empty.createDiv({ cls: "vll-mt-empty-sub", text: "Tags appear here once you add one to a box or a Mini-Group." });
    } else {
      const two = c.createDiv({ cls: "vll-mt-two" });
      const left = two.createDiv({ cls: "vll-mt-left" });
      const filterWrap = left.createDiv({ cls: "vll-mt-filter-wrap" });
      setIcon(filterWrap.createSpan(), "search");
      const filter = filterWrap.createEl("input", { cls: "vll-mt-filter", type: "text", attr: { placeholder: "Filter" } });
      filter.addEventListener("input", () => {
        this.filter = filter.value;
        this.drawList();
      });
      this.listEl = left.createDiv({ cls: "vll-mt-list" });
      this.buildRight(two.createDiv({ cls: "vll-mt-right" }));
    }
    const foot = c.createDiv({ cls: "vll-dialog-foot vll-mt-foot" });
    foot.createSpan({ cls: "vll-dialog-note" });
    const done = foot.createDiv({ cls: "modal-button-container" }).createEl("button", { cls: "vll-mt-done", text: "Done" });
    done.addEventListener("click", () => this.close());
    if (this.stats.length) this.start(this.stats[0]); // the most used tag
  }

  /** A label column and a value column, like the paste popup's rows. */
  private row(parent: HTMLElement, label: string, cls = ""): HTMLElement {
    const row = parent.createDiv({ cls: `vll-mt-frow ${cls}` });
    row.createSpan({ cls: "vll-mt-k", text: label });
    return row.createDiv({ cls: "vll-mt-v" });
  }

  private buildRight(r: HTMLElement): void {
    const prev = r.createDiv({ cls: "vll-mt-prev" });
    prev.createSpan({ cls: "vll-mt-prev-label", text: "Preview" });
    // The tag as a box header draws it: the header's own classes, scaled up as a whole.
    this.prevTag = prev
      .createDiv({ cls: "vll-root vll-mt-prev-real" })
      .createSpan({ cls: "vll-tags vll-group-tags" })
      .createSpan({ cls: "vll-tag" });

    const nameRow = this.row(r, "Name");
    this.nameInput = nameRow.createEl("input", { cls: "vll-mt-name-input", type: "text", attr: { placeholder: "Tag name" } });
    this.nameInput.addEventListener("input", () => {
      this.name = this.nameInput.value;
      this.paint();
    });
    this.nameInput.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      void this.save();
    });
    this.mergeEl = nameRow.createDiv({ cls: "vll-mt-merge vll-hidden" });

    const colour = this.row(r, "Colour", "is-top");
    const dotRow = colour.createDiv({ cls: "vll-mt-dots", attr: { role: "radiogroup", "aria-label": "Suggested colours" } });
    this.dots = this.admin.palette.map(({ hue, name }) => {
      const d = dotRow.createEl("button", { cls: "vll-mt-dot", attr: { "data-hue": String(hue), title: name, role: "radio" } });
      d.style.setProperty("--vll-tag-hue", String(hue));
      d.addEventListener("click", () => this.setHue(hue));
      return d;
    });
    // Any hue: drag, click, or the arrow keys (Shift: 10 at a time).
    this.bar = colour.createDiv({
      cls: "vll-mt-bar",
      attr: { tabindex: "0", role: "slider", "aria-label": "Hue", "aria-valuemin": "0", "aria-valuemax": "359" }
    });
    this.thumb = this.bar.createSpan({ cls: "vll-mt-thumb" });
    const fromX = (e: PointerEvent) => {
      const b = this.bar.getBoundingClientRect();
      return Math.max(0, Math.min(359, ((e.clientX - b.left - THUMB_R) / (b.width - 2 * THUMB_R)) * 360));
    };
    this.bar.addEventListener("pointerdown", (e) => {
      if (this.target()) return;
      e.preventDefault();
      this.bar.focus();
      this.bar.setPointerCapture(e.pointerId);
      this.setHue(fromX(e));
    });
    this.bar.addEventListener("pointermove", (e) => {
      if (this.bar.hasPointerCapture(e.pointerId)) this.setHue(fromX(e));
    });
    this.bar.addEventListener("pointerup", (e) => {
      if (this.bar.hasPointerCapture(e.pointerId)) this.bar.releasePointerCapture(e.pointerId);
    });
    this.bar.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 10 : 1;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") this.setHue(this.hue + step);
      else if (e.key === "ArrowLeft" || e.key === "ArrowDown") this.setHue(this.hue - step);
      else return;
      e.preventDefault();
    });

    const seg = this.row(r, "Tone").createDiv({ cls: "vll-mt-tone", attr: { role: "radiogroup", "aria-label": "Tone" } });
    this.toneBtns = TONES.map(([tone, label]) => {
      const b = seg.createEl("button", { text: label, attr: { "data-tone": tone, role: "radio" } });
      b.addEventListener("click", () => {
        if (this.target()) return;
        this.tone = tone;
        this.paint();
      });
      return b;
    });

    const hexRow = this.row(r, "").createDiv({ cls: "vll-mt-hexrow" });
    this.readout = hexRow.createSpan({ cls: "vll-mt-readout" });
    this.hexEl = hexRow.createEl("code", { cls: "vll-mt-hex" });
    const copy = hexRow.createEl("button", { cls: "vll-tags-link vll-mt-copy" });
    setIcon(copy.createSpan(), "copy");
    const copyLabel = copy.createSpan({ text: "Copy" });
    copy.addEventListener("click", () => {
      void navigator.clipboard.writeText(this.hexEl.textContent ?? "").then(() => {
        copyLabel.setText("Copied");
        window.setTimeout(() => copyLabel.setText("Copy"), 1400);
      });
    });

    this.placesEl = this.row(r, "Used in", "is-top").createDiv({ cls: "vll-mt-places" });

    const acts = r.createDiv({ cls: "vll-mt-acts" });
    this.undoBtn = acts.createEl("button", { cls: "vll-mt-undo", text: "Undo" });
    this.undoBtn.addEventListener("click", () => this.cur && this.start(this.cur));
    this.saveBtn = acts.createEl("button", { cls: "mod-cta vll-mt-save" });
    const label = this.saveBtn.createSpan({ cls: "vll-dialog-btn" });
    setIcon(label.createSpan(), "check");
    label.createSpan({ text: "Save changes" });
    this.saveBtn.addEventListener("click", () => void this.save());
  }

  /** Edit `stat` from its saved state (also Undo and Discard). */
  private start(stat: TagStat): void {
    this.cur = stat;
    this.name = stat.tag;
    this.hue = stat.hue;
    this.tone = stat.tone;
    this.nameInput.value = stat.tag;
    this.drawPlaces();
    this.drawList();
  }

  /** The other tag the typed name would merge into; its colour and tone are what Save keeps. */
  private target(): TagStat | null {
    if (!this.cur) return null;
    const t = mergeTarget(
      this.stats.map((s) => s.tag),
      this.cur.tag,
      this.name
    );
    return this.stats.find((s) => s.tag === t) ?? null;
  }

  private changed(): boolean {
    const c = this.cur;
    // Both sides trimmed: a tag held with a space around it must not count as changed forever (the
    // dialog could then never close).
    return !!c && (this.name.trim() !== c.tag.trim() || this.hue !== c.hue || this.tone !== c.tone);
  }

  private setHue(v: number): void {
    if (this.target()) return; // a merge keeps the other tag's colour
    this.hue = ((Math.round(v) % 360) + 360) % 360;
    this.paint();
  }

  private drawList(): void {
    this.listEl.empty();
    const q = this.filter.trim().toLowerCase();
    for (const s of this.stats) {
      if (q && !s.tag.toLowerCase().includes(q)) continue;
      const row = this.listEl.createDiv({ cls: `vll-mt-row${s === this.cur ? " is-on" : ""}`, attr: { tabindex: "0", role: "button" } });
      const chip = row.createSpan({ cls: "vll-tag-chip is-selected" });
      chip.createSpan({ cls: "vll-mt-name", text: s.tag });
      applyTagColour(chip, s.hue, s.tone);
      row.createSpan({ cls: "vll-mt-count", text: String(s.count), attr: { title: carries(s.count) } });
      row.addEventListener("click", () => this.choose(s));
      row.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        this.choose(s);
      });
    }
    if (!this.listEl.childElementCount) this.listEl.createDiv({ cls: "vll-mt-none", text: "No tag matches." });
    this.paint();
  }

  private drawPlaces(): void {
    this.placesEl.empty();
    for (const p of this.cur?.places ?? []) {
      const line = this.placesEl.createDiv({ cls: "vll-mt-place", attr: { title: p.note } });
      const part = (icon: string | null, text: string) => {
        if (line.childElementCount) line.createSpan({ cls: "vll-mt-sep", text: "›" });
        if (icon) setIcon(line.createSpan({ cls: "vll-mt-picon" }), icon);
        line.createSpan({ text });
      };
      part("file-text", (p.note.split("/").pop() ?? p.note).replace(/\.md$/i, ""));
      part("box", p.box);
      if (p.subgroup) part(null, p.subgroup);
      if (p.link) part("link", p.link); // a link's tag: note › box › link name
    }
  }

  /** Repaint in place (a rebuild would drop the bar's pointer and the name field's focus). */
  private paint(): void {
    const c = this.cur;
    if (!c) return;
    const into = this.target();
    const hue = into ? into.hue : this.hue;
    const tone = into ? into.tone : this.tone;
    const shown = into ? into.tag : this.name.trim() || c.tag;
    this.prevTag.setText(shown);
    applyTagColour(this.prevTag, hue, tone);
    const chip = this.listEl.querySelector<HTMLElement>(".vll-mt-row.is-on .vll-tag-chip");
    if (chip) {
      applyTagColour(chip, hue, tone);
      chip.querySelector(".vll-mt-name")?.setText(shown);
    }
    this.mergeEl.setText(into ? `"${into.tag}" already exists: saving merges the two tags.` : "");
    this.mergeEl.toggleClass("vll-hidden", !into);
    for (const d of this.dots) {
      const on = Number(d.dataset.hue) === hue;
      d.toggleClass("is-on", on);
      d.setAttr("aria-checked", String(on));
      d.disabled = !!into;
    }
    this.thumb.style.left = `calc(${THUMB_R}px + (100% - ${2 * THUMB_R}px) * ${hue / 360})`;
    this.thumb.style.background = `hsl(${hue} 65% 55%)`;
    this.bar.setAttr("aria-valuenow", String(hue));
    this.bar.setAttr("aria-disabled", String(!!into));
    this.bar.toggleClass("is-locked", !!into);
    for (const b of this.toneBtns) {
      const on = b.dataset.tone === tone;
      b.toggleClass("is-on", on);
      b.setAttr("aria-checked", String(on));
      b.disabled = !!into;
    }
    this.readout.setText(`hue ${hue} · ${hueName(hue)} · ${TONES.find(([k]) => k === tone)?.[1] ?? "Normal"}`);
    this.hexEl.setText(hueHex(hue));
    const changed = this.changed();
    this.undoBtn.disabled = !changed || this.busy;
    this.saveBtn.disabled = !changed || !this.name.trim() || this.busy;
  }

  /** What differs from the saved tag, for the unsaved-changes popup: "colour and tone". */
  private whatChanged(): string {
    const c = this.cur;
    if (!c) return "";
    const parts = [
      this.name.trim() !== c.tag.trim() ? "name" : "",
      this.hue !== c.hue ? "colour" : "",
      this.tone !== c.tone ? "tone" : ""
    ].filter(Boolean);
    return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? "");
  }

  /** Another tag picked: with unsaved changes, ask first. */
  private choose(s: TagStat): void {
    if (s === this.cur) return;
    if (this.changed())
      this.ask(true, () => {
        const next = this.stats.find((t) => t.tag === s.tag); // a Save reloads the list
        if (next) this.start(next);
      });
    else this.start(s);
  }

  /** Unsaved changes: a popup on top (Willy 2026-12-10) — Cancel, Discard and go on, or Save and go on. */
  private ask(switching: boolean, then: () => void): void {
    const c = this.cur;
    if (!c) return;
    new UnsavedTagModal(this.app, {
      tag: c.tag,
      what: this.whatChanged(),
      switching,
      canSave: !!this.name.trim(),
      onDiscard: () => {
        this.start(c); // drops the changes
        then();
      },
      onSave: () => void this.save(then)
    }).open();
  }

  /** Done, Esc, × and a click outside all come here: unsaved changes are never dropped silently. */
  close(): void {
    // A Save in flight: closing now would hand onDone the renames without this one, and Edit Tags
    // would then write the old name back (final review m1). Close when the Save is done.
    if (this.busy) this.closeWhenSaved = true;
    else if (this.changed()) this.ask(false, () => this.close());
    else super.close();
  }

  /** Save changes; `after` runs once the Save is done (the popup's "Save and switch" / "Save changes"). */
  private async save(after?: () => void): Promise<void> {
    const c = this.cur;
    const name = this.name.trim();
    if (!c || !name || !this.changed() || this.busy) return;
    const into = this.target();
    if (!into) return this.apply(c, name, false, after);
    new ConfirmModal(
      this.app,
      "Merge tags?",
      `"${c.tag}" and "${into.tag}" will become one tag. ${groups(c.count)} tagged "${c.tag}" will move to "${into.tag}" ` +
        "and keep its colour and tone. This can't be undone.",
      () => void this.apply(c, into.tag, true, after),
      "Merge"
    ).open();
  }

  /** One Save: the rename (or merge), then the colour and the tone under the name that stays. */
  private async apply(c: TagStat, name: string, merged: boolean, after?: () => void): Promise<void> {
    this.busy = true;
    this.paint();
    try {
      if (name !== c.tag) {
        const res = await this.admin.rename(c.tag, name);
        this.renames.push([c.tag, name]);
        new Notice(
          merged
            ? `Merged "${c.tag}" into "${name}" (${groups(res.links)} moved).`
            : `Renamed "${c.tag}" to "${name}" (${groups(res.links)} updated).`
        );
      }
      // A rename keeps the tag's own colour and tone, even over an old colour entry under the new name.
      if (!merged && (name !== c.tag || this.hue !== c.hue)) this.admin.setHue(name, this.hue);
      if (!merged && (name !== c.tag || this.tone !== c.tone)) this.admin.setTone(name, this.tone);
      this.stats = await this.admin.stats();
    } finally {
      this.busy = false;
      this.paint(); // Undo / Save come back even if the Save failed
    }
    const next = this.stats.find((s) => s.tag === name) ?? this.stats[0];
    if (next) this.start(next);
    if (this.closeWhenSaved) {
      this.closeWhenSaved = false;
      this.close();
    } else after?.();
  }

  onClose(): void {
    this.contentEl.empty();
    this.onDone?.(this.renames);
  }
}
