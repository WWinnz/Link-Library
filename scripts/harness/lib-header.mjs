// Layout checks for the Link Library header band (Part 1 plan, 2026-12-01).
//   SHOT_DIR=<dir> node cdp-run.mjs "" --size 1300x1400 [--dpr 0.9128709435462952] --script lib-header.mjs
// The replica in index.html renders with the Sci-Fi skin by default (query ""), so the main
// run covers Review Focus (c); a second run without a skin class covers the default look.
export default async function ({ evaluate, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const near = (a, b) => Math.abs(a - b) <= 0.5;

  const measure = () => evaluate(`(() => {
    const frame = __q('.vll-lib'), head = __q('.vll-lib-head');
    const fr = frame.getBoundingClientRect(), hr = head.getBoundingClientRect(), fs = getComputedStyle(frame), hs = getComputedStyle(head);
    const first = __q('.vll-lib-body > .vll-lib-box') || __q('.vll-lib-empty');
    const title = head.querySelector('.vll-lib-title'), actions = head.querySelector('.vll-lib-actions'), count = head.querySelector(':scope > .vll-count');
    const r = (v) => Math.round(v * 100) / 100;
    return {
      padTop: hs.paddingTop, padBottom: hs.paddingBottom, border: hs.borderBottomWidth + ' ' + hs.borderBottomStyle,
      leftGap: r(hr.left - (fr.left + parseFloat(fs.borderLeftWidth))), rightGap: r((fr.right - parseFloat(fs.borderRightWidth)) - hr.right),
      toFirst: r(first.getBoundingClientRect().top - hr.bottom),
      order: [...head.children].map((c) => c.className.split(' ')[0]).join(','),
      count: count && count.textContent, label: count && count.getAttribute('aria-label'),
      wrapped: actions.getBoundingClientRect().top >= title.getBoundingClientRect().bottom - 1
    };
  })()`);
  const rerender = async (js) => { await evaluate(`(${js}, __STATE.clear(), __render(), true)`); await sleep(150); };
  const band = (tag, m) => {
    ok(`${tag}: 16px above and below the title`, m.padTop === "16px" && m.padBottom === "16px", `${m.padTop} / ${m.padBottom}`);
    ok(`${tag}: a 1px line under the band`, m.border === "1px solid", m.border);
    ok(`${tag}: the band reaches both edges of the frame`, near(m.leftGap, 0) && near(m.rightGap, 0), `left ${m.leftGap}, right ${m.rightGap}`);
  };

  let m = await measure();
  band("Sci-Fi", m);
  ok("first box 14px below the line", near(m.toFirst, 14), `${m.toFirst}`);
  ok("title, count, actions in that order", m.order === "vll-lib-title,vll-count,vll-lib-actions", m.order);
  ok("count = every link, tooltip says so", m.count === "7" && m.label === "7 links in 4 boxes", `${m.count} / ${m.label}`);

  await rerender("window.__SKIN = []");
  band("no skin", await measure());

  await rerender("window.__SKIN = undefined, window.__BOXES = []");
  m = await measure();
  ok("empty library: message 14px below the line", near(m.toFirst, 14), `${m.toFirst}`);
  ok("empty library: count 0, '0 links in 0 boxes'", m.count === "0" && m.label === "0 links in 0 boxes", `${m.count} / ${m.label}`);

  await rerender("window.__BOXES = undefined, window.__W = '200px'");
  m = await measure();
  ok("narrow: the actions wrap below the title", m.wrapped, "no wrap at 200px");
  band("narrow", m);

  await rerender("window.__W = undefined");
  console.log(out.join("\n"));
}
