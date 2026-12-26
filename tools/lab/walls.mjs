// Round walls and the rooms that stand in them, checked on every ship the game can make.
//   1. every room of every design, and of 20 deck plans nobody has drawn by hand: no exception, no NaN
//   2. the two rooms on a wall must draw exactly the same line: the largest gap between them, in mm
//   3. no curve further than 0.35 m from the wall it stands in for
//   4. nothing of a room's furniture outside its own outline
//   5. where walking and drawing disagree: the floor the game walks on is the straight b.p, so this is the bow, in metres
// Run: node tools/lab/walls.mjs
import { DESIGNS, DEF, design } from '../../src/sim/data.js';
import { block } from '../../src/sim/ship.js';
import { join, inside } from '../../src/sim/shape.js';
import { round_, room, Geo } from '../../src/belt/model.js';

const near = (P, x, y) => { let d = 1e9; const n = P.length / 2;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n, ax = P[i * 2], ay = P[i * 2 + 1], ux = P[j * 2] - ax, uy = P[j * 2 + 1] - ay, l2 = ux * ux + uy * uy; if (l2 < 1e-12) continue;
    const t = Math.max(0, Math.min(1, ((x - ax) * ux + (y - ay) * uy) / l2)); d = Math.min(d, Math.hypot(ax + ux * t - x, ay + uy * t - y)); } return d; };

const FORMS = ['villa', 'tug', 'freighter', 'lance', 'twins', 'tanker', 'wheel', 'whale', 'factory'];
const TRADE = ['home', 'mine', 'haul', 'war', 'town', 'works'];
const plans = [];
for (const k of Object.keys(DESIGNS)) plans.push([k, () => DESIGNS[k]]);
for (let i = 0; i < 20; i++) { const o = { trade: TRADE[i % TRADE.length], form: FORMS[i % FORMS.length], seed: 1000 + i * 37, crew: 4 + (i % 7) * 8 };
  plans.push(['plan' + i + ':' + o.form + '/' + o.trade, () => design(o, 'Plan ' + i, 'escort')]); }

let worstGap = 0, gapAt = '', worstBow = 0, bowAt = '', nRooms = 0, nCurved = 0, errs = 0, nans = 0, outside = 0;
const bow15 = [], tris = {};
for (const [name, get] of plans) {
  let D; try { D = get(); } catch (e) { console.log('DESIGN FAILED', name, e.message); errs++; continue; }
  const L = D.blocks.map(q => block(q)); join(L);
  const R = new Map(); for (const b of L) { let r = null; try { r = round_(b); } catch (e) { console.log('ROUND FAILED', name, b.i, e.message); errs++; } if (r) { R.set(b.i, r); nCurved++; } nRooms++; }
  // 1. the same line from both sides
  for (const b of L) { const r = R.get(b.i); if (!r) continue;
    for (const [o] of b.nb || []) { const q = R.get(o.i); if (!q) continue;
      for (let i = 0; i < r.p.length; i += 2) { const x = r.p[i], y = r.p[i + 1]; if (near(o.p, x, y) > 0.02) continue;
        const d = near(q.p, x, y); if (d > worstGap) { worstGap = d; gapAt = name + ' ' + b.i + '/' + o.i; } } } }
  // 2 and 5. how far the drawn wall leaves the walked one
  for (const b of L) { const r = R.get(b.i); if (!r) continue; let mx = 0;
    for (let i = 0; i < r.p.length; i += 2) { const d = near(b.p, r.p[i], r.p[i + 1]); if (d > mx) mx = d; }
    if (mx > worstBow) { worstBow = mx; bowAt = name + ' ' + b.i; }
    if (mx > 0.15) bow15.push([name, b.i, DEF[b.t].in || DEF[b.t].id, +mx.toFixed(2)]); }
  // 3 and 4. build every room
  let t = 0;
  for (const b of L) { const g = new Geo();
    try { room(g, b); } catch (e) { errs++; if (errs < 12) console.log('ROOM FAILED', name, b.i, DEF[b.t].in || DEF[b.t].id, e.message, (e.stack || '').split('\n')[1]); continue; }
    t += g.a.length / 39; let bad = 0;
    let at = -1; for (let i = 0; i < g.a.length; i++) if (!Number.isFinite(g.a[i])) { bad++; at = i; break; }
    if (bad) { nans++;
      if (nans < 10) { globalThis.SGMARK = []; const g2 = new Geo(); try { room(g2, b); } catch (e) { void e; }
        const M = globalThis.SGMARK; let step = 'before the furnishing';
        for (let k = 0; k < M.length; k++) if (M[k][1] > at) { step = (k ? M[k - 1][0] + ' -> ' : '') + M[k][0]; break; }
        if (at >= (M.length ? M[M.length - 1][1] : 0)) step = 'after ' + (M.length ? M[M.length - 1][0] : 'nothing');
        globalThis.SGMARK = null;
        console.log('NaN', name, b.i, DEF[b.t].in || DEF[b.t].id, 'at float', at, 'of', g.a.length, 'field', at % 39 % 13, 'in step:', step, 'marks', JSON.stringify(M)); } }
    const P = (R.get(b.i) || { p: b.p }).p; let off = 0;
    for (let i = 0; i < g.a.length; i += 39 * 5) { const x = g.a[i], y = g.a[i + 1], z = g.a[i + 2]; if (z < 0.06 || z > 2) continue; if (!inside(P, x, y) && near(P, x, y) > 0.45) off++; }
    if (off > 3) { outside++; if (outside < 8) console.log('OUTSIDE', name, b.i, DEF[b.t].in || DEF[b.t].id, off); } }
  tris[name] = Math.round(t);
}
bow15.sort((a, b) => b[3] - a[3]);
console.log(JSON.stringify({ rooms: nRooms, curved: nCurved, exceptions: errs, nan_rooms: nans, rooms_with_stuff_outside: outside,
  gap_mm: +(worstGap * 1000).toFixed(3), gap_at: gapAt, bow_m: +worstBow.toFixed(3), bow_at: bowAt,
  walk_vs_draw_over_15cm: bow15.length, worst: bow15.slice(0, 12) }, null, 1));
console.log('TRIS', JSON.stringify(tris));
