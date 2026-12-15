// The Sort by Learning status ON badge, as the browser paints it: its white "ON" reads at 4.5:1 in every
// theme, Light and Dark, and a box with its own theme inside a library of another paints its own
// (review I4, Willy pick B: dark themes with a light accent mix in more black).
//   node cdp-run.mjs "theme=dark" --size 1300x1400 --script badge-contrast.mjs
const SKINS = ["default", "scifi", "minimal", "aurora", "cozy", "contrast"];
export default async function ({ evaluate, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  // "rgb(r, g, b)" or "color(srgb r g b)" (what a color-mix() computes to) → [r, g, b] 0–255
  const rgb = (s) => {
    let m = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(s);
    if (m) return [+m[1], +m[2], +m[3]];
    m = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)/.exec(s);
    if (m) return [+m[1] * 255, +m[2] * 255, +m[3] * 255];
    throw new Error(`cannot read ${s}`);
  };
  const lum = (c) => { const l = c.map((x) => ((x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // box 0 sorted ON; `own` = box 0's own theme inside a library themed `lib`
  const paint = (mode, lib, own) => evaluate(`(() => {
    document.body.classList.toggle('theme-dark', ${mode === "dark"}); document.body.classList.toggle('theme-light', ${mode === "light"});
    window.__SKIN = ${JSON.stringify(lib === "default" ? [] : ["vll-skin-" + lib])};
    window.__BOXSKIN = ${own ? `{ 0: ${JSON.stringify(own)} }` : "undefined"};
    window.__STATUSES = undefined; window.__STATUS_OFF = false;
    window.__BOXES = [{ title: "Badge", groupBy: "status", links: [{ url: "https://a.com/", label: "A" }] }];
    __STATE.clear(); __STATE.set('lib:0', false); __render();
    const b = document.querySelector('.vll-lib-body > .vll-lib-box .vll-sort-switch.is-on .vll-sort-badge');
    if (!b) return null;
    const cs = getComputedStyle(b);
    return { bg: cs.backgroundColor, fg: cs.color, mix: cs.getPropertyValue('--vll-badge-on-mix').trim() };
  })()`);
  const lines = [];
  for (const mode of ["light", "dark"]) for (const s of SKINS) {
    const p = await paint(mode, s);
    if (!p) { ok(`${s} ${mode}: an ON badge`, false, "no badge"); continue; }
    const r = ratio(rgb(p.fg), rgb(p.bg));
    lines.push(`${s} ${mode} ${p.mix} ${r.toFixed(2)}`);
    ok(`${s} ${mode}: white ON reads at 4.5:1`, r >= 4.5, `${r.toFixed(2)}:1 (mix ${p.mix}, ${p.bg})`);
  }
  // a box themed Contrast inside a Classic library (dark): it paints Contrast's badge, not Classic's
  const alone = await paint("dark", "contrast");
  const nested = await paint("dark", "default", "contrast");
  ok("a Contrast box in a Classic library (dark) paints Contrast's badge", !!nested && !!alone && nested.bg === alone.bg && nested.mix === alone.mix, `${JSON.stringify(nested)} vs ${JSON.stringify(alone)}`);
  await evaluate(`(window.__BOXES = undefined, window.__BOXSKIN = undefined, window.__SKIN = undefined, document.body.classList.toggle('theme-dark', true), document.body.classList.toggle('theme-light', false), __STATE.clear(), __render(), true)`);
  console.log(lines.join("\n"));
  console.log(out.join("\n"));
}
