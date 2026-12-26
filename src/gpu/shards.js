// gpu/shards: cutting a solid into the pieces it is allowed to break into, before anything hits it.
//
// Why precut. A triangle mesh cannot grow new triangles while the game runs without a stall, so the mesh is cut
// once, at build, into many small angular cells. While the body is sound every cell is drawn in its rest place
// and the seams are invisible: the thing looks like one solid object. Where the material fails, the cells on
// either side of the crack simply stop agreeing about where they are, and the body comes apart along cell walls.
// The cut is a Voronoi diagram, so the walls are flat and meet at sharp corners, which is what broken rock and
// torn plate actually look like. A rounded or rectangular cut reads as foam or as brickwork and ruins it.
//
// Seeds are denser near the places a body is likely to be hit, because that is where the eye looks and where the
// pieces need to be small. Away from a hit, big cells are cheaper and just as convincing.
//
// What comes out is meant to drop straight into the game's existing drawing path: belt/model.js packs geometry
// with one block index per vertex (pack() -> prt), and this returns exactly the same thing with shard indices in
// place of block indices. The renderer already knows how to use it.

// a cheap deterministic hash, so a body cuts the same way every time it is built
const hash2 = (i, j) => { let h = (i * 374761393 + j * 668265263) >>> 0; h = (h ^ (h >>> 13)) * 1274126177 >>> 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

// ---- seeding --------------------------------------------------------------------------------------------------
// Poisson-ish seeds by dart throwing on a grid: near enough to blue noise for this, and it never loops forever.
// focus: [{x, y, r, k}] places to crowd the cut, k times as dense within r metres.
export function seedPoints(bounds, spacing, { focus = [], seed = 1, jitter = 0.72 } = {}) {
  const [x0, y0, x1, y1] = bounds;
  const pts = [];
  const density = (x, y) => {
    let d = 1;
    for (const f of focus) {
      const q = Math.hypot(x - f.x, y - f.y) / Math.max(1e-6, f.r);
      if (q < 1) d = Math.max(d, 1 + (f.k - 1) * (1 - q * q));
    }
    return d;
  };
  // walk the coarsest grid, then subdivide a cell as many times as its density asks for
  const nx = Math.max(1, Math.ceil((x1 - x0) / spacing)), ny = Math.max(1, Math.ceil((y1 - y0) / spacing));
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const cx = x0 + (i + 0.5) * spacing, cy = y0 + (j + 0.5) * spacing;
      const k = Math.max(1, Math.round(Math.sqrt(density(cx, cy))));
      const h = spacing / k;
      for (let b = 0; b < k; b++) {
        for (let a = 0; a < k; a++) {
          const px = x0 + i * spacing + (a + 0.5) * h + (hash2(i * 97 + a, j * 131 + b + seed) - 0.5) * h * jitter;
          const py = y0 + j * spacing + (b + 0.5) * h + (hash2(j * 57 + b + seed, i * 191 + a) - 0.5) * h * jitter;
          pts.push(px, py);
        }
      }
    }
  }
  return new Float32Array(pts);
}

// ---- the lookup -----------------------------------------------------------------------------------------------
// Nearest seed, through a uniform bucket grid, so cutting a big mesh stays linear instead of becoming a product
// of vertices and seeds. A frigate is about 40k vertices against 700 seeds; the brute force version of this was
// the slowest part of building a body by a wide margin.
export function nearestSeed(seeds, bounds, spacing) {
  const [x0, y0, x1, y1] = bounds;
  const h = Math.max(spacing, 1e-6);
  const nx = Math.max(1, Math.ceil((x1 - x0) / h) + 1), ny = Math.max(1, Math.ceil((y1 - y0) / h) + 1);
  const head = new Int32Array(nx * ny).fill(-1), next = new Int32Array(seeds.length / 2).fill(-1);
  const cell = (x, y) => {
    const i = Math.min(nx - 1, Math.max(0, Math.floor((x - x0) / h)));
    const j = Math.min(ny - 1, Math.max(0, Math.floor((y - y0) / h)));
    return j * nx + i;
  };
  for (let s = 0; s < seeds.length / 2; s++) { const c = cell(seeds[s * 2], seeds[s * 2 + 1]); next[s] = head[c]; head[c] = s; }
  return (x, y) => {
    const i0 = Math.min(nx - 1, Math.max(0, Math.floor((x - x0) / h)));
    const j0 = Math.min(ny - 1, Math.max(0, Math.floor((y - y0) / h)));
    let best = -1, bd = Infinity;
    // widen the ring until a hit is found, then one ring more: the nearest seed can sit just outside the ring
    // that first produced a candidate.
    for (let r = 0; r <= Math.max(nx, ny); r++) {
      for (let j = j0 - r; j <= j0 + r; j++) {
        if (j < 0 || j >= ny) continue;
        for (let i = i0 - r; i <= i0 + r; i++) {
          if (i < 0 || i >= nx) continue;
          if (r > 0 && Math.abs(i - i0) !== r && Math.abs(j - j0) !== r) continue;
          for (let s = head[j * nx + i]; s >= 0; s = next[s]) {
            const d = (seeds[s * 2] - x) ** 2 + (seeds[s * 2 + 1] - y) ** 2;
            if (d < bd) { bd = d; best = s; }
          }
        }
      }
      if (best >= 0 && r >= 1) break;
    }
    return best;
  };
}

// ---- cutting a mesh -------------------------------------------------------------------------------------------
// geo: { pos: Float32Array(n*3), ... } straight out of belt/model pack(). The mesh is not indexed, so a triangle
// is three consecutive vertices and giving all three the same shard needs no vertex splitting at all: the cut
// already runs between triangles. That is the whole reason this is cheap.
//
// Returns { shard: Uint16Array(n) per vertex, count, centre: Float32Array(count*2), adj: array of Sets }.
export function cutMesh(geo, seeds, bounds, spacing) {
  const n = geo.pos.length / 3;
  const find = nearestSeed(seeds, bounds, spacing);
  const shard = new Uint16Array(n);
  const count = seeds.length / 2;
  const sx = new Float64Array(count), sy = new Float64Array(count), sn = new Float64Array(count);
  for (let t = 0; t < n; t += 3) {
    // the triangle goes to the seed nearest its own centre, so no triangle ever straddles a crack
    const cx = (geo.pos[t * 3] + geo.pos[(t + 1) * 3] + geo.pos[(t + 2) * 3]) / 3;
    const cy = (geo.pos[t * 3 + 1] + geo.pos[(t + 1) * 3 + 1] + geo.pos[(t + 2) * 3 + 1]) / 3;
    const s = Math.max(0, find(cx, cy));
    shard[t] = s; shard[t + 1] = s; shard[t + 2] = s;
    for (let k = 0; k < 3; k++) { sx[s] += geo.pos[(t + k) * 3]; sy[s] += geo.pos[(t + k) * 3 + 1]; sn[s]++; }
  }
  // A shard's centre is the centre of the geometry it actually owns, not of its Voronoi cell: a cell that only
  // caught the tip of a wing has its centre out on the wing, which is where that geometry has to pivot.
  const centre = new Float32Array(count * 2);
  for (let s = 0; s < count; s++) {
    if (sn[s] > 0) { centre[s * 2] = sx[s] / sn[s]; centre[s * 2 + 1] = sy[s] / sn[s]; }
    else { centre[s * 2] = seeds[s * 2]; centre[s * 2 + 1] = seeds[s * 2 + 1]; }
  }
  return { shard, count, centre, seeds, find };
}

// Which shards touch which, from the seed set alone: two seeds are neighbours if no third seed is clearly
// closer to the midpoint between them. That is the Delaunay condition done approximately, which is all the
// crack graph needs, and it avoids pulling in a triangulation library.
export function adjacency(seeds, bounds, spacing) {
  const count = seeds.length / 2;
  const find = nearestSeed(seeds, bounds, spacing);
  const adj = Array.from({ length: count }, () => new Set());
  const reach = spacing * 2.5;
  for (let a = 0; a < count; a++) {
    for (let b = a + 1; b < count; b++) {
      const dx = seeds[b * 2] - seeds[a * 2], dy = seeds[b * 2 + 1] - seeds[a * 2 + 1];
      if (dx * dx + dy * dy > reach * reach) continue;
      const mx = (seeds[a * 2] + seeds[b * 2]) / 2, my = (seeds[a * 2 + 1] + seeds[b * 2 + 1]) / 2;
      const w = find(mx, my);
      if (w === a || w === b) { adj[a].add(b); adj[b].add(a); }
    }
  }
  return adj;
}

// ---- what is still joined to what -----------------------------------------------------------------------------
// A shard whose material has failed no longer holds its neighbours. Walking the graph with those shards removed
// as links gives the bodies that are now separate, which is what the game turns back into real objects.
export function connected(adj, dmg, limit = 0.6) {
  const count = adj.length;
  const seen = new Int32Array(count).fill(-1);
  const groups = [];
  for (let s = 0; s < count; s++) {
    if (seen[s] >= 0) continue;
    const g = [s]; seen[s] = groups.length;
    const q = [s];
    while (q.length) {
      const c = q.pop();
      // a broken shard is a dead end: it is rubble, and nothing conducts through it
      if (dmg[c] > limit) continue;
      for (const d of adj[c]) {
        if (seen[d] >= 0 || dmg[d] > limit) continue;
        seen[d] = seen[s]; g.push(d); q.push(d);
      }
    }
    groups.push(g);
  }
  // loose rubble lands in whatever group found it first; shards nothing reached are their own single pieces
  return { groups, of: seen };
}
