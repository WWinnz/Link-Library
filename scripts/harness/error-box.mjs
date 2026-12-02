// The parse-error box (a fence with bad JSON) must still look like an error under the tokens
// (Part 2 final review, Important #3). Renders it the way main.ts does: into Obsidian's bare
// code-block element, through render.ts's renderParseError.
//   SHOT_DIR=<dir> node cdp-run.mjs "theme=<light|dark>" --size 1300x900 --script error-box.mjs
export default async function ({ evaluate }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const r = await evaluate(`(() => {
    if (typeof vll.renderParseError !== 'function') return { missing: true };
    const el = document.body.createDiv({ cls: 'block-language-link-library' }); // Obsidian's bare element
    vll.renderParseError(el, 'Invalid link-library config: Unexpected token');
    const box = el.querySelector('.vll-error'); const cs = getComputedStyle(box);
    const probe = el.createDiv(); probe.style.color = 'var(--vll-danger)'; probe.style.background = 'var(--vll-bg-box)';
    const want = { danger: getComputedStyle(probe).color, bg: getComputedStyle(probe).backgroundColor }; probe.remove();
    const res = { text: box.textContent, color: cs.color, bg: cs.backgroundColor, border: cs.borderTopStyle + ' ' + cs.borderTopColor, radius: cs.borderTopLeftRadius, want };
    el.remove(); return res; })()`);
  ok("renderParseError exists", !r.missing);
  if (!r.missing) {
    ok("the message is shown", r.text.includes("Unexpected token"), r.text);
    ok("its text is the danger colour", r.color === r.want.danger && r.want.danger !== "rgba(0, 0, 0, 0)", `${r.color} vs ${r.want.danger}`);
    ok("it has a solid danger-coloured border", r.border === `solid ${r.want.danger}`, r.border);
    ok("it has the box surface and rounded corners", r.bg === r.want.bg && r.bg !== "rgba(0, 0, 0, 0)" && r.radius !== "0px", `${r.bg} / ${r.radius}`);
  }
  console.log(out.join("\n"));
}
