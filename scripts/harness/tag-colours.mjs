// Tag colours with a tone (spec 2026-12-10 Edit Tags and Manage tags redesign): Normal stays today's
// formula, the yellow fix, Strong, and High Contrast's outlined tags whatever the tone.
//   node cdp-run.mjs "skin=default" --size 1300x1000 --script tag-colours.mjs
export default async function ({ evaluate, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const J = JSON.stringify;
  // Each header tag's colours next to a probe painted with the spec's numbers through the same
  // color-mix the plugin uses, so the two strings compare exactly.
  const read = (theme, skin) => evaluate(`(() => {
    document.body.classList.remove('theme-dark', 'theme-light'); document.body.classList.add(${J(theme)});
    window.__SKIN = ${J(skin)};
    window.__HUES = { Tool: 158, Yellowish: 60, Strongly: 200 };
    window.__TONES = { Strongly: 'strong' };
    window.__BOXES = [{ title: 'Tones', tags: ['Tool', 'Yellowish', 'Strongly'], links: [{ url: 'https://a.com/' }] }];
    __render();
    const root = document.querySelector('.vll-lib-box');
    const probe = (fill, ink) => {
      const p = root.createSpan({ cls: 'mk-probe' });
      p.style.background = fill; p.style.color = ink;
      const cs = getComputedStyle(p); const r = { bg: cs.backgroundColor, color: cs.color }; p.remove(); return r;
    };
    const tags = {};
    for (const t of root.querySelectorAll('.vll-group-tags .vll-tag')) {
      const cs = getComputedStyle(t);
      tags[t.textContent] = { bg: cs.backgroundColor, color: cs.color };
    }
    const mix = (c, k) => 'color-mix(in srgb, ' + c + ' var(--vll-tag-' + k + '-mix), ' + (k === 'fill' ? 'transparent' : 'var(--vll-text)') + ')';
    const want = (f, i) => probe(mix(f, 'fill'), mix(i, 'ink'));
    // the text colour, written the way the ink resolves when its mix is 0% (High Contrast)
    const text = probe('transparent', 'color-mix(in srgb, red 0%, var(--vll-text))').color;
    return { tags, want: {
      ToolDark: want('hsl(158 28% 25%)', 'hsl(158 70% 82%)'), ToolLight: want('hsl(158 60% 90%)', 'hsl(158 55% 30%)'),
      YellowLight: want('hsl(60 60% 90%)', 'hsl(60 55% 27%)'), YellowDark: want('hsl(60 28% 25%)', 'hsl(60 70% 82%)'),
      StrongDark: want('hsl(200 52% 27%)', 'hsl(200 90% 91%)'), StrongLight: want('hsl(200 80% 84%)', 'hsl(200 75% 24%)') }, text };
  })()`);
  const same = (a, b) => a && b && a.bg === b.bg && a.color === b.color;

  const dark = await read("theme-dark", []);
  const light = await read("theme-light", []);
  ok("normal Tool dark = today's formula", same(dark.tags.Tool, dark.want.ToolDark), J({ got: dark.tags.Tool, want: dark.want.ToolDark }));
  ok("normal Tool light = today's formula", same(light.tags.Tool, light.want.ToolLight), J({ got: light.tags.Tool, want: light.want.ToolLight }));
  ok("yellow fix: light ink 27% at hue 60", same(light.tags.Yellowish, light.want.YellowLight), J({ got: light.tags.Yellowish, want: light.want.YellowLight }));
  ok("yellow fix: dark unchanged at hue 60", same(dark.tags.Yellowish, dark.want.YellowDark), J({ got: dark.tags.Yellowish, want: dark.want.YellowDark }));
  ok("strong dark", same(dark.tags.Strongly, dark.want.StrongDark), J({ got: dark.tags.Strongly, want: dark.want.StrongDark }));
  ok("strong light", same(light.tags.Strongly, light.want.StrongLight), J({ got: light.tags.Strongly, want: light.want.StrongLight }));

  for (const theme of ["theme-dark", "theme-light"]) {
    const hc = await read(theme, ["vll-skin-contrast"]);
    const outlined = Object.values(hc.tags).every((t) => /rgba\(0, 0, 0, 0\)|transparent|\/ 0\)/.test(t.bg) && t.color === hc.text);
    ok(`High Contrast (${theme}): fill transparent, ink = text, whatever the tone`, outlined, J(hc.tags));
  }
  await evaluate("(window.__SKIN = undefined, window.__BOXES = undefined, window.__HUES = undefined, window.__TONES = undefined, document.body.classList.remove('theme-light'), document.body.classList.add('theme-dark'), __render(), true)");
  console.log(out.join("\n"));
}
