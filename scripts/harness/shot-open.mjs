// Screenshot the replica with the box that has a Mini-Group opened (and its Mini-Group), at the
// query cdp-run was given. SHOT=<file> node cdp-run.mjs "<query>" --size 1300x900 --script shot-open.mjs
export default async function ({ evaluate, sleep, shot }) {
  for (let i = 0; i < 40 && !(await evaluate("window.__OBS_LOADED === true && !!window.__render").catch(() => false)); i++) await sleep(100);
  await evaluate(`(__STATE.clear(), __STATE.set('lib:1', false), __render(), document.querySelectorAll('.vll-subgroup').forEach((s) => s.classList.add('vll-subgroup--open')), document.querySelector('.vll-row') && document.querySelector('.vll-row').classList.add('vll-row--selected'), true)`);
  await sleep(300);
  await shot(process.env.SHOT);
  console.log("shot", process.env.SHOT);
}
