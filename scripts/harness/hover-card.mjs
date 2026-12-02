// The hover preview card lives on <body>; it must take the hovered row's theme (Part 2 plan).
//   SHOT_DIR=<dir> node cdp-run.mjs "skin=<value>&theme=<light|dark>" --size 1300x1400 --script hover-card.mjs
export default async function ({ evaluate, mouse, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  await evaluate(`(__STATE.clear(), __STATE.set('lib:1', false), __render(), true)`);
  await sleep(200);
  const p = await evaluate(`(() => { const r = document.querySelector('.vll-lib-box .vll-row-head .vll-row-title').getBoundingClientRect(); return { x: r.left + 10, y: r.top + r.height / 2 }; })()`);
  await mouse.move(p.x, p.y, 4);
  await sleep(900);
  const r = await evaluate(`(() => {
    const card = document.querySelector('.vll-hover-card');
    if (!card) return { missing: true };
    const row = document.querySelector('.vll-lib-box .vll-row-head');
    const root = row.closest('.vll-root');
    const probe = root.createDiv(); probe.style.background = 'var(--vll-bg-card)'; probe.style.color = 'var(--vll-text)';
    const want = getComputedStyle(probe); const w = { bg: want.backgroundColor, fg: want.color }; probe.remove();
    const cs = getComputedStyle(card);
    return { bg: cs.backgroundColor, fg: cs.color, want: w, rootCls: [...root.classList].filter((c) => c.startsWith('vll-')).join(' '), cardCls: card.className };
  })()`);
  ok("hover card exists", !r.missing);
  if (!r.missing) {
    ok("hover card carries the row's root classes", r.rootCls.split(" ").every((c) => r.cardCls.includes(c)), `${r.cardCls} vs ${r.rootCls}`);
    ok("hover card background = the theme's --vll-bg-card", r.bg === r.want.bg, `${r.bg} vs ${r.want.bg}`);
  }
  console.log(out.join("\n"));
}
