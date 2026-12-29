// Scratch preview harness (not part of the repo): exposes the plugin's real renderer and
// parser to the preview page. The repo path is injected by build.mjs.
import { renderLibrary, renderLibraryFrame, makeIconBtn, makeCreateBar, renderParseError } from "REPO/src/render";
import { parseFence, boxesOf } from "REPO/src/schema";
import { getGroupTags, librarySummary, moveLinks } from "REPO/src/linkOps";
import { createLiveWebview } from "REPO/src/webview";
import * as autoCollapse from "REPO/src/autoCollapse";
import { rememberBlock } from "REPO/src/renderKeep";
import { keepScroll } from "REPO/src/scrollKeep";
import { renderSettingPreview } from "REPO/src/settingsPreview";
import { wirePasteAtPointer } from "REPO/src/pasteAtPointer";
import { attachDrag, firstBelow, itemsIn } from "REPO/src/drag";
import { wireSearch } from "REPO/src/search";

window.vll = { wireSearch, attachDrag, firstBelow, itemsIn, ...autoCollapse, rememberBlock, keepScroll, renderSettingPreview, renderLibrary, renderLibraryFrame, makeIconBtn, makeCreateBar, renderParseError, parseFence, boxesOf, getGroupTags, librarySummary, moveLinks, createLiveWebview, wirePasteAtPointer };
