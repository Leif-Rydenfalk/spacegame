// Drives tools/live-page.html headless and photographs it. The pictures are the point: the numbers only say
// the solver ran, the pictures say whether it looks like a ship being cut in two and a rock being broken.
//
//   BASE=http://127.0.0.1:5241 OUT=/tmp/live-shots node tools/live-check.mjs [ship] [rock]
import puppeteer from 'puppeteer-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE || 'http://127.0.0.1:5241';
const OUT = process.env.OUT || '/tmp/live-shots';
const W = +(process.env.W || 1600), H = +(process.env.H || 1000);
const want = process.argv.slice(2).filter(a => !a.startsWith('-'));
// SHORT trims the strip to three frames and asks the page for a coarser mesh. It is for confirming that a
// scene is visible and moving at all, which is a different question from how it looks, and it has to finish
// on a machine that is already busy.
const SHORT = !!process.env.SHORT;
const QUAL = process.env.QUAL;
const pick = n => !want.length || want.includes(n);
mkdirSync(OUT, { recursive: true });

const log = [];
const say = s => { console.log(s); log.push(s); };
const num = (v, d = 2) => (v === undefined || v === null || Number.isNaN(v) ? '?' : (+v).toFixed(d));

const browser = await puppeteer.launch({
  headless: false,
  protocolTimeout: 600000,
  timeout: 300000,
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  userDataDir: process.env.PROFILE || '/tmp/live-check-profile',
  args: ['--no-sandbox', '--no-first-run', '--disable-dev-shm-usage', '--ignore-gpu-blocklist', '--enable-gpu',
         '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan', '--ozone-platform=x11',
         `--window-size=${W},${H}`],
});
const p = await browser.newPage();
p.setDefaultTimeout(300000);
p.setDefaultNavigationTimeout(300000);
await p.setViewport({ width: W, height: H });
p.on('console', m => { const t = m.text(); if (/error|Error|fail/.test(t)) say('  page: ' + t.slice(0, 220)); });
p.on('pageerror', e => say('  pageerror: ' + String(e).slice(0, 220)));

await p.goto(BASE + '/tools/live-page.html' + (QUAL ? '?q=' + QUAL : ''), { waitUntil: 'domcontentloaded' });
await p.waitForFunction('window.LIVE_READY || window.LIVE_ERROR', { timeout: 300000 });
const err = await p.evaluate(() => window.LIVE_ERROR);
if (err) { say('FATAL ' + err); await browser.close(); process.exit(1); }

const adapter = await p.evaluate(async () => {
  const a = await navigator.gpu.requestAdapter();
  return a ? { ...a.info, ts: a.features.has('timestamp-query') } : null;
});
say('adapter ' + JSON.stringify(adapter));

const shot = async (name, i) => {
  const f = join(OUT, `${name}-${i}.jpg`);
  await p.screenshot({ path: f, type: 'jpeg', quality: 76 });
  return f;
};

// A film strip: the same scene photographed as it comes apart, so the sequence can be judged and not just a pose.
async function strip(name, setup, shots) {
  say('');
  say(`--- ${name}`);
  await p.evaluate(n => window.LIVE.load(n), name);
  await p.evaluate(s => window.LIVE.hit(...s), setup);
  const files = [];
  let k = 0;
  // The placement texture is filled by the readback, so the frame at rest is taken after one step of ten
  // microseconds. Nothing moves in that time (a 2.6 km/s round covers 26 mm); it only gets the real placements in.
  await p.evaluate(() => window.LIVE.advance(1e-5));
  files.push(await shot(name, k++));                 // before
  const list = SHORT ? [shots[1], shots[Math.floor(shots.length / 2)], shots[shots.length - 1]] : shots;
  for (const dt of list) {
    // sliced so no single evaluate runs long enough to trip the protocol timeout
    const slice = Math.max(1e-6, dt / 8);
    for (let left = dt; left > 1e-9;) { const d = Math.min(left, slice); await p.evaluate(x => window.LIVE.advance(x), d); left -= d; }
    files.push(await shot(name, k++));
  }
  const place = await p.evaluate(() => {
    const r = window.LIVE.lastResult(); if (!r) return null;
    let n = 0, sx = 0, sy = 0, sd = 0, bad = 0, mn = 1e9, mx = -1e9;
    for (let i = 0; i < r.n; i++) {
      if (r.mass[i] <= 0) continue;
      n++; sx += r.x[i]; sy += r.y[i]; sd += r.dmg[i];
      const a = r.m[i * 4], d = r.m[i * 4 + 3];
      if (!isFinite(a) || !isFinite(r.x[i])) bad++;
      mn = Math.min(mn, a); mx = Math.max(mx, a);
    }
    return { n, cx: sx / n, cy: sy / n, dmg: sd / n, bad, m00min: mn, m00max: mx };
  });
  if (place) say('    placements: ' + place.n + ' live shards, centre ' + num(place.cx) + ', ' + num(place.cy) +
                 ', mean damage ' + num(place.dmg, 3) + ', m00 ' + num(place.m00min, 3) + ' to ' + num(place.m00max, 3) +
                 (place.bad ? ', ' + place.bad + ' NOT FINITE' : ''));
  const st = await p.evaluate(() => window.LIVE.stats());
  const pc = await p.evaluate(() => window.LIVE.pieces());
  say(`    ${st.particles.toLocaleString()} particles, ${st.shards} shards, quality ${st.quality}, ${num(st.gpuMs)} ms a frame on the GPU`);
  if (st.step) say(`    ${st.step.steps} substeps a frame, ${num(st.step.ms)} ms of wall clock`);
  const big = pc.filter(q => q.n > 1).sort((a, b) => b.mass - a.mass);
  say(`    ${pc.length} separate pieces, ${big.length} of more than one shard; largest ${num(big[0] ? big[0].mass / 1000 : 0)} t`);
  if (st.gravity) say(`    self gravity: surface ${st.gravity.realSurfaceG.toExponential(2)} m/s2 real, boosted ${st.gravity.boost}x, escape ${num(st.gravity.escape, 3)} m/s`);
  say('    ' + files.join('\n    '));
  return { name, files, st, pieces: pc };
}

const out = { runs: [] };
// a 30 mm autocannon slug: 0.4 kg at 1100 m/s, hitting the rock off centre so it chips rather than splits
if (pick('rock')) out.runs.push(await strip('rock', [-24, 2, 1400, 0, 1.2, 0.22, 'steel'], [0.004, 0.01, 0.03, 0.08, 0.2, 0.5, 1.2]));
// a railgun slug through a frigate amidships: it has to cut the ship in two, not dent it
if (pick('ship')) out.runs.push(await strip('ship', [0, -26, 0, 2600, 90, 0.5, 'steel'], [0.002, 0.006, 0.015, 0.04, 0.1, 0.25, 0.6]));

writeFileSync(join(OUT, 'live.json'), JSON.stringify(out, null, 1));
writeFileSync(join(OUT, 'live.log'), log.join('\n'));
say('');
say('pictures in ' + OUT);
await browser.close();
