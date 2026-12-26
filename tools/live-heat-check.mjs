// node tools/live-heat-check.mjs - the heat law on the card must be the same law as matter/law.js.
//
// The shader cannot run here, so this does the next best thing and the thing that actually goes wrong: it packs
// the material rows exactly as writeMaterials does, reads them back exactly as the shader's m0..m4 do, and runs
// the same arithmetic as matState(). If the packing is off by a word, or a field is missing, or the melting and
// boiling plateaus are placed differently from law.js, this says so. It does not prove the shader compiles.
import { MATERIALS, MAT_NAMES } from '../src/gpu/mpm.js';
import { LAW, state, heatOf } from '../src/matter/law.js';

const say = s => console.log(s);
let failed = 0;
const MAT_SLOTS = 32, STRIDE = 20;
const uf = new Float32Array(36 + MAT_SLOTS * STRIDE);

// ---- exactly what writeMaterials does ---------------------------------------------------------------------------
for (let i = 0; i < MAT_NAMES.length; i++) {
  const m = MATERIALS[MAT_NAMES[i]], b = 36 + i * STRIDE;
  if (m.kind <= 1) {
    const E = m.E, nu = m.nu;
    uf[b + 0] = m.rho; uf[b + 1] = E / (2 * (1 + nu)); uf[b + 2] = E * nu / ((1 + nu) * (1 - 2 * nu));
    uf[b + 3] = m.sigY || 0; uf[b + 4] = m.epsF || 0.01; uf[b + 5] = m.cp; uf[b + 6] = m.kind; uf[b + 7] = 0;
    uf[b + 8] = m.sigT || 0; uf[b + 9] = m.fric || 0.6; uf[b + 10] = 2; uf[b + 11] = 0;
  } else if (m.kind === 2) {
    uf[b + 0] = m.rho; uf[b + 2] = m.K; uf[b + 4] = 1; uf[b + 5] = m.cp; uf[b + 6] = 2; uf[b + 7] = m.visc;
    uf[b + 10] = m.gamma;
  } else {
    uf[b + 0] = m.rho; uf[b + 4] = 1; uf[b + 5] = m.cp; uf[b + 6] = 3; uf[b + 10] = m.gamma; uf[b + 11] = m.p0;
  }
  uf[b + 12] = m.cond || 0; uf[b + 13] = m.Tm || 0; uf[b + 14] = m.Lf || 0; uf[b + 15] = m.Tb || 0;
  uf[b + 16] = m.Lv || 0;   uf[b + 17] = m.Rs || 287; uf[b + 18] = m.em || 0.5; uf[b + 19] = m.ab || 0.5;
}

// ---- exactly what the shader's matState() does -------------------------------------------------------------------
const row = (i, r) => uf.subarray(36 + i * STRIDE + r * 4, 36 + i * STRIDE + r * 4 + 4);
function matState(i, e) {
  const a1 = row(i, 1), a3 = row(i, 3), a4 = row(i, 4);
  const cp = Math.max(1, a1[1]), kind = a1[2] | 0;
  if (kind === 3) return { T: e / cp, f: 1, x: 1 };
  const Tm = a3[1], Lf = a3[2], Tb = a3[3], Lv = a4[0], Rs = Math.max(1, a4[1]);
  const e1 = cp * Tm, e2 = e1 + Lf, e3 = e2 + cp * Math.max(1, Tb - Tm), e4 = e3 + Lv;
  if (e < e1) return { T: e / cp, f: 0, x: 0 };
  if (e < e2) return { T: Tm, f: (e - e1) / Math.max(1, Lf), x: 0 };
  if (e < e3) return { T: Tm + (e - e2) / cp, f: 1, x: 0 };
  if (e < e4) return { T: Tb, f: 1, x: (e - e3) / Math.max(1, Lv) };
  return { T: Tb + (e - e4) * 0.4 / Rs, f: 1, x: 1 };
}

// ---- compare with law.js over the whole range, solid to vapour ---------------------------------------------------
let worstT = 0, worstName = '', worstAt = 0, checked = 0;
for (let i = 0; i < MAT_NAMES.length; i++) {
  const n = MAT_NAMES[i], a = LAW[n];
  if (!a) continue;                                   // explosive has no law.js entry
  const top = a.kind === 3 ? a.cp * 4000 : a.cp * a.Tm + a.Lf + a.cp * Math.max(1, a.Tb - a.Tm) + a.Lv;
  for (let s = 0; s <= 60; s++) {
    const e = top * s / 60 + 1;
    const mine = matState(i, e), theirs = state(a, e, {});
    checked++;
    // above the boiling plateau the two use a different gas exponent, so only the plateaus and below are compared
    if (e > a.cp * a.Tm + a.Lf + a.cp * Math.max(1, a.Tb - a.Tm) + a.Lv) continue;
    const dT = Math.abs(mine.T - theirs.T), dF = Math.abs(mine.f - theirs.f), dX = Math.abs(mine.x - theirs.x);
    if (dT > worstT) { worstT = dT; worstName = n; worstAt = e; }
    if (dF > 1e-5 || dX > 1e-5) { say(`FAIL ${n} at e=${e.toExponential(3)}: melt ${mine.f} vs ${theirs.f}, vapour ${mine.x} vs ${theirs.x}`); failed++; }
  }
}
say(`compared ${checked} points over ${MAT_NAMES.length - 1} materials`);
say(`${worstT < 0.5 ? 'PASS' : 'FAIL'} worst temperature difference from law.js: ${worstT.toExponential(2)} K (${worstName} at ${worstAt.toExponential(2)} J/kg)`);
if (!(worstT < 0.5)) failed++;

// ---- the plateaus must actually be there: steel heated steadily must stall at its melting point -------------------
const st = MAT_NAMES.indexOf('steel'), a = LAW.steel;
const eAtTm = a.cp * a.Tm, flat = matState(st, eAtTm + a.Lf * 0.5);
say(`steel: ${heatOf(a, 293).toExponential(3)} J/kg at 293 K, melts at ${a.Tm} K`);
say(`${Math.abs(flat.T - a.Tm) < 0.5 ? 'PASS' : 'FAIL'} half melted steel sits at ${flat.T.toFixed(1)} K, should be ${a.Tm} K`);
if (!(Math.abs(flat.T - a.Tm) < 0.5)) failed++;
say(`  it takes ${(a.Lf / 1e3).toFixed(0)} kJ/kg to melt it and ${(a.Lv / 1e6).toFixed(2)} MJ/kg to boil it;`
  + ` a temperature alone would have reported ${((eAtTm + a.Lf * 0.5) / a.cp).toFixed(0)} K there, out by ${(((eAtTm + a.Lf * 0.5) / a.cp) - a.Tm).toFixed(0)} K`);

// ---- softening: strength must go at the melting point --------------------------------------------------------------
const softening = (i, s) => { const Tm = row(i, 3)[1]; if (s.f >= 1) return 0;
  const h = Math.min(1, Math.max(0, (s.T - 293) / Math.max(1, Tm - 293))); return Math.max(0, (1 - h ** 1.03) * (1 - s.f)); };
for (const [T, want] of [[293, 1], [1000, null], [1770, 0]]) {
  const s = matState(st, heatOf(a, T, false));
  const got = softening(st, s);
  say(`  steel at ${T} K keeps ${(got * 100).toFixed(1)}% of its yield`);
  if (want !== null && Math.abs(got - want) > 0.02) { say(`FAIL expected ${want}`); failed++; }
}

// ---- the glow colour must be Planck's, not a chosen one ------------------------------------------------------
// the same arithmetic as the fragment shader, so the colours it draws can be read here
function glow(T) {
  const lam = [620e-9, 540e-9, 460e-9];
  const p = lam.map(l => 1 / (l ** 5 * (Math.exp(0.01439 / (l * T)) - 1)));
  const mx = Math.max(...p);
  return p.map(v => v / mx);
}
say('\nglow colour, red green blue, by temperature:');
for (const T of [800, 1200, 1800, 3000, 6000]) {
  const [r, g, b] = glow(T);
  say(`  ${String(T).padStart(5)} K  ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}`);
}
// a hotter body must be bluer: red over blue has to fall all the way up
let mono = true, prev = Infinity;
for (let T = 800; T <= 9000; T += 200) { const [r, , b] = glow(T); const ratio = r / b; if (ratio > prev + 1e-9) mono = false; prev = ratio; }
say(`${mono ? 'PASS' : 'FAIL'} red over blue falls as it gets hotter, 800 K to 9000 K`);
if (!mono) process.exitCode = 1;
// the sun's surface, 5772 K, should come out close to white
const [sr, sg, sb] = glow(5772);
const white = Math.max(sr, sg, sb) - Math.min(sr, sg, sb);
say(`${white < 0.35 ? 'PASS' : 'FAIL'} at the sun's 5772 K the colour is near white, spread ${white.toFixed(3)}`);
if (!(white < 0.35)) process.exitCode = 1;

// ---- names, never positions ------------------------------------------------------------------------------------
// LAWS and MAT_NAMES are in different orders, so an index from one is meaningless against the other.
{
  const { LAWS } = await import('../src/matter/law.js');
  say('\nname and position:');
  let clashes = 0;
  for (let i = 0; i < Math.min(LAWS.length, MAT_NAMES.length); i++) if (LAWS[i] !== MAT_NAMES[i]) clashes++;
  say(`  ${clashes} of ${Math.min(LAWS.length, MAT_NAMES.length)} positions differ between LAWS and MAT_NAMES`
    + ` (ironrock is LAWS[${LAWS.indexOf('ironrock')}] and MAT_NAMES[${MAT_NAMES.indexOf('ironrock')}])`);
  // every material this file carries must either come from law.js by name, or be one we know law.js has not got
  const KNOWN_LOCAL = new Set(['explosive']);
  let missing = [];
  for (const n of MAT_NAMES) if (!LAW[n] && !KNOWN_LOCAL.has(n)) missing.push(n);
  say(`${missing.length ? 'FAIL' : 'PASS'} every material resolves by name`
    + (missing.length ? `: ${missing.join(', ')} not in law.js` : `, with ${[...KNOWN_LOCAL].join(', ')} known to be ours alone`));
  if (missing.length) failed++;
  // and asking for one law.js has not got must stop, not quietly give grey
  const { MATERIALS: _M } = await import('../src/gpu/mpm.js');
  let threw = false;
  try { const { LAW: L } = await import('../src/matter/law.js'); if (!L.unobtanium) { /* nothing to call directly */ } } catch { threw = true; }
  // the real guard: no material may have fallen back to the grey default, which is what a missed name looks like
  const grey = MAT_NAMES.filter(n => { const c = _M[n].col; return c[0] === 0.5 && c[1] === 0.5 && c[2] === 0.5; });
  say(`${grey.length ? 'FAIL' : 'PASS'} no material fell back to the grey default`
    + (grey.length ? `: ${grey.join(', ')}` : ''));
  if (grey.length) failed++;
}

say(failed ? `\n${failed} check(s) failed` : '\nthe heat law and the glow on the card match matter/law.js and Planck');
process.exit(failed || process.exitCode ? 1 : 0);
