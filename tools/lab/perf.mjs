// tools/lab/perf: how long a step of each sandbox scene takes, with no browser anywhere.
//   node tools/lab/perf.mjs [seconds] [--out=perf.json] [--vs=older.json] [--scenes=battle,close]
//
// It builds every sandbox scene, runs it for N seconds of game time, and prints the median, the 95th
// percentile, the worst single step and which part of the step was worst. Then it writes the numbers to JSON
// so the next run can be held against this one -- a change that makes the battle scene 20 % slower should be
// something you read in a diff, not something you notice months later.
//
// WHAT IT CAN AND CANNOT SPLIT, SAID UP FRONT. The tool wraps methods on its OWN World instance at runtime, so
// it needs no change to src/sim/world.js. That reaches metal, contacts, shots, chunks, guns, stream and
// second. It cannot reach think() (the ai), systems() or signals(), because those are module imports and an
// ES module's exports cannot be wrapped from outside. Their time shows up together as `ai+systems+signals`.
// Three begin/end pairs in world.js would separate them; the lines are in the report that came with this file.

import { World, DT } from '../../src/sim/world.js';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const FLAG = {};
for (const a of argv) { const m = /^--([a-z]+)=(.*)$/.exec(a); if (m) FLAG[m[1]] = m[2]; }
const SECONDS = +(argv.find(a => !a.startsWith('--')) || 6);
const OUT = resolve(FLAG.out || 'perf.json');
const SCENES = (FLAG.scenes || ',close,battle,hunt,empty').split(',');

// the methods of World that can be timed from outside, and the section each belongs to
const WRAP = {
  metal: 'metal', contacts: 'contacts', stepShots: 'shots', stepChunks: 'chunks',
  guns: 'shots', stream: 'stream', second: 'second', blast: 'blast',
};

const n2 = (v, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '  -  ');
const pct = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];

function run(scn, seconds) {
  const W = new World({ seed: 7 });
  try { W.begin(scn); } catch (e) { return { scn, error: String(e && e.message || e) }; }

  // wrap on the instance: world.js is not touched
  const acc = {};
  for (const [fn, sec] of Object.entries(WRAP)) {
    if (typeof W[fn] !== 'function') continue;
    const orig = W[fn].bind(W);
    acc[sec] = 0;
    W[fn] = (...a) => { const t = performance.now(); const r = orig(...a); acc[sec] += performance.now() - t; return r; };
  }

  const steps = Math.max(1, Math.round(seconds / DT));
  const ms = new Float64Array(steps);
  const per = {};                                   // section -> total ms over the run
  let worstStep = -1, worstMs = 0, worstSec = null;

  // one warm step first, so the first-call cost of everything is not counted as a spike
  W.step(DT);
  for (const k in acc) acc[k] = 0;

  for (let i = 0; i < steps; i++) {
    for (const k in acc) acc[k] = 0;
    const t0 = performance.now();
    W.step(DT);
    const d = performance.now() - t0;
    ms[i] = d;
    let named = 0, top = null, topMs = 0;
    for (const k in acc) { const v = acc[k]; per[k] = (per[k] || 0) + v; named += v; if (v > topMs) { topMs = v; top = k; } }
    const rest = Math.max(0, d - named);
    per['ai+systems+signals'] = (per['ai+systems+signals'] || 0) + rest;
    if (rest > topMs) { top = 'ai+systems+signals'; topMs = rest; }
    if (d > worstMs) { worstMs = d; worstStep = i; worstSec = top; }
  }

  const sorted = Array.from(ms).sort((a, b) => a - b);
  let nodes = 0, awake = 0;
  for (const s of W.ships) if (s.lat) { nodes += s.lat.n; if (s.lat.awake > 0) awake += s.lat.n; }
  const total = sorted.reduce((a, b) => a + b, 0);
  const rows = Object.entries(per).map(([k, v]) => ({ name: k, ms: v / steps, share: 100 * v / Math.max(1e-9, total) }))
    .sort((a, b) => b.ms - a.ms);

  return {
    scn: scn || '(default)', steps, seconds,
    p50: pct(sorted, 0.5), p95: pct(sorted, 0.95), worst: worstMs, worstStep, worstSection: worstSec,
    mean: total / steps,
    ships: W.ships.length, rocks: W.rocks.length, chunks: W.c.n, nodes, awake, shots: (W.s && W.s.n) || 0,
    sections: rows,
  };
}

console.log(`--- a step of each sandbox scene, ${SECONDS} s of game time, no browser -------------------------`);
console.log(`    a frame has ${(DT * 1000).toFixed(1)} ms in it; anything at or over that is the sim alone missing the frame`);
const out = { at: new Date().toISOString(), seconds: SECONDS, dtMs: DT * 1000, node: process.version, scenes: {} };
let slow = 0;

for (const scn of SCENES) {
  const r = run(scn, SECONDS);
  const name = r.scn;
  if (r.error) { console.log(`\n  ${name}: FAILED TO BUILD -- ${r.error}`); continue; }
  out.scenes[name] = r;
  const over = r.p50 >= DT * 1000;
  if (over) slow++;
  console.log(`\n  ${name}  (${r.ships} ships, ${r.rocks} rocks, ${r.nodes} lattice nodes, ${r.awake} of them awake)`);
  console.log(`    median ${n2(r.p50)} ms   95 % ${n2(r.p95)} ms   worst ${n2(r.worst)} ms at step ${r.worstStep}` +
              (over ? '   OVER THE FRAME BUDGET ON ITS OWN' : ''));
  console.log(`    the worst step was mostly ${r.worstSection}`);
  for (const s of r.sections) {
    if (s.ms < 0.002) continue;
    console.log('      ' + s.name.padEnd(22) + n2(s.ms) + ' ms a step   ' + s.share.toFixed(1).padStart(5) + ' %');
  }
}

// ---- against an older run ------------------------------------------------------------------------------
if (FLAG.vs && existsSync(FLAG.vs)) {
  const old = JSON.parse(readFileSync(FLAG.vs, 'utf8'));
  console.log('\n--- against ' + FLAG.vs + ' (' + (old.at || 'unknown date') + ') ------------------------------');
  for (const k in out.scenes) {
    const a = old.scenes && old.scenes[k], b = out.scenes[k];
    if (!a) { console.log('  ' + k.padEnd(10) + ' new'); continue; }
    const d = (b.p50 - a.p50) / Math.max(1e-9, a.p50) * 100;
    const mark = d > 10 ? '  SLOWER' : d < -10 ? '  faster' : '';
    console.log('  ' + k.padEnd(10) + n2(a.p50) + ' -> ' + n2(b.p50) + ' ms median  ' +
                (d >= 0 ? '+' : '') + d.toFixed(1) + ' %' + mark);
  }
} else if (FLAG.vs) {
  console.log('\n  (no older run at ' + FLAG.vs + ' to compare with)');
}

writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log('\n  written to ' + OUT + '   -- run again with --vs=' + OUT + ' to see what moved');
if (slow) console.log('  ' + slow + ' scene(s) cannot make a frame on the simulation alone, before anything is drawn');
process.exit(0);
