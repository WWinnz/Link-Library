// Part 4 Task 1: the renderer's offline mode and the shared library frame (with the settings gear).
//   SHOT_DIR=<dir> node cdp-run.mjs "skin=default" --size 1300x1000 [--dpr …] --script pv-render.mjs
export default async function ({ evaluate, mouse, sleep }) {
  const out = [];
  const ok = (name, cond, detail = "") => out.push(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : `  -> ${detail}`}`);
  const J = JSON.stringify;
  await evaluate(`(() => {
    document.querySelectorAll('.preview-panel').forEach((p) => p.remove());
    (window.__autoWires ?? []).forEach((w) => w.dispose());
    window.__net = [];
    // every http(s) src ever set on an <img> (the harness has no network: a failed favicon turns
    // into a letter at once, so the final DOM alone cannot tell an attempt from none)
    window.__srcs = [];
    new MutationObserver((ms) => ms.forEach((m) => { const s = m.target.getAttribute('src') ?? '';
      if (m.target.tagName === 'IMG' && /^https?:/.test(s)) __srcs.push(s); }))
      .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['src'] });
    window.__mkbox = (deps) => {
      document.querySelectorAll('.pv-fx').forEach((p) => p.remove());
      window.__srcs.length = 0;
      window.__net.length = 0;
      const host = document.body.createDiv({ cls: 'preview-panel pv-fx' }).createDiv({ cls: 'markdown-rendered' });
      host.style.width = '1100px';
      const el = host.createDiv({ cls: 'vll-root' });
      const config = vll.parseFence(JSON.stringify({ title: 'Offline', links: [
        { url: 'https://obsidian.example.com/help', label: 'Obsidian Help' },
        { url: 'https://articles.example.com/a', label: 'An article' } ] })).box;
      window.__pvh = vll.renderLibrary(el, config, { ...makeDeps(config, 'pv:0', false, undefined), ...deps });
      return el;
    };
    // what reached, or would reach, the web from the fixture
    window.__web = () => ({ net: window.__net.length, img: window.__srcs.length, webview: document.querySelectorAll('webview').length });
    return true; })()`);
  const click = async (sel) => {
    const p = await evaluate(`(() => { const r = document.querySelector(${J(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await mouse.move(p.x, p.y, 2); await sleep(60); await mouse.press(); await mouse.release(); await sleep(250);
  };

  // (a) offline: letter favicons only
  await evaluate("(__mkbox({ offline: true }), true)"); await sleep(200);
  const fav = await evaluate("({ img: document.querySelectorAll('.pv-fx img.vll-favicon').length, tried: __srcs.length, letters: document.querySelectorAll('.pv-fx .vll-favicon--letter').length })");
  ok("(a) offline: no favicon <img> ever asked the web, a letter badge on both rows", fav.img === 0 && fav.tried === 0 && fav.letters === 2, J(fav));
  // (b) offline, empty cache: opening a row reaches nothing
  await click(".pv-fx .vll-row-head");
  const b = await evaluate("({ ...__web(), open: !!document.querySelector('.pv-fx .vll-row.vll-open'), skeleton: document.querySelectorAll('.pv-fx .vll-skeleton').length })");
  ok("(b) offline: an opened row fetches nothing and leaves no skeleton", b.open && b.net === 0 && b.img === 0 && b.skeleton === 0, J(b));
  // (c) offline with a cached card and live previews on: the button shows, a click opens no webview
  await evaluate(`(__mkbox({ offline: true, canLiveWebview: () => true,
    getCache: (u) => ({ status: 'ok', title: 'Example page', description: 'A card', host: 'example.com', fetchedAt: Date.now() }) }), true)`);
  await sleep(150);
  await click(".pv-fx .vll-row-head");
  const c1 = await evaluate("({ card: !!document.querySelector('.pv-fx .vll-card'), btn: !!document.querySelector('.pv-fx .vll-live-btn') })");
  ok("(c) offline: the cached card and the LIVE PREVIEW button show", c1.card && c1.btn, J(c1));
  if (c1.btn) await click(".pv-fx .vll-live-btn");
  const c2 = await evaluate("__web()");
  ok("(c) offline: clicking LIVE PREVIEW creates no webview and fetches nothing", c2.webview === 0 && c2.net === 0 && c2.img === 0, J(c2));
  // (d) without offline: today's favicon <img>
  await evaluate("(__mkbox({}), true)"); await sleep(300);
  ok("(d) online: favicons are requested as today", (await evaluate("__srcs.filter((s) => s.endsWith('/favicon.ico')).length")) === 2, J(await evaluate("__srcs")));

  // (e) the shared frame, with and without the settings gear
  await evaluate(`(() => {
    document.querySelectorAll('.pv-fx').forEach((p) => p.remove());
    window.__gear = 0;
    const host = document.body.createDiv({ cls: 'preview-panel pv-fx' }).createDiv({ cls: 'markdown-rendered' });
    host.style.width = '1100px';
    window.__fr = vll.renderLibraryFrame(host.createDiv(), { title: 'Gear', boxes: [] },
      { onExpandAll() {}, onCollapseAll() {}, onCreateBox: async () => false, onOpenSettings: () => window.__gear++ });
    window.__fr2 = vll.renderLibraryFrame(host.createDiv(), { title: 'No gear', boxes: [] },
      { onExpandAll() {}, onCollapseAll() {}, onCreateBox: async () => false });
    return true; })()`).catch(() => null);
  const e = await evaluate(`(() => { const a = [...document.querySelectorAll('.pv-fx .vll-lib-actions')];
    return a.map((x) => [...x.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))); })()`);
  ok("(e) gear: third button after Collapse all, labelled", J(e[0]) === J(["Expand all boxes", "Collapse all boxes", "Open Vault Link Library settings"]), J(e));
  ok("(e) no onOpenSettings: two buttons, as today", J(e[1]) === J(["Expand all boxes", "Collapse all boxes"]), J(e));
  if (e[0]?.length === 3) {
    await click(".pv-fx .vll-lib-actions button:nth-child(3)");
    await evaluate("(__fr.syncMasterBtns(true), true)");
    const g = await evaluate("({ calls: __gear, disabled: document.querySelector('.pv-fx .vll-lib-actions button:nth-child(3)').disabled, masters: [...document.querySelectorAll('.pv-fx .vll-lib-actions')][0].querySelectorAll('button:disabled').length })");
    ok("(e) gear: a click calls it once; Auto collapse leaves it on, the two masters off", g.calls === 1 && !g.disabled && g.masters === 2, J(g));
  }
  await evaluate("(document.querySelectorAll('.pv-fx').forEach((p) => p.remove()), true)");
  console.log(out.join("\n"));
}
