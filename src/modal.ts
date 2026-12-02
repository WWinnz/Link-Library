import { App, FuzzySuggestModal, Modal, Setting, Notice, TextComponent, setIcon } from "obsidian";
import { type LinkItem, MAX_TAGS } from "./schema";
import { normalizeUrl, isWebUrl } from "./ogFetch";

/**
 * Add/Edit form for a single link: URL, label, note and its Mini-Group. Deleting is done
 * from the trash at the end of a row, so this modal is purely add/edit. Links carry no
 * tags — tags live on a box or a Mini-Group (see GroupTagsModal).
 *
 * The draft starts as a copy of the link, so every key this form doesn't show (status,
 * keys from a newer version, a `tags` key from an older note) rides along untouched.
 */
export class LinkModal extends Modal {
  private draft: LinkItem;
  private urlInput!: TextComponent;
  private urlErrorEl!: HTMLElement;

  constructor(
    app: App,
    private initial: LinkItem | null,
    private onSubmit: (link: LinkItem) => void,
    private subgroups: string[] = [],
    initialSubgroup?: string,
    /** URLs already in the target box — blocks accidental duplicates on submit. */
    private existingUrls?: () => string[]
  ) {
    super(app);
    this.modalEl.addClass("vll-modal"); // styles.css maps the plugin's tokens to Obsidian's look here
    this.draft = initial ? { ...initial } : { url: "", subgroup: initialSubgroup };
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: this.initial ? "Edit link" : "Add link" });

    new Setting(contentEl).setName("URL (required)").addText((t) => {
      this.urlInput = t;
      t.setPlaceholder("www.example.com")
        .setValue(this.draft.url)
        .onChange((v) => {
          this.draft.url = v.trim();
          this.hideUrlError();
        });
      this.submitOnEnter(t.inputEl);
      window.setTimeout(() => t.inputEl.focus(), 0);
    });
    this.urlErrorEl = contentEl.createDiv({
      cls: "vll-field-error vll-hidden",
      attr: { role: "alert" }
    });

    new Setting(contentEl).setName("Label").addText((t) => {
      t.setPlaceholder("optional display title")
        .setValue(this.draft.label ?? "")
        .onChange((v) => (this.draft.label = v.trim() || undefined));
      this.submitOnEnter(t.inputEl);
    });

    new Setting(contentEl).setName("Note").addTextArea((t) => {
      t.setPlaceholder("why you saved this")
        .setValue(this.draft.note ?? "")
        .onChange((v) => (this.draft.note = v.trim() || undefined));
      // Enter = newline here; Cmd/Ctrl+Enter submits.
      t.inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          this.submit();
        }
      });
    });

    if (this.subgroups.length) {
      new Setting(contentEl).setName("Mini-Group").addDropdown((dd) => {
        dd.addOption("", "— none —");
        for (const name of this.subgroups) dd.addOption(name, name);
        dd.setValue(this.draft.subgroup ?? "");
        dd.onChange((v) => (this.draft.subgroup = v || undefined));
      });
    }

    new Setting(contentEl).addButton((b) =>
      b
        .setButtonText(this.initial ? "Save" : "Add")
        .setCta()
        .onClick(() => this.submit())
    );
  }

  private submit(): void {
    this.draft.url = normalizeUrl(this.draft.url);
    if (!this.draft.url) {
      this.showUrlError("URL is required");
      return;
    }
    if (!isWebUrl(this.draft.url)) {
      this.showUrlError("Enter a valid http/https URL");
      return;
    }
    // Same-URL edits pass (own url excluded); everything else that collides is a dup.
    if (this.draft.url !== this.initial?.url && this.existingUrls?.().includes(this.draft.url)) {
      this.showUrlError("Already in this box");
      return;
    }
    this.onSubmit(this.draft);
    this.close();
  }

  /** Enter submits from single-line inputs (never the Note textarea). */
  private submitOnEnter(el: HTMLInputElement): void {
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        this.submit();
      }
    });
  }

  /** Inline validation under the URL field (replaces toast Notices). */
  private showUrlError(msg: string): void {
    this.urlErrorEl.setText(msg);
    this.urlErrorEl.removeClass("vll-hidden");
    this.urlInput.inputEl.setAttr("aria-invalid", "true");
    this.urlInput.inputEl.focus();
  }

  private hideUrlError(): void {
    this.urlErrorEl.addClass("vll-hidden");
    this.urlInput.inputEl.removeAttribute("aria-invalid");
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * Edit the tags of a box or a Mini-Group (they live on the group header, not on
 * each link). Same comma-input + clickable "Popular" chips as LinkModal.
 */
export class GroupTagsModal extends Modal {
  private tags: string[];
  /** True once the user changed the list (typed, or toggled a chip). Untouched = Save writes nothing. */
  private edited = false;
  private input!: TextComponent;
  private warnEl!: HTMLElement;
  private chipEls: { tag: string; el: HTMLButtonElement }[] = [];

  constructor(
    app: App,
    private groupName: string,
    initial: string[],
    private onSave: (tags: string[]) => void,
    private getPopularTags?: () => Promise<string[]>,
    private tagHue?: (tag: string) => number,
    private onManageTags?: (onDone: () => void) => void
  ) {
    super(app);
    this.modalEl.addClass("vll-modal"); // styles.css maps the plugin's tokens to Obsidian's look here
    this.tags = [...initial];
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: `Tags — ${this.groupName}` });

    new Setting(contentEl)
      .setName("Tags")
      .setDesc(`comma-separated · max ${MAX_TAGS} · leave empty to remove`)
      .addText((t) => {
        this.input = t;
        t.setPlaceholder("tool, ref")
          .setValue(this.tags.join(", "))
          .onChange((v) => {
            this.edited = true;
            this.tags = v
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            this.warnEl.toggleClass("vll-hidden", this.tags.length <= MAX_TAGS);
            this.syncChips();
          });
        t.inputEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.isComposing) {
            e.preventDefault();
            this.submit();
          }
        });
        window.setTimeout(() => {
          t.inputEl.focus();
          t.inputEl.select();
        }, 0);
      });
    // Shown from the moment the dialog opens when the note already holds more than the cap (a
    // hand-edit, or an older build): the extra tags stay in the note until this list is changed.
    this.warnEl = contentEl.createDiv({
      cls: "vll-field-warn",
      text: `Only the first ${MAX_TAGS} tags are shown, and only they are kept once you change this list`,
      attr: { "aria-live": "polite" }
    });
    this.warnEl.toggleClass("vll-hidden", this.tags.length <= MAX_TAGS);

    const suggest = contentEl.createDiv({ cls: "vll-tag-suggest" });
    void this.renderSuggestions(suggest);

    new Setting(contentEl).addButton((b) => b.setButtonText("Save").setCta().onClick(() => this.submit()));
  }

  private async renderSuggestions(wrap: HTMLElement): Promise<void> {
    if (!this.getPopularTags) return;
    const all = (await this.getPopularTags()).slice(0, 16);
    if (!all.length) return;
    wrap.createSpan({ cls: "vll-tag-suggest-label", text: "Popular:" });
    this.chipEls = [];
    for (const tag of all) {
      const chip = wrap.createEl("button", { cls: "vll-tag-chip", text: tag, attr: { "aria-pressed": "false" } });
      if (this.tagHue) chip.style.setProperty("--vll-tag-hue", String(this.tagHue(tag)));
      chip.onclick = () => this.toggleTag(tag);
      this.chipEls.push({ tag, el: chip });
    }
    if (this.onManageTags) {
      const manage = wrap.createEl("button", { cls: "vll-tag-manage", attr: { "aria-label": "Manage tags" } });
      setIcon(manage, "settings-2");
      manage.onclick = () =>
        this.onManageTags?.(() => {
          wrap.empty();
          void this.renderSuggestions(wrap);
        });
    }
    this.syncChips();
  }

  private toggleTag(tag: string): void {
    if (this.tags.includes(tag)) this.tags = this.tags.filter((t) => t !== tag);
    else if (this.tags.length >= MAX_TAGS) {
      new Notice(`Max ${MAX_TAGS} tags`);
      return;
    } else this.tags = [...this.tags, tag];
    this.edited = true;
    this.input.setValue(this.tags.join(", "));
    this.warnEl.toggleClass("vll-hidden", this.tags.length <= MAX_TAGS);
    this.syncChips();
  }

  private syncChips(): void {
    const selected = new Set(this.tags);
    for (const { tag, el } of this.chipEls) {
      el.toggleClass("is-selected", selected.has(tag));
      el.setAttr("aria-pressed", String(selected.has(tag)));
    }
  }

  private submit(): void {
    // Save without a change writes nothing: opening this dialog must never trim tags the note
    // already holds beyond the cap. Only an actual edit of the list applies the cap.
    if (this.edited) this.onSave(this.tags.slice(0, MAX_TAGS)); // setGroupTags also trims/dedupes/removes when empty
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * The "Add Link" dialog: one link, or many at once. One link per line; each line is
 * `URL` or `URL | Label`. Non-http(s) and unparseable lines are skipped (reported in
 * the Notice).
 */
export class BulkAddModal extends Modal {
  private text = "";

  constructor(
    app: App,
    private onSubmit: (links: LinkItem[]) => void,
    private target?: string
  ) {
    super(app);
    this.modalEl.addClass("vll-modal"); // styles.css maps the plugin's tokens to Obsidian's look here
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: this.target ? `Add one or more links → ${this.target}` : "Add one or more links" });
    contentEl.createEl("p", {
      cls: "vll-bulk-help",
      text: "One link per line. Optional: URL | Label"
    });

    new Setting(contentEl).setClass("vll-bulk-row").addTextArea((t) => {
      t.setPlaceholder(
        "https://obsidian.md | Obsidian\nhttps://news.ycombinator.com | HN"
      ).onChange((v) => (this.text = v));
      t.inputEl.addClass("vll-bulk-input");
    });

    new Setting(contentEl).addButton((b) =>
      b
        .setButtonText("Add")
        .setCta()
        .onClick(() => {
          const { links, skipped } = parseBulkLinks(this.text);
          if (!links.length) {
            new Notice("No valid http/https links found");
            return;
          }
          this.onSubmit(links);
          new Notice(
            skipped ? `Added ${links.length} links (skipped ${skipped})` : `Added ${links.length} links`
          );
          this.close();
        })
    );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * Title prompt for the "Insert link box" command — collects an optional title,
 * then hands it back so the command can insert a fresh fence at the cursor.
 */
export class InsertBoxModal extends Modal {
  private boxTitle = "";

  constructor(
    app: App,
    private onSubmit: (title: string) => void,
    private opts: { heading?: string; placeholder?: string; cta?: string } = {}
  ) {
    super(app);
    this.modalEl.addClass("vll-modal"); // styles.css maps the plugin's tokens to Obsidian's look here
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: this.opts.heading ?? "Insert link box" });

    new Setting(contentEl).setName("Title").addText((t) => {
      t.setPlaceholder(this.opts.placeholder ?? "optional — e.g. Coding Tools").onChange(
        (v) => (this.boxTitle = v.trim())
      );
      t.inputEl.focus();
      // isComposing: don't submit mid-IME composition (Thai/CJK input).
      t.inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.isComposing) {
          e.preventDefault();
          this.submit();
        }
      });
    });

    new Setting(contentEl).addButton((b) =>
      b
        .setButtonText(this.opts.cta ?? "Insert")
        .setCta()
        .onClick(() => this.submit())
    );
  }

  private submit(): void {
    this.onSubmit(this.boxTitle);
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Everything TagConfigModal needs from the plugin — keeps this file plugin-agnostic. */
export interface TagAdmin {
  /** Usage-ranked tags with live counts + current hue. */
  stats(): Promise<Array<{ tag: string; count: number; hue: number }>>;
  /** Vault-wide rename (merges into `newName` if it already exists). */
  rename(oldName: string, newName: string): Promise<{ files: number; links: number; merged: boolean }>;
  /** Recolour a tag — repaints every open block immediately. */
  setHue(tag: string, hue: number): void;
  /** Curated suggestion palette (hue + human name) — single source shared with auto-assign. */
  palette: Array<{ hue: number; name: string }>;
}

/**
 * Rename / recolour existing tags — reached from the add-link form's gear button,
 * the command palette, and the settings tab.
 *
 * Interaction model: a colour pick (swatch or hue ring) only PREVIEWS — it commits
 * on Save, reverts on Undo, and is discarded if the drawer/modal closes first (guards
 * against accidental recolours). RENAME also needs an explicit button press, and
 * renaming onto an existing tag asks to confirm before merging (it rewrites files
 * vault-wide and can't be undone).
 */
export class TagConfigModal extends Modal {
  /** Close hook for the currently-open colour drawer (single-open accordion). */
  private closeOpenDrawer: (() => void) | null = null;

  constructor(app: App, private admin: TagAdmin, private onDone?: () => void) {
    super(app);
    this.modalEl.addClass("vll-modal"); // styles.css maps the plugin's tokens to Obsidian's look here
  }

  onOpen(): void {
    this.modalEl.addClass("vll-manage-tags-modal");
    // Esc closes an open colour drawer first; a second Esc closes the modal (native).
    this.modalEl.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape" && this.closeOpenDrawer) {
          e.preventDefault();
          e.stopPropagation();
          this.closeOpenDrawer();
        }
      },
      { capture: true }
    );
    void this.renderList();
  }

  private async renderList(): Promise<void> {
    const { contentEl } = this;
    contentEl.empty();
    this.closeOpenDrawer = null;

    const header = contentEl.createDiv({ cls: "vll-mt-header" });
    header.createEl("h3", { text: "Manage tags" });
    header.createEl("p", {
      cls: "vll-mt-helper",
      text: "Pick a colour and press Save to apply it. Renaming rewrites every link box that uses this tag."
    });

    const stats = await this.admin.stats();
    if (!stats.length) {
      const empty = contentEl.createDiv({ cls: "vll-mt-empty" });
      setIcon(empty.createSpan({ cls: "vll-mt-empty-icon" }), "tags");
      empty.createDiv({ text: "No tags in use yet." });
      empty.createDiv({ cls: "vll-mt-empty-sub", text: "Tags appear here once you add one to a link." });
      return;
    }

    const list = contentEl.createDiv({ cls: "vll-mt-list" });

    if (stats.length > 8) {
      const filterWrap = header.createDiv({ cls: "vll-mt-filter" });
      setIcon(filterWrap.createSpan({ cls: "vll-mt-filter-icon" }), "search");
      const filter = filterWrap.createEl("input", {
        cls: "vll-mt-filter-input",
        attr: { type: "search", placeholder: "Filter tags…", "aria-label": "Filter tags" }
      });
      filter.addEventListener("input", () => {
        const q = filter.value.trim().toLowerCase();
        for (const row of Array.from(list.children) as HTMLElement[]) {
          row.toggleClass("vll-hidden", q !== "" && !(row.dataset.tag ?? "").includes(q));
        }
      });
    }

    for (const s of stats) this.renderRow(list, s, stats);
  }

  private renderRow(
    list: HTMLElement,
    s: { tag: string; count: number; hue: number },
    stats: Array<{ tag: string; count: number; hue: number }>
  ): void {
    let committedName = s.tag;
    let savedHue = s.hue; // the colour actually applied to the tag
    let pendingHue = s.hue; // previewed in the drawer; commits only on Save

    const row = list.createDiv({ cls: "vll-tag-row" });
    row.dataset.tag = s.tag.toLowerCase();

    const main = row.createDiv({ cls: "vll-tag-row-main" });

    // The colour chip IS the drawer's disclosure button — a real, tinted button.
    // Fixed width (label ellipsised) so the columns beside it line up across rows.
    const chipBtn = main.createEl("button", {
      cls: "vll-tag-chip is-selected vll-mt-chip",
      attr: { "aria-expanded": "false", "aria-label": `Colour options for ${s.tag}` }
    });
    chipBtn.createSpan({ cls: "vll-mt-chip-label", text: s.tag });
    const caret = chipBtn.createSpan({ cls: "vll-mt-caret" });
    setIcon(caret, "chevron-down");

    main.createSpan({ cls: "vll-mt-usage", text: `${s.count} link${s.count === 1 ? "" : "s"}` });

    const renameInput = main.createEl("input", {
      cls: "vll-mt-rename",
      attr: { type: "text", value: s.tag, "aria-label": `Rename ${s.tag}` }
    });
    const renameBtn = main.createEl("button", { cls: "vll-mt-rename-btn", text: "Rename" });
    renameBtn.disabled = true;

    const errorEl = row.createDiv({ cls: "vll-mt-error vll-hidden", attr: { role: "alert" } });
    setIcon(errorEl.createSpan({ cls: "vll-mt-error-icon" }), "alert-circle");
    errorEl.createSpan({ text: "Tag name can't be empty" });

    // ----- colour drawer (hidden until the chip is clicked; single-open) -----
    const drawer = row.createDiv({ cls: "vll-mt-drawer" });
    drawer.createDiv({ cls: "vll-mt-drawer-label", text: "Suggested" });

    // Swatches + the "Custom color" toggle share one line (compact — 10 swatches fit).
    const swatchLine = drawer.createDiv({ cls: "vll-mt-swatch-line" });
    const dots = swatchLine.createDiv({
      cls: "vll-mt-swatch-row",
      attr: { role: "radiogroup", "aria-label": "Suggested colours" }
    });
    const swatchEls: Array<{ hue: number; el: HTMLButtonElement }> = [];
    for (const p of this.admin.palette) {
      const dot = dots.createEl("button", {
        cls: "vll-mt-swatch",
        attr: { role: "radio", "aria-label": p.name, title: p.name, "aria-checked": "false" }
      });
      dot.style.setProperty("--vll-tag-hue", String(p.hue));
      dot.onclick = () => setPending(p.hue);
      swatchEls.push({ hue: p.hue, el: dot });
    }

    const customBtn = swatchLine.createEl("button", {
      cls: "vll-mt-custom-toggle",
      attr: { "aria-expanded": "false" }
    });
    const customCaret = customBtn.createSpan({ cls: "vll-mt-caret" });
    setIcon(customCaret, "chevron-right");
    customBtn.createSpan({ text: "Custom color" });

    const ringWrap = drawer.createDiv({ cls: "vll-mt-ring-wrap vll-hidden" });
    const ring = ringWrap.createDiv({
      cls: "vll-mt-ring",
      attr: {
        role: "slider",
        tabindex: "0",
        "aria-label": `Custom hue for ${s.tag}`,
        "aria-valuemin": "0",
        "aria-valuemax": "359"
      }
    });
    const knobArm = ring.createDiv({ cls: "vll-mt-ring-arm" });
    knobArm.createDiv({ cls: "vll-mt-ring-knob" });
    const side = ringWrap.createDiv({ cls: "vll-mt-ring-side" });
    const previewChip = side.createSpan({ cls: "vll-tag-chip is-selected", text: s.tag });
    const readout = side.createDiv({ cls: "vll-mt-readout" });

    customBtn.onclick = () => {
      const open = ringWrap.hasClass("vll-hidden");
      ringWrap.toggleClass("vll-hidden", !open);
      customBtn.setAttr("aria-expanded", String(open));
      customBtn.toggleClass("is-open", open);
    };

    // Undo/Save — a colour pick only takes effect on Save (closing = cancel).
    const actions = drawer.createDiv({ cls: "vll-mt-drawer-actions" });
    const undoBtn = actions.createEl("button", { cls: "vll-mt-undo", text: "Undo" });
    const saveBtn = actions.createEl("button", { cls: "vll-mt-save mod-cta", text: "Save" });

    // ----- colour state (preview vs saved) -----
    const nearestName = (hue: number): string => {
      let best = this.admin.palette[0];
      let bestD = 361;
      for (const p of this.admin.palette) {
        const d = Math.min(Math.abs(hue - p.hue), 360 - Math.abs(hue - p.hue));
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
      return best.name;
    };

    // Preview surfaces (drawer chip, ring, swatches, buttons) reflect pendingHue.
    const syncPreview = () => {
      previewChip.style.setProperty("--vll-tag-hue", String(pendingHue));
      knobArm.style.setProperty("--vll-mt-hue", String(pendingHue));
      ring.setAttr("aria-valuenow", String(pendingHue));
      ring.setAttr("aria-valuetext", `hue ${pendingHue}`);
      readout.setText(`hue ${pendingHue} · ${nearestName(pendingHue)}`);
      for (const sw of swatchEls) {
        const sel = sw.hue === pendingHue;
        sw.el.toggleClass("is-selected", sel);
        sw.el.setAttr("aria-checked", String(sel));
      }
      const dirty = pendingHue !== savedHue;
      undoBtn.disabled = !dirty;
      saveBtn.disabled = !dirty;
    };
    // The row chip only ever shows the SAVED colour (preview lives in the drawer).
    const syncRowChip = () => chipBtn.style.setProperty("--vll-tag-hue", String(savedHue));

    const norm = (hue: number) => ((Math.round(hue) % 360) + 360) % 360;
    const setPending = (hue: number) => {
      pendingHue = norm(hue);
      syncPreview();
    };

    // conic-gradient starts at 12 o'clock, clockwise — atan2 is from 3 o'clock, so +90.
    const hueFromEvent = (e: PointerEvent): number => {
      const r = ring.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      return (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    };
    ring.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      ring.setPointerCapture(e.pointerId);
      setPending(hueFromEvent(e));
    });
    ring.addEventListener("pointermove", (e) => {
      if (!ring.hasPointerCapture(e.pointerId)) return;
      setPending(hueFromEvent(e));
    });
    ring.addEventListener("pointerup", (e) => {
      if (ring.hasPointerCapture(e.pointerId)) ring.releasePointerCapture(e.pointerId);
    });
    ring.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 10 : 1;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") setPending(pendingHue + step);
      else if (e.key === "ArrowLeft" || e.key === "ArrowDown") setPending(pendingHue - step);
      else if (e.key === "Home") setPending(0);
      else if (e.key === "End") setPending(359);
      else return;
      e.preventDefault();
    });

    undoBtn.onclick = () => {
      pendingHue = savedHue;
      syncPreview();
    };
    saveBtn.onclick = () => {
      if (pendingHue === savedHue) return;
      savedHue = pendingHue;
      this.admin.setHue(committedName, savedHue); // persist + repaint every open block
      syncRowChip();
      syncPreview();
      new Notice("Tag colour updated");
    };

    // ----- drawer open/close (accordion; an unsaved preview is discarded) -----
    const closeSelf = () => {
      drawer.removeClass("is-open");
      chipBtn.setAttr("aria-expanded", "false");
      caret.removeClass("is-open");
      pendingHue = savedHue; // closing without Save reverts the preview
      syncPreview();
      if (this.closeOpenDrawer === closeSelf) this.closeOpenDrawer = null;
    };
    const openSelf = () => {
      this.closeOpenDrawer?.();
      drawer.addClass("is-open");
      chipBtn.setAttr("aria-expanded", "true");
      caret.addClass("is-open");
      this.closeOpenDrawer = closeSelf;
    };
    chipBtn.onclick = () => (drawer.hasClass("is-open") ? closeSelf() : openSelf());

    // ----- rename (explicit; merge asks first) -----
    renameInput.addEventListener("input", () => {
      const v = renameInput.value.trim();
      renameBtn.disabled = v === committedName || v === "";
      errorEl.toggleClass("vll-hidden", v !== "");
    });

    const doRename = async (target: string, merged: boolean) => {
      const res = await this.admin.rename(committedName, target);
      new Notice(
        merged
          ? `Merged "${committedName}" into "${target}" (${res.links} item${res.links === 1 ? "" : "s"} moved).`
          : `Renamed "${committedName}" to "${target}" (${res.links} item${res.links === 1 ? "" : "s"} updated).`
      );
      committedName = target;
      await this.renderList(); // names/counts changed — rebuild the list
    };

    const submitRename = () => {
      const v = renameInput.value.trim();
      if (!v || v === committedName) return;
      const other = stats.find(
        (t) => t.tag !== committedName && t.tag.toLowerCase() === v.toLowerCase()
      );
      if (other) {
        new ConfirmModal(
          this.app,
          "Merge tags?",
          `"${committedName}" and "${other.tag}" will become one tag. ` +
            `${s.count} link${s.count === 1 ? "" : "s"} tagged "${committedName}" will move to "${other.tag}" and keep its colour. This can't be undone.`,
          () => void doRename(other.tag, true),
          "Merge"
        ).open();
      } else {
        void doRename(v, false);
      }
    };
    renameBtn.onclick = submitRename;
    renameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        submitRename();
      }
    });

    syncRowChip();
    syncPreview();
  }

  onClose(): void {
    this.contentEl.empty();
    this.onDone?.();
  }
}

/** Pick which link box receives the new link — shown when a note has several boxes. */
export class BoxPickModal<T extends { label: string }> extends FuzzySuggestModal<T> {
  constructor(app: App, private boxes: T[], private onPick: (box: T) => void) {
    super(app);
    this.setPlaceholder("Add to which link box?");
  }

  getItems(): T[] {
    return this.boxes;
  }

  getItemText(box: T): string {
    return box.label;
  }

  onChooseItem(box: T): void {
    this.onPick(box);
  }
}

/** Small Yes/No confirmation — used before a sub-group delete relocates its links. */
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
    this.modalEl.addClass("vll-modal"); // styles.css maps the plugin's tokens to Obsidian's look here
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: this.title });
    contentEl.createEl("p", { text: this.body });
    new Setting(contentEl)
      .addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
      .addButton((b) => {
        // The warning style, set by class: setWarning() is deprecated, and its replacement
        // setDestructive() needs Obsidian 1.13 while minAppVersion is 1.5.0.
        b.buttonEl.addClass("mod-warning");
        b.setButtonText(this.confirmLabel).onClick(() => {
          this.onConfirm();
          this.close();
        });
      });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * Parse pasted text into links: one per line, `URL` or `URL | Label`. Anything after a second
 * `|` is ignored (older notes used it for per-link tags, which links no longer carry).
 * Returns valid links + count of skipped lines.
 */
export function parseBulkLinks(text: string): { links: LinkItem[]; skipped: number } {
  const links: LinkItem[] = [];
  let skipped = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const [urlPart, labelPart] = line.split("|").map((p) => p.trim());
    const url = normalizeUrl(urlPart);
    if (!isWebUrl(url)) {
      skipped++;
      continue;
    }
    const item: LinkItem = { url };
    if (labelPart) item.label = labelPart;
    links.push(item);
  }
  return { links, skipped };
}
