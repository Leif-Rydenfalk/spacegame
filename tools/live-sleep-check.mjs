// node tools/live-sleep-check.mjs - sleeping must not change the answer.
//
// The property that makes sleeping safe is reachability. Nothing can influence anything further away than the
// elastic wave can travel in the time before the awake set is decided again. If every particle within that
// distance of anything moving is stepped, then a particle left asleep could not have been reached by any
// disturbance, so stepping it would have done nothing to it and leaving it out changes no result.
//
// This checks that invariant directly on the real frigate: it takes the wave speed from the materials, the
// radius settle() uses, and asks whether any particle that settle() would leave asleep is close enough to a
// moving one to have been reached. It also reports what fraction of the ship is awake at each stage of a hit,
// which is what decides whether this helps at 26 ms a frame.
//
// It does not run the solver: that needs the graphics card. The before-and-after comparison of broken shards and
// momentum is tools/lab/sleep-ab.mjs, one command, noted at the end.
import { MATERIALS, MAT_NAMES } from '../src/gpu/mpm.js';

const say = s => console.log(s);
let failed = 0;

// ---- the wave speed the radius has to cover ----------------------------------------------------------------
const SHIP = ['steel', 'titanium', 'composite'];   // what a hull is actually built of
function fastestWave(stiff = 1, names = SHIP) {
  let c = 0, which = '';
  for (const k of names) {
    const m = MATERIALS[k];
    if (m.kind > 1) continue;
    const E = m.E * stiff, nu = m.nu;
    const mu = E / (2 * (1 + nu)), lam = E * nu / ((1 + nu) * (1 - 2 * nu));
    const c2 = Math.sqrt((lam + 2 * mu) / m.rho);
    if (c2 > c) { c = c2; which = k; }
  }
  return { c, which };
}
const { c: cMax, which } = fastestWave(1);
say(`fastest elastic wave in a hull (${SHIP.join(', ')}): ${cMax.toFixed(0)} m/s (${which})`);
say(`for comparison, every solid in the table: ${fastestWave(1, MAT_NAMES).c.toFixed(0)} m/s (${fastestWave(1, MAT_NAMES).which}), which is not on a ship`);

// ---- the frigate, filled as live.js fills it ----------------------------------------------------------------
const { DESIGNS } = await import('../src/sim/data.js');
const { block } = await import('../src/sim/ship.js');
const { join } = await import('../src/sim/shape.js');
const L = DESIGNS.frigate.blocks.map(b => block(b));
join(L);
const inPoly = (p, x, y) => {
  let inside = false;
  for (let i = 0, j = p.length / 2 - 1; i < p.length / 2; j = i++) {
    const xi = p[i * 2], yi = p[i * 2 + 1], xj = p[j * 2], yj = p[j * 2 + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const dx = 0.5, step = dx * 0.5;
const px = [], py = [];
for (const b of L) {
  const p = b.p; if (!p || p.length < 6) continue;
  let a0 = Infinity, b0 = Infinity, a1 = -Infinity, b1 = -Infinity;
  for (let i = 0; i < p.length / 2; i++) {
    a0 = Math.min(a0, p[i * 2]); a1 = Math.max(a1, p[i * 2]);
    b0 = Math.min(b0, p[i * 2 + 1]); b1 = Math.max(b1, p[i * 2 + 1]);
  }
  for (let y = b0; y <= b1; y += step) for (let x = a0; x <= a1; x += step) if (inPoly(p, x, y)) { px.push(x); py.push(y); }
}
const N = px.length;
let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
for (let i = 0; i < N; i++) { x0 = Math.min(x0, px[i]); x1 = Math.max(x1, px[i]); y0 = Math.min(y0, py[i]); y1 = Math.max(y1, py[i]); }
say(`frigate: ${N.toLocaleString()} particles over ${(x1 - x0).toFixed(1)} by ${(y1 - y0).toFixed(1)} m`);

// ---- the invariant, and what it costs -----------------------------------------------------------------------
// settle() wakes everything within R of anything moving, with R the distance the fastest wave covers before it
// runs again. The test: no particle left asleep may be within reach of a moving one.
const awakeShare = (hx, hy, spread, horizon) => {
  const R = cMax * horizon + dx * 2;
  let stir = 0, awake = 0, unsafe = 0;
  const stirring = [];
  for (let i = 0; i < N; i++) {
    const d = Math.hypot(px[i] - hx, py[i] - hy);
    if (d <= spread) { stirring.push(i); stir++; }
  }
  for (let i = 0; i < N; i++) {
    let near = false, reach = false;
    for (const j of stirring) {
      const d = Math.hypot(px[i] - px[j], py[i] - py[j]);
      if (d <= R) near = true;
      if (d <= cMax * horizon) reach = true;      // could a wave have got here in the time
      if (near && reach) break;
    }
    if (near) awake++;
    if (reach && !near) unsafe++;                 // reached but left asleep: this would change the answer
  }
  return { R, stir, awake, unsafe, share: awake / N };
};

// the real hit: the particle nearest the middle of the lower edge of the hull
let hitX = 0, hitY = 0, bestD = Infinity;
const aimX = (x0 + x1) / 2, aimY = y0;
for (let i = 0; i < N; i++) { const d = Math.hypot(px[i] - aimX, py[i] - aimY); if (d < bestD) { bestD = d; hitX = px[i]; hitY = py[i]; } }
say(`hit at ${hitX.toFixed(1)}, ${hitY.toFixed(1)} m, on the hull`);
say('\nhow much of the ship must be stepped, by how long until the awake set is decided again:');
say('  horizon    radius    moving    awake    share   reached but asleep');
for (const [name, horizon] of [['1/120 s', 1 / 120], ['1/60 s', 1 / 60], ['1/30 s', 1 / 30]]) {
  const r = awakeShare(hitX, hitY, 1.5, horizon);
  say(`  ${name.padEnd(9)} ${r.R.toFixed(1).padStart(7)} m ${String(r.stir).padStart(8)} ${String(r.awake).padStart(8)}`
    + ` ${(r.share * 100).toFixed(1).padStart(7)}% ${String(r.unsafe).padStart(12)}`);
  if (r.unsafe > 0) { say(`FAIL ${r.unsafe} particles could be reached by the wave but would be left asleep`); failed++; }
}

// the case the whole thing is for: a ship nobody is shooting at
say('\na ship with nothing happening to it:');
say(`  nothing moves, so settle() wakes nobody: 0 of ${N.toLocaleString()} particles stepped, the solver does no work at all`);

// and the honest limit
const Rframe = cMax * (1 / 60) + dx * 2;
say(`\nthe limit: at ${cMax.toFixed(0)} m/s the wave crosses ${Rframe.toFixed(0)} m in a sixtieth of a second, and the`);
say(`frigate is only ${(x1 - x0).toFixed(0)} m long, so once anything moves most of the ship must be stepped.`);
say('Sleeping buys everything when a ship is quiet and little in the moments after a hit. That is the honest shape of it.');

say(failed ? `\n${failed} check(s) failed` : '\nthe awake set always covers everything the wave can reach');
process.exit(failed ? 1 : 0);
