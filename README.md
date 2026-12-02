# Link Library

Turn a code block into a link library: boxes of web links with preview cards, tags, drag and drop, and reading status.

![A Link Library with boxes, a Mini-Group, tags, and a reading status on every link](images/hero.png)

Everything lives in the note. A `link-library` code block holds the links as JSON, the plugin draws it as a box you can work with, and every change you make in the box is written back into that same block. There is no database and no hidden copy of your links.

Desktop only.

## Installation

From Obsidian: **Settings → Community plugins → Browse**, search for "Link Library", then install and enable it.

By hand: download `main.js`, `manifest.json` and `styles.css` from the latest release into `<your vault>/.obsidian/plugins/link-library/`, then enable the plugin in **Settings → Community plugins**.

## Getting started

1. Open the command palette and run **Insert link box** (one box) or **Insert library** (a frame that holds several boxes).
2. Use **Add Link** on the box header to add one link or many at once, or click **Paste Link** and press Cmd/Ctrl+V. You can also drop a URL on **Paste Link**.
3. Open a link's row to see its preview card. Hover a row for a quick preview.

![Click Paste Link, press Cmd+V, and two new links appear in the box with their site icons](images/paste-links.gif)

## What you can do

**Boxes and libraries**

- A box shows each link with its site icon, its name and its domain.
- A Link Library holds several boxes in one frame. Its header shows the total number of links (hover it for "N links in M boxes"), with **Expand all boxes**, **Collapse all boxes** and a gear that opens this plugin's settings. Add a box with the **CREATE LINK BOX +** bar at the bottom.
- Click a box header to fold or unfold it. Click the box title, a Mini-Group name or a link name to rename it in place.
- Or turn on **Auto collapse**: the box (and the Mini-Group in it) that the pointer rests on opens smoothly, and the rest stay folded, so you can browse a library by pointing.

**Mini-Groups and tags**

- Group the links of a box into Mini-Groups with the **CREATE MINI-GROUP +** bar.
- Boxes and Mini-Groups can carry up to 3 tags each. A tag keeps one colour across your whole vault. Rename or recolour tags with **Manage tags**.

**Drag and drop**

- Drag a link by its row to reorder it, move it into or out of a Mini-Group, or move it to another box of the same library.
- Drag a Mini-Group by its header.
- In a Link Library, drag a box by its header while every box of that library is folded.
- Esc cancels a drag.

![A link dragged from one box into a Mini-Group of another box; the counts on both headers update](images/drag-and-drop.gif)

**Picking several links**

- Cmd/Ctrl+click the empty part of a row to pick it. Drag one picked link to move them all, or use the trash icon on a picked row to delete them all.
- Esc, or a click anywhere else, clears the pick.

**Copy**

- Each row, each Mini-Group and each box has a copy icon. The box's copy icon takes the links that are not in a Mini-Group.

**Learning status (off by default)**

Turn on **Learning status** in the settings to give every link a status: In progress, Extracted, Done or Archived. Click a link's status to move it to the next one. Box and Mini-Group headers show how many links have each status. Turning the setting off only hides statuses; the ones saved in your notes stay and come back when you turn it on again.

![A link's status clicked from In progress to Extracted to Done, then a row opened to show its preview card](images/status-and-preview.gif)

**Deleting**

Every delete (a link, several links, a Mini-Group, a box) asks for confirmation first.

## Commands

- **Insert link box**: asks for a name (optional), then adds an empty box at the cursor.
- **Insert library**: asks for a name (optional), then adds a Link Library with one box at the cursor.
- **Add link**: adds a link to a box in the current note, asking which box when the note has more than one.
- **Manage tags**: renames or recolours tags.

## Settings

Each setting shows a live preview of the part of a box it changes, ringed in red and drawn in your current theme. The previews use made-up links: they never connect to the internet and never change a note.

![The plugin's settings tab, with a live preview under the Theme and Learning status settings](images/settings.png)

| Setting | What it does |
|---|---|
| Theme | The look of every block: Classic, Sci-Fi, Minimal, Aurora, Cozy or High Contrast. Each theme has its own colours for Light and Dark mode and does not take colours from your Obsidian theme, so it looks the same in every vault. Learning status colours are the same in every theme. A block's own `skin` key overrides the setting. |
| Learning status | Shows the status of each link and the counts on headers. Off by default. |
| Live web previews | Adds a **LIVE PREVIEW** button under preview cards that loads the real page. Off by default. See [Network use](#network-use). |
| Collapse boxes by default | Boxes inside a Link Library open folded. On by default. Has no effect while Auto collapse is on. |
| Auto collapse | A box or Mini-Group opens while the pointer rests on it and folds when the pointer leaves; one box and one Mini-Group at a time, and the page never jumps under the pointer. Expand all and Collapse all are off while it is on. Off by default. |
| Tags | Opens **Manage tags**. |

## Network use

The plugin connects to the websites of the links you add, and to nothing else. It uses no third-party service, sends nothing to the author, collects no analytics and needs no account.

- **Site icons.** When a link's row comes into view, the plugin loads `/favicon.ico` from that link's own site, or the icon the page declares once that is known.
- **Preview cards.** When you open a link's row, or hover it, the plugin downloads that page with Obsidian's `requestUrl` and reads its title, description, image and icon. The preview image is then loaded from the address the page gives. Results are kept in the plugin's `data.json` for 7 days (at most 500 pages). **Refresh preview** downloads the page again.
- **Live web previews** (off by default). The **LIVE PREVIEW** button loads the whole page inside an Electron `<webview>`, the way a browser would, scripts included. The preview runs sandboxed, without Node.js, in its own in-memory session, kept apart from Obsidian's and never saved to disk. At most 2 live previews can be open at once.

**Limit of live previews.** Electron does not let a plugin block a page from starting to navigate. The plugin closes a live preview as soon as the page heads for an address that is not `http`, `https` or `about:blank`, but it cannot stop the navigation before it starts. Use live previews only for sites you trust.

Only `http` and `https` links are accepted. A block that contains any other kind of link is not drawn.

## Files and clipboard

- **Notes.** The plugin writes to a note when you change a block in it, insert a new block or remove one. To suggest tags and to count them in **Manage tags**, it reads every note in your vault and looks only at its `link-library` blocks. Renaming a tag in **Manage tags** rewrites that tag in every block that uses it.
- **Clipboard.** The plugin reads the clipboard only when you press Cmd/Ctrl+V on **Paste Link** after clicking it, and writes to the clipboard only when you click a copy icon.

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
| `url` | link | Required. Must start with `http://` or `https://`. |
| `label` | link | The name shown for the link. Without it the plugin shows the URL. |
| `note` | link | A note shown when the row is open. |
| `subgroup` | link | The Mini-Group the link belongs to. |
| `status` | link | `"extracted"`, `"done"` or `"archived"`. Leave it out for In progress. |

Keys the plugin does not know are kept as they are when it writes the block. A block with more than 20 links is saved as one line of JSON, because Live Preview draws a tall code block only once you scroll to it.

## Support

If Link Library saves you time, you can buy me a coffee. Thank you!

<a href="https://buymeacoffee.com/willy_kmdr"><img src="images/buy-me-a-coffee.png" alt="Buy me a coffee" width="200"></a>

## License

[MIT](LICENSE)

### Third-party code

The released `main.js` includes [zod](https://github.com/colinhacks/zod) (MIT License, Copyright (c) 2025 Colin McDonnell), which checks the JSON inside each block.
