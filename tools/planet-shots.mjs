// tools/planet-shots: drives planet.html on a real GPU and photographs a collision as it happens.
// The pictures are the point. The numbers only say the solver ran; the pictures say whether it looks like two
// worlds hitting each other or like a bag of sand.
//
//   BASE=http://127.0.0.1:5311 OUT=/tmp/planet node tools/planet-shots.mjs theia [headon ...]
//   SCENE times are SIMULATED seconds. CELLS sets the grid width, which sets dx and so the particle count.

import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync, createReadStream, statSync } from 'node:fs';
import { join, resolve, normalize } from 'node:path';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

// Its own static server, so the job needs nothing but node: the page is plain ES modules and needs no build.
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
async function serve() {
  const srv = createServer((req, res) => {
    const p = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^(\.\.[/\\])+/, '');
    const f = join(ROOT, p === '/' ? 'planet.html' : p);
    if (!f.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    try {
      statSync(f);
      res.writeHead(200, { 'content-type': MIME[f.slice(f.lastIndexOf('.'))] || 'application/octet-stream' });
      createReadStream(f).pipe(res);
    } catch { res.writeHead(404).end('no ' + p); }
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { srv, base: 'http://127.0.0.1:' + srv.address().port };
}
const served = process.env.BASE ? null : await serve();
const BASE = process.env.BASE || served.base;
// Flags, not environment: the lab runner forwards arguments but not the environment.
//   --out=DIR --cells=N --settle=SEC --times=label:sec,... --zoom=X --w=N --h=N
const FLAG = {};
for (const a of process.argv.slice(2)) { const m = /^--([a-z]+)=(.*)$/.exec(a); if (m) FLAG[m[1]] = m[2]; }
const want = process.argv.slice(2).filter(a => !a.startsWith('-'));
const OUT = FLAG.out || process.env.OUT || resolve(ROOT, '../planet-shots');
const W = +(FLAG.w || process.env.W || 1600), H = +(FLAG.h || process.env.H || 1000);
const CELLS = +(FLAG.cells || process.env.CELLS || 1600);
const ZOOM = +(FLAG.zoom || process.env.ZOOM || 1);
const SETTLE = FLAG.settle || process.env.SETTLE || 2600;
mkdirSync(OUT, { recursive: true });

const log = [];
const say = s => { console.log(s); log.push(s); };
const n2 = (v, d = 2) => (v === undefined || v === null || Number.isNaN(v) || !isFinite(v)) ? '?' : (+v).toFixed(d);
const ex = (v, d = 2) => (v === undefined || v === null || !isFinite(v)) ? '?' : (+v).toExponential(d);

// when to photograph, in simulated seconds from the start of the run
const STRIPS = {
  earth:    [['before', 0], ['1h', 3600], ['6h', 21600]],
  theia:    [['before', 0], ['closing', 2000], ['contact', 3900], ['t+1h', 7500], ['t+5h', 21900], ['t+24h', 90300]],
  headon:   [['before', 0], ['contact', 2900], ['t+1h', 6500], ['t+5h', 20900], ['t+24h', 89300]],
  hitrun:   [['before', 0], ['contact', 2600], ['t+1h', 6200], ['t+5h', 20600], ['t+24h', 89000]],
  moonfall: [['before', 0], ['contact', 3600], ['t+1h', 7200], ['t+5h', 21600], ['t+24h', 90000]],
};
// TIMES=label:sec,label:sec overrides, so one job can stop at five hours and the next carry on
const TIMES = FLAG.times || process.env.TIMES;
const OVERRIDE = TIMES ? TIMES.split(',').map(x => {
  const [a, b] = x.split(':'); return [a, +b];
}) : null;
const stripFor = n => OVERRIDE || STRIPS[n] || STRIPS.theia;

// WebGPU on this box means Vulkan on the real card, which Chrome only reaches with a window on the X display.
// host-room hands a job no DISPLAY, so it is set here; if there is no X server at all the headless path is tried,
// and the adapter is printed either way so a software fallback cannot be mistaken for the GTX 1060.
const ARGS = ['--no-sandbox', '--no-first-run', '--disable-dev-shm-usage', '--ignore-gpu-blocklist', '--enable-gpu',
              '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan',
              `--window-size=${W},${H}`];
const LAUNCH = { protocolTimeout: 900000, timeout: 300000,
                 executablePath: process.env.CHROME || '/usr/bin/google-chrome',
                 // a fresh profile every run: a fixed one is locked by a crashed run's Chrome and the next launch
                 // dies with no message at all, which cost a job
                 userDataDir: process.env.PROFILE || `/tmp/planet-profile-${process.pid}-${Date.now()}` };
let browser = null;
for (const attempt of [
  { headless: false, args: [...ARGS, '--ozone-platform=x11'], env: { ...process.env, DISPLAY: process.env.DISPLAY || ':0' } },
  { headless: 'new', args: ARGS, env: process.env },
]) {
  try { browser = await puppeteer.launch({ ...LAUNCH, ...attempt }); break; }
  catch (e) { say('  could not launch ' + (attempt.headless === false ? 'with a window' : 'headless') + ': ' + String(e).split('\n')[0]); }
}
if (!browser) { say('FATAL no Chrome'); process.exit(1); }
const p = await browser.newPage();
p.setDefaultTimeout(600000);
p.setDefaultNavigationTimeout(300000);
await p.setViewport({ width: W, height: H });
p.on('console', m => { const t = m.text(); if (/error|Error|fail|NaN/.test(t)) say('  page: ' + t.slice(0, 260)); });
p.on('pageerror', e => say('  pageerror: ' + String(e).slice(0, 260)));

const scenes = want.length ? want : ['theia'];
const out = { runs: [] };

for (const name of scenes) {
  const url = `${BASE}/planet.html?scene=${name}&cells=${CELLS}&settle=${SETTLE}`;
  say('');
  say('=== ' + name + '  ' + url);
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction('window.__ready === true', { timeout: 420000 });
  const err = await p.evaluate(() => window.__planetError);
  if (err) { say('FATAL ' + err); continue; }
  if (!await p.evaluate(() => !!(window.__planet && window.__planet.ready))) { say('FATAL no __planet'); continue; }
  say('  adapter ' + JSON.stringify(await p.evaluate(() => window.__planet.info)));

  const st0 = await p.evaluate(() => window.__planet.structures());
  say('  worlds: ' + JSON.stringify(st0.earth));
  if (st0.theia) say('  second: R ' + n2(st0.theia.R_km, 0) + ' km, mass ' + ex(st0.theia.mass) +
                     ' kg, ' + n2(100 * st0.theia.mass / st0.earth.mass, 1) + ' % of the target');

  // frame the action: the camera is the caller's, not the window's
  await p.evaluate(z => window.__planet.camera({ mPerPx: window.__planet.solver().window[2] * 2 / 1600 / z }), ZOOM);

  const files = [];
  let t = 0;
  for (const [label, when] of stripFor(name)) {
    // advanced in slices so no single call to the page runs long enough to trip the protocol timeout
    let left = when - t;
    const sub0 = (await p.evaluate(() => window.__planet.stats(false))).substeps;
    const wall0 = Date.now();
    while (left > 1) {
      const d = Math.min(left, 2000);
      await p.evaluate(x => window.__planet.run(x), d);
      left -= d;
    }
    const wallMs = Date.now() - wall0;
    t = when;
    // the drawing timed on its own, because it is a different question from the stepping
    const drawMs = await p.evaluate(async () => {
      const t0 = performance.now();
      for (let i = 0; i < 4; i++) window.__planet.draw();
      await new Promise(r => requestAnimationFrame(r));
      return (performance.now() - t0) / 4;
    });
    const f = join(OUT, `${name}-${String(files.length)}-${label}.jpg`);
    await p.screenshot({ path: f, type: 'jpeg', quality: 82 });
    files.push(f);
    const s = await p.evaluate(() => window.__planet.stats(false));
    const did = s.substeps - sub0;
    say(`  ${label.padEnd(11)} t=${n2(s.simTime, 0).padStart(6)} s  ${s.substeps.toLocaleString().padStart(8)} substeps  ` +
        `${did ? n2(wallMs / did, 3) : '  -  '} ms a substep by the clock (card says ${n2(s.msPerStep, 3)})  ` +
        `draw ${n2(drawMs, 1)} ms  mean T ${n2(s.meanT, 0)} K  -> ${f}`);
  }
  // the cut-open picture and the heat picture, at the end
  await p.evaluate(() => window.__planet.look({ cut: true }));
  await p.evaluate(() => window.__planet.draw());
  let f = join(OUT, `${name}-cut.jpg`); await p.screenshot({ path: f, type: 'jpeg', quality: 82 }); files.push(f);
  await p.evaluate(() => window.__planet.look({ cut: false, mode: 1 }));
  await p.evaluate(() => window.__planet.draw());
  f = join(OUT, `${name}-inside.jpg`); await p.screenshot({ path: f, type: 'jpeg', quality: 82 }); files.push(f);
  await p.evaluate(() => window.__planet.look({ mode: 0 }));

  // ---- on the single world, the other two things that must be shown ------------------------------------------
  // They go on the `earth` scene because a window carved out of a planet that is already in pieces loses the
  // compression the parent was holding: the solver cannot be handed matter that is already squeezed.
  if (name === 'earth') {
    let cut = null, zoom = null;
    try {
      cut = await p.evaluate(() => window.__planet.cutDemo({ shots: [[0.60, 0.0]] }));
      await p.evaluate(() => window.__planet.draw());
      let g = join(OUT, 'earth-laser.jpg'); await p.screenshot({ path: g, type: 'jpeg', quality: 86 }); files.push(g);
      await p.evaluate(() => window.__planet.look({ mode: 1 }));
      await p.evaluate(() => window.__planet.draw());
      g = join(OUT, 'earth-laser-heat.jpg'); await p.screenshot({ path: g, type: 'jpeg', quality: 86 }); files.push(g);
      await p.evaluate(() => window.__planet.look({ mode: 0 }));
      say('');
      say('  --- the laser');
      say('  ' + n2(cut.watts, 2) + ' W through a ' + n2(cut.spotM / 1000, 1) + ' km spot for ' + cut.seconds + ' s');
      say('  that is ' + ex(cut.cityLaserShortBy) + ' times a 20 TW city-sized beam: a continent is not cut by one');
      for (const sh of cut.shots || []) say('  ' + sh.note + ' | mass book ' + ex(sh.matter.massBook));
    } catch (e) { say('  LASER FAILED: ' + String(e).slice(0, 300)); }
    try {
      zoom = await p.evaluate(() => window.__planet.zoomChain({ deep: 3, cells: 28 }));
      say('');
      say('  --- orbit down to one small thing');
      for (const c of zoom.chain || []) {
        if (c.stoppedAt !== undefined) { say('  stopped at step ' + c.stoppedAt + ': ' + c.why); continue; }
        if (!c.level) { say('  planet   dx ' + n2(c.dx / 1000, 1) + ' km'); continue; }
        say('  ' + String(c.level).padEnd(8) + ' dx ' + (c.dx < 1 ? n2(c.dx * 1000, 0) + ' mm' : n2(c.dx, 2) + ' m') +
            ', ' + Number(c.particles).toLocaleString() + ' particles, window ' + n2(2 * c.halfM, 1) + ' m' +
            (c.book ? ' | mass ' + ex(c.book.mass) + ' momentum ' + ex(c.book.momentum) + ' energy ' + ex(c.book.energy) : ''));
      }
      if (zoom.blast) say('  blast: ' + zoom.blast.note + ' | mass book ' + ex(zoom.blast.matter.massBook));
      for (const w of (zoom.report && zoom.report.windows) || [])
        say('  window ' + w.level.padEnd(8) + ' dt ' + ex(w.dt) + ' s, ' + Number(w.particles).toLocaleString() +
            ' particles' + (w.msPerSubstep ? ', ' + n2(w.msPerSubstep, 2) + ' ms a substep' : '') + (w.slowed ? ', CLOCK SLOWED' : ''));
      await p.evaluate(() => window.__planet.draw());
      const g = join(OUT, 'earth-zoom.jpg'); await p.screenshot({ path: g, type: 'jpeg', quality: 86 }); files.push(g);
    } catch (e) { say('  ZOOM FAILED: ' + String(e).slice(0, 300)); }
    try { writeFileSync(join(OUT, 'earth-lod.json'), JSON.stringify({ cut, zoom }, null, 1)); } catch {}
  }

  const full = await p.evaluate(() => window.__planet.stats(true));
  say('');
  say('  --- the books');
  say('  particles ' + full.particles.toLocaleString() + ', dx ' + n2(full.dx / 1000, 2) + ' km, slab ' +
      n2(full.slabKm, 0) + ' km, stiff ' + full.stiff);
  if (full.drift) say('  drift: energy ' + ex(full.drift.energy) + ', momentum ' + ex(full.drift.momentum) +
                      ' (without the wall ' + ex(full.drift.momentumNoWall) + '), angular ' + ex(full.drift.angular) +
                      ', mass ' + ex(full.drift.mass));
  if (full.energy) say('  energy: kinetic ' + ex(full.energy.ke) + ' J, gravitational ' + ex(full.energy.potential) +
                       ' J, total ' + ex(full.energy.total) + ' J');
  if (full.earthModel) say('  relaxed world: central pressure ' + n2(full.earthModel.PcGPa, 0) + ' GPa against PREM 364 GPa (' +
                           n2(100 * full.earthModel.vsPREM.ratio, 0) + ' %), surface gravity ' +
                           n2(full.earthModel.gSurface, 2) + ' m/s2, escape ' + n2(full.earthModel.escape / 1000, 2) + ' km/s');
  if (full.remnant) say('  after: largest remnant ' + n2(full.remnant.massEarth, 3) + ' Earth masses, disc ' +
                        n2(full.remnant.discLunar, 2) + ' lunar masses (' + n2(100 * full.remnant.discFrac, 2) +
                        ' % of the matter), escaped ' + n2(100 * full.remnant.escapedFrac, 2) + ' %');
  if (full.coreT) say('  core temperature ' + n2(full.coreT, 0) + ' K');
  if (full.levels) say('  windows: ' + JSON.stringify(full.levels.windows));
  out.runs.push({ name, files, stats: full, structures: st0 });
  say('  ' + files.join('\n  '));
}

writeFileSync(join(OUT, 'planet.json'), JSON.stringify(out, null, 1));
writeFileSync(join(OUT, 'planet.log'), log.join('\n'));
say('');
say('pictures in ' + OUT);
await browser.close();
if (served) served.srv.close();
