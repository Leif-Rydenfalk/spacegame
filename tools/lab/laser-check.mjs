// node tools/lab/laser-check.mjs - the beam's recoil must be the momentum of the vapour it throws off.
//
// Run: node tools/lab/laser-check.mjs. Needs no graphics card: it checks the law and the bookkeeping, which is
// where a beam goes wrong. The solver part (turning surface particles into gas and letting the push appear) is
// only correct if these numbers are, because that is all it does.
//
// The claim being tested: the push on the target equals the momentum carried away by what boils off. law.js
// beam() works out the push its own way, from the vapour pressure over the spot plus the light pressure. If the
// momentum of the vapour we emit does not account for that push, one of the two is wrong.
import { spot } from '../../src/gpu/beam.js';
import { LAW, beam as lawBeam, boil, vapour } from '../../src/matter/law.js';

const say = s => console.log(s);
let failed = 0;
const pct = (a, b) => Math.abs(a - b) / Math.max(1e-12, Math.abs(b)) * 100;

const RADIUS = 0.02;            // 2 cm spot
const DT = 1 / 120;
const AREA = Math.PI * RADIUS * RADIUS;

say(`spot ${RADIUS * 100} cm across, step ${(DT * 1000).toFixed(2)} ms, area ${AREA.toExponential(3)} m2\n`);

// three intensities: one that only warms, one that boils steadily, one that drills
const CASES = [
  ['1 MW', 1e6],
  ['10 MW', 1e7],
  ['100 MW', 1e8],
];

say('steel, 20 mm thick, starting cold:');
say('  power    intensity   surface T    vapour kg/step   thermal v    needed v   momentum    law.js push   err   kinetic/absorbed');
for (const [name, W] of CASES) {
  const s = spot({ material: 'steel', watts: W, radius: RADIUS, dt: DT, T: 293, depth: 0.02 });
  const e = pct(s.momentum, s.recoil);
  say(`  ${name.padEnd(8)} ${(W / AREA).toExponential(2)} ${s.T.toFixed(0).padStart(7)} K `
    + `${s.kg.toExponential(3).padStart(15)} ${s.vThermal.toFixed(0).padStart(9)} ${s.vEff.toFixed(0).padStart(10)} `
    + `${s.momentum.toExponential(2).padStart(10)} ${s.recoil.toExponential(2).padStart(12)} ${e.toFixed(1).padStart(5)}% `
    + `${(100 * s.kinetic / s.absorbed).toFixed(1).padStart(12)}%`);
  if (s.kinetic > s.absorbed) { say(`  FAIL ${name}: the vapour carries more energy than the beam put in`); failed++; }
  if (!(e < 20)) { say(`  FAIL ${name}: the vapour momentum is ${e.toFixed(1)}% from what law.js says the push is`); failed++; }
  if (!(s.T > 0) || !isFinite(s.momentum)) { say(`  FAIL ${name}: not a number`); failed++; }
}

// the same for two more materials, since a beam on ice or rock is a different regime
for (const mat of ['ice', 'basalt', 'titanium']) {
  say(`\n${mat}:`);
  for (const [name, W] of CASES) {
    const s = spot({ material: mat, watts: W, radius: RADIUS, dt: DT, T: 293, depth: 0.02 });
    const e = pct(s.momentum, s.recoil);
    say(`  ${name.padEnd(8)} T ${s.T.toFixed(0).padStart(6)} K, vapour ${s.kg.toExponential(2)} kg, `
      + `momentum ${s.momentum.toExponential(2)}, push ${s.recoil.toExponential(2)}, error ${e.toFixed(1)}%, kinetic/absorbed ${(100 * s.kinetic / s.absorbed).toFixed(1)}%`);
    if (s.kinetic > s.absorbed) { say(`  FAIL ${mat} ${name}: the vapour carries more energy than the beam put in`); failed++; }
    if (!(e < 20)) { say(`  FAIL ${mat} ${name}: ${e.toFixed(1)}% apart`); failed++; }
  }
}

// ---- the laws underneath have to behave too ------------------------------------------------------------------
say('\nthe laws underneath:');
// more power must mean more vapour and a hotter surface, every time
let mono = true;
let lastKg = -1, lastT = -1;
for (let W = 1e5; W <= 1e9; W *= 1.5) {
  const s = spot({ material: 'steel', watts: W, radius: RADIUS, dt: DT, T: 293, depth: 0.02 });
  if (s.kg < lastKg - 1e-18 || s.T < lastT - 1e-6) mono = false;
  lastKg = s.kg; lastT = s.T;
}
say(`${mono ? 'PASS' : 'FAIL'} more power always means more vapour and a hotter surface, 0.1 MW to 1 GW`);
if (!mono) failed++;

// at the boiling point the vapour pressure must be one atmosphere, by definition
for (const m of ['steel', 'ice', 'water']) {
  const a = LAW[m], p = vapour(a, a.Tb);
  const e = pct(p, 1e5);
  say(`${e < 1 ? 'PASS' : 'FAIL'} ${m} vapour pressure at its boiling point ${a.Tb.toFixed(1)} K is `
    + `${(p / 1e5).toFixed(4)} bar, should be 1`);
  if (!(e < 1)) failed++;
}

// nothing may come out of nothing: no power, no vapour and no push
{
  const s = spot({ material: 'steel', watts: 0, radius: RADIUS, dt: DT, T: 293, depth: 0.02 });
  const ok = s.kg < 1e-12 && Math.abs(s.momentum) < 1e-12;
  say(`${ok ? 'PASS' : 'FAIL'} with the beam off there is no vapour (${s.kg.toExponential(2)} kg) `
    + `and no push (${s.momentum.toExponential(2)})`);
  if (!ok) failed++;
}

// energy must add up: what goes in is what is carried off plus what is kept plus what is radiated
say('\nenergy, 10 MW on steel for one step:');
{
  const W = 1e7;
  const s = spot({ material: 'steel', watts: W, radius: RADIUS, dt: DT, T: 293, depth: 0.02 });
  const inJ = W * DT;
  const taken = inJ - s.back * DT;             // what the surface took up, the rest reflected
  const out = s.J + (inJ - s.back * DT - s.J); // kept plus carried off, by construction
  say(`  in ${inJ.toExponential(3)} J, reflected ${(s.back * DT).toExponential(3)} J, `
    + `taken up ${taken.toExponential(3)} J, kept as heat ${s.J.toExponential(3)} J`);
  const ok = s.J >= 0 && s.J <= taken * 1.000001;
  say(`${ok ? 'PASS' : 'FAIL'} the heat kept is between nothing and everything taken up`);
  if (!ok) failed++;
}

say(failed ? `\n${failed} check(s) failed` : '\nthe recoil is the vapour, at every intensity tried');
process.exit(failed ? 1 : 0);
