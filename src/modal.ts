import { App, Modal, Notice, setIcon } from "obsidian";
import { type LinkItem } from "./schema";
import { normalizeUrl, isWebUrl, hostOf } from "./ogFetch";
import { readSomeLinks, sameLinkKey, pasteSummary, addButton, statusOf, withLinkStatus, type StatusDef } from "./linkOps";
import { renderFavicon, paintStatus, fillStatusPill } from "./render";

/** Where a URL is already saved: in the target box (`here`, never added again) or elsewhere. */
export type DuplicateHit = { here: boolean; place: string };

/** A field in a dialog: its label above it (the Edit Link design, Willy's pick A). */
function dialogField(parent: HTMLElement, name: string): HTMLElement {
  const field = parent.createEl("label", { cls: "vll-dialog-field" });
  field.createDiv({ cls: "vll-dialog-label", text: name });
  return field;
}

/** A footer with a note on the left, then Cancel and the dialog's main button (icon + text). */
function dialogFoot(modal: Modal, note: string, icon: string, text: string): HTMLButtonElement {
  const foot = modal.contentEl.createDiv({ cls: "vll-dialog-foot" });
  foot.createSpan({ cls: "vll-dialog-note", text: note });
  const buttons = foot.createDiv({ cls: "modal-button-container" });
  buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => modal.close());
  const main = buttons.createEl("button", { cls: "mod-cta" });
  const label = main.createSpan({ cls: "vll-dialog-btn" });
  setIcon(label.createSpan(), icon);
  label.createSpan({ text });
  return main;
}

/** The icon tile, the title and its sub-line (none: the title alone), in the modal's title bar. */
function dialogTitle(modal: Modal, icon: string, title: string, sub?: string, warn = false): void {
  modal.titleEl.empty();
  setIcon(modal.titleEl.createSpan({ cls: warn ? "vll-dialog-icon is-warn" : "vll-dialog-icon" }), icon);
  const heading = modal.titleEl.createDiv({ cls: "vll-dialog-heading" });
  heading.createDiv({ text: title });
  if (sub) heading.createDiv({ cls: "vll-dialog-sub", text: sub });
}

/**
 * Edit Link: URL, name, note and its Mini-Group, in the shared dialog look with the labels above
 * the fields (design A, Willy 2026-12-11; 1.1 adds Status under Name). Links are added from a
 * box's Add Link button (BulkAddModal) and deleted from the trash at the end of a row.
 *
 * The draft starts as a copy of the link, so every key this form doesn't show (status,
 * keys from a newer version, a `tags` key from an older note) rides along untouched.
 */
export class LinkModal extends Modal {
  private draft: LinkItem;
  private urlInput!: HTMLInputElement;
  private urlErrorEl!: HTMLElement;
  /** A submit is waiting on the duplicate check: a second Enter must not save twice. */
  private submitting = false;

  constructor(
    app: App,
    private initial: LinkItem,
    private onSubmit: (link: LinkItem) => void,
    private subgroups: string[] = [],
    /** Where the URL is already saved (the target box, or anywhere in the vault), checked on submit. */
    private checkDuplicate?: (url: string) => Promise<DuplicateHit | null>,
    /** The Learning status list: given (Learning status on) = the Status row under Name. */
    private statuses?: readonly StatusDef[]
  ) {
    super(app);
    this.modalEl.addClass("vll-modal", "vll-dialog", "vll-link-dialog"); // styles.css maps the plugin's tokens to Obsidian's look here
    this.draft = { ...initial };
  }

  onOpen(): void {
    const c = this.contentEl;
    dialogTitle(this, "link", "Edit link", hostOf(this.draft.url));

    const url = dialogField(c, "URL").createEl("input", {
      cls: "vll-dialog-input",
      type: "text",
      attr: { placeholder: "www.example.com", spellcheck: "false" }
    });
    this.urlInput = url;
    url.value = this.draft.url;
    url.addEventListener("input", () => {
      this.draft.url = url.value.trim();
      this.hideUrlError();
    });
    this.submitOnEnter(url);
    // Outside the label: a click on Save anyway must not land in the URL field.
    this.urlErrorEl = c.createDiv({ cls: "vll-field-error vll-hidden", attr: { role: "alert" } });

    const name = dialogField(c, "Name").createEl("input", {
      cls: "vll-dialog-input",
      type: "text",
      attr: { placeholder: "optional display title" }
    });
    name.value = this.draft.label ?? "";
    name.addEventListener("input", () => (this.draft.label = name.value.trim() || undefined));
    this.submitOnEnter(name);

    if (this.statuses?.length) this.statusRow(c, this.statuses);

    const note = dialogField(c, "Note").createEl("textarea", {
      cls: "vll-dialog-input",
      attr: { placeholder: "why you saved this", rows: "3" }
    });
    note.value = this.draft.note ?? "";
    note.addEventListener("input", () => (this.draft.note = note.value.trim() || undefined));
    // Enter = newline here; Cmd/Ctrl+Enter submits.
    note.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void this.submit();
      }
    });

    if (this.subgroups.length) {
      const pick = dialogField(c, "Mini-Group").createEl("select", { cls: "dropdown vll-dialog-input" });
      pick.createEl("option", { value: "", text: "No Mini-Group" });
      for (const g of this.subgroups) pick.createEl("option", { value: g, text: g });
      pick.value = this.draft.subgroup ?? "";
      pick.addEventListener("change", () => (this.draft.subgroup = pick.value || undefined));
    }

    dialogFoot(this, "Changes are written to the note.", "check", "Save").addEventListener("click", () => void this.submit());
    window.setTimeout(() => url.focus(), 0);
  }

  /** `force` = "Save anyway": a URL saved in another box or note is saved here too. */
  private async submit(force = false): Promise<void> {
    if (this.submitting) return;
    this.draft.url = normalizeUrl(this.draft.url);
    if (!this.draft.url) {
      this.showUrlError("URL is required");
      return;
    }
    if (!isWebUrl(this.draft.url)) {
      this.showUrlError("Enter a valid http/https URL");
      return;
    }
    // The link's own URL (kept, or written a little differently) is not a duplicate of itself.
    const url = this.draft.url;
    if (this.checkDuplicate && sameLinkKey(url) !== sameLinkKey(this.initial.url)) {
      this.submitting = true;
      let hit: DuplicateHit | null;
      try {
        hit = await this.checkDuplicate(url);
      } finally {
        this.submitting = false;
      }
      if (this.draft.url !== url) return; // edited while the vault was checked: Save again checks the new URL
      if (hit?.here) {
        this.showUrlError(hit.place ? `Already in this box: ${hit.place}` : "Already in this box");
        return;
      }
      if (hit && !force) {
        this.showUrlError(`Already saved in ${hit.place}`, true);
        return;
      }
    }
    this.onSubmit(this.draft);
    this.close();
  }

  /**
   * Status (spec "Edit Link"): one button per status in the list's order, four to a row; the picked one
   * is the row's own status pill (`.vll-root`: the plugin's status colours, as Manage status draws them),
   * the others their icon in their colour and muted words. An Unknown status picks none and stays unless
   * a button is clicked. A div, not the fields' <label>: a label sends a click on any of its buttons to
   * the first one too.
   */
  private statusRow(parent: HTMLElement, list: readonly StatusDef[]): void {
    const field = parent.createDiv({ cls: "vll-dialog-field" });
    field.createDiv({ cls: "vll-dialog-label", text: "Status" });
    const seg = field.createDiv({ cls: "vll-root vll-stseg", attr: { role: "radiogroup", "aria-label": "Status" } });
    // Enter saves, as in every field of this dialog (spec "Edit Link"); Space picks the focused status
    // (a button's own Space). preventDefault: Enter would otherwise also click the focused button.
    seg.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      void this.submit();
    });
    const draw = () => {
      seg.empty();
      const cur = statusOf(this.draft, list);
      for (const def of list) {
        const on = def.id === cur;
        const btn = seg.createEl("button", {
          cls: on ? "vll-status is-on" : "vll-stseg-off",
          attr: { type: "button", role: "radio", "aria-checked": String(on), title: def.name }
        });
        paintStatus(btn, def);
        fillStatusPill(btn, def.icon, def.name);
        btn.onclick = (e) => {
          e.preventDefault();
          if (on) return;
          this.draft = withLinkStatus(this.draft, def.id);
          draw();
          seg.querySelector<HTMLElement>("button.is-on")?.focus();
        };
      }
    };
    draw();
  }

  /** Enter submits from single-line inputs (never the Note textarea). */
  private submitOnEnter(el: HTMLInputElement): void {
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        void this.submit();
      }
    });
  }

  /** Inline validation under the URL field (replaces toast Notices). `saveAnyway` = a URL saved
   * elsewhere: a warning, with a button that saves it here too. */
  private showUrlError(msg: string, saveAnyway = false): void {
    this.urlErrorEl.setText(msg);
    this.urlErrorEl.toggleClass("vll-field-warn", saveAnyway);
    if (saveAnyway) {
      const btn = this.urlErrorEl.createEl("button", { cls: "vll-save-anyway", text: "Save anyway" });
      btn.addEventListener("click", () => void this.submit(true));
    }
    this.urlErrorEl.removeClass("vll-hidden");
    this.urlInput.setAttr("aria-invalid", "true");
    this.urlInput.focus();
  }

  private hideUrlError(): void {
    this.urlErrorEl.empty(); // the Save anyway button goes with the message
    this.urlErrorEl.addClass("vll-hidden");
    this.urlInput.removeAttribute("aria-invalid");
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * The "Add Link" dialog: one link, or many at once, in the shared dialog look (Willy 2026-12-11).
 * One link per line; each line is `URL` or `URL | Label`. Lines that are not http(s) links are
 * skipped (a Notice says how many); with no link at all, the line under the field says so.
 * Cmd/Ctrl+Enter adds, like Save in Edit Tags (Enter is a new line).
 */
export class BulkAddModal extends Modal {
  constructor(
    app: App,
    private onSubmit: (links: LinkItem[]) => void,
    /** Where the links go: the box, or `box › Mini-Group` (the paste popup's words). */
    private target: string
  ) {
    super(app);
    this.modalEl.addClass("vll-modal", "vll-dialog", "vll-bulk-dialog"); // styles.css maps the plugin's tokens to Obsidian's look here
  }

  onOpen(): void {
    dialogTitle(this, "link", `Add to ${this.target}`, "One link per line. Optional: URL | Label");

    const c = this.contentEl;
    const input = c.createEl("textarea", {
      cls: "vll-dialog-input vll-bulk-input",
      attr: { placeholder: "https://obsidian.md | Obsidian\nhttps://news.ycombinator.com | HN", "aria-label": "Links" }
    });
    const error = c.createDiv({ cls: "vll-field-error vll-hidden", attr: { role: "alert" } });
    input.addEventListener("input", () => error.addClass("vll-hidden"));

    const add = dialogFoot(this, "Links already saved are checked first.", "plus", "Add links");

    const submit = () => {
      const { links, skipped } = readSomeLinks(input.value);
      if (!links.length) {
        error.setText("No valid http/https links found");
        error.removeClass("vll-hidden");
        input.focus();
        return;
      }
      // "Added N" comes from the write itself (after the duplicate check), with where they went.
      this.onSubmit(links);
      if (skipped) {
        new Notice(`Link Library: skipped ${skipped} ${skipped === 1 ? "line that is not a link" : "lines that are not links"}`);
      }
      this.close();
    };
    add.addEventListener("click", submit);
    this.scope.register(["Mod"], "Enter", () => {
      submit();
      return false;
    });
    window.setTimeout(() => input.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** One pasted link in the paste popup. */
export interface PasteRow {
  name: string;
  url: string;
  /** `new`: saved nowhere, ticked at first. `else`: saved in another box or note, unticked at
   * first. `here`: already in this box, never added. */
  kind: "new" | "else" | "here";
  /** `else`: where the saved copy is, on one line; `full` (every part) is its tooltip. */
  where?: { note?: string; box: string; subgroup?: string; full: string };
  /** `here`: the Mini-Group the copy in this box sits in. */
  inGroup?: string;
  /** The icon the page declared, when the plugin already knows it. */
  favicon?: string;
}

/** A number that rolls in from below (going up) or above (going down). */
function roll(el: HTMLElement, up: boolean): void {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  el.animate([{ transform: `translateY(${up ? 55 : -55}%)`, opacity: 0 }, { transform: "none", opacity: 1 }], {
    duration: 240,
    easing: "ease-out"
  });
}

/**
 * The paste popup (spec 2026-12-06; the checklist Willy picked 2026-12-09): every pasted link as a
 * row under the target box's own header, which counts the box after adding (`18 → 19 links`).
 * Ticked links go into the box: new ones come ticked, one saved in another box or note comes
 * unticked and says where it is, one already in this box cannot be ticked. The Add button and
 * Enter add the ticked rows (`onDone` runs once, with their indexes); Cancel, ×, Esc and a click
 * outside add nothing (Willy 2026-12-11: closing used to add them all, with no way to back out).
 * `rows` come in the order shown: new, then in another box, then already here.
 */
export class DuplicateModal extends Modal {
  private ticked = new Set<number>();
  private added = false;

  constructor(
    app: App,
    private opts: { target: string; count: number; rows: PasteRow[]; onDone: (chosen: number[]) => void }
  ) {
    super(app);
    this.modalEl.addClass("vll-modal", "vll-dialog", "vll-dup");
  }

  onOpen(): void {
    const { target, count, rows } = this.opts;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tally = (kind: PasteRow["kind"]) => rows.filter((r) => r.kind === kind).length;
    rows.forEach((r, i) => r.kind === "new" && this.ticked.add(i));

    this.titleEl.empty();
    setIcon(this.titleEl.createSpan({ cls: "vll-dialog-icon" }), "box");
    const heading = this.titleEl.createDiv({ cls: "vll-dialog-heading" });
    heading.createDiv({ text: `Add to ${target}` });
    heading.createDiv({ cls: "vll-dialog-sub", text: pasteSummary(tally("new"), tally("else"), tally("here")) });

    const { contentEl } = this;
    contentEl.createEl("p", { cls: "vll-dup-lead", text: "Ticked links go into this box." });
    const list = contentEl.createDiv({ cls: "vll-dup-list" });
    const boxHead = list.createDiv({ cls: "vll-dup-boxhead" });
    setIcon(boxHead.createSpan({ cls: "vll-dup-boxicon" }), "box");
    boxHead.createSpan({ cls: "vll-dup-boxname", text: target });
    const countEl = boxHead.createSpan({ cls: "vll-dup-count" });

    // The box count shows what the box will hold; it rises only after the opening ticks have drawn.
    let shown = count;
    let intro = !reduced;
    const showCount = (added: number) => {
      const total = count + added;
      countEl.empty();
      let num: HTMLElement;
      if (added) {
        countEl.appendText(`${count} → `);
        num = countEl.createEl("b").createSpan({ cls: "vll-dup-num", text: String(total) });
      } else {
        num = countEl.createSpan({ cls: "vll-dup-num", text: String(total) });
      }
      countEl.appendText(total === 1 ? " link" : " links");
      if (total !== shown) roll(num, total > shown);
      shown = total;
    };

    // One span inside: Obsidian's button is a flex box, which would drop the spaces around the number.
    const button = createEl("button", { cls: "mod-cta" });
    let buttonN = this.ticked.size;
    const showButton = (n: number) => {
      button.empty();
      const label = button.createSpan();
      const m = /^(\D*)(\d+)(.*)$/.exec(addButton(n));
      if (!m) return label.setText(addButton(n));
      label.appendText(m[1]);
      const num = label.createSpan({ cls: "vll-dup-num", text: m[2] });
      label.appendText(m[3]);
      if (n !== buttonN) roll(num, n > buttonN);
      buttonN = n;
      button.disabled = n === 0;
    };

    const refresh = () => {
      intro = false;
      showCount(this.ticked.size);
      showButton(this.ticked.size);
    };

    const newRows: Array<[HTMLElement, number]> = [];
    rows.forEach((r, i) => {
      const row = list.createDiv({ cls: `vll-dup-row is-${r.kind}` });
      const mark = row.createSpan({ cls: "vll-dup-ck" }).createSvg("svg", { attr: { viewBox: "0 0 24 24", "aria-hidden": "true" } });
      mark.createSvg("path", { attr: { d: "M5 12.5l4.5 4.5L19 7.5" } });
      renderFavicon(row, r.url, r.favicon).load();
      const mid = row.createDiv({ cls: "vll-dup-mid" });
      mid.createDiv({ cls: "vll-dup-name", text: r.name, attr: { title: r.url } });
      if (r.kind === "else" && r.where) {
        const line = mid.createDiv({ cls: "vll-dup-else", attr: { title: r.where.full } });
        setIcon(line.createSpan({ cls: "vll-dup-else-icon" }), "copy");
        line.createSpan({ cls: "vll-dup-else-t", text: "Already in another box:" });
        const where = line.createSpan({ cls: "vll-dup-where" });
        const part = (icon: string | null, text: string) => {
          if (where.childElementCount) where.createSpan({ cls: "vll-dup-sep", text: "›" });
          if (icon) setIcon(where.createSpan({ cls: "vll-dup-wicon" }), icon);
          where.createSpan({ text });
        };
        if (r.where.note) part("file-text", r.where.note);
        part("box", r.where.box);
        if (r.where.subgroup) part(null, r.where.subgroup);
      }
      const fate = row.createDiv({ cls: "vll-dup-fate" });
      if (r.kind === "here") {
        fate.setText(r.inGroup ? `Already here, in ${r.inGroup}` : "Already here");
        return;
      }
      const paint = () => {
        const on = this.ticked.has(i);
        row.toggleClass("is-on", on);
        row.setAttr("aria-checked", String(on));
        fate.setText(r.kind === "new" ? "New" : on ? "Included" : "");
      };
      const toggle = () => {
        if (this.ticked.has(i)) this.ticked.delete(i);
        else this.ticked.add(i);
        paint();
        refresh();
      };
      // No aria-label: Obsidian shows one as a tooltip, and the row's text already names the link.
      row.setAttrs({ role: "checkbox", tabindex: "0" });
      row.addEventListener("click", toggle);
      row.addEventListener("keydown", (e) => {
        if (e.key !== " ") return;
        e.preventDefault();
        toggle();
      });
      paint();
      if (r.kind === "new" && intro) {
        row.removeClass("is-on"); // drawn in by the opening below
        newRows.push([row, i]);
      }
    });

    showCount(intro ? 0 : this.ticked.size);
    showButton(this.ticked.size);
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const cancel = buttons.createEl("button", { text: "Cancel" });
    buttons.appendChild(button);
    cancel.addEventListener("click", () => this.close());
    button.addEventListener("click", () => this.add());
    // Enter adds, like the button; on a focused Cancel it cancels.
    this.scope.register([], "Enter", (e) => {
      if (e.target === cancel) this.close();
      else this.add();
      return false;
    });
    window.setTimeout(() => button.focus(), 0);

    // Opening: the new links' ticks draw one after another, then the box count rolls up.
    // ponytail: the steps shrink for a big paste so the whole opening stays under a second.
    const step = Math.min(110, 880 / Math.max(1, newRows.length));
    newRows.forEach(([row, i], k) =>
      window.setTimeout(() => this.ticked.has(i) && row.addClass("is-on"), 260 + k * step)
    );
    if (intro) window.setTimeout(() => intro && refresh(), 300 + newRows.length * step + 220);
  }

  /** The only way links go in; closing any other way adds nothing. */
  private add(): void {
    if (this.added) return;
    this.added = true;
    this.close();
    this.opts.onDone([...this.ticked].sort((a, b) => a - b));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * Title prompt for the "Insert link box (Single Box)" / "Insert library box" commands, in the shared dialog look:
 * collects an optional title, then hands it back so the command can insert a fresh fence at the cursor.
 */
export class InsertBoxModal extends Modal {
  constructor(
    app: App,
    private onSubmit: (title: string) => void,
    private opts: { heading?: string; placeholder?: string; icon?: string } = {}
  ) {
    super(app);
    this.modalEl.addClass("vll-modal", "vll-dialog", "vll-insert-dialog"); // styles.css maps the plugin's tokens to Obsidian's look here
  }

  onOpen(): void {
    dialogTitle(this, this.opts.icon ?? "box", this.opts.heading ?? "Insert link box"); // no sub-line (Willy 2026-12-11)
    const input = dialogField(this.contentEl, "Title").createEl("input", {
      cls: "vll-dialog-input",
      type: "text",
      attr: { placeholder: this.opts.placeholder ?? "optional — e.g. Coding Tools" }
    });
    const submit = () => {
      this.onSubmit(input.value.trim());
      this.close();
    };
    // isComposing: don't submit mid-IME composition (Thai/CJK input).
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        submit();
      }
    });
    dialogFoot(this, "Leave it empty for no title.", "plus", "Insert").addEventListener("click", submit);
    window.setTimeout(() => input.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * Cancel or a red button (delete a link, remove a box, delete a Mini-Group, merge tags), drawn like
 * the unsaved-changes popup: a warning tile, the question, what it does as the sub-line. The focus
 * starts on Cancel (Obsidian's first button), so Enter alone never deletes.
 */
export class ConfirmModal extends Modal {
  constructor(
    app: App,
    private title: string,
    private body: string,
    private onConfirm: () => void,
    /** Confirm-button label; default keeps the original sub-group-delete callers intact. */
    private confirmLabel = "Delete"
  ) {
    super(app);
    this.modalEl.addClass("vll-modal", "vll-dialog", "vll-confirm-dialog"); // styles.css maps the plugin's tokens to Obsidian's look here
  }

  onOpen(): void {
    dialogTitle(this, "alert-triangle", this.title, this.body, true);
    const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
    buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    // The warning style, set by class: setWarning() is deprecated, and its replacement
    // setDestructive() needs Obsidian 1.13 while minAppVersion is 1.5.0.
    buttons.createEl("button", { cls: "mod-warning", text: this.confirmLabel }).addEventListener("click", () => {
      this.onConfirm();
      this.close();
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
