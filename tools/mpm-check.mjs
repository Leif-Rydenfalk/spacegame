// tools/mpm-check: drive the MPM proving ground in a real browser on a real GPU, assert the physics, and save
// a picture of every scenario before, during and after.
//
//   node tools/mpm-check.mjs [scenario ...]
//
// It needs a GPU that WebGPU can actually reach. Chrome's own headless mode asks Vulkan for
// VK_EXT_headless_surface, which the NVIDIA driver does not have, so WebGPU there falls back to SwiftShader and
// the timings mean nothing. The way that works on a Linux box with no monitor is a virtual X server:
//
//   Xvfb :99 -screen 0 1600x1000x24 &
//   DISPLAY=:99 XDG_RUNTIME_DIR=/tmp/xdg node tools/mpm-check.mjs
//
// The script refuses to go on if the adapter is not a real one, because a pass on SwiftShader proves nothing.
// Set ALLOW_SOFTWARE=1 to override that.
//
// env: BASE (default http://127.0.0.1:5241), OUT (default /tmp/mpm-shots), CHROME, W, H, QUICK=1

import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE || 'http://127.0.0.1:5241';
const OUT = process.env.OUT || '/tmp/mpm-shots';
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const W = +(process.env.W || 1600), H = +(process.env.H || 1000);
const QUICK = !!process.env.QUICK;
fs.mkdirSync(OUT, { recursive: true });

const results = [];
let failed = 0;
const ok = (name, pass, detail) => { results.push({ name, pass, detail }); if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail}`); };
const near = (a, b, rel) => Math.abs(a - b) <= Math.abs(b) * rel;
const f = (x, d = 3) => (x === undefined || x === null || !isFinite(x) ? '?' : (+x).toFixed(d));

const b = await puppeteer.launch({
  executablePath: CHROME,
  headless: process.env.HEADLESS === '1',
  // a big scenario keeps the GPU busy for a while, and a screenshot asked for in the middle of that waits.
  // The default thirty seconds is not enough for the million particle grid.
  protocolTimeout: 600000,
  // the scheduler on a shared machine can freeze the browser while it is still starting, and the default
  // thirty seconds for Chrome to announce itself is not enough to survive that
  timeout: 300000,
  userDataDir: process.env.PROFILE || '/tmp/mpm-check-profile',
  args: ['--no-sandbox', '--no-first-run', '--disable-dev-shm-usage', '--ignore-gpu-blocklist', '--enable-gpu',
    '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan', '--ozone-platform=x11',
    `--window-size=${W + 40},${H + 120}`, '--mute-audio'],
});
const p = await b.newPage();
await p.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
const pageErrors = [];
p.on('pageerror', e => pageErrors.push(String(e.stack || e).slice(0, 600)));
p.on('console', m => { if (m.type() === 'error') pageErrors.push('console: ' + m.text().slice(0, 400)); });

// Generous timeouts on purpose. On a shared machine a scheduler can freeze the whole browser for minutes at a
// time, and a run that dies on a ninety second navigation has to start again from nothing.
p.setDefaultTimeout(300000);
p.setDefaultNavigationTimeout(300000);
await p.goto(BASE + '/lab.html', { waitUntil: 'load', timeout: 300000 });
await p.waitForFunction('window.LAB_READY === true || window.LAB_ERROR', { timeout: 300000 });
const boot = await p.evaluate(() => ({ err: window.LAB_ERROR || null, info: window.LAB && window.LAB.info, list: window.LAB && window.LAB.list }));
if (boot.err) { console.error('the page failed to start:\n' + boot.err); await b.close(); process.exit(2); }

const info = boot.info;
console.log(`adapter: ${info.vendor} ${info.architecture} ${info.device || ''} ${info.description || ''} (timestamps ${info.timestamps})`);
const software = /swiftshader|llvmpipe|software|lavapipe/i.test(JSON.stringify(info));
if (software && !process.env.ALLOW_SOFTWARE) {
  console.error('this is a software adapter, so nothing measured here would be true. See the note at the top of this file.');
  await b.close(); process.exit(3);
}

const shot = async (name) => { const fp = path.join(OUT, name + '.png'); await p.screenshot({ path: fp }); return fp; };
const pick = id => p.evaluate(i => window.LAB.pick(i), id);
// Advance in slices. A single evaluate that runs the whole of a long scenario can sit on the browser for
// several minutes, and the devtools protocol gives up on a call that never answers.
const advance = async s => {
  const slice = Math.max(1e-9, s / 24);
  for (let left = s; left > 1e-12;) { const d = Math.min(left, slice); await p.evaluate(x => window.LAB.advance(x), d); left -= d; }
};
const stats = () => p.evaluate(() => window.LAB.stats());
const render = () => p.evaluate(() => window.LAB.render());

const only = process.argv.slice(2).filter(a => !a.startsWith('-'));
const want = id => !only.length || only.includes(id);
const shots = [];

// momentum is conserved when nothing outside pushes: no gravity, no floor, no held end
async function run(id, frac = [0, 0.35, 1], runOverride) {
  const sc = boot.list.find(s => s.id === id);
  const setup = await pick(id);
  const total = runOverride || sc.run;
  console.log(`\n--- ${id}: ${sc.name}`);
  console.log(`    ${setup.n.toLocaleString()} particles, grid ${setup.grid[0]}x${setup.grid[1]} at ${(setup.dx * 100).toFixed(2)} cm, slab ${setup.thickness} m, stiffness ${setup.stiff}, dt ${(setup.dtMax * 1e9).toFixed(0)} ns, mass ${(setup.mass / 1000).toFixed(2)} t`);
  const out = { setup, samples: [], shots: [] };
  let at = 0;
  for (let i = 0; i < frac.length; i++) {
    const to = total * frac[i];
    if (to > at) { await advance(to - at); at = to; }
    await render();
    const s = await stats();
    out.samples.push({ t: at, s });
    const nm = `${id}-${i}`;
    out.shots.push(await shot(nm));
    shots.push(nm);
  }
  return out;
}

// ---- the checks ---------------------------------------------------------------------------------------------
// The window edge is a wall, so anything that reaches it hands the wall its momentum. The solver keeps a running
// total of what the walls, the floor and the clamp have taken, and the books have to balance once that is added
// back: particle momentum plus wall momentum is what must stay put.
function momentumCheck(id, out) {
  const a = out.samples[0].s, z = out.samples[out.samples.length - 1].s;
  const tot = s => [s.momentum[0] + (s.wall ? s.wall[0] : 0), s.momentum[1] + (s.wall ? s.wall[1] : 0)];
  const [ax, ay] = tot(a), [zx, zy] = tot(z);
  const scale = Math.max(Math.hypot(ax, ay), Math.sqrt(2 * Math.max(1, a.mass) * Math.max(a.ke, z.ke)));
  const drift = Math.hypot(zx - ax, zy - ay);
  const w = Math.hypot(z.wall ? z.wall[0] : 0, z.wall ? z.wall[1] : 0);
  ok(`${id}: momentum conserved`, drift <= 0.01 * scale,
    `drift ${f(drift / 1000, 2)} kN s against ${f(scale / 1000, 2)} kN s, ${f(100 * drift / scale, 3)} %` +
    (w > 0 ? `, of which the walls hold ${f(w / 1000, 2)} kN s` : '') +
    `. start ${f(ax / 1000, 1)}, ${f(ay / 1000, 1)} kN s, end ${f(zx / 1000, 1)}, ${f(zy / 1000, 1)} kN s`);
}
function energyCheck(id, out, tol = 1.02) {
  const ke0 = out.samples[0].s.ke;
  let worst = 0;
  for (const q of out.samples) worst = Math.max(worst, q.s.ke);
  ok(`${id}: energy never grows`, worst <= ke0 * tol && isFinite(worst),
    `kinetic peaked at ${f(worst / 1e6, 3)} MJ, started at ${f(ke0 / 1e6, 3)} MJ`);
}

// ---- 1. the 30 mm shell: a hole goes right through -------------------------------------------------------
if (want('shell')) {
  const out = await run('shell', [0, 0.3, 1]);
  momentumCheck('shell', out);
  energyCheck('shell', out);
  // the plate sits at x in 0..0.020 and is 0.52 m tall. Along the shot line there should be no steel left;
  // well away from it the plate should be untouched.
  const onLine = await p.evaluate(() => window.LAB.profile(-0.009, 0.009, -0.01, 0.05, 6));
  const away = await p.evaluate(() => window.LAB.profile(0.15, 0.168, -0.01, 0.05, 6));
  const holeBins = onLine.slice(1, 4).reduce((a, c) => a + c, 0);
  const solidBins = away.slice(1, 4).reduce((a, c) => a + c, 0);
  ok('shell: a hole goes through the plate', holeBins < solidBins * 0.25 && solidBins > 10,
    `${holeBins} particles across the shot line, ${solidBins} across an untouched line`);
  const heat = out.samples[2].s.heat;
  ok('shell: the hit heats the metal', heat > 300, `mean temperature ${f(heat, 0)} K, started at 295 K`);
}

// ---- 2. 155 mm artillery -----------------------------------------------------------------------------------
if (want('arty')) {
  const out = await run('arty', [0, 0.25, 1]);
  momentumCheck('arty', out);
  const z = out.samples[2].s;
  ok('arty: the armour is damaged', z.damagedMass / z.mass > 0.01, `${f(100 * z.damagedMass / z.mass, 1)} % of the mass is past its failure strain`);
}

// ---- 3. railgun through a ship ------------------------------------------------------------------------------
if (want('rail')) {
  const out = await run('rail', QUICK ? [0, 0.5] : [0, 0.3, 0.65, 1]);
  momentumCheck('rail', out);
  energyCheck('rail', out);
  const z = out.samples[out.samples.length - 1].s;
  ok('rail: the slug opens the ship up', z.damagedMass / z.mass > 0.002, `${f(100 * z.damagedMass / z.mass, 2)} % broken`);
}

// ---- 4. ship ram --------------------------------------------------------------------------------------------
if (want('ram') && !QUICK) {
  const out = await run('ram', [0, 0.45, 1]);
  momentumCheck('ram', out);
  energyCheck('ram', out);
  const a = out.samples[0].s, z = out.samples[2].s;
  ok('ram: the crash turns motion into damage', z.ke < a.ke * 0.98 && z.damagedMass > a.damagedMass,
    `kinetic ${f(a.ke / 1e6, 0)} to ${f(z.ke / 1e6, 0)} MJ, broken mass ${f(z.damagedMass / 1000, 1)} t`);
}

// ---- 5. torpedo ---------------------------------------------------------------------------------------------
if (want('torp')) {
  const out = await run('torp', [0, 0.3, 1]);
  momentumCheck('torp', out);
  const z = out.samples[2].s;
  ok('torp: the blast breaks the armour', z.damagedMass / z.mass > 0.01, `${f(100 * z.damagedMass / z.mass, 1)} % broken`);
}

// ---- 6. a holed pressure hull -------------------------------------------------------------------------------
if (want('hull')) {
  const out = await run('hull', [0, 0.3, 1]);
  momentumCheck('hull', out);
  const z = out.samples[2].s;
  const hull = z.parts[1], gas = z.parts[2];
  // the mean is over all the air, most of which is still inside and barely moving at 80 ms
  ok('hull: the gas leaves through the hole', gas && gas.vel[0] > 5, `the air is moving at ${f(gas ? gas.vel[0] : 0, 1)} m/s towards the hole, on average over all of it`);
  ok('hull: the hull recoils the other way', hull && hull.vel[0] < -0.02,
    `hull ${f(hull ? hull.vel[0] : 0, 4)} m/s, air ${f(gas ? gas.vel[0] : 0, 2)} m/s, so the momenta cancel`);
}

let tipCoarse, tipTheory;
// ---- 7. the cantilever against Euler-Bernoulli ---------------------------------------------------------------
if (want('beam')) {
  const out = await run('beam', [0, 0.2, 1]);
  const z = out.samples[2].s;
  // w L^4 / (8 E I) with the plane strain modulus E/(1-nu^2)
  const rho = 7850, hgt = 0.3, th = 2.4, a = 20, L = 10, nu = 0.29, E = 200e9;
  const wload = rho * hgt * th * a, I = th * hgt ** 3 / 12;
  const tipPlain = wload * L ** 4 / (8 * E * I);
  const tipPlane = wload * L ** 4 / (8 * (E / (1 - nu * nu)) * I);
  ok('beam: the tip drops by what beam theory says', z.tip !== undefined && near(z.tip, tipPlane, 0.30),
    `measured ${f(z.tip, 4)} m, plane strain theory ${f(tipPlane, 4)} m (${f(100 * (z.tip / tipPlane - 1), 1)} %), plain E theory ${f(tipPlain, 4)} m`);
  ok('beam: it bends without breaking', z.damagedMass / z.mass < 0.02, `${f(100 * z.damagedMass / z.mass, 2)} % past failure`);
  tipCoarse = z.tip;
  tipTheory = tipPlane;
}

// ---- 7b. the same beam on a finer grid: how much of the extra droop is the grid ------------------------------
if (want('beamf') && tipCoarse !== undefined) {
  const out = await run('beamf', [0, 0.2, 1]);
  const z = out.samples[2].s;
  const eC = Math.abs(tipCoarse / tipTheory - 1), eF = Math.abs(z.tip / tipTheory - 1);
  console.log(`    15 cells deep: ${f(tipCoarse, 4)} m (${f(100 * eC, 0)} % over). 30 cells deep: ${f(z.tip, 4)} m (${f(100 * eF, 0)} % over). Theory ${f(tipTheory, 4)} m.`);
  // If this fails, the extra droop is not a discretisation error that a finer grid would remove: it is what
  // this formulation does in bending, and a slender structure under a steady load needs a beam model, not MPM.
  ok('beamf: a finer grid takes the extra droop out', eF < eC * 0.85,
    `error goes from ${f(100 * eC, 0)} % at 15 cells through the depth to ${f(100 * eF, 0)} % at 30, so halving ` +
    `the cell size ${eF < eC * 0.85 ? 'does' : 'does not'} account for it`);
}

// ---- 8. the stress wave against sqrt(E/rho) ------------------------------------------------------------------
if (want('bar')) {
  const sc = boot.list.find(s => s.id === 'bar');
  await pick('bar');
  const theoryBar = Math.sqrt(200e9 / 7850);
  const theoryPlane = Math.sqrt(200e9 / ((1 - 0.29 ** 2) * 7850));
  console.log(`\n--- bar: ${sc.name}`);
  await render(); shots.push('bar-0'); await shot('bar-0');
  // watch the leading edge of the pulse between two stations and time it
  const front = async () => {
    const q = await p.evaluate(() => window.LAB.particles(0, 1 << 20));
    let x = 0;
    for (let i = 0; i < q.count; i++) if (q.pv[i * 4 + 2] > 0.5 && q.pv[i * 4] > x) x = q.pv[i * 4];
    return x;
  };
  await advance(1.2e-4);
  const x1 = await front(), t1 = 1.2e-4;
  await render(); await shot('bar-1'); shots.push('bar-1');
  await advance(3.4e-4);
  const x2 = await front(), t2 = 4.6e-4;
  await render(); await shot('bar-2'); shots.push('bar-2');
  const c = (x2 - x1) / (t2 - t1);
  ok('bar: the wave travels at sqrt(E/rho) within 10 %', near(c, theoryBar, 0.10),
    `measured ${f(c, 0)} m/s, thin bar theory ${f(theoryBar, 0)} m/s (${f(100 * (c / theoryBar - 1), 1)} %), plane strain bar ${f(theoryPlane, 0)} m/s (${f(100 * (c / theoryPlane - 1), 1)} %)`);
  const s = await stats();
  // the struck end was 0.10 x 0.24 m of steel in a 0.24 m slab, started at 5 m/s
  const ke0 = 0.5 * (7850 * 0.10 * 0.24 * 0.24) * 25;
  ok('bar: the pulse does not make energy', s.ke <= ke0 * 1.02,
    `kinetic ${f(s.ke, 2)} J, and ${f(ke0, 2)} J went in; the rest is elastic strain`);
}

// ---- 9. rock break-up ----------------------------------------------------------------------------------------
if (want('rock')) {
  const out = await run('rock', [0, 0.3, 1]);
  momentumCheck('rock', out);
  energyCheck('rock', out);
  const z = out.samples[2].s;
  const r = z.parts[1];
  ok('rock: the rock comes apart', r && r.pieces >= 2, `${r ? r.pieces : 0} separate pieces, ${f(100 * (r ? r.damage : 0), 1)} % mean damage`);
}

// ---- 0. water tank -------------------------------------------------------------------------------------------
if (want('tank')) {
  const out = await run('tank', [0, 0.3, 1]);
  const z = out.samples[2].s;
  const water = z.parts[2];
  ok('tank: the water bursts out of the hole', water && Math.abs(water.vel[0]) > 0.3,
    `the water is moving at ${f(water ? water.vel[0] : 0, 2)} m/s sideways`);
  ok('tank: nothing blows up', isFinite(z.ke) && z.ke < 1e9, `kinetic ${f(z.ke / 1e6, 3)} MJ`);
}

// ---- q. glass ------------------------------------------------------------------------------------------------
if (want('glass')) {
  const out = await run('glass', [0, 0.3, 1]);
  momentumCheck('glass', out);
  energyCheck('glass', out);
  const z = out.samples[2].s, g = z.parts[1];
  ok('glass: the pane shatters', g && g.pieces >= 2, `${g ? g.pieces : 0} pieces`);
}

// ---- w. steel bends, ceramic snaps ---------------------------------------------------------------------------
if (want('bend')) {
  const out = await run('bend', [0, 0.35, 1]);
  momentumCheck('bend', out);
  energyCheck('bend', out);
  const z = out.samples[2].s;
  const st = z.parts[1], ce = z.parts[2];
  ok('bend: the steel bar stays in one piece', st && st.pieces === 1, `steel is in ${st ? st.pieces : 0} piece(s), ${f(100 * (st ? st.damage : 0), 1)} % damage`);
  ok('bend: the ceramic bar breaks', ce && ce.pieces >= 2, `ceramic is in ${ce ? ce.pieces : 0} piece(s), ${f(100 * (ce ? ce.damage : 0), 1)} % damage`);
}

// ---- e. how fast is it really --------------------------------------------------------------------------------
let bench = null;
if (want('mill')) {
  const setup = await pick('mill');
  console.log(`\n--- mill: ${setup.n.toLocaleString()} particles, grid ${setup.grid[0]}x${setup.grid[1]} at ${(setup.dx * 100).toFixed(2)} cm`);
  await p.evaluate(() => window.LAB.time(8, 2));                      // warm the pipelines up
  const t = await p.evaluate(() => window.LAB.time(32, 6));
  const wall = t.wall.slice(1).sort((a, c) => a - c);
  const med = wall[wall.length >> 1];
  bench = { particles: t.particles, substeps: t.substeps, wallMs: med, perSubstepMs: med / t.substeps, gpuMs: t.gpuMs, gpuPerSubstepMs: t.gpuMs / t.substeps, dtMax: setup.dtMax, dx: setup.dx };
  console.log(`    ${med.toFixed(1)} ms of wall clock for ${t.substeps} substeps: ${(med / t.substeps * 1000).toFixed(0)} us a substep`);
  console.log(`    GPU timestamps say ${t.gpuMs.toFixed(2)} ms for the batch, ${(t.gpuMs / t.substeps * 1000).toFixed(0)} us a substep`);
  const perFrame = (1 / 60) / setup.dtMax;
  console.log(`    one sixtieth of a second of sim at this stiffness needs ${perFrame.toFixed(0)} substeps, so ${(perFrame * med / t.substeps).toFixed(0)} ms a frame`);
  await advance(setup.dtMax * 600);
  await render(); await shot('mill-0'); shots.push('mill-0');
  ok('mill: a million particles step without falling over', t.particles > 900000 && isFinite(med) && med > 0,
    `${t.particles.toLocaleString()} particles, ${(med / t.substeps * 1000).toFixed(0)} us a substep`);
}

// ---- level of detail: waking only a region costs only that region -------------------------------------------
if (want('lod')) {
  await pick('rail');
  const lod = await p.evaluate(async () => {
    const all = window.LAB.state.n;
    await window.LAB.time(8, 2);
    const full = await window.LAB.time(24, 5);
    // only the material within 7 m of one spot wakes up, as it would after a hit in the game
    const woke = window.LAB.wake([-14, -7, 0, 7]);
    const part = await window.LAB.time(24, 5);
    const back = await window.LAB.sleep();
    return { all, woke, full, part, parts: back ? back.parts.filter(Boolean).length : 0 };
  });
  // GPU timestamps, not wall clock. On a shared machine the wall time of a step is mostly the wait for the
  // submission to come back, which does not shrink with the work and hides what the level of detail saves.
  const med = a => { const q = a.slice(1).sort((x, y) => x - y); return q[q.length >> 1]; };
  const tFull = lod.full.gpuMs / lod.full.substeps * 1000;
  const tPart = lod.part.gpuMs / lod.part.substeps * 1000;
  const wFull = med(lod.full.wall) / lod.full.substeps * 1000;
  const wPart = med(lod.part.wall) / lod.part.substeps * 1000;
  console.log(`\n--- lod`);
  console.log(`    all ${lod.all.toLocaleString()} awake: ${tFull.toFixed(0)} us a substep on the GPU, ${wFull.toFixed(0)} us of wall clock`);
  console.log(`    only ${lod.woke.toLocaleString()} awake (${(100 * lod.woke / lod.all).toFixed(0)} %): ${tPart.toFixed(0)} us a substep on the GPU, ${wPart.toFixed(0)} us of wall clock`);
  console.log(`    sleep() handed back damage for ${lod.parts} parts`);
  ok('lod: waking a region costs much less than waking the ship',
    tPart < tFull * 0.75 && lod.woke < lod.all * 0.5 && lod.parts > 0,
    `${(100 * lod.woke / lod.all).toFixed(0)} % of the particles cost ${(100 * tPart / tFull).toFixed(0)} % of the GPU time`);
}

console.log('\n================ summary ================');
for (const r of results) console.log(`${r.pass ? 'pass' : 'FAIL'}  ${r.name}\n      ${r.detail}`);
if (bench) console.log(`\nbench: ${bench.particles.toLocaleString()} particles, ${(bench.perSubstepMs * 1000).toFixed(0)} us a substep (wall), ${(bench.gpuPerSubstepMs * 1000).toFixed(0)} us (GPU timestamps)`);
console.log(`\n${results.length - failed} of ${results.length} checks passed. Pictures in ${OUT}`);
if (pageErrors.length) { console.log('\npage errors:'); for (const e of pageErrors.slice(0, 10)) console.log('  ' + e); }
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ info, results, bench, shots, pageErrors: pageErrors.slice(0, 20) }, null, 1));
await b.close();
process.exit(failed ? 1 : 0);
