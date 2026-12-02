/**
 * Live page preview via Electron's <webview> tag. DESKTOP ONLY — callers must
 * gate on Platform.isDesktopApp; this module never assumes it is safe to run.
 * Isolated in one file because <webview> is an Electron extra (not a stable
 * Obsidian API) and is deprecation-prone — keeping it here makes it easy to drop.
 */

export interface LiveWebview {
  /** Chrome-wrapped element to mount into the row. */
  el: HTMLElement;
  /** Idempotent teardown — stops the page and releases the Electron guest process. */
  destroy: () => void;
}

// <webview> is an Electron tag, so the DOM typings don't list it. Declaring it here
// lets createEl("webview") return a typed element instead of needing a cast.
declare global {
  interface HTMLElementTagNameMap {
    webview: HTMLElement & { stop?: () => void };
  }
}

/** Build a chrome-wrapped live <webview> for `url`. Caller mounts `el` and later calls `destroy()`. */
export function createLiveWebview(url: string): LiveWebview {
  const wrap = createDiv({ cls: "vll-webview" });

  const bar = wrap.createDiv({ cls: "vll-webview-bar" });
  bar.createSpan({ cls: "vll-webview-dot" });
  bar.createSpan({ cls: "vll-webview-url", text: url });
  const status = bar.createSpan({ cls: "vll-webview-live", text: "● live" });

  const stage = wrap.createDiv({ cls: "vll-webview-stage" });
  const loading = stage.createDiv({ cls: "vll-webview-loading", text: "Loading…" });

  const wv = createEl("webview"); // Electron tag, typed by the declaration above
  // In-memory partition (no "persist:" prefix) → cookies/storage are dropped on teardown.
  // No `allowpopups` attribute (its mere presence enables popups). Make the safe
  // Electron defaults explicit so a future default flip can't silently weaken us.
  wv.setAttribute("partition", "vll-live");
  wv.setAttribute("webpreferences", "nodeIntegration=false,contextIsolation=true,sandbox=true");
  wv.addClass("vll-webview-frame");

  const onReady = () => loading.remove();
  const onFail = () => {
    loading.setText("Couldn't load this page.");
    status.setText("● failed");
    status.addClass("is-failed");
  };

  // Stop the guest and take it out of the DOM (which is what makes Electron kill its process).
  // Shared by destroy() and by the navigation guard below; listeners go first so the stop
  // itself is not reported as a failed load.
  let guestGone = false;
  const killGuest = () => {
    if (guestGone) return;
    guestGone = true;
    wv.removeEventListener("dom-ready", onReady);
    wv.removeEventListener("did-fail-load", onFail);
    for (const name of NAVIGATION_EVENTS) wv.removeEventListener(name, onNavigate);
    try {
      wv.stop?.();
      wv.setAttribute("src", "about:blank"); // halt media/network before detaching
    } catch {
      /* element may already be torn down */
    }
    wv.remove();
  };

  // The guest must stay on the web. Electron gives the page that embeds a <webview> no way to
  // cancel a guest navigation — preventDefault() on these events "does NOT have any effect"
  // (Electron's webview docs) — so this is a kill switch, not a veto: as soon as the guest's
  // main frame heads for anything that is not a web page (file:, obsidian:, any other
  // protocol), the load is stopped and the guest is torn down.
  // ponytail: it acts on the event, so it cannot undo what a navigation already started. A real
  // veto needs a will-navigate handler in the app's main process, which a plugin can't install.
  const onNavigate = (e: Event & { url?: string; isMainFrame?: boolean }) => {
    if (e.isMainFrame === false) return; // frames inside a page legitimately load about:, data:, blob:
    if (isAllowedAddress(e.url)) return;
    killGuest();
    loading.remove();
    stage.createDiv({ cls: "vll-webview-loading", text: "Preview closed: the page tried to leave the web." });
    status.setText("● blocked");
    status.addClass("is-failed");
  };
  wv.addEventListener("dom-ready", onReady);
  wv.addEventListener("did-fail-load", onFail);
  for (const name of NAVIGATION_EVENTS) wv.addEventListener(name, onNavigate);

  wv.setAttribute("src", url);
  stage.appendChild(wv);

  let destroyed = false;
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    killGuest();
    wrap.remove();
  };

  return { el: wrap, destroy };
}

/** Every event through which the guest's address can change: asked for, started, redirected, done. */
const NAVIGATION_EVENTS = ["will-navigate", "did-start-navigation", "did-redirect-navigation", "did-navigate"] as const;

/** Where the guest's main frame may be: an http/https page, or the empty about:blank. Anything unreadable is refused. */
function isAllowedAddress(url: string | undefined): boolean {
  if (url === "about:blank") return true;
  try {
    return /^https?:$/i.test(new URL(url ?? "").protocol);
  } catch {
    return false;
  }
}
