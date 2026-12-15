import { type App, Modal, Notice, getIconIds, setIcon } from "obsidian";
import { BUILTIN_STATUSES, MAX_STATUSES, newStatusId, type StatusColour, type StatusDef } from "./linkOps";
import { fillStatusPill, paintStatus } from "./render";
import { attachDrag, firstBelow, itemsIn } from "./drag";
import { UnsavedTagModal } from "./tagDialogs";

/** How many links (and in how many notes, which ones) carry one status. */
export interface StatusUse {
  links: number;
  notes: number;
  where: Array<{ note: string; links: number }>;
}

/** What Manage status needs from the plugin (main.ts `statusAdmin()`): keeps this file free of the plugin class. */
export interface StatusAdmin {
  /** Manage tags' 10 colours, for the colour dots. */
  palette: Array<{ hue: number; name: string }>;
  list(): StatusDef[];
  defaultId(): string;
  /** One vault scan: per listed id its links and notes (keyless links count as In progress while it is
   * listed), and every `status` value found (a new status never takes one of those as its id). */
  use(): Promise<{ byId: Record<string, StatusUse>; values: Set<string> }>;
  /** Keep the list and the default in data.json and repaint every open block. */
  save(list: StatusDef[], defaultId: string): void;
  /** Move `id`'s links to `toId` in every note (null = no link has it), then drop `id` from the list
   * unless a note could not be rewritten (`blocked` names those notes; the status then stays). */
  remove(id: string, toId: string | null): Promise<{ moved: number; notes: number; blocked: string[] }>;
}

/** The mockup's 36 icons (3 rows of 12), in order. */
const ICONS = ["loader", "lightbulb", "check", "archive", "book-open", "bookmark", "eye", "glasses", "flag", "star", "clock", "hourglass",
  "pause", "play", "circle-dot", "x-circle", "heart", "zap", "flame", "target", "trophy", "inbox", "pin", "rocket",
  "brain", "code", "graduation-cap", "list-checks", "coffee", "bug", "sparkles", "thumbs-up", "microscope", "compass", "shield-check", "calendar-clock"];
/** The rainbow bar's dot radius (Manage tags'). */
const THUMB_R = 13;
/** A status as the dialog holds it: one never saved is a draft (no id until its first Save). */
type Row = StatusDef & { draft?: boolean };
type Edit = { name: string; icon: string; colour: StatusColour };
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const ORIGINAL = new Map(BUILTIN_STATUSES.map((s) => [s.id, s.colour]));

/**
 * Manage status (spec 2026-12-10 "Manage status"; mockup manage-statuses.html): the statuses on the left
 * as steps in click order (drag to reorder), the picked one on the right with a real-size preview, its
 * name, default, icon and colour. Name, icon and colour wait for Save changes; the default and the order
 * are kept at once. Unsaved changes ask in Manage tags' popup.
 */
export class StatusConfigModal extends Modal {
  private rows: Row[] = [];
  private defaultId = "";
  private use: Record<string, StatusUse> = {};
  private values = new Set<string>();
  private cur = 0;
  private edit: Edit = { name: "", icon: "", colour: "blue" };
  private listEl!: HTMLElement;
  private rightEl!: HTMLElement;
  private addBtn!: HTMLButtonElement;
  private iconHost!: HTMLElement;
  /** A delete is running: the dialog takes no edit, and a close waits for it (final review I1). */
  private busy = false;
  private closeWhenDone = false;
  /** More icons: open, what is typed in its search, and every icon's name (read once per open). */
  private moreOpen = false;
  private query = "";
  private iconNames: string[] | null = null;
  private drags: Array<() => void> = [];
  // the right side's parts that change in place while typing or dragging a colour
  private prevPill!: HTMLElement;
  private prevCount!: HTMLElement;
  private nameHelp!: HTMLElement;
  private dots: HTMLButtonElement[] = [];
  private thumb!: HTMLElement;
  private backLink!: HTMLElement;
  private undoBtn!: HTMLButtonElement;
  private saveBtn!: HTMLButtonElement;

  constructor(
    app: App,
    private admin: StatusAdmin,
    private onDone?: () => void
  ) {
    super(app);
    this.modalEl.addClass("vll-modal", "vll-dialog", "vll-mt-dialog", "vll-ms-dialog");
  }

  async onOpen(): Promise<void> {
    this.titleEl.empty();
    setIcon(this.titleEl.createSpan({ cls: "vll-dialog-icon" }), "list-checks");
    const heading = this.titleEl.createDiv({ cls: "vll-dialog-heading" });
    heading.createDiv({ text: "Manage status" });
    heading.createDiv({
      cls: "vll-dialog-sub",
      text: "Each Learning status's name, icon and colour, the order a click goes through, and the status new links get."
    });
    const c = this.contentEl;
    const two = c.createDiv({ cls: "vll-mt-two" });
    const left = two.createDiv({ cls: "vll-mt-left" });
    // `.vll-root`: the plugin's tokens, so the row pills draw as they do in a note
    this.listEl = left.createDiv({ cls: "vll-root vll-mt-list vll-ms-list" });
    this.addBtn = left.createEl("button", { cls: "vll-ms-add" });
    setIcon(this.addBtn.createSpan(), "plus");
    this.addBtn.createSpan({ text: "Add status" });
    this.addBtn.addEventListener("click", () => this.addStatus());
    this.rightEl = two.createDiv({ cls: "vll-mt-right" });
    const foot = c.createDiv({ cls: "vll-dialog-foot vll-mt-foot" });
    foot.createSpan({ cls: "vll-dialog-note" });
    foot.createDiv({ cls: "modal-button-container" }).createEl("button", { text: "Done" }).addEventListener("click", () => this.close());
    // A press anywhere outside More icons' box (and not on its own button) closes the box.
    this.modalEl.addEventListener("mousedown", (e) => {
      const t = e.target as Element;
      if (this.moreOpen && !t.closest(".vll-ms-more-box, .vll-ms-more")) this.closeMore();
    });

    this.rows = this.admin.list();
    this.defaultId = this.admin.defaultId();
    const u = await this.admin.use();
    this.use = u.byId;
    this.values = u.values;
    this.edit = this.fresh();
    this.draw();
  }

  private fresh(): Edit {
    const r = this.rows[this.cur];
    return { name: r.name, icon: r.icon, colour: r.colour };
  }

  /** The picked status as it would be saved now (the preview, its list row). */
  private shown(): StatusDef {
    const r = this.rows[this.cur];
    return { id: r.id, name: this.edit.name.trim() || r.name, icon: this.edit.icon, colour: this.edit.colour };
  }

  private changed(): boolean {
    const r = this.rows[this.cur];
    return !!r.draft || this.edit.name.trim() !== r.name || this.edit.icon !== r.icon || this.edit.colour !== r.colour;
  }

  private clash(): boolean {
    const name = this.edit.name.trim().toLowerCase();
    return this.rows.some((r, i) => i !== this.cur && r.name.toLowerCase() === name);
  }

  private canSave(): boolean {
    return this.changed() && !!this.edit.name.trim() && !this.clash();
  }

  private saved(): StatusDef[] {
    return this.rows.filter((r) => !r.draft).map(({ id, name, icon, colour }) => ({ id, name, icon, colour }));
  }

  private draw(): void {
    this.drawList();
    this.drawRight();
    // Greyed at MAX_STATUSES, saying why.
    const full = this.rows.length >= MAX_STATUSES;
    this.addBtn.disabled = full;
    this.addBtn.setAttr("aria-label", full ? `At most ${MAX_STATUSES} statuses` : null);
  }

  /** The steps: grip, the numbered dot, the pill, the star on the default, the link count. */
  private drawList(): void {
    this.drags.forEach((d) => d());
    this.drags = [];
    this.listEl.empty();
    const rowOf = new Map<Element, Row>();
    this.rows.forEach((r, i) => {
      const def = i === this.cur ? this.shown() : r;
      const row = this.listEl.createDiv({ cls: `vll-ms-row${i === this.cur ? " is-on" : ""}`, attr: { "data-id": r.id } });
      rowOf.set(row, r);
      setIcon(row.createSpan({ cls: "vll-ms-grip" }), "grip-vertical");
      const num = row.createSpan({ cls: "vll-stc vll-ms-num", text: String(i + 1) });
      paintStatus(num, def);
      const pill = row.createSpan({ cls: "vll-status" });
      paintStatus(pill, def);
      fillStatusPill(pill, def.icon, def.name);
      const meta = row.createSpan({ cls: "vll-ms-meta" });
      if (r.id === this.defaultId && !r.draft) setIcon(meta.createSpan({ cls: "vll-ms-star", attr: { "aria-label": "Default for new links" } }), "star");
      meta.createSpan({ text: r.draft ? "" : String(this.use[r.id]?.links ?? 0) });
      row.addEventListener("click", () => this.choose(r));
      // The order: the plugin's own drag (the card and gap of a link row). A draft moves once saved.
      this.drags.push(
        attachDrag({
          handle: row,
          when: () => !r.draft && !this.busy,
          item: row,
          face: row,
          scope: this.listEl,
          aim: (y) => ({ parent: this.listEl, before: firstBelow(itemsIn(this.listEl, ".vll-ms-row"), y) }),
          drop: (gap) => {
            const order: Row[] = [];
            for (const el of Array.from(this.listEl.children)) {
              const other = rowOf.get(el);
              if (el === gap) order.push(r);
              else if (el !== row && other) order.push(other);
            }
            return () => this.reorder(order);
          }
        })
      );
    });
  }

  /** A field: the label level with the control, a 13px help line under it. */
  private field(label: string, cls = ""): { v: HTMLElement; help: HTMLElement } {
    const f = this.rightEl.createDiv({ cls: `vll-mt-frow vll-ms-frow ${cls}` });
    f.createSpan({ cls: "vll-mt-k", text: label });
    const v = f.createDiv({ cls: "vll-mt-v" });
    const help = f.createDiv({ cls: "vll-ms-help" });
    return { v, help };
  }

  private drawRight(): void {
    const r = this.rows[this.cur];
    const keep = this.rightEl.scrollTop;
    this.rightEl.empty();
    // Preview: a caption row, then the row pill and the header count pill at their real size.
    const prev = this.rightEl.createDiv({ cls: "vll-mt-prev vll-ms-prev" });
    const head = prev.createDiv({ cls: "vll-ms-prev-head" });
    head.createSpan({ cls: "vll-mt-prev-label", text: "Preview" });
    const u = this.use[r.id];
    head.createSpan({ cls: "vll-ms-used", text: r.draft ? "Not saved yet" : `${plural(u?.links ?? 0, "link")} · ${plural(u?.notes ?? 0, "note")}` });
    const inner = prev.createDiv({ cls: "vll-root vll-ms-prev-in" });
    this.prevPill = inner.createSpan({ cls: "vll-status", attr: { "aria-label": "On a link row" } });
    this.prevCount = inner.createSpan({ cls: "vll-stc", attr: { "aria-label": "On a box header" } });

    const name = this.field("Name");
    const input = name.v.createEl("input", { cls: "vll-mt-name-input", type: "text", attr: { placeholder: "Status name" } });
    input.value = this.edit.name;
    input.addEventListener("input", () => {
      this.edit.name = input.value;
      this.paint();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      this.save();
    });
    this.nameHelp = name.help;

    const def = this.field("Default");
    const defBox = def.v.createDiv({ cls: "vll-ms-def" });
    if (r.id === this.defaultId && !r.draft) {
      const badge = defBox.createSpan({ cls: "vll-ms-badge" });
      setIcon(badge.createSpan(), "star");
      badge.createSpan({ text: "New links get this status" });
    } else {
      const make = defBox.createEl("button", { text: "Make default for new links" });
      make.disabled = !!r.draft;
      make.addEventListener("click", () => this.makeDefault(r));
    }
    def.help.setText(r.draft ? "Save the new status first." : "Existing links never change.");

    const icon = this.field("Icon", "is-top");
    this.iconHost = icon.v;
    this.drawIcons();
    icon.help.remove();

    const colour = this.field("Colour", "is-top");
    this.drawColour(colour.v);
    // The four originals: a way back to their colour, shown once it has changed.
    this.backLink = colour.help;
    const back = colour.help.createEl("button", { cls: "vll-ms-link" });
    setIcon(back.createSpan(), "rotate-ccw");
    back.createSpan({ text: "Back to the original colour" });
    back.addEventListener("click", () => {
      const original = ORIGINAL.get(r.id);
      if (original !== undefined) this.edit.colour = original;
      this.paint();
    });

    // Pinned: Delete status, Undo, Save changes. The line above Delete keeps its room when hidden, so
    // the dialog is one height whichever status is picked.
    const acts = this.rightEl.createDiv({ cls: "vll-mt-acts" });
    const isDefault = r.id === this.defaultId && !r.draft;
    const line = acts.createDiv({ cls: "vll-ms-help vll-ms-del-line" });
    setIcon(line.createSpan(), "star");
    line.createSpan({ text: "Make another status the default to delete this one." });
    line.style.visibility = isDefault ? "visible" : "hidden";
    const del = acts.createEl("button", { cls: "vll-ms-del" });
    const delLabel = del.createSpan({ cls: "vll-dialog-btn" });
    setIcon(delLabel.createSpan(), "trash-2");
    delLabel.createSpan({ text: "Delete status" });
    del.disabled = isDefault;
    del.addEventListener("click", () => this.askDelete());
    this.undoBtn = acts.createEl("button", { cls: "vll-mt-undo", text: "Undo" });
    this.undoBtn.addEventListener("click", () => {
      this.edit = this.fresh();
      this.draw();
    });
    this.saveBtn = acts.createEl("button", { cls: "mod-cta vll-mt-save" });
    const saveLabel = this.saveBtn.createSpan({ cls: "vll-dialog-btn" });
    setIcon(saveLabel.createSpan(), "check");
    saveLabel.createSpan({ text: "Save changes" });
    this.saveBtn.addEventListener("click", () => this.save());
    this.rightEl.scrollTop = keep;
    this.paint();
  }

  /** The 36 icons; one picked from More icons joins them in front, so the choice stays in view. */
  private drawIcons(): void {
    this.iconHost.empty();
    const field = this.iconHost.createDiv({ cls: "vll-ms-icon-field" });
    const grid = field.createDiv({ cls: "vll-ms-icons" });
    const top = ICONS.includes(this.edit.icon) ? ICONS : [this.edit.icon, ...ICONS.slice(0, -1)];
    for (const ic of top) this.iconButton(grid, ic);
    const more = field.createEl("button", { cls: `vll-ms-more${this.moreOpen ? " is-on" : ""}` });
    setIcon(more.createSpan(), "search");
    more.createSpan({ text: "More icons" });
    more.addEventListener("click", () => {
      this.moreOpen = !this.moreOpen;
      this.query = "";
      this.drawIcons();
      this.iconHost.querySelector<HTMLInputElement>(".vll-ms-search")?.focus();
    });
    if (this.moreOpen) this.drawMore(field);
  }

  private iconButton(parent: HTMLElement, ic: string): void {
    const b = parent.createEl("button", { cls: `vll-ms-ic${this.edit.icon === ic ? " is-on" : ""}`, attr: { "aria-label": ic } });
    setIcon(b, ic);
    b.addEventListener("click", () => {
      this.edit.icon = ic;
      this.moreOpen = false; // a pick from More icons closes it
      this.drawRight();
      this.drawList();
    });
  }

  /**
   * More icons: a box over the icon grid (so the dialog never grows) with a search and every icon
   * Obsidian has (`getIconIds()`), A to Z, in one scrolling list (Willy 2026-12-11: browse for one
   * without knowing what to search for). Typing narrows it to names holding every word typed.
   */
  private drawMore(field: HTMLElement): void {
    // Lucide icons by their plain name (what setIcon takes and what the 36 use); others as registered.
    this.iconNames ??= [...new Set(getIconIds().map((id) => id.replace(/^lucide-/, "")))].sort((a, b) => a.localeCompare(b));
    const names = this.iconNames;
    const box = field.createDiv({ cls: "vll-ms-more-box" });
    const top = box.createDiv({ cls: "vll-ms-more-top" });
    const search = top.createEl("input", { cls: "vll-ms-search", type: "search", attr: { placeholder: `Search ${names.length} icons` } });
    search.value = this.query;
    const x = top.createEl("button", { cls: "vll-ms-x", attr: { "aria-label": "Close (Esc)" } });
    setIcon(x, "x");
    x.addEventListener("click", () => this.closeMore());
    const list = box.createDiv({ cls: "vll-ms-icons vll-ms-all" });
    const fill = () => {
      list.empty();
      const words = this.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const found = names.filter((n) => words.every((w) => n.includes(w)));
      for (const n of found) this.iconButton(list, n);
      if (!found.length) list.createDiv({ cls: "vll-ms-help", text: `No icon matches "${this.query.trim()}".` });
      list.scrollTop = 0; // a new search starts at the top of its matches
    };
    search.addEventListener("input", () => {
      this.query = search.value;
      fill();
    });
    fill();
  }

  private closeMore(): void {
    this.moreOpen = false;
    this.query = "";
    this.drawIcons();
  }

  /** Manage tags' 10 dots and its rainbow bar (drag, click or the arrow keys; Shift: 10 at a time). */
  private drawColour(parent: HTMLElement): void {
    const dotRow = parent.createDiv({ cls: "vll-mt-dots", attr: { role: "radiogroup", "aria-label": "Suggested colours" } });
    this.dots = this.admin.palette.map(({ hue, name }) => {
      const d = dotRow.createEl("button", { cls: "vll-mt-dot", attr: { "data-hue": String(hue), "aria-label": name, role: "radio" } });
      d.style.setProperty("--vll-tag-hue", String(hue));
      d.addEventListener("click", () => this.setHue(hue));
      return d;
    });
    const bar = parent.createDiv({
      cls: "vll-mt-bar",
      attr: { tabindex: "0", role: "slider", "aria-label": "Hue", "aria-valuemin": "0", "aria-valuemax": "359" }
    });
    this.thumb = bar.createSpan({ cls: "vll-mt-thumb" });
    const fromX = (e: PointerEvent) => {
      const b = bar.getBoundingClientRect();
      return Math.max(0, Math.min(359, ((e.clientX - b.left - THUMB_R) / (b.width - 2 * THUMB_R)) * 360));
    };
    bar.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      bar.focus();
      bar.setPointerCapture(e.pointerId);
      this.setHue(fromX(e));
    });
    bar.addEventListener("pointermove", (e) => {
      if (bar.hasPointerCapture(e.pointerId)) this.setHue(fromX(e));
    });
    bar.addEventListener("pointerup", (e) => {
      if (bar.hasPointerCapture(e.pointerId)) bar.releasePointerCapture(e.pointerId);
    });
    bar.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 10 : 1;
      const at = typeof this.edit.colour === "number" ? this.edit.colour : 222;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") this.setHue(at + step);
      else if (e.key === "ArrowLeft" || e.key === "ArrowDown") this.setHue(at - step);
      else return;
      e.preventDefault();
    });
  }

  private setHue(v: number): void {
    if (this.busy) return;
    this.edit.colour = ((Math.round(v) % 360) + 360) % 360;
    this.paint();
  }

  /** Repaint in place (a rebuild would drop the bar's pointer and the name field's focus). */
  private paint(): void {
    const s = this.shown();
    const r = this.rows[this.cur];
    paintStatus(this.prevPill, s);
    fillStatusPill(this.prevPill, s.icon, s.name);
    paintStatus(this.prevCount, s);
    this.prevCount.empty();
    setIcon(this.prevCount.createSpan({ cls: "vll-stc-icon" }), s.icon);
    this.prevCount.createSpan({ cls: "vll-stc-num", text: String(r.draft ? 0 : this.use[r.id]?.links ?? 0) });
    const row = this.listEl.querySelector<HTMLElement>(".vll-ms-row.is-on");
    if (row) {
      const pill = row.querySelector<HTMLElement>(".vll-status");
      if (pill) {
        paintStatus(pill, s);
        fillStatusPill(pill, s.icon, s.name);
      }
      const num = row.querySelector<HTMLElement>(".vll-ms-num");
      if (num) paintStatus(num, s);
    }
    this.nameHelp.empty();
    this.nameHelp.toggleClass("is-warn", this.clash());
    if (this.clash()) {
      setIcon(this.nameHelp.createSpan(), "alert-circle");
      this.nameHelp.createSpan({ text: "A status with this name exists." });
    } else this.nameHelp.setText("Renaming rewrites no note.");
    const hue = typeof this.edit.colour === "number" ? this.edit.colour : null;
    for (const d of this.dots) {
      const on = Number(d.dataset.hue) === hue;
      d.toggleClass("is-on", on);
      d.setAttr("aria-checked", String(on));
    }
    const at = hue ?? 222;
    this.thumb.style.left = `calc(${THUMB_R}px + (100% - ${2 * THUMB_R}px) * ${at / 360})`;
    this.thumb.style.background = `hsl(${at} 65% 55%)`;
    this.thumb.style.opacity = hue === null ? "0.35" : "";
    const original = ORIGINAL.get(r.id);
    this.backLink.toggleClass("vll-hidden", original === undefined || r.draft === true || this.edit.colour === original);
    this.undoBtn.disabled = !this.changed() || r.draft === true;
    this.saveBtn.disabled = !this.canSave();
  }

  /** Another status picked: with unsaved changes, ask first. */
  private choose(to: Row): void {
    if (this.busy || to === this.rows[this.cur]) return;
    const go = () => {
      const i = this.rows.indexOf(to);
      if (i === -1) return;
      this.cur = i;
      this.edit = this.fresh();
      this.draw();
    };
    if (this.changed()) this.ask(true, go);
    else go();
  }

  /** Name, icon and colour are kept here; a draft gets its id now, from the name it is saved with. */
  private save(after?: () => void): void {
    if (this.busy || !this.canSave()) return;
    const r = this.rows[this.cur];
    const name = this.edit.name.trim();
    const id = r.draft ? newStatusId(name, this.rows.map((x) => x.id).filter(Boolean), this.values) : r.id;
    this.rows[this.cur] = { id, name, icon: this.edit.icon, colour: this.edit.colour };
    this.admin.save(this.saved(), this.defaultId);
    this.edit = this.fresh();
    this.draw();
    after?.();
  }

  /** A draft leaves the list; a saved status goes back to what it was. */
  private discard(): void {
    if (this.rows[this.cur].draft) {
      this.rows.splice(this.cur, 1);
      this.cur = Math.max(0, Math.min(this.cur, this.rows.length - 1));
    }
    this.edit = this.fresh();
  }

  private makeDefault(r: Row): void {
    if (this.busy || r.draft) return;
    this.defaultId = r.id;
    this.admin.save(this.saved(), this.defaultId);
    this.draw();
  }

  /** A new order is kept at once; unsaved edits of the picked status stay as they are. */
  private reorder(order: Row[]): void {
    if (this.busy) return;
    const picked = this.rows[this.cur];
    const edit = this.edit;
    this.rows = order;
    this.cur = Math.max(0, this.rows.indexOf(picked));
    this.admin.save(this.saved(), this.defaultId);
    this.edit = edit;
    this.draw();
  }

  /** `New status` (bookmark, purple), picked, its name selected; at most MAX_STATUSES. */
  private addStatus(): void {
    if (this.busy || this.rows.length >= MAX_STATUSES) return;
    if (this.changed()) return this.ask(true, () => this.addStatus());
    let n = 1;
    const label = () => (n === 1 ? "New status" : `New status ${n}`);
    while (this.rows.some((r) => r.name === label())) n++;
    const purple = this.admin.palette.find((p) => p.name === "Purple")?.hue ?? 290;
    this.rows.push({ id: "", name: label(), icon: "bookmark", colour: purple, draft: true });
    this.cur = this.rows.length - 1;
    this.edit = this.fresh();
    this.draw();
    const input = this.rightEl.querySelector<HTMLInputElement>(".vll-mt-name-input");
    window.setTimeout(() => {
      input?.focus();
      input?.select();
    }, 0);
  }

  /**
   * Delete status (never the default; its button is greyed). A draft just goes. A status in use asks
   * where its links go; one no link has asks once. Then every note is rewritten (StatusAdmin.remove),
   * and a note that could not be is named in a Notice while the status stays.
   */
  private askDelete(): void {
    if (this.busy) return;
    const r = this.rows[this.cur];
    if (r.draft) {
      this.discard();
      this.draw();
      return;
    }
    if (r.id === this.defaultId) return;
    const others = this.saved().filter((s) => s.id !== r.id);
    new DeleteStatusModal(this.app, r, this.use[r.id] ?? { links: 0, notes: 0, where: [] }, others, (to) => void this.remove(r, to)).open();
  }

  private async remove(r: Row, to: StatusDef | null): Promise<void> {
    // The vault-wide rewrite takes a while: nothing in the dialog may change meanwhile (an edit would
    // land on whichever status sits at `cur` once the list reloads — final review I1).
    this.busy = true;
    this.contentEl.addClass("vll-ms-busy");
    this.contentEl.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input").forEach((el) => (el.disabled = true));
    const keepEdit = this.rows[this.cur]?.id === r.id ? this.edit : null; // a refused delete keeps the unsaved edits of that status
    const short = (path: string) => (path.split("/").pop() ?? path).replace(/\.md$/i, "");
    try {
      const res = await this.admin.remove(r.id, to?.id ?? null);
      if (res.blocked.length && !res.moved) {
        // all or nothing (Willy 2026-12-13): a note it can't rewrite means none is changed
        new Notice(
          `Link Library: "${r.name}" was not deleted: ${res.blocked.map(short).join(", ")} could not be rewritten ` +
            `(a block in a callout or a list, or one that does not parse). No note was changed.`,
          12000
        );
      } else if (res.blocked.length) {
        // a note that went away or changed while the others were rewritten
        new Notice(
          `Link Library: "${r.name}" stays in the list: ${res.blocked.map(short).join(", ")} could not be rewritten ` +
            `(a block in a callout or a list, one that does not parse, or the note changed meanwhile). ` +
            `${plural(res.moved, "link")} moved in ${plural(res.notes, "note")}.`,
          12000
        );
      } else new Notice(to ? `Deleted "${r.name}". ${plural(res.moved, "link")} moved to "${to.name}".` : `Deleted "${r.name}".`);
    } catch (e) {
      new Notice(`Link Library: deleting "${r.name}" stopped: ${e instanceof Error ? e.message : String(e)}`, 12000);
    }
    // The list and the counts as they are now, read first and then put in place in one step.
    const rows = this.admin.list();
    const defaultId = this.admin.defaultId();
    const use = (await this.admin.use()).byId;
    this.rows = rows;
    this.defaultId = defaultId;
    this.use = use;
    const at = rows.findIndex((x) => x.id === r.id);
    this.cur = at !== -1 ? at : Math.max(0, Math.min(this.cur, rows.length - 1));
    this.edit = at !== -1 && keepEdit ? keepEdit : this.fresh();
    this.busy = false;
    this.contentEl.removeClass("vll-ms-busy");
    this.draw();
    if (this.closeWhenDone) {
      this.closeWhenDone = false;
      this.close();
    }
  }

  /** What differs from the saved status, for the unsaved-changes popup: "name and colour". */
  private whatChanged(): string {
    const r = this.rows[this.cur];
    const parts = [
      this.edit.name.trim() !== r.name ? "name" : "",
      this.edit.icon !== r.icon ? "icon" : "",
      this.edit.colour !== r.colour ? "colour" : ""
    ].filter(Boolean);
    return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : (parts[0] ?? "");
  }

  /** Unsaved changes: Manage tags' popup on top — Cancel, Discard and go on, or Save and go on. */
  private ask(switching: boolean, then: () => void): void {
    const r = this.rows[this.cur];
    new UnsavedTagModal(this.app, {
      tag: r.name,
      what: this.whatChanged(),
      sub: r.draft ? "It is not saved yet." : undefined,
      switching,
      canSave: !!this.edit.name.trim() && !this.clash(),
      onDiscard: () => {
        this.discard();
        if (this.rows.length) this.draw();
        then();
      },
      onSave: () => this.save(then)
    }).open();
  }

  /** Done, Esc, × and a click outside all come here: unsaved changes are never dropped silently. */
  close(): void {
    // A delete running: close once it is done (Done, Esc, × all come here).
    if (this.busy) {
      this.closeWhenDone = true;
      return;
    }
    // Esc (and ×) with More icons open closes the box first.
    if (this.moreOpen) return this.closeMore();
    if (this.rows.length && this.changed()) this.ask(false, () => this.close());
    else super.close();
  }

  onClose(): void {
    this.drags.forEach((d) => d());
    this.contentEl.empty();
    this.onDone?.();
  }
}

/**
 * Delete "<name>"? on top of Manage status (Willy's rules, spec "Delete"): a status in use lists the
 * other statuses as pills with none picked, the notes with their counts, and its red button stays
 * greyed until one is picked; one no link has asks once. Cancel has the focus, so Enter never deletes.
 */
class DeleteStatusModal extends Modal {
  private picked: StatusDef | null = null;

  constructor(
    app: App,
    private status: StatusDef,
    private use: StatusUse,
    private others: StatusDef[],
    private onDelete: (to: StatusDef | null) => void
  ) {
    super(app);
    this.modalEl.addClass("vll-modal", "vll-dialog", "vll-confirm-dialog", "vll-ms-delete-dialog");
  }

  onOpen(): void {
    const { status, use } = this;
    this.titleEl.empty();
    setIcon(this.titleEl.createSpan({ cls: "vll-dialog-icon is-warn" }), "alert-triangle");
    const heading = this.titleEl.createDiv({ cls: "vll-dialog-heading" });
    heading.createDiv({ text: `Delete "${status.name}"?` });
    heading.createDiv({
      cls: "vll-dialog-sub",
      text: use.links
        ? `${plural(use.links, "link")} in ${plural(use.notes, "note")} have this status. Choose where they go before you delete it.`
        : "No link has this status."
    });
    this.draw();
  }

  private draw(): void {
    const { use } = this;
    const c = this.contentEl;
    c.empty();
    if (use.links) {
      c.createDiv({ cls: "vll-ms-line", text: "Move them to:" });
      const move = c.createDiv({ cls: "vll-root vll-ms-move" });
      for (const s of this.others) {
        const opt = move.createEl("button", { cls: `vll-ms-opt${s === this.picked ? " is-on" : ""}` });
        const pill = opt.createSpan({ cls: "vll-status" });
        paintStatus(pill, s);
        fillStatusPill(pill, s.icon, s.name);
        opt.addEventListener("click", () => {
          this.picked = s;
          this.draw();
        });
      }
      const where = c.createDiv({ cls: "vll-ms-where" });
      for (const w of use.where) {
        const line = where.createDiv();
        setIcon(line.createSpan(), "file-text");
        line.appendText(`${(w.note.split("/").pop() ?? w.note).replace(/\.md$/i, "")} — ${plural(w.links, "link")}`);
      }
    }
    c.createDiv({ cls: "vll-ms-line", text: use.links ? "The notes are rewritten at once. This can't be undone." : "This can't be undone." });
    const buttons = c.createDiv({ cls: "modal-button-container" });
    const cancel = buttons.createEl("button", { text: "Cancel" });
    cancel.addEventListener("click", () => this.close());
    const go = buttons.createEl("button", { cls: "mod-warning" });
    go.setText(
      !use.links
        ? "Delete status"
        : this.picked
          ? `Delete and move ${plural(use.links, "link")} to "${this.picked.name}"`
          : `Delete and move ${plural(use.links, "link")}`
    );
    go.disabled = use.links > 0 && !this.picked;
    go.addEventListener("click", () => {
      if (go.disabled) return;
      this.close();
      this.onDelete(use.links ? this.picked : null);
    });
    window.setTimeout(() => cancel.focus(), 0); // Enter never deletes
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
