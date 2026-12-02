import { requestUrl } from "obsidian";
import { webMediaOnly } from "./linkOps";

export type OGStatus = "ok" | "blocked" | "error" | "no-meta";

export interface OGData {
  status: OGStatus;
  title?: string;
  description?: string;
  image?: string;
  /** Precise favicon from the page's own <link rel=icon> (first-party, no 3rd-party service). */
  favicon?: string;
  host: string;
  fetchedAt: number;
}

/** Bare host without a leading www. — derivable offline, no network. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Scheme + host, e.g. https://example.com — used to guess `/favicon.ico`. */
export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/** True only for http(s) URLs — the allowlist that blocks javascript:/file:/data: at every sink. */
export function isWebUrl(url: string): boolean {
  try {
    return /^https?:$/i.test(new URL(url).protocol);
  } catch {
    return false;
  }
}

/**
 * Prepend `https://` when the user typed a bare host like `www.google.com` or
 * `google.com/path` — the common way people write URLs. Leaves any input that
 * already has a scheme (`http://`, `https://`, ...) untouched.
 */
export function normalizeUrl(raw: string): string {
  const s = raw.trim();
  if (!s) return s;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s; // already has scheme://
  if (s.startsWith("//")) return `https:${s}`; // protocol-relative
  return `https://${s}`;
}

function resolveUrl(maybeRelative: string, base: string): string {
  try {
    return new URL(maybeRelative, base).href;
  } catch {
    return maybeRelative;
  }
}

function pickMeta(doc: Document, names: string[]): string | undefined {
  for (const n of names) {
    const el = doc.querySelector(`meta[property="${n}"], meta[name="${n}"]`);
    const content = el?.getAttribute("content")?.trim();
    if (content) return content;
  }
  return undefined;
}

/** The page's declared favicon (icon / shortcut icon / apple-touch-icon), absolute. */
function pickFavicon(doc: Document, base: string): string | undefined {
  const el = doc.querySelector(
    'link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]'
  );
  const href = el?.getAttribute("href")?.trim();
  return href ? resolveUrl(href, base) : undefined;
}

/**
 * Fetch a page and extract OG/Twitter/standard metadata. Uses Obsidian's
 * `requestUrl` (bypasses CORS, no third-party). Never throws — every failure
 * maps to a status so the renderer can show a fallback.
 *
 * `blocked` vs `error`: 403/451 usually means anti-bot / framing policy, which
 * we surface distinctly so the UI can say "open in browser" rather than "retry".
 */
export async function fetchOG(url: string): Promise<OGData> {
  const host = hostOf(url);
  const fetchedAt = Date.now();
  try {
    const res = await requestUrl({ url, method: "GET", throw: false });
    if (res.status >= 400) {
      const blocked = res.status === 403 || res.status === 451 || res.status === 401;
      return { status: blocked ? "blocked" : "error", host, fetchedAt };
    }
    const html = res.text;
    if (!html) return { status: "no-meta", host, fetchedAt };
    if (html.length > 2_000_000) return { status: "no-meta", host, fetchedAt }; // don't parse a pathologically large page

    const doc = new DOMParser().parseFromString(html, "text/html");
    const title =
      pickMeta(doc, ["og:title", "twitter:title"]) ??
      doc.querySelector("title")?.textContent?.trim() ??
      undefined;
    const description = pickMeta(doc, ["og:description", "twitter:description", "description"]);
    const rawImage = pickMeta(doc, ["og:image", "twitter:image", "og:image:url"]);
    const { image, favicon } = webMediaOnly({
      image: rawImage && resolveUrl(rawImage, url),
      favicon: pickFavicon(doc, url)
    });

    if (!title && !description && !image) {
      return { status: "no-meta", host, fetchedAt, favicon };
    }
    return { status: "ok", title, description, image, favicon, host, fetchedAt };
  } catch {
    return { status: "error", host, fetchedAt };
  }
}
