# Changelog

## 1.2.0

A Link Library can be searched, and boxes fold and unfold smoothly. Notes need
no change.

**Search a library**

- A magnifier on a Link Library's header opens a search field. Only the matching
  links stay, with the matches marked and the number of results in the field;
  folded boxes and Mini-Groups that hold a result open by themselves.
- It searches link names, addresses, notes and tags, the titles of pages you have
  previewed, and box and Mini-Group names. With several words, a link has to
  match them all.
- Links you found can be edited, copied, deleted or given another status.
  Dragging, removing a box and deleting a Mini-Group wait until the search is
  cleared, and Auto collapse pauses.
- Clearing the search folds everything back as it was. Nothing about a search is
  saved in your notes.

**Folding**

- Boxes, Mini-Groups and status sections open and fold with a short animation,
  also with Expand all and Collapse all. With reduced motion they fold at once.

**Listing**

- The author name is now Jakkapob Sirirungsakulwong (it was WWinnz), in the
  plugin list and in the license.

## 1.1.1

A small maintenance release: three code patterns the plugin directory's scan
warns about are replaced. Nothing changes in how the plugin looks or behaves.

- The header's tag folding and the row glide read `ResizeObserver` from the
  window the block is shown in without naming `globalThis`.
- The tag field's comma check reads `isComposing` without a type assertion; a
  comma still adds a tag only when no IME composition is in progress.

## 1.1.0

Links get a tag and are shown by Learning status, paste works where the pointer
is, Edit Tags and Manage tags are rebuilt, and every dialog shares one look.
Notes need no change: a fence from 1.0.x opens as it was.

**Paste where the pointer is**

- Cmd/Ctrl+V adds links to the box or Mini-Group under the pointer, and the
  **Paste Link** pill is gone. The note you are typing in keeps its own paste.
- A popup lists every pasted link with its site icon. New ones come ticked; one
  saved in another box says where and can be added here too; one already here
  cannot be ticked. Only **Add** adds: ×, Esc, a click outside and **Cancel** do
  nothing. The Add Link dialog warns about a link saved elsewhere in the vault.
- An empty box or Mini-Group shows a dashed card that says how a link gets there.

**Link tags and Learning status**

- A link can carry one tag (a tag icon on its row, a chip after the name). The
  tag joins the vault's tag list: renaming a tag renames it on links too, and
  **Manage tags** counts it.
- **Sort by Learning status**: a switch on a box header shows its links in one
  section per status. Moving a link's status moves it to its section; rows glide
  to the new place (not with reduced motion).
- Header counts are icon pills: the total, then one pill per status in use. Tags
  that would drop below the title fold into the first one plus "+N".
- **Manage status** (Settings): rename, recolour, reorder by drag, add, pick the
  default, choose an icon from 36 or from every Obsidian icon, delete. A deleted
  status moves its links to a status you choose, in every note, or changes
  nothing at all if one note cannot be rewritten.
- **Edit Link** has a button per status, in the list's colours.

**Tags**

- **Edit Tags** takes tags as pills in one field (Enter or a comma adds,
  Backspace removes, three at most).
- **Manage tags** lists every tag with a real-size preview, name, colour (ten
  dots, a rainbow bar or a hex code), a tone (Soft, Normal, Strong) and where it
  is used.

**Dialogs and picking**

- Every dialog (Add Link, Edit Link, confirmations, Insert) shares one look, a
  bigger ×, and a hover on every button.
- Shift+click picks a run of links like a file list; Backspace or Delete asks to
  delete the picked links.

**Scroll**

- A save keeps Live Preview on the same content and puts the note back if a
  save leaves it scrolled to the very bottom by itself. A drag right after a
  drop no longer shakes the box.

**Commands and listing**

- The commands **Add link to box** and **Manage tags** are removed (use **Add
  Link** on a box header and **Manage tags** in Settings). **Insert link box**
  is now **Insert link box (Single Box)** and **Insert library** is **Insert
  library box**; their ids are unchanged.
- No `:has` selectors, no `createElement` calls, and `!important` stays only on
  the drag cursor.
- The README comes in English and Thai, and the manifest carries a funding link.

## 1.0.1

Fixes from the Obsidian Community directory's automated review of 1.0.0.

- The block keeps its height across a redraw with Obsidian's `setCssStyles`
  instead of setting the style directly.
- The command **Insert library** has the id `insert-library` (it was
  `insert-link-library`, which repeats the plugin id). A hotkey bound to the old
  id needs to be set again.
- The README says which notes the plugin reads and writes, and when it uses the
  clipboard.

## 1.0.0

The first public release: a cleaner box with icon actions, drag and drop rebuilt
from scratch, a four-step learning status that can be turned off, and a block
format that later versions can extend without breaking this one.

The plugin is now called **Link Library** (id `link-library`; it was Vault Link
Library, `vault-link-library`). Notes need no change: blocks are still
` ```link-library ` fences. The command **Insert link library** is now
**Insert library**, since the palette already shows the plugin's name.

**Headers and rows**

- Box and Mini-Group headers show the link count, the tags and one coloured dot
  per status in use. Header actions are icons (copy, edit tags, remove), and
  every row ends with copy, edit and delete.
- **Add Link** opens a dialog that takes one link or many; **Paste Link** takes
  Cmd/Ctrl+V or a dropped URL.
- A click on a box header folds or unfolds the box, like a Mini-Group header.
- The box's copy icon copies the links that are not in a Mini-Group.
- A Link Library's header is a band with the total number of links after its
  title (hover it for "N links in M boxes") and Expand all / Collapse all
  icons, and a **CREATE LINK BOX +** bar takes the new box's name in place.
- A standalone box can be removed from its note.
- Tags are pills.

**Drag and drop, rebuilt**

- A lifted card follows the pointer while a gap glides to where it will land;
  the page scrolls at the edges and Esc cancels. Nothing is written until the
  card lands.
- A link drags from anywhere on its row. A Mini-Group drags by its header, and
  holding a card over a closed one opens it.
- Several picked links drag together and land in the order the box shows them.
- In a Link Library, a box drags by its header while every box of that library
  is folded.

**Picking links**

- Edit mode is gone. Cmd/Ctrl+click the empty part of a row to pick it; the
  trash on a picked row deletes every picked link after one confirmation. Esc,
  the "selected" pill or a click elsewhere clears the pick.
- Every delete asks for confirmation, a single link included.

**Learning status**

- Four steps per link: In progress → Extracted → Done → Archived, shown as a
  labelled pill with an icon.
- A **Learning status** setting shows or hides it, off by default. Hiding never
  changes a saved status: turn it on once after updating to see yours again.

**Auto collapse**

- A new setting, off by default: the box or Mini-Group the pointer rests on
  opens, smoothly, and folds when the pointer leaves; one box and one Mini-Group
  at a time. What is under the pointer never jumps while something above it
  folds, scrolling with a still pointer changes nothing, and a box stays open
  while you rename something in it, while a dialog is open or after a change you
  made in it. Focus moving into a box opens it too.
- Expand all and Collapse all stay but are off while it is on; boxes can still
  be dragged to a new place.

**Themes**

- Six themes: Classic (the look so far), Sci-Fi, Minimal, Aurora, Cozy and High
  Contrast. Each has its own colours for Light and Dark mode and no longer takes
  colours from the Obsidian theme, so a theme looks the same in every vault and
  stays readable: every piece of text is held to a 4.5:1 contrast.
- Learning status colours are the same in every theme; in Light mode the words
  on the status pills are a deeper shade of their colour so they read better.
- Tags use solid colours that read on any surface, in a box and in the tag
  dialogs alike.
- The link preview that shows on hover takes the theme of its box.

**Settings**

- Every setting shows a live preview of the part of a box it changes, ringed in
  red, in the current theme; the Auto collapse preview can be tried before the
  setting is turned on. Previews use made-up links, never connect to the
  internet and never change a note.
- A gear on a Link Library's header opens this plugin's settings.

**Safer notes**

- Keys this version does not know are kept when it writes a block, a status it
  does not know shows as unknown instead of being guessed, and a block whose
  `kind` it does not know is refused rather than rewritten.
- A block inside a callout or a list says that it has to move out to be edited.
- In Live Preview the cursor steps over a block instead of opening its JSON.
- A live preview closes itself when the page heads for an address that is not a
  web page (the old guard relied on a call that Electron ignores).
- A preview card shows a page's image and icon only from an `http` or `https`
  address, so a page cannot point them at a file on your computer.
- zod 4.6.7 replaces zod 3, which had a high-severity advisory.

**Removed**

- Edit mode, bulk edit and per-link tags. A `tags` key already on a link stays
  in the note but is no longer shown.
- The Soft Fintech, Terminal, Glass and Sci-Fi (Calm) skins. A block that names
  one follows the Theme setting and keeps its key. A block that names the old
  "minimal" skin gets the new Minimal theme.
- Mobile: the plugin is now desktop only.

## 0.7.0

Track what you've learned from each link, paste and rename without leaving the
block, and writes that no longer make the editor jump.

**Learning status per link**

- Every link shows a status icon just before **Copy link**: **In progress**
  (orange, the default) or **Done** (green check). Click it to flip. Works in
  both view and edit mode, and never opens the link or expands the row.
- Stored as `"status": "done"` on the link in the fence JSON; no key means In
  progress, so existing notes need no migration. The status travels with the
  link through rename, drag, cross-box move and bulk edit.
- Each box header shows a **`x/N done`** counter next to the link count.
- The icons ship inside `main.js` (64px PNGs inlined by esbuild), so nothing
  extra needs installing.

**No more jump after a write in Live Preview**

- Rewriting a fence made the editor scroll near the bottom of the note for one
  frame before snapping back, which looked like the box bouncing. The scroll
  position is now held from a `scroll` listener before the frame is painted, and
  the block keeps its height while it re-renders. Applies to every write (status,
  rename, drag, paste).

**Editing in place**

- Click a link's label to rename it inline (view mode); Ctrl/Cmd+click still
  opens the link.
- A **Paste link** pill on every box and Mini-Group header accepts Cmd/Ctrl+V or
  a dropped URL directly, next to **Insert multi-link**.
- Boxes and Mini-Groups can carry their own tags; Mini-Groups render as cards.
- Rows behave as an accordion (opening one closes the others), and the scroll
  position is kept after every write.
- In view mode a drag grip replaces the chevron on hover, so links can be moved
  without entering edit mode, and hovering a link shows a preview card.

## 0.6.0

Drag links **across boxes** in a Link Library, a much faster render for large
libraries (especially in Live Preview), and count pills that follow the theme.

**Cross-box drag-and-drop**

- In edit mode, a link can now be dragged from one box into **another box** in
  the same Link Library — into that box's Group Layer or any of its Mini-Groups.
  Dropping on a box's header appends to its Group Layer, which also works while
  the target box is collapsed. Within-box drag (Group Layer ↔ Mini-Group) is
  unchanged. The move rewrites the whole library in one atomic write.

**Faster rendering for large libraries**

- A large library used to render only after scrolling — most visibly in Live
  Preview, where the editor didn't build the block's widget until it was scrolled
  into view. A library with more than 20 links is now stored as compact
  single-line JSON so the editor renders it immediately (small libraries stay
  pretty-printed and readable). Existing notes re-compact on their next edit.
- Boxes in a Link Library open **collapsed by default** (headers only) and build
  their rows lazily on expand — a setting (**Collapse boxes by default**) turns
  this off. Favicons load only as their row nears the viewport, and off-screen
  rows are skipped in Reading view, so opening a big library no longer stutters.

**Count pills follow the theme**

- The link-count pills on a box and its Mini-Groups now use the theme accent
  colour (and the Soft Fintech skin's coral), instead of a flat grey.

## 0.5.0

A second component type — **Link Library** — plus a command-palette workflow, a
redesigned tag manager, and a terminology change (sub-group → Mini-Group).

**Link Library (new component)**

- A `link-library` fence marked `"kind": "library"` now wraps several Link Boxes
  in one outer frame with master **Add**, **Expand All**, and **Collapse All**.
  Master expand/collapse acts at the box level; each box's own buttons still
  control its Mini-Groups. A fence without `kind` stays a single Link Box
  (fully backward compatible; a stray `boxes` array is treated as a library so a
  hand-edit typo can't drop the boxes).
- Add / remove boxes in place; rename the library title inline. The outer frame
  adopts the active skin's surface, so it matches the boxes and follows the theme.

**Command palette**

- **Insert link box**, **Insert link library** (both prompt for a name), and
  **Add link** — which scans the note for every box (standalone and inside a
  library) and asks which one, then reuses the add-link form.

**Tag manager redesign**

- Rename or recolour tags from one place (add-link form gear, the settings tab,
  or the "Manage tags" command). Colour uses suggested swatches + a hue ring with
  a live preview; changes apply on **Save** (Undo reverts, closing cancels).
  Renaming onto an existing tag asks to confirm the merge first.

**Smaller improvements**

- "sub-group" is now **"Mini-Group"** in the UI (stored key unchanged).
- Duplicate-URL guard on add and bulk-add; per-link **refresh preview** with a
  7-day cache TTL + size cap; live web previews are now **opt-in** (settings).
- **Ctrl/Cmd-click** a row opens the link immediately.
- Inline validation in the add-link form; Enter submits.

## 0.4.0

Per-group actions, copy/share buttons, a full drag-and-drop rewrite, and
whole-block minimize.

**Per-group actions**

- Add / Paste buttons on the block title row and on **every sub-group
  header** — Add opens the modal with that sub-group preselected, Paste
  bulk-adds straight into it. The old block-level Add/Paste buttons are gone
  (both modes).
- **Copy link** on every row (copies the URL) and **Copy group** on every
  sub-group header (copies the group's URLs one-per-line — paste-ready for
  sharing). Copy group hides in edit mode.
- **Delete selected (N)** joins Edit selected in the edit-mode header —
  bulk-deletes the checked rows behind a confirm dialog.

**Drag & drop rewrite**

- The **whole row drags** in edit mode (buttons stay clickable; a 4px
  threshold keeps stray clicks from writing) — no more grip-icon-only.
- **Cross-group moves**: drop a row into any sub-group or back into
  Ungrouped, with a dashed highlight on the target. Dropping on a sub-group's
  *header* appends to that group — which also works while it's collapsed.
- **Reorder sub-groups** by dragging the grip that replaces a group's chevron
  in edit mode.
- Plumbing hardened for Live Preview: window-level capture-phase pointer
  listeners (CM6 could steal element-level capture), native image-drag/text
  selection disabled on rows, and the post-drag click swallowed so a drop
  can't toggle a group header.

**Minimize & layout**

- Chevron on the block title collapses the whole library to its header bar;
  the state survives writes (same lifetime as edit mode).
- View ↔ edit mode no longer shifts the layout: fixed-width lead/trail slots
  per row, one right-edge column for Copy group / Copy link / row actions,
  and the empty-Ungrouped drop strip only appears while a drag is live.
- Sub-group titles use the normal text colour (the muted gray was hard to
  read).

## 0.3.0

Phase C — sub-groups, bulk edit, and a UI polish pass.

**Sub-groups**

- A group can hold named sub-groups (e.g. "Design" → "Design Reference",
  "Design Resource"), each collapsible with its own link list. Fully
  backward-compatible — a block with no sub-groups renders exactly as before.
- Create inline ("+ Create a group" — a full-width dashed drop zone), rename
  inline (click the sub-group title), assign via a dropdown in the link
  modal, drag-reorder within a sub-group.
- Delete asks for confirmation and **moves its links to Ungrouped** — never
  deletes them.
- Expand-all / Collapse-all cascades into sub-groups.

**Bulk edit**

- Edit mode now shows a select checkbox per row + "Select all" / "Edit
  selected (N)" in the header.
- One modal edits tags (leave / add-merge / replace / clear) and note (leave
  / replace / append / clear) across every selected link in a single write.
  Tag merges are clamped to the 3-tag max with a Notice if any were trimmed.

**UI polish**

- OG cards, the live-preview control, and states now stretch to the full
  block width (previously capped and left dead space on wide panes).
- Live-preview button redesigned: full-width, green, "LIVE PREVIEW" label.
- Bigger, better-spaced header buttons; link-count badges styled as pills.
- Bigger group / sub-group / row-title text, largest-to-smallest hierarchy
  preserved (group > sub-group ≈ row).
- Smoother edit-mode transition (fade-in for the checkbox / handle / row
  actions instead of a hard pop).
- Obsidian's native "Edit this block" (`</>`) flair is hidden on our blocks
  only.

## 0.2.0

Phase B — arranging, theming, live preview, and a faster tag/entry workflow.

**Edit & arrange**

- Edit-mode toggle per block: reveals a drag handle + inline edit / delete on
  each row. Editing is **exclusive** — entering edit mode on one block makes any
  other block leave it.
- Drag-reorder rows via Pointer Events (works in Reading + Live Preview, where
  native HTML5 drag does not).
- Inline ✎ edit + 🗑 delete (immediate, no confirm); square, consistent buttons.
- Expand-all / Collapse-all buttons.
- Click the block **title to rename it in place** — no source/edit mode.
- **Bulk add**: a "Paste" button takes many links at once, one per line
  (`URL | Label | tag1, tag2`).

**Previews & data**

- Real favicons (page `<link rel=icon>` / `origin/favicon.ico`, first-party
  only), with a coloured letter fallback.
- **Live webview** (desktop): "Open live" renders the page inline in an Electron
  `<webview>` — capped, hardened, and torn down on collapse / close / unload.
- Content-compare guard on write: aborts instead of clobbering when the note
  changed on disk.

**Theming**

- Settings tab with a **Theme** picker — 7 skins (Default, Sci-Fi, Sci-Fi Calm,
  Soft Fintech, Terminal, Minimal Mono, Glass), ported from the Vault Dashboard
  plugin. Global default + per-fence `"skin"` override, live-applied.

**Tags**

- Max 3 tags per link.
- Vault-wide tag → colour registry: a tag keeps the same colour in every block;
  new words get a fresh, non-colliding colour.
- Modal tag picker: chips match the list colours, show all used tags, toggle
  on/off, and stay in sync with manual edits to the field.

**Layout & security**

- Wider, centred cards (equal left/right) and a 16:9 live window; responsive via
  container queries (icon-only header + stacked card on narrow panes).
- URLs restricted to http/https (blocks `javascript:`/`file:`/`data:` at every
  sink); webview hardened (in-memory partition, no popups, nav guard).

## 0.1.0

Initial scaffold — Phase A.1 (card-first render):

- ` ```link-library ` code block renders saved web links as a collapsible list.
- Expand a row to lazily fetch OG metadata (title / description / image) via
  `requestUrl` and show a preview card. Works on every platform (no iframe).
- OG metadata cached in plugin data (debounced save) so re-expanding is instant.
- States: loading skeleton / blocked (XFO/anti-bot) / error / no-metadata —
  each falls back to an "open in browser" link.

Phase A.2 (edit UI):

- "Add" button + per-row edit pencil (reveals on hover) open a modal for
  url / label / tags / note. Edit modal also holds Delete (deliberate, no
  separate confirm).
- Writes back atomically into the fence JSON via `vault.process` +
  `getSectionInfo`, with a cheap fence-position conflict guard.
- URL auto-normalize: a bare host like `www.google.com` becomes
  `https://www.google.com` on submit.
- Tag suggestions: clickable "Popular" chips in the modal, ranked by how often
  each tag is used across every link-library block in the vault.

Live webview (desktop) is deferred to **Phase B**.
