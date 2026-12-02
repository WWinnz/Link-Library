/**
 * Theme (skin) registry — single source of truth. Adding a theme = one entry here + its token
 * blocks in styles.css (`.vll-root.vll-skin-<value>` for Light and
 * `body.theme-dark .vll-root.vll-skin-<value>` for Dark); no parser change needed.
 * No `obsidian` import: selfcheck bundles this file on its own.
 *
 * The stored value of Classic stays "default", so every note and saved setting from before
 * keeps working. A value that is not listed (builds before 1.0 also had fintech, terminal,
 * glass and scifi-calm) is not an error anywhere: a fence that pins one follows the global
 * default (`readFenceSkin`), and a saved global default naming one becomes "default" on load.
 * "minimal" was also a pre-1.0 skin; an old note that still names it now gets the new Minimal.
 */
export const SKINS = [
  { value: "default", label: "Classic" },
  { value: "scifi", label: "Sci-Fi" },
  { value: "minimal", label: "Minimal" },
  { value: "aurora", label: "Aurora" },
  { value: "cozy", label: "Cozy" },
  { value: "contrast", label: "High Contrast" }
] as const;
export type LinkLibrarySkin = (typeof SKINS)[number]["value"];

/** Classic has no class (its tokens sit on `.vll-root` itself); every other theme one class. */
export function skinClasses(skin: LinkLibrarySkin): string[] {
  return skin === "default" ? [] : [`vll-skin-${skin}`];
}

/** Swap any vll-skin-* classes on `el` for those of `skin`. */
export function applySkin(el: HTMLElement, skin: LinkLibrarySkin): void {
  for (const cls of Array.from(el.classList)) if (cls.startsWith("vll-skin-")) el.classList.remove(cls);
  el.classList.add(...skinClasses(skin));
}

/** Per-fence `skin` override; null = follow the global default. */
export function readFenceSkin(skin: unknown): LinkLibrarySkin | null {
  return SKINS.some((sk) => sk.value === skin) ? (skin as LinkLibrarySkin) : null;
}
