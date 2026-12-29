# Link Library

【English | [ภาษาไทย](./README.th.md)】

Turn a code block into a link library: boxes of web links with preview cards, tags, drag and drop, and reading status.

![A Link Library with boxes, a Mini-Group, tags, and a reading status on every link](images/hero.png)

Everything lives in the note. A `link-library` code block holds the links as JSON, the plugin draws it as a box you can work with, and every change you make in the box is written back into that same block. There is no database and no hidden copy of your links.

Desktop only.

## Installation

From Obsidian: **Settings → Community plugins → Browse**, search for "Link Library", then install and enable it.

By hand: download `main.js`, `manifest.json` and `styles.css` from the latest release into `<your vault>/.obsidian/plugins/link-library/`, then enable the plugin in **Settings → Community plugins**.

## Getting started

1. Open the command palette and run **Insert link box (Single Box)** (one box) or **Insert library box** (a frame that holds several boxes).
2. Use **Add Link** on the box header to add one link or many at once, or point at a box or Mini-Group and press Cmd/Ctrl+V to paste links there. If a link is already saved anywhere in your vault, you are told where, and it is added again only if you choose to.
3. Open a link's row to see its preview card. Hover a row for a quick preview.

Tip: to save many browser tabs at once, copy their URLs with a browser extension and paste them on a box. An extension that copies Markdown links (`[Title](URL)`) brings the tab titles along.

![Two links pasted into a box appear with their site icons](images/paste-links.gif)

## What you can do

**Boxes and libraries**

- A box shows each link with its site icon, its name and its domain.
- A Link Library holds several boxes in one frame. Its header shows the total number of links (hover it for "N links in M boxes"), with **Expand all boxes**, **Collapse all boxes** and a gear that opens this plugin's settings. Add a box with the **CREATE LINK BOX +** bar at the bottom.
- Click a box header to fold or unfold it. Click the box title, a Mini-Group name or a link name to rename it in place.
- Or turn on **Auto collapse**: the box (and the Mini-Group in it) that the pointer rests on opens smoothly, and the rest stay folded, so you can browse a library by pointing.

**Searching a library**

- Click the magnifier on a Link Library's header and type: only the matching links stay, with the matches marked and the number of results in the field. Folded boxes and Mini-Groups that hold a result open by themselves.
- It searches link names, addresses, notes and tags, the titles of pages you have previewed, and the names of boxes and Mini-Groups (a name that matches shows its links). With several words, a link has to match them all: `design figma` finds the Figma links of a "Design" box. When a row doesn't show what matched, a line under it does.
- You can edit, copy, delete or change the status of a link you found. Dragging, removing a box and deleting a Mini-Group wait until the search is cleared, and a copy icon takes only the links shown.
- Esc or × clears the search, and every box folds back as it was. Nothing about a search is saved in your notes.

**Mini-Groups and tags**

- Group the links of a box into Mini-Groups with the **CREATE MINI-GROUP +** bar.
- Boxes and Mini-Groups can carry up to 3 tags each: type a tag and press Enter (or a comma), or click a suggested one. A tag keeps one colour across your whole vault. When a header is too narrow for all of them, they fold into the first tag and "+N" (hover it to see the others).
- A link can carry one tag: click the tag icon at the end of its row (or the tag after its name), then pick a tag or type a new one. **Remove tag** takes it off. Link tags use the same tags and colours as boxes and Mini-Groups.
- **Manage tags** renames a tag (or merges it into another), sets its colour from 10 suggested colours or a rainbow bar, sets its tone (Soft, Normal or Strong), shows the colour's hex code with a Copy button, and lists every box, Mini-Group and link that carries it.

**Drag and drop**

- Drag a link by its row to reorder it, move it into or out of a Mini-Group, or move it to another box of the same library.
- Drag a Mini-Group by its header.
- In a Link Library, drag a box by its header while every box of that library is folded.
- A box sorted by Learning status (below) doesn't drag its links and takes no links dragged in from another box. The box itself still moves.
- Esc cancels a drag.

![A link dragged from one box into a Mini-Group of another box; the counts on both headers update](images/drag-and-drop.gif)

**Picking several links**

- Cmd/Ctrl+click the empty part of a row to pick it. Drag one picked link to move them all, or use the trash icon on a picked row to delete them all.
- Esc, or a click anywhere else, clears the pick.

**Copy**

- Each row, each Mini-Group and each box has a copy icon. The box's copy icon takes the links that are not in a Mini-Group.

**Learning status (off by default)**

Turn on **Learning status** in the settings to give every link a status: In progress, Extracted, Done or Archived, or statuses of your own. Box and Mini-Group headers show how many links have each status. Turning the setting off only hides statuses; the ones saved in your notes stay and come back when you turn it on again.

- Click a link's status to move it to the next one, or pick one in **Edit link** (the pencil icon on a row).
- The **Sort by Learning status** switch on a box header (a layers icon with ON / OFF; hover it for its name) shows that box's links in one section per status instead of its Mini-Groups. A link moves to its section as soon as its status changes, and the Mini-Groups come back as they were when you turn it off. Links can't be dragged while it is on.
- **Manage status** (Settings → Learning status) adds, renames, recolours and reorders the statuses (up to 8), picks their icons, sets the status new links get, and deletes a status after moving its links to another one.

![A link's status clicked from In progress to Extracted to Done, then a row opened to show its preview card](images/status-and-preview.gif)

**Deleting**

Every delete (a link, several links, a Mini-Group, a box) asks for confirmation first.

## Commands

- **Insert link box (Single Box)**: asks for a name (optional), then adds an empty box at the cursor.
- **Insert library box**: asks for a name (optional), then adds a Link Library with one box at the cursor.

Links are added with **Add Link** on a box header (or a paste), tags are managed from Settings → **Manage tags**, and statuses from Settings → **Manage status**.

## Settings

Each setting shows a live preview of the part of a box it changes, ringed in red and drawn in your current theme. The previews use made-up links: they never connect to the internet and never change a note.

![The plugin's settings tab, with a live preview under the Theme and Learning status settings](images/settings.png)

| Setting | What it does |
|---|---|
| Theme | The look of every block: Classic, Sci-Fi, Minimal, Aurora, Cozy or High Contrast. Each theme has its own colours for Light and Dark mode and does not take colours from your Obsidian theme, so it looks the same in every vault. Learning status colours are the same in every theme. A block's own `skin` key overrides the setting. |
| Learning status | Shows the status of each link, the counts on headers and the **Sort by Learning status** switch. Off by default. **Manage status** edits the list of statuses. |
| Live web previews | Adds a **LIVE PREVIEW** button under preview cards that loads the real page. Off by default. See [Network use](#network-use). |
| Collapse boxes by default | Boxes inside a Link Library open folded. On by default. Has no effect while Auto collapse is on. |
| Auto collapse | A box or Mini-Group opens while the pointer rests on it and folds when the pointer leaves; one box and one Mini-Group at a time, and the page never jumps under the pointer. Expand all and Collapse all are off while it is on. Off by default. |
| Tags | Opens **Manage tags**. |

## Network use

The plugin connects to the websites of the links you add, and to nothing else. It uses no third-party service, sends nothing to the author, collects no analytics and needs no account.

- **Site icons.** When a link's row comes into view, and when a paste lists a link in the window about links already saved, the plugin loads `/favicon.ico` from that link's own site, or the icon the page declares once that is known.
- **Preview cards.** When you open a link's row, or hover it, the plugin downloads that page with Obsidian's `requestUrl` and reads its title, description, image and icon. The preview image is then loaded from the address the page gives. Results are kept in the plugin's `data.json` for 7 days (at most 500 pages). **Refresh preview** downloads the page again.
- **Live web previews** (off by default). The **LIVE PREVIEW** button loads the whole page inside an Electron `<webview>`, the way a browser would, scripts included. The preview runs sandboxed, without Node.js, in its own in-memory session, kept apart from Obsidian's and never saved to disk. At most 2 live previews can be open at once.

**Limit of live previews.** Electron does not let a plugin block a page from starting to navigate. The plugin closes a live preview as soon as the page heads for an address that is not `http`, `https` or `about:blank`, but it cannot stop the navigation before it starts. Use live previews only for sites you trust.

Only `http` and `https` links are accepted. A block that contains any other kind of link is not drawn.

## Files and clipboard

- **Notes.** The plugin writes to a note when you change a block in it, insert a new block or remove one. To suggest tags, to count them and show where they are used in **Manage tags**, and to tell you when a link you add is already saved, it reads every note in your vault and looks only at its `link-library` blocks. Renaming a tag in **Manage tags** rewrites that tag in every block that uses it, link tags included. Deleting a status in **Manage status** moves its links to the status you pick, in every note.
- **Clipboard.** The plugin reads the clipboard only when you press Cmd/Ctrl+V with the pointer over a Link Library box or Mini-Group, and not while you are typing in a text field or in another note. It writes to the clipboard only when you click a copy icon.

## Limits

- **Desktop only.** The plugin is not available on mobile.
- **Callouts and lists.** A block inside a callout or a list is drawn but cannot be changed from its box, because Obsidian gives no reliable position for it. Move the block to the top level of the note to edit it.
- **Live Preview.** The cursor steps over a rendered block instead of opening its JSON. To edit the JSON by hand, switch the note to Source mode.

## The code block

You never have to touch the JSON, but here is what it looks like.

A single box:

````markdown
```link-library
{
  "title": "Reading list",
  "tags": ["tools"],
  "subgroups": ["Docs"],
  "links": [
    { "url": "https://obsidian.md", "label": "Obsidian" },
    { "url": "https://help.obsidian.md", "label": "Obsidian Help", "subgroup": "Docs", "status": "done" }
  ]
}
```
````

A Link Library:

````markdown
```link-library
{
  "kind": "library",
  "title": "Research",
  "boxes": [
    { "title": "Tools", "links": [{ "url": "https://obsidian.md" }] },
    { "title": "To read", "links": [] }
  ]
}
```
````

| Key | Where | Meaning |
|---|---|---|
| `kind` | block | `"library"` for a Link Library. Leave it out for a single box. |
| `title` | block, box | The name shown in the header. |
| `boxes` | library | The boxes, in order. |
| `skin` | block, box | `"default"` (Classic), `"scifi"`, `"minimal"`, `"aurora"`, `"cozy"` or `"contrast"` (High Contrast). Overrides the Theme setting. |
| `links` | box | The links, in order. |
| `subgroups` | box | Mini-Group names, in order. |
| `tags` | box | Up to 3 tags for the box. |
| `subgroupTags` | box | Tags for each Mini-Group, keyed by its name. |
| `groupBy` | box | `"status"` when the box is sorted by Learning status. |
| `url` | link | Required. Must start with `http://` or `https://`. |
| `label` | link | The name shown for the link. Without it the plugin shows the URL. |
| `note` | link | A note shown when the row is open. |
| `subgroup` | link | The Mini-Group the link belongs to. |
| `tag` | link | The link's tag. |
| `status` | link | `"extracted"`, `"done"`, `"archived"` or a status you made in **Manage status**. Leave it out for In progress. |

Keys the plugin does not know are kept as they are when it writes the block. A block with more than 20 links is saved as one line of JSON, because Live Preview draws a tall code block only once you scroll to it.

## Support

If Link Library saves you time, you can buy me a coffee. Thank you!

<a href="https://buymeacoffee.com/willy_kmdr"><img src="images/buy-me-a-coffee.png" alt="Buy me a coffee" width="200"></a>

## License

[MIT](LICENSE)

### Third-party code

The released `main.js` includes [zod](https://github.com/colinhacks/zod) (MIT License, Copyright (c) 2025 Colin McDonnell), which checks the JSON inside each block.
