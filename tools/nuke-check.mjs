// tools/nuke-check: what a kilotonne does to a Lancer frigate in vacuum, in numbers.
//   node tools/nuke-check.mjs [kt]
// It runs the identity checks in src/sim/nuke.js first, then fires a bomb off the frigate's port side at three
// distances and reports what the ship loses on the side that saw the flash and on the side that did not.
// Nothing here draws anything and nothing here is adjusted to look good.

import { DESIGNS } from '../src/sim/data.js';
import { makeShip, mass } from '../src/sim/ship.js';
import { lattice, METAL } from '../src/sim/lattice.js';
import { LAW } from '../src/matter/law.js';
import * as N from '../src/sim/nuke.js';

const KTS = +(process.argv[2] || 1);
const n2 = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '  -  ');
const ex = v => (Number.isFinite(v) ? v.toExponential(2) : '  -  ');

console.log('--- the checks inside nuke.js -------------------------------------------------------------------');
const bad = N.selfCheck();
if (bad.length) { for (const b of bad) console.log('  FAIL ' + b); }
else console.log('  all pass');

const C = N.coupling(LAW.steel);
console.log('\n--- the one constant, and where it comes from ---------------------------------------------------');
console.log('  steel takes ' + ex(C.hv) + ' J to boil a kilogram (law.js: heat, melt, heat, boil)');
console.log('  so the fastest its vapour can leave is ' + n2(C.ve / 1000, 1) + ' km/s and the most push a joule');
console.log('  can give is ' + ex(Math.sqrt(2 / C.hv)) + ' N s/J. Measured coupling is lower, and we use');
console.log('  Cm = ' + ex(C.Cm) + ' N s/J  (efficiency ' + N.EFFICIENCY + ')');
console.log('  SOURCE: ' + C.source);
console.log('  for comparison, bare light pushes with E/c = ' + ex(1 / 2.998e8) + ' N s/J, ' +
            Math.round(C.Cm * 2.998e8) + ' times less. That ratio is why a bomb in vacuum moves anything at all.');
console.log('  nothing happens below ' + n2(C.Fth / 1e3, 1) + ' kJ/m2: the skin is warmed, not boiled.');

// ---- the ship ---------------------------------------------------------------------------------------------
const D = DESIGNS.frigate;
const ship = makeShip(1, D.blocks, { name: 'Lancer', role: 'escort', team: 0, x: 0, y: 0, a: 0 });
if (mass) mass(ship);
const L0 = lattice(ship);
let kg = 0, alive0 = 0;
for (let i = 0; i < L0.n; i++) if (L0.on[i]) { alive0++; kg += L0.m[i]; }
const xs = [], ys = [];
for (let i = 0; i < L0.n; i++) if (L0.on[i]) { xs.push(L0.X[i]); ys.push(L0.Y[i]); }
const yMid = (Math.min(...ys) + Math.max(...ys)) / 2;
const halfW = (Math.max(...ys) - Math.min(...ys)) / 2;
console.log('\n--- the ship -----------------------------------------------------------------------------------');
console.log('  ' + D.name + ': ' + D.blocks.length + ' blocks, ' + alive0 + ' lattice nodes of ' + n2(L0.h, 2) +
            ' m, ' + n2(kg / 1000, 1) + ' t, ' + n2(Math.max(...xs) - Math.min(...xs), 1) + ' m long and ' +
            n2(2 * halfW, 1) + ' m across');
console.log('  the wave speed the lattice runs at is ' + METAL.steel.c + ' m/s; real steel is 5050 m/s, so every');
console.log('  arrival time below is the game\'s, and ' + n2(5050 / METAL.steel.c, 1) + ' times slower than the truth.');

console.log('\n--- ' + KTS + ' kt off the port side ----------------------------------------------------------------');
console.log('  the bomb is abeam the middle of the hull, so one flank sees the flash and the other is in its shadow');
for (const d of [100, 300, 1000]) {
  const L = lattice(makeShip(2, D.blocks, { name: 'L', role: 'escort', team: 0, x: 0, y: 0, a: 0 }));
  const bx = (Math.min(...xs) + Math.max(...xs)) / 2, by = yMid + halfW + d;
  const r = N.nuke(L, bx, by, KTS * N.KT, { material: LAW.steel, cx: bx, cy: by - d });

  // which side of the hull a node is on, measured from the middle
  let litSide = 0, farSide = 0, lostLit = 0, lostFar = 0;
  for (let i = 0; i < L.n; i++) if (L.on[i]) (L.Y[i] > yMid ? litSide++ : farSide++);
  const lost = new Set(r.gone);
  for (const q of r.spall) if (q.killsNode) lost.add(q.i);   // a half-mm sheet off a 1.6 m cell is not a lost node
  for (const i of lost) (L.Y[i] > yMid ? lostLit++ : lostFar++);

  const mShip = kg, dv = Math.hypot(r.px, r.py) / mShip;
  const bare = N.doseAt(KTS * N.KT, d, 0), shielded = N.doseAt(KTS * N.KT, d, 300);
  const e = N.emp(KTS * N.KT, d, 60);
  const lastKick = r.kicks.length ? r.kicks[r.kicks.length - 1].t : 0;

  console.log('\n  at ' + d + ' m');
  console.log('    saw the flash      ' + r.lit + ' of ' + alive0 + ' nodes (' + n2(100 * r.lit / alive0, 0) + ' %)' +
              '   -- the rest are behind their own ship and take no X-rays at all');
  console.log('    nodes lost         lit side ' + lostLit + '/' + litSide + ' (' + n2(100 * lostLit / litSide, 1) +
              ' %),  far side ' + lostFar + '/' + farSide + ' (' + n2(100 * lostFar / farSide, 1) + ' %)');
  console.log('    spall              ' + r.spall.length + ' plates off the back of the lit plating: the wave drove the');
  console.log('                       free surface to ' + n2(r.spallGot, 1) + ' m/s and it tears at ' + n2(r.spallAt, 1) +
              ' m/s (' + n2(r.spallPa / 1e6, 0) + ' MPa dynamic), margin ' + n2(r.spallMargin, 2));
  if (r.spall.length) console.log('                       it throws ' + n2(r.spallKg, 1) + ' kg of ' +
    n2(1000 * r.spallLayer, 2) + ' mm sheet off the inside at ' + n2(r.spallV, 0) + ' m/s; a lattice cell is ' +
    n2(L.h / r.spallLayer, 0) + ' times thicker than that sheet, so no node dies of spall at this resolution');
  console.log('    boiled off         ' + n2(r.vaporKg, 1) + ' kg, ' + n2(1000 * r.peakDepth, 3) +
              ' mm of steel off the face that saw it most squarely');
  console.log('    impulse            ' + ex(r.impulse) + ' N s   -> the ship is shoved at ' + n2(dv, 3) + ' m/s');
  console.log('    peak fluence       ' + ex(r.peakF) + ' J/m2');
  console.log('    peak pressure      ' + ex(r.peakP / 1e9) + ' GPa   (over a ' + ex(1e-7) + ' s blow-off)');
  console.log('    surface            ' + n2(r.peakTsurf, 0) + ' K while it ablates, which is the boil; the');
  console.log('                       1.6 m cell behind it only reaches ' + n2(r.peakT, 0) + ' K   (melts at ' +
              LAW.steel.Tm + ')');
  console.log('    glowing, not gone  ' + r.glow.length + ' nodes');
  console.log('    wave through hull  last kick at ' + n2(1000 * lastKick, 2) + ' ms, over ' + r.kicks.length + ' kicks');
  console.log('    momentum book      ' + ex(r.book.err) + ' relative error between the kicks and the impulse');
  console.log('    crew, unshielded   ' + ex(bare.sv) + ' Sv' + (bare.lethal ? '  LETHAL' : ''));
  console.log('    crew behind 300 kg/m2 ' + ex(shielded.sv) + ' Sv' + (shielded.lethal ? '  LETHAL' : '') +
              '   (170 kg/m2 halves the gamma, rays.js HALF)');
  console.log('    electronics        ' + (e.dead ? 'destroyed' : e.out ? 'out for ' + n2(e.out, 1) + ' s' : 'untouched') +
              '  at ' + ex(e.gy) + ' Gy behind 60 kg/m2');
  console.log('    casing arrives     ' + ex(r.debris.t) + ' s after the flash at ' + ex(r.debris.v / 1000) +
              ' km/s, ' + ex(r.debris.fluence) + ' J/m2, ' + ex(r.debris.impulsePerM2) + ' N s/m2');
}

console.log('\n--- against the published figures -------------------------------------------------------------');
console.log('  Glasstone & Dolan give 70-80 % of a high-altitude yield as X-rays: we use ' + (100 * N.SHARE.xray) + ' %.');
console.log('  Phipps (1988) measures Cm at 1e-5 to 1e-4 N s/J for metals in vacuum: we use ' + ex(C.Cm) + '.');
console.log('  A kilotonne\'s prompt radiation is lethal to about 800 m THROUGH AIR; in vacuum nothing absorbs it,');
console.log('  so our 1 km figure of ' + ex(N.doseAt(N.KT, 1000, 0).sv) + ' Sv being far above that is expected, not a fault.');
process.exit(bad.length ? 1 : 0);
