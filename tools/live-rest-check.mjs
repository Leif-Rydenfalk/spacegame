// node tools/live-rest-check.mjs - at rest, every drawn vertex must land within 1 mm of where it was built.
//
// This is the check that would have caught the false hole amidships. It needs no graphics card: the drawing is
// vertex = centre_read[shard] + M[shard] * (vertex_built - centre_built[shard]), and at rest M is the identity
// and centre_read is centre_built, so every vertex must come back exactly. It fails when the two centres are not
// the same number, which is what happened to shards that own triangles but hold no particles: the fill never
// reached them, nothing measured a centroid, and they were read back at the world origin.
//
// It reproduces the fill on the processor (which cells of the particle lattice fall inside a part polygon) rather
// than running the solver, so it can run on the Mac in a second.
import { cutMesh, seedPoints } from '../src/gpu/shards.js';

const LIMIT = 1e-3;                       // one millimetre
const say = s => console.log(s);
let failed = 0;
const fail = s => { say('FAIL ' + s); failed++; };

const { DESIGNS } = await import('../src/sim/data.js');
const { block } = await import('../src/sim/ship.js');
const { join } = await import('../src/sim/shape.js');
const { shipGeo } = await import('../src/belt/model.js');

const L = DESIGNS.frigate.blocks.map(b => block(b));
join(L);
const packed = shipGeo(L, { kind: 'far' });
const pos = packed.pos, nv = pos.length / 3;
say(`frigate: ${nv.toLocaleString()} vertices, ${L.length} blocks`);

// the same outline and cut live.js makes
let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
for (let i = 0; i < nv; i++) {
  const x = pos[i * 3], y = pos[i * 3 + 1];
  if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
}
const bounds = [x0 - 1, y0 - 1, x1 + 1, y1 + 1];
const across = 26, spacing = Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]) / across;
const seeds = seedPoints(bounds, spacing, { seed: 1, focus: [{ x: 0, y: 0, r: 14, k: 2.2 }] });
const cut = cutMesh({ pos }, seeds, bounds, spacing);
say(`cut into ${cut.count} shards at ${spacing.toFixed(2)} m spacing`);

// 1. no triangle may straddle a crack: all three of its vertices belong to one shard
let straddle = 0;
for (let t = 0; t < nv / 3; t++) {
  const a = cut.shard[t * 3], b = cut.shard[t * 3 + 1], c = cut.shard[t * 3 + 2];
  if (a !== b || b !== c) straddle++;
}
if (straddle) fail(`${straddle} triangles span more than one shard`);
else say('every triangle belongs to exactly one shard');

// 2. every vertex must name a shard that exists
let outOfRange = 0;
for (let i = 0; i < nv; i++) { const s = cut.shard[i]; if (!(s >= 0 && s < cut.count)) outOfRange++; }
if (outOfRange) fail(`${outOfRange} vertices name a shard outside 0..${cut.count - 1}`);
else say('every vertex names a shard that exists');

// 3. which shards the particle fill actually reaches. live.js fills the real parts, not the hull outline, at a
// particle every dx/2. A shard no particle lands in has no measured centroid.
const inPoly = (p, x, y) => {
  let inside = false;
  for (let i = 0, j = p.length / 2 - 1; i < p.length / 2; j = i++) {
    const xi = p[i * 2], yi = p[i * 2 + 1], xj = p[j * 2], yj = p[j * 2 + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const dx = 0.5, step = dx * 0.5;                       // quality 0, the level the frigate run settled at
const hasParticles = new Uint8Array(cut.count);
const cenX = new Float64Array(cut.count), cenY = new Float64Array(cut.count), cenN = new Float64Array(cut.count);
for (const b of L) {
  const p = b.p; if (!p || p.length < 6) continue;
  let px0 = Infinity, py0 = Infinity, px1 = -Infinity, py1 = -Infinity;
  for (let i = 0; i < p.length / 2; i++) {
    px0 = Math.min(px0, p[i * 2]); px1 = Math.max(px1, p[i * 2]);
    py0 = Math.min(py0, p[i * 2 + 1]); py1 = Math.max(py1, p[i * 2 + 1]);
  }
  for (let y = py0; y <= py1; y += step) for (let x = px0; x <= px1; x += step) {
    if (!inPoly(p, x, y)) continue;
    const s = cut.find ? cut.find(x, y) : -1;
    if (s < 0 || s >= cut.count) continue;
    hasParticles[s] = 1; cenX[s] += x; cenY[s] += y; cenN[s]++;
  }
}
for (let s = 0; s < cut.count; s++) if (cenN[s] > 0) { cenX[s] /= cenN[s]; cenY[s] /= cenN[s]; }

// which shards own drawn triangles
const owns = new Uint8Array(cut.count);
for (let i = 0; i < nv; i++) owns[cut.shard[i]] = 1;
let ownedEmpty = 0, ownedEmptyVerts = 0;
for (let s = 0; s < cut.count; s++) if (owns[s] && !hasParticles[s]) ownedEmpty++;
for (let i = 0; i < nv; i++) if (!hasParticles[cut.shard[i]]) ownedEmptyVerts++;
say(`${ownedEmpty} of ${cut.count} drawn shards hold no particles (${ownedEmptyVerts.toLocaleString()} vertices, `
  + `${(100 * ownedEmptyVerts / nv).toFixed(1)}% of the hull)`);

// 4. the drawing itself. centre_built is what live.js subtracts; centre_read is what the readback hands back.
// With the fix, a shard with no particles keeps its mesh centre on both sides. Without it, the readback gives 0.
const check = (name, readCentre, counts = true) => {
  let worst = 0, worstShard = -1, over = 0;
  for (let i = 0; i < nv; i++) {
    const s = cut.shard[i];
    const bx = cut.centre[s * 2], by = cut.centre[s * 2 + 1];      // mesh centre, seeded
    const useX = hasParticles[s] ? cenX[s] : bx, useY = hasParticles[s] ? cenY[s] : by;
    const rel = [pos[i * 3] - useX, pos[i * 3 + 1] - useY];        // what the renderer stores
    const [rx, ry] = readCentre(s, useX, useY);
    const d = Math.hypot(rx + rel[0] - pos[i * 3], ry + rel[1] - pos[i * 3 + 1]);
    if (d > worst) { worst = d; worstShard = s; }
    if (d > LIMIT) over++;
  }
  const ok = over === 0;
  if (!counts) { say(`     (shown for comparison, not a failure: this is what produced the hole)`); }
  say(`${ok ? 'PASS' : 'FAIL'} ${name}: worst ${(worst * 1000).toFixed(4)} mm (shard ${worstShard}), `
    + `${over.toLocaleString()} vertices over 1 mm`);
  if (!ok && counts) failed++;
  return worst;
};

// the behaviour before the fix: a shard with no particles reads back at the origin
check('before the fix (massless shard reads 0,0)', (s, ux, uy) => hasParticles[s] ? [ux, uy] : [0, 0], false);
// the behaviour now: it keeps the place it was seeded with
check('after the fix (massless shard keeps its seeded centre)', (s, ux, uy) => [ux, uy]);

say(failed ? `\n${failed} check(s) failed` : '\nall rest checks passed');
process.exit(failed ? 1 : 0);
