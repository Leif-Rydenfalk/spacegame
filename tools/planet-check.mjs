// tools/planet-check: the parts of the planet work that can be proved without a graphics card.
//   node tools/planet-check.mjs
// It checks the handover arithmetic in src/matter/levels.js (what a coarser or finer window does to mass,
// momentum and energy), the step ladder each level would need, what law.js says a city-sized laser does, and
// the relaxed world against PREM. It does NOT touch the solver or the drawing: those need the GPU and are
// proved by tools/planet-shots.mjs.

import { bucketise, LEVELS, waveSpeed, levelOf } from '../src/matter/levels.js';
import { LAW, beam, state, pressure, spot } from '../src/matter/law.js';
import * as W from '../src/planet/worlds.js';
import { MATERIALS, MAT_ID, MAT_NAMES } from '../src/gpu/mpm.js';

let bad = 0;
const ok = (name, got, want, tol) => {
  const pass = Math.abs(got - want) <= tol;
  if (!pass) bad++;
  console.log(`  ${pass ? 'ok  ' : 'FAIL'} ${name.padEnd(46)} ${got.toExponential(3)}  (want ${want.toExponential(3)} +- ${tol.toExponential(1)})`);
};
const e3 = v => (+v).toExponential(3);

// ---- a synthetic body, with real structure in its velocity and heat so coarsening has something to lose ------
function body(n, R, seed = 1) {
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const o = { n: 0, x: [], y: [], vx: [], vy: [], T: [], dmg: [], mat: [], part: [], m: [] };
  const vol = 1;
  while (o.n < n) {
    const a = rnd() * Math.PI * 2, r = R * Math.sqrt(rnd());
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    const mat = r < R * 0.5 ? MAT_ID.core : MAT_ID.mantle;
    const m = MATERIALS[MAT_NAMES[mat]].rho * vol;
    // spin, plus a short-wavelength wobble that a coarser cell cannot hold: that is the part that must become heat
    o.x.push(x); o.y.push(y);
    o.vx.push(-y * 1e-3 + 40 * Math.sin(x * 7e-6) + 25 * (rnd() - 0.5));
    o.vy.push(x * 1e-3 + 40 * Math.cos(y * 7e-6) + 25 * (rnd() - 0.5));
    o.T.push(300 + 4000 * (1 - r / R));
    o.dmg.push(rnd() * 0.3);
    o.mat.push(mat); o.part.push(1); o.m.push(m);
    o.n++;
  }
  for (const k of ['x', 'y', 'vx', 'vy', 'T', 'dmg', 'm']) o[k] = Float64Array.from(o[k]);
  o.mat = Uint8Array.from(o.mat); o.part = Uint16Array.from(o.part);
  return o;
}

console.log('--- handover: what a window hands to the one outside or inside it -------------------------------');
{
  const R = 6.371e6, src = body(60000, R);
  let M = 0, PX = 0, PY = 0, KE = 0, HEAT = 0;
  for (let i = 0; i < src.n; i++) {
    M += src.m[i]; PX += src.m[i] * src.vx[i]; PY += src.m[i] * src.vy[i];
    KE += 0.5 * src.m[i] * (src.vx[i] ** 2 + src.vy[i] ** 2);
    HEAT += src.m[i] * LAW[MAT_NAMES[src.mat[i]]].cp * src.T[i];
  }
  console.log(`  body: ${src.n} particles, mass ${e3(M)} kg, kinetic ${e3(KE)} J, heat ${e3(HEAT)} J`);
  for (const cell of [R / 40, R / 12, R / 4]) {
    const b = bucketise(src, null, cell, [-R * 1.1, -R * 1.1]);
    let m2 = 0, px2 = 0, py2 = 0, ke2 = 0, heat2 = 0;
    for (const k of b.buckets) {
      const cp = LAW[MAT_NAMES[k.mat]].cp;
      m2 += k.mass; px2 += k.mass * k.vx; py2 += k.mass * k.vy;
      ke2 += 0.5 * k.mass * (k.vx * k.vx + k.vy * k.vy);
      heat2 += k.mass * cp * k.T;
    }
    console.log(`\n  coarsened onto cells of ${(cell / 1000).toFixed(0)} km -> ${b.buckets.length} cells`);
    ok('mass', (m2 - M) / M, 0, 1e-12);
    ok('momentum x', (px2 - PX) / Math.abs(PX), 0, 1e-12);
    ok('momentum y', (py2 - PY) / Math.abs(PY), 0, 1e-12);
    // the motion a coarser cell cannot hold is not dropped, it is turned into heat
    ok('kinetic + heat', (ke2 + heat2 - KE - HEAT) / (KE + HEAT), 0, 1e-12);
    console.log(`       of ${e3(KE)} J of motion, ${e3(b.lostKE)} J (${(100 * b.lostKE / KE).toFixed(2)} %) was below the cell size and became heat`);
  }
}

console.log('\n--- the step every level needs, and what that costs ---------------------------------------------');
{
  console.log('  level      dx            wave speed     time step      substeps for 1 s of real time');
  for (let i = 1; i < LEVELS.length; i++) {
    const L = LEVELS[i], c = waveSpeed('mantle', 1), dt = 0.3 * L.dx / (c + 600);
    console.log(`  ${L.name.padEnd(9)} ${L.dx.toExponential(2).padStart(10)} m  ${c.toFixed(0).padStart(8)} m/s  ${dt.toExponential(2).padStart(10)} s  ${Math.ceil(1 / dt).toLocaleString().padStart(14)}`);
  }
  console.log('  (mantle rock at stiff 1: the real 7.8 km/s elastic wave, nothing scaled)');
  const dtT = 0.3 * LEVELS[7].dx / (waveSpeed('mantle', 1) + 600);
  console.log('  so a toilet costs ' + Math.ceil(1e-3 / dtT).toLocaleString() + ' substeps for a millisecond, and a planet 1 substep a second:');
  console.log('  seven windows of the same solver, ' + Math.round((0.3 * LEVELS[1].dx / (waveSpeed('mantle', 1) + 600)) / dtT).toLocaleString() + ' times apart in step length.');
}

console.log('\n--- a city-sized laser, straight out of law.js beam() -------------------------------------------');
{
  console.log('  POWER is not what cuts rock: intensity is. The same 20 TW through different spots:');
  console.log('    spot        intensity        surface      boiled off       trench deepens      a 1 km trench');
  for (const r of [2, 5, 10, 30, 100, 300, 1000]) {
    const A = Math.PI * r * r, w = 2e13;
    const b = beam(LAW.basalt, w, r, 1, 290, r);
    const per = b.deep > 1e-9 ? (1000 / b.deep) : Infinity;
    console.log(`    ${(2 * r).toString().padStart(5)} m  ${(w / A).toExponential(2).padStart(10)} W/m2  ${b.T.toFixed(0).padStart(6)} K  ` +
                `${e3(b.kg + b.melt).padStart(10)} kg/s  ${b.deep.toExponential(2).padStart(10)} m/s  ` +
                (isFinite(per) ? (per < 86400 ? (per / 60).toFixed(1) + ' min' : (per / 86400).toFixed(1) + ' days') : 'never'));
  }
  console.log('  So a continent is cut by a TIGHT beam, not a wide one. law.js spot() says how tight is possible:');
  for (const [D, z] of [[10, 1e6], [10, 1e7], [30, 1e7]]) {
    const sp = spot(D, 1.06e-6, z);
    console.log(`    a ${D} m mirror at ${(z / 1000).toFixed(0)} km puts 1.06 um light into a ${(2 * sp).toFixed(1)} m spot`);
  }
}

console.log('\n--- the relaxed world against the real one ------------------------------------------------------');
{
  for (const stiff of [1, 1.5, 2, 3, 6]) {
    const s = W.earth({ nr: 110, iters: 22, stiff });
    const pm = Math.min(W.pMaxOf(W.moduli('mantle', stiff).k2), W.pMaxOf(W.moduli('core', stiff).k2));
    console.log(`  stiff ${String(stiff).padStart(2)}: central pressure ${(s.Pc / 1e9).toFixed(0).padStart(4)} GPa of PREM's 364, ` +
                `compression ${(1 / s.J[0]).toFixed(2)}x of the real 1.79x, density there ${s.rhoC.toFixed(0).padStart(5)} of 13090, ` +
                `surface gravity ${s.gSurface.toFixed(2)}, escape ${(s.escape / 1000).toFixed(2)} km/s of 11.19, ` +
                `slab mass ${(s.mass / W.ME).toFixed(3)} Earths` + (s.collapsed ? '  COLLAPSED' : '') +
                `, the mantle law gives out above ${(pm / 1e9).toFixed(0)} GPa`);
  }
  console.log('  the kernel law is P = -(lambda+mu) ln(J)/J, whose greatest value is e*(lambda+mu). Above that');
  console.log('  nothing holds matter up at all. With law.js\'s `mantle` and `core` that ceiling is high enough at');
  console.log('  stiff 1, which is why the planet is built with the real constants; with the old `rock` it was 130 GPa.');
}

console.log('\n--- what law.js says the inside of the Earth should be ------------------------------------------');
{
  const core = LAW.core, mant = LAW.mantle;
  for (const [n, a, rho, T] of [['inner core', core, 13090, 5400], ['core top', core, 9900, 4000], ['mantle base', mant, 5560, 3700]]) {
    const e = a.cp * T;
    console.log(`  ${n.padEnd(12)} rho ${rho} at ${T} K -> law.js pressure ${(pressure(a, rho, e) / 1e9).toFixed(0)} GPa ` +
                `(PREM: ${n === 'inner core' ? 364 : n === 'core top' ? 329 : 136} GPa), state ${JSON.stringify(state(a, e))}`);
  }
}

console.log('\n' + (bad ? bad + ' CHECKS FAILED' : 'all checks passed'));
process.exit(bad ? 1 : 0);
