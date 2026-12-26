// lab/heat: the long thermal runs, too heavy for the Mac. node tools/lab/heat.mjs [minutes]
// Prints what a frigate settles at, whether the three server step sizes agree once it has settled, what a cut does to the crew,
// and what one beat of src/sim/heat.js costs on a three-hundred part ship.
import { makeShip, systems } from '../../src/sim/ship.js';
import { World } from '../../src/sim/world.js';
import { DESIGNS, DEF, T } from '../../src/sim/data.js';
import { thermal } from '../../src/sim/heat.js';
const mins = +process.argv[2] || 60, cpu = () => { const c = process.cpuUsage(); return (c.user + c.system) / 1000; };
const dead = s => (s.tale || []).filter(q => /of the heat|froze/.test(q[1])).length;
const rct = (t, x, y, w, h) => [T[t], [x, y, x + w, y, x + w, y + h, x, y + h], 0, 0];
const hall = (id, rads, room = 'data_centre') => { const L = [rct('core', 0, 0, 4, 4), rct('corridor', 4, 0, 4, 4), rct('reactor', 0, 4, 4, 5), rct(room, 8, 0, 2, 2), rct('heat_exchanger', 10, 0, 4, 4)];
  for (let i = 0; i < rads; i++) L.push(rct('radiator', 14 + i * 4, -18, 4, 40)); return makeShip(id, L, { crew: 2 }); };
const idOf = (s, id) => s.blocks.find(b => DEF[b.t].id === id);
const line = (n, s) => { const R = s.rooms.length ? s.rooms.map(b => b.Ta) : [NaN]; console.log(`${n.padEnd(22)} ship ${s.T.toFixed(0)} K  loop ${s.loop.toFixed(0)} K  shines ${s.radW.toFixed(2)} MW  rooms ${Math.min(...R).toFixed(0)}..${Math.max(...R).toFixed(0)} K  crew ${s.crew}  heat dead ${dead(s)}  worst energy error ${(s.heatErr * 100).toExponential(1)} %`); };

// 1. a frigate left alone: where does it settle, and do the three step sizes agree there
console.log(`-- an undisturbed frigate for ${mins} minutes, at the three step sizes the server uses`);
const F = []; for (const dt of [0.1, 0.4, 1]) { const s = makeShip(92, DESIGNS.frigate.blocks, { crew: 20, team: 1 }); systems(s, dt, []); let worst = 0;
  for (let t = dt; t < mins * 60; t += dt) { systems(s, dt, []); if (s.heatErr > worst) worst = s.heatErr; } s.heatErr = worst; line('dt ' + dt + ' s', s); F.push([idOf(s, 'reactor') ? idOf(s, 'reactor').T : s.T, s.loop, s.T]); }
{ const off = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i]) / Math.max(1, v)));
  console.log(`   widest disagreement between step sizes: ${(Math.max(off(F[0], F[1]), off(F[0], F[2])) * 100).toFixed(2)} %`); }

// 2. the hall: cooled, cut, and with more panels
console.log('-- one data centre, cooled and uncooled');
for (const r of [1, 2, 6]) { const s = hall(200 + r, r), dc = idOf(s, 'data_centre'); for (let i = 0; i < 6000; i++) systems(s, 0.1, []);
  console.log(`   ${r} panel(s): hall ${dc.T.toFixed(0)} K of ${DEF[dc.t].Tmax} K, air ${dc.Ta.toFixed(0)} K, duty ${dc.duty.toFixed(2)}, ${dc.flow.toFixed(1)} kg/s, loop ${s.loop.toFixed(0)} K, draws ${(dc.useW * dc.feed).toFixed(2)} MW`); }
{ const s = hall(210, 2), dc = idOf(s, 'data_centre'); for (let i = 0; i < 3000; i++) systems(s, 0.1, []); const T0 = dc.T;
  for (let i = 0; i < 3000; i++) { systems(s, 0.1, []); dc.cut |= 8; }
  console.log(`   pipe cut: ${T0.toFixed(0)} K cooled -> ${dc.T.toFixed(0)} K, duty ${dc.duty.toFixed(2)}, ${dc.flow.toFixed(2)} kg/s, fire ${(dc.fire || 0).toFixed(2)}`); }

// 3. the proving ground: a frigate cut in two and welded up again, with people aboard
console.log('-- the yard, cut in two and mended');
{ const w = new World({ seed: 7 }).begin('yard-cut'); w.join('me', 'me'); const say = [];
  for (let i = 0; i < 60 * 150; i++) { w.step(); for (const e of w.ev) if (e[0] === 'say' && /heat|froze/.test(e[2])) say.push(e[2]); w.ev.length = 0; }
  let d = 0, hot = 0, worst = 0; for (const s of w.ships) { d += dead(s); for (const b of s.rooms || []) { if (b.Ta > 325) hot++; if (b.Ta > worst) worst = b.Ta; } }
  const z = w.yard.ship(); console.log(`   ${d} dead of heat, ${hot} rooms over 325 K (hottest ${worst.toFixed(0)} K), sub ${z ? z.blocks.length + '/' + z.design.length : '-'} parts`);
  if (say.length) console.log('   ' + say.slice(0, 6).join(' | ')); }

// 4. what a beat costs
console.log('-- cost');
{ let D = DESIGNS.cruiser.blocks; for (const k of Object.keys(DESIGNS)) if (DESIGNS[k].blocks && DESIGNS[k].blocks.length > D.length) D = DESIGNS[k].blocks;
  const s = makeShip(5, D, { crew: 40 }); for (let i = 0; i < 300; i++) systems(s, 0.1, []); const R = [];
  for (let r = 0; r < 9; r++) { const t0 = cpu(); for (let i = 0; i < 2000; i++) thermal(s, 0.1); R.push((cpu() - t0) / 2000); }
  R.sort((a, b) => a - b); console.log(`   heat() alone on ${s.blocks.length} parts: best ${R[0].toFixed(3)} ms, median ${R[4].toFixed(3)} ms a beat`);
  const S = []; for (let r = 0; r < 5; r++) { const t0 = cpu(); for (let i = 0; i < 1000; i++) systems(s, 0.1, []); S.push((cpu() - t0) / 1000); }
  S.sort((a, b) => a - b); console.log(`   all of systems() for comparison: best ${S[0].toFixed(3)} ms a beat`); }
