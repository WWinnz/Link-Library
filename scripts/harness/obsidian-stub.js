// Scratch preview harness (not part of the repo): stands in for the "obsidian" module so the
// plugin's real render.ts can run in a plain browser page.
export function setIcon(el, name) {
  el.empty();
  const svg = window.__ICONS[name];
  if (svg) {
    el.insertAdjacentHTML("beforeend", svg.replace("<svg", `<svg class="svg-icon lucide-${name}"`));
  } else {
    window.__MISSING.add(name);
    el.createSpan({ text: `?${name}`, cls: "preview-missing-icon" });
  }
}
export class Notice {
  constructor(message) {
    window.__NOTICES.push(String(message));
  }
}
export async function requestUrl(req) {
  (window.__net ??= []).push(typeof req === "string" ? req : req?.url); // every network attempt, for the offline checks
  throw new Error("offline preview");
}
// ?os=win renders as Obsidian would on Windows / Linux (the default here is a Mac).
export const Platform = { isDesktopApp: true, isMobile: false, isMacOS: new URLSearchParams(location.search).get("os") !== "win" };
