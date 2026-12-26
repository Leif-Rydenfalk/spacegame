// sim/deep: the world under the rock. Halls a hundred to four hundred metres across, hollowed out one after another and never on a grid,
// joined by streets and by glass flumes that run for kilometres. Nothing is stored: a chunk is made from the seed and where it is, so the
// world is endless in every direction and a chunk that is dropped comes back exactly as it was.
// Lengths are metres, speeds metres a second, angles radians. Gravity is the spin of the rock, a little under Earth's.
import { TAU, clamp, hash } from './util.js';

export const CH = 540;                   // the side of a chunk. Halls sit where the seed puts them inside it, never in the middle
export const G = 9.1;                    // spin gravity on the floor of a hall
const H = (a, b, c) => hash(a | 0, b | 0, c | 0);
// a stream of numbers that belongs to one thing: the same thing always gets the same stream
const run = s => { let i = 0; const f = () => H(s, i++, 0x51ed); f.r = (a, b) => a + f() * (b - a); f.i = (a, b) => Math.floor(a + f() * (b - a + 1)); f.of = L => L[Math.floor(f() * L.length) % L.length]; f.sk = n => { i += n; return f; }; return f; };
export const key = (cx, cy, j) => (cx & 1023) * 1048576 + (cy & 1023) * 1024 + j;

// ---- what a hall is for. The share of each kind changes with how big the hall is: only a big one gets a wave pool ----------------
const KINDS = ['wave', 'lagoon', 'forest', 'terrace', 'market', 'theatre', 'spa'];
const kindOf = (f, R) => { const big = R > 120, w = { wave: big ? 2.2 : 0, lagoon: 1.6, forest: 1.8, terrace: 2.4, market: 1.3, theatre: big ? 0.9 : 0.5, spa: 1.1 }; let t = 0; for (const k of KINDS) t += w[k]; let q = f() * t; for (const k of KINDS) { q -= w[k]; if (q <= 0) return k; } return 'forest'; };

// ---- the outline of a hall. Never a circle: three waves round the rim, stretched along one turn, and sometimes pinched in the middle
// so the hall is two rooms that share a waist --------------------------------------------------------------------------------------
export function outline(h, n = 64) {
  const p = new Float32Array(n * 2), { R, w1, w2, w3, a1, a2, a3, ex, ey, tw, pin } = h;
  for (let i = 0; i < n; i++) { const a = i / n * TAU, r = R * (1 + w1 * Math.sin(3 * a + a1) + w2 * Math.sin(5 * a + a2) + w3 * Math.sin(7 * a + a3) - pin * Math.cos(2 * (a - tw)) * 0.5), c = Math.cos(a), s = Math.sin(a), u = r * c * ex, v = r * s * ey, ct = Math.cos(tw), st = Math.sin(tw); p[i * 2] = h.x + ct * u - st * v; p[i * 2 + 1] = h.y + st * u + ct * v; }
  return p;
}
// how far the wall is from the middle along a turn: used for doors, terraces and anything that hugs the rim
export const rimAt = (h, a) => { const b = a - h.tw, c = Math.cos(b), s = Math.sin(b), r = h.R * (1 + h.w1 * Math.sin(3 * a + h.a1) + h.w2 * Math.sin(5 * a + h.a2) + h.w3 * Math.sin(7 * a + h.a3) - h.pin * Math.cos(2 * (a - h.tw)) * 0.5); return r / Math.hypot(c / h.ex, s / h.ey) * Math.hypot(c, s); };
export const rimXY = (h, a) => { const r = rimAt(h, a); return [h.x + Math.cos(a) * r, h.y + Math.sin(a) * r]; };

// ---- the halls a chunk would like to have, before anybody checks whether they fit -------------------------------------------------
function want(seed, cx, cy) {
  const f = run(H(cx, cy, seed) * 4294967296 | 0), n = 1 + (f() < 0.48 ? 1 : 0) + (f() < 0.16 ? 1 : 0), out = [];
  for (let j = 0; j < n; j++) {
    const g = run(H(cx * 7919 + j, cy * 104729 + j * 31, seed) * 4294967296 | 0), q = g(), R = q < 0.055 ? g.r(230, 400) : q < 0.3 ? g.r(130, 230) : g.r(52, 130);
    const h = { id: key(cx, cy, j), cx, cy, j, seed, x: (cx + g.r(0.17, 0.83)) * CH, y: (cy + g.r(0.17, 0.83)) * CH, R, pri: g(), w1: g.r(0.05, 0.17), w2: g.r(0.02, 0.1), w3: g.r(0.01, 0.055), a1: g.r(0, TAU), a2: g.r(0, TAU), a3: g.r(0, TAU), ex: g.r(1, 1.9), ey: 1, tw: g.r(0, TAU), pin: g() < 0.3 ? g.r(0.1, 0.33) : 0 };
    h.ey = 1 / Math.sqrt(h.ex); h.roof = clamp(h.R * g.r(0.3, 0.52), 14, 95); h.kind = kindOf(g, h.R); h.f = g; out.push(h);
  }
  return out;
}
const chunkCache = new Map();
const wantOf = (seed, cx, cy) => { const k = seed + ':' + cx + ':' + cy; let v = chunkCache.get(k); if (!v) { if (chunkCache.size > 900) chunkCache.clear(); chunkCache.set(k, v = want(seed, cx, cy)); } return v; };
// a hall is only real if nothing bigger and older stands in its way. The test looks one chunk out, so a chunk still needs nothing but
// the seed and where it is
export function hallsIn(seed, cx, cy) {
  const mine = wantOf(seed, cx, cy), out = [];
  for (const h of mine) { let ok = true; for (let dx = -1; dx <= 1 && ok; dx++) for (let dy = -1; dy <= 1 && ok; dy++) for (const o of wantOf(seed, cx + dx, cy + dy)) { if (o.id === h.id) continue; const d = Math.hypot(o.x - h.x, o.y - h.y), need = (o.R + h.R) * 1.22 + 70; if (d < need && (o.pri > h.pri || (o.pri === h.pri && o.id > h.id))) ok = false; } if (ok) out.push(h); }
  return out;
}

// ---- the streets. Every hall reaches for the two or three halls nearest it; a pair is only joined once, and who joins whom follows
// from the two ids, so two chunks made in any order agree ----------------------------------------------------------------------------
export function linksOf(seed, h, near) {
  const L = near.filter(o => o.id !== h.id).map(o => [Math.hypot(o.x - h.x, o.y - h.y), o]).filter(q => q[0] < 1180).sort((a, b) => a[0] - b[0]), n = 2 + (h.f ? 0 : 0) + (H(h.id, 7, seed) < 0.42 ? 1 : 0), out = [];
  for (const [d, o] of L.slice(0, n)) { const a = Math.atan2(o.y - h.y, o.x - h.x), b = a + Math.PI, g = run(H(Math.min(h.id, o.id), Math.max(h.id, o.id), seed) * 4294967296 | 0); out.push({ a: h, b: o, d, w: g.r(8, 19), aa: a, ab: b, slide: g() < 0.72, lit: g(), id: Math.min(h.id, o.id) * 1048576 + Math.max(h.id, o.id) % 1048576, g }); }
  return out;
}

// ---- inside a hall: water, sand, trees, houses, stalls, seats. Everything is placed from the rim, so nothing is square -------------
// a band of dwellings round the rim, stepped back in two or three terraces, each house its own room with a door onto the walk
function terraces(h, f) {
  const out = [], steps = h.R > 150 ? 3 : h.R > 85 ? 2 : 1, wide = clamp(h.R * 0.09, 6, 13);
  // the houses do not go all the way round: two or three stretches of them, and between those the bare ribbed wall of the hall
  const runs = []; { const nr = 2 + f.i(0, 2); let a = f.r(0, TAU); for (let i = 0; i < nr; i++) { const l = f.r(0.7, 1.7); runs.push([a, a + l]); a += l + f.r(0.45, 1.1); } }
  const on = a => runs.some(([u, v]) => { const d = ((a - u) % TAU + TAU) % TAU; return d < v - u; });
  h.runs = runs;
  for (let s = 0; s < steps; s++) {
    const back = 2 + s * (wide + 3.5), z = s * clamp(h.roof * 0.11, 3.2, 5.5), m = Math.max(10, Math.round(TAU * h.R * (0.7 + 0.1 * s) / f.r(11, 19)));
    for (let i = 0; i < m; i++) { const a = i / m * TAU + f.r(-0.02, 0.02) + s * 0.21, r = rimAt(h, a) - back, k = f(); if (k < 0.1 || !on(a)) continue; const w = TAU * r / m * f.r(0.72, 0.97); out.push({ a, r, z, w, d: wide * f.r(0.78, 1), x: h.x + Math.cos(a) * (r - wide * 0.5), y: h.y + Math.sin(a) * (r - wide * 0.5), t: a + Math.PI, kind: k < 0.3 ? 'cabin' : k < 0.45 ? 'commons' : k < 0.58 ? 'kitchen' : k < 0.68 ? 'study' : k < 0.76 ? 'bath' : k < 0.84 ? 'bunks' : k < 0.92 ? 'gymhall' : 'cinema', step: s }); }
  }
  return out;
}
// a shore: the water is one blob, the sand a wider blob round part of it, and the two meet on a line that bends
const blob = (x, y, R, f, n = 40, rough = 0.2) => { const a1 = f.r(0, TAU), a2 = f.r(0, TAU), w1 = f.r(0.1, rough), w2 = f.r(0.04, rough * 0.6), ex = f.r(1, 1.7), tw = f.r(0, TAU), p = new Float32Array(n * 2); for (let i = 0; i < n; i++) { const a = i / n * TAU, r = R * (1 + w1 * Math.sin(3 * a + a1) + w2 * Math.sin(5 * a + a2)), c = Math.cos(a) * r * ex, s = Math.sin(a) * r / Math.sqrt(ex), ct = Math.cos(tw), st = Math.sin(tw); p[i * 2] = x + ct * c - st * s; p[i * 2 + 1] = y + st * c + ct * s; } return p; };
// a path that wanders: it leaves one place, leans away and comes back, and never runs straight for long
function wander(x0, y0, x1, y1, f, amp = 0.22, n = 14) { const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l, k1 = f.r(-1, 1) * amp, k2 = f.r(-1, 1) * amp * 0.6, k3 = f.r(-1, 1) * amp * 0.35, o = []; for (let i = 0; i <= n; i++) { const t = i / n, q = l * (Math.sin(Math.PI * t) * k1 + Math.sin(TAU * t) * k2 + Math.sin(3 * Math.PI * t) * k3); o.push(x0 + dx * t + nx * q, y0 + dy * t + ny * q); } return o; }
export { wander, blob };

export function inside(h) {
  if (h.in) return h.in;
  const f = run(H(h.id, 31, h.seed) * 4294967296 | 0), o = { terr: terraces(h, f), trees: [], paths: [], water: [], sand: [], stalls: [], seats: [], rocks: [], lamps: [], pads: [] }, R = h.R, { x, y } = h;
  // the ground is free right up to the wall where no houses stand; only in front of a terrace is there a band kept clear
  const band = clamp(R * 0.09, 6, 13) * (R > 150 ? 3 : R > 85 ? 2 : 1) + 7, on = a => (h.runs || []).some(([u, v]) => { const d = ((a - u) % TAU + TAU) % TAU; return d < v - u; });
  const free = (px, py, r) => { const a = Math.atan2(py - y, px - x); return Math.hypot(px - x, py - y) + r < rimAt(h, a) - (on(a) ? band : 5); };
  o.free = free;
  // the water. A wave pool is a wide shallow D with a beach that climbs out of it; a lagoon winds and has islands
  if (h.kind === 'wave' || h.kind === 'lagoon' || h.kind === 'spa') {
    const wr = R * (h.kind === 'spa' ? 0.2 : h.kind === 'wave' ? 0.42 : 0.37), wx = x + f.r(-0.18, 0.18) * R, wy = y + f.r(-0.18, 0.18) * R;
    if (h.kind === 'spa') { const n = 3 + f.i(0, 3); for (let i = 0; i < n; i++) { const a = f.r(0, TAU), d = f.r(0, R * 0.45), r = f.r(5, 17); if (!free(wx + Math.cos(a) * d, wy + Math.sin(a) * d, r + 2)) continue; o.water.push({ p: blob(wx + Math.cos(a) * d, wy + Math.sin(a) * d, r, f, 26, 0.1), deep: f.r(0.8, 1.5), warm: f.r(0.2, 1), x: wx + Math.cos(a) * d, y: wy + Math.sin(a) * d, r }); } }
    else { const p = blob(wx, wy, wr, f, 48, h.kind === 'lagoon' ? 0.3 : 0.15); o.water.push({ p, deep: f.r(1.1, 2.4), warm: 0.35, x: wx, y: wy, r: wr, wave: h.kind === 'wave' ? f.r(0.6, 1) : 0 });
      // the beach is the shore of that water, not a second blob: it is the same outline pushed out, far on the sunny side and only a
      // step elsewhere, which is the shape every one of the pictures has
      const sa = f.r(0, TAU), deep = wr * f.r(0.5, 0.95), q = new Float32Array(p.length);
      for (let i = 0; i < p.length; i += 2) { const a = Math.atan2(p[i + 1] - wy, p[i] - wx), k = Math.max(0, Math.cos(a - sa)), push = 2.2 + deep * k * k, l = Math.hypot(p[i] - wx, p[i + 1] - wy) || 1; q[i] = wx + (p[i] - wx) / l * (l + push); q[i + 1] = wy + (p[i + 1] - wy) / l * (l + push); }
      o.sand.push({ p: q, in: p, x: wx, y: wy, r: wr, a: sa, deep });
      if (h.kind === 'lagoon') for (let i = 0; i < 2 + f.i(0, 3); i++) { const a = f.r(0, TAU), d = f.r(0.2, 0.75) * wr, r = f.r(4, 14); o.rocks.push({ x: wx + Math.cos(a) * d, y: wy + Math.sin(a) * d, r, h: f.r(1.5, 7), isle: 1 }); } }
  }
  // ---- the hall is cut into terraces, not laid out on one flat floor. Each is a blob of ground 1.5 to 6 m above or below the one
  // under it, with a cliff of raw rock under its edge, stairs and a ramp where people cross, and bridges where one reaches over
  // the water. From straight above the height is read from the cliff faces, the stair treads and the shadow each terrace throws --
  const inPoly = (P, px, py) => { let o2 = false; for (let i = 0, j = P.length - 2; i < P.length; j = i, i += 2) { const yi = P[i + 1], yj = P[j + 1]; if ((yi > py) !== (yj > py) && px < (P[j] - P[i]) * (py - yi) / (yj - yi) + P[i]) o2 = !o2; } return o2; };
  // nothing of the land is laid over the water: the test comes before the paths, the patches and the plaza, not after them
  const wet = (px, py, m = 0) => o.water.some(w => Math.hypot(px - w.x, py - w.y) < w.r * 1.06 + m);
  const dry = P => { const q = []; for (let i = 0; i < P.length; i += 2) { let px = P[i], py = P[i + 1]; for (const w of o.water) { const d = Math.hypot(px - w.x, py - w.y), lim = w.r * 1.1 + 1.4; if (d < lim) { const k = lim / Math.max(d, 0.01); px = w.x + (px - w.x) * k; py = w.y + (py - w.y) * k; } } q.push(px, py); } return q; };
  // the ground: paths that leave the gates and wander to the middle and to each other, with lamps along them
  const gates = (h.door || []).length ? h.door : [{ a: 0 }, { a: 2.1 }, { a: 4.2 }];
  for (let i = 0; i < gates.length; i++) { const g = gates[i], [gx, gy] = rimXY(h, g.a), tx = x + f.r(-0.3, 0.3) * R, ty = y + f.r(-0.3, 0.3) * R; o.paths.push({ p: dry(wander(gx + (x - gx) * 0.08, gy + (y - gy) * 0.08, tx, ty, f, h.kind === 'forest' ? 0.3 : 0.14, h.kind === 'forest' ? 18 : 10)), w: f.r(2.6, 6) }); }
  // the floor is never one surface: patches of grass, dark stone, pale slab and timber deck lie over each other, with a plaza
  // somewhere that is not in the middle
  o.zones = []; { const zn = 9 + Math.round(R / 11) + f.i(0, 4); for (let i = 0; i < zn; i++) { const a = f.r(0, TAU), d = Math.sqrt(f()) * R * 0.74, zr = f.r(R * 0.1, R * 0.42); if (wet(x + Math.cos(a) * d, y + Math.sin(a) * d, zr * 0.8)) continue; o.zones.push({ p: blob(x + Math.cos(a) * d, y + Math.sin(a) * d, zr, f, 22, 0.26), kind: f.of(['grass', 'grass', 'dark', 'slab', 'deck', 'tile']), x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, r: zr }); }
    let pa = f.r(0, TAU), pd = f.r(0.1, 0.5) * R, pr = f.r(R * 0.1, R * 0.26); for (let t = 0; t < 14 && wet(x + Math.cos(pa) * pd, y + Math.sin(pa) * pd, pr * 0.9); t++) { pa = f.r(0, TAU); pd = f.r(0.1, 0.7) * R; } o.plaza = wet(x + Math.cos(pa) * pd, y + Math.sin(pa) * pd, pr * 0.9) ? null : { x: x + Math.cos(pa) * pd, y: y + Math.sin(pa) * pd, r: pr, a: f.r(0, TAU), ring: f.i(2, 5) }; }
  // more walking: a loop round the middle and a few short cuts, every one of them bent
  o.levels = []; { const ln = R > 150 ? 4 + f.i(0, 3) : R > 85 ? 3 + f.i(0, 2) : R > 50 ? 2 + f.i(0, 1) : 1;
    for (let i = 0; i < ln; i++) {
      const a = f.r(0, TAU), d = Math.sqrt(f()) * R * 0.58, lr = f.r(R * 0.17, R * 0.42), lx = x + Math.cos(a) * d, ly = y + Math.sin(a) * d;
      if (wet(lx, ly, lr * 0.45)) continue;
      const down = f() < 0.3, z = down ? -f.r(1.5, 2.8) : f.r(1.5, 3.2) * (1 + (i % 3) * 0.55);
      if (o.levels.some(L => Math.hypot(L.x - lx, L.y - ly) < (L.r + lr) * 0.52)) continue;
      o.levels.push({ p: blob(lx, ly, lr, f, 30, 0.24), x: lx, y: ly, r: lr, z: clamp(z, -3, 6), kind: f.of(['rock', 'moss', 'moss', 'deck', 'tile', 'sand', 'slab']), stairs: [f.r(0, TAU), f.r(0, TAU), f.r(0, TAU)].slice(0, 2 + f.i(0, 1)), ramp: f.r(0, TAU) });
    }
    o.levels.sort((p1, p2) => p1.z - p2.z);
    o.zAt = (px, py) => { let z = 0; for (const L of o.levels) if (Math.abs(L.z) > Math.abs(z) && inPoly(L.p, px, py)) z = L.z; return z; };
  }
  // bridges: a deck on piers straight over the water, so one terrace reaches the other side without going round
  o.bridges = []; for (const w of o.water) { if (w.r < 16) continue; const bn = w.r > 40 ? 1 + f.i(0, 1) : 1; for (let i = 0; i < bn; i++) { const a = f.r(0, TAU), L2 = w.r * f.r(2.1, 2.5); o.bridges.push({ x: w.x, y: w.y, a, len: L2, w: f.r(2.4, 4.6), z: f.r(1.7, 3.2) }); } }
  for (let i = 0; i < 2 + f.i(0, 3); i++) { const a0 = f.r(0, TAU), a1 = a0 + f.r(1.4, 3.6), r0 = f.r(0.25, 0.8) * R, r1 = f.r(0.25, 0.8) * R; o.paths.push({ p: dry(wander(x + Math.cos(a0) * r0, y + Math.sin(a0) * r0, x + Math.cos(a1) * r1, y + Math.sin(a1) * r1, f, 0.3, 16)), w: f.r(2, 4.4) }); }
  if (h.kind === 'forest') for (let i = 0; i < 3 + f.i(0, 5); i++) { const a0 = f.r(0, TAU), a1 = a0 + f.r(1.1, 3.4), r0 = f.r(0.2, 0.8) * R, r1 = f.r(0.2, 0.8) * R; o.paths.push({ p: dry(wander(x + Math.cos(a0) * r0, y + Math.sin(a0) * r0, x + Math.cos(a1) * r1, y + Math.sin(a1) * r1, f, 0.34, 20)), w: f.r(1.8, 3.4) }); }
  // what grows. Trees cluster: the floor of a hall is not a lawn with one tree in the middle of every square
  const dens = h.kind === 'forest' ? 1.2 : h.kind === 'terrace' || h.kind === 'market' ? 0.35 : 0.6;
  const groves = Math.max(3, Math.round(R * R * 3e-4 * dens * 6));
  for (let i = 0; i < groves; i++) { const a = f.r(0, TAU), d = Math.sqrt(f()) * R * 0.86, gx = x + Math.cos(a) * d, gy = y + Math.sin(a) * d, gr = f.r(6, 30), n = Math.round(gr * f.r(0.35, 1.0)); for (let k = 0; k < n; k++) { const b = f.r(0, TAU), q = Math.sqrt(f()) * gr, px = gx + Math.cos(b) * q, py = gy + Math.sin(b) * q; if (!free(px, py, 5) || wet(px, py) || o.sand.some(q => Math.hypot(px - q.x, py - q.y) < q.r * 0.95)) continue;
      if (o.paths.some(P => { for (let t = 0; t < P.p.length; t += 2) if (Math.hypot(px - P.p[t], py - P.p[t + 1]) < P.w * 0.75 + 1.2) return true; return false; })) continue; o.trees.push({ x: px, y: py, h: f.r(2.6, 11), k: f.i(0, 3), s: f() }); } }
  // the market: stalls in curved rows, back to back, with an awning over each
  if (h.kind === 'market' || f() < 0.4) { const rows = h.kind === 'market' ? 2 + f.i(0, 3) : 1; for (let r = 0; r < rows; r++) { const a0 = f.r(0, TAU), rad = f.r(0.25, 0.7) * R, sw = f.r(0.6, 1.9), n = Math.max(3, Math.round(rad * sw / f.r(4.5, 8))); for (let i = 0; i < n; i++) { const a = a0 + sw * (i + 0.5) / n, px = x + Math.cos(a) * rad, py = y + Math.sin(a) * rad; if (!free(px, py, 3)) continue; o.stalls.push({ x: px, y: py, a: a + Math.PI / 2, w: f.r(2.6, 4.4), d: f.r(2.2, 3.4), c: f.i(0, 5), s: f() }); } } }
  // the theatre: seats in arcs facing a stage, each ring a step higher
  if (h.kind === 'theatre') { const a0 = f.r(0, TAU), sr = f.r(0.1, 0.4) * R, sx = x + Math.cos(a0) * sr, sy = y + Math.sin(a0) * sr, face = a0 + Math.PI, rings = 7 + f.i(0, 9); o.stage = { x: sx, y: sy, r: f.r(7, 20), a: face }; for (let i = 0; i < rings; i++) { const rr = o.stage.r + 3 + i * f.r(1.05, 1.5), m = Math.max(4, Math.round(rr * 1.6 / 0.75)); o.seats.push({ x: sx, y: sy, r: rr, z: 0.42 * i, a0: face - 1.25, a1: face + 1.25, n: m, c: f.i(0, 5) }); } }
  // what else stands about on the floor of a hall: pavilions, a café under an awning, play frames, benches by the water, a bandstand.
  // Without these a hall is a field, and a field looks like nothing
  o.props = []; { const pn = Math.max(4, Math.round(R * 0.26)); for (let i = 0, t = 0; o.props.length < pn && t < pn * 8; t++) { const a = f.r(0, TAU), d = Math.sqrt(f()) * R * 0.9, px = x + Math.cos(a) * d, py = y + Math.sin(a) * d; if (!free(px, py, 5) || wet(px, py)) continue; void i;
    const k = f(); o.props.push({ x: px, y: py, a: f.r(0, TAU), r: f.r(3, 9), c: f.i(0, 5), s: f(), kind: k < 0.2 ? 'pavilion' : k < 0.36 ? 'cafe' : k < 0.5 ? 'play' : k < 0.62 ? 'bench' : k < 0.72 ? 'pond' : k < 0.82 ? 'planter' : k < 0.92 ? 'court' : 'bandstand' }); } }
  // lamps: along every path, and round the rim
  for (const p of o.paths) for (let i = 2; i < p.p.length / 2 - 1; i += 3) o.lamps.push({ x: p.p[i * 2], y: p.p[i * 2 + 1], h: f.r(3.5, 6.5) });
  const lm = Math.max(8, Math.round(TAU * R / 24)); for (let i = 0; i < lm; i++) { const a = i / lm * TAU, r = rimAt(h, a) - clamp(R * 0.09, 6, 13) * (R > 150 ? 3 : R > 85 ? 2 : 1) - 3; o.lamps.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, h: 7, rim: 1 }); }
  // where a flume may stand: towers on the ground, away from the water and the houses
  const tn = h.R > 150 ? 3 + f.i(0, 2) : h.R > 85 ? 2 : 1; for (let i = 0, try_ = 0; o.pads.length < tn && try_ < tn * 9; try_++) { const a = f.r(0, TAU), d = f.r(0.3, 0.78) * R, px = x + Math.cos(a) * d, py = y + Math.sin(a) * d; if (!free(px, py, 9) || wet(px, py)) continue; void i; o.pads.push({ x: px, y: py, h: clamp(h.roof * f.r(0.55, 0.92), 16, 58), a: f.r(0, TAU) }); }
  if (!o.pads.length) o.pads.push({ x, y, h: clamp(h.roof * 0.7, 16, 58), a: 0 });
  return h.in = o;
}

// ====================================================================================================================================
//  flumes. A line is marched forward a few metres at a time; what the rider's speed allows at that moment is what gets built, so a
//  shape that cannot be ridden is never drawn. The rules come from Leif's own generator (core/src/flume.rs, docs/slides.md):
//  EN 1069-1 types by slope and speed, 8 to 20 per cent for a long tube, 2.6 g on the rider, 1.5 g sideways after the bank, a bank of
//  at most 1.05 rad on an open shell, friction 0.09, and a support every 3.6 + 2.6 r metres under a flange.
// ====================================================================================================================================
export const FLUME = { mu: 0.09, drag: 0.0042, side: 1.5, bank: 1.05, force: 2.6, lift: -0.2, stop: 1.1, step: 4 };
// ---- the ten families of ride, ported from the rules in vitruvian-books core/src/slides.rs (kindly()). rad is the radius of the
// channel, open half its arc (a whole pipe is half a turn), slope the least and most average fall, turn the least radius in plan,
// craft and riders the mass on the shell, ending 0 a splash pool, 1 a run-out, 2 into a pool of the park -----------------------------
export const FAM = {
  body:      { id: 'body',      name: 'Open body flume', rad: 0.66, open: 2.01, slope: [0.08, 0.15],  flow: 26,  lanes: [1, 1], craft: 0,    riders: 1, drag: 0.80, mu: 0.085, ending: 0, long: [60, 190],  fall: [6, 17],   turn: 7 },
  tube:      { id: 'tube',      name: 'Enclosed tube',   rad: 0.62, open: 3.15, slope: [0.08, 0.16],  flow: 32,  lanes: [1, 1], craft: 0,    riders: 1, drag: 0.86, mu: 0.085, ending: 0, long: [70, 230],  fall: [7, 20],   turn: 6 },
  racer:     { id: 'racer',     name: 'Mat racer',       rad: 0.52, open: 1.40, slope: [0.13, 0.24],  flow: 19,  lanes: [4, 8], craft: 2.5,  riders: 1, drag: 0.56, mu: 0.070, ending: 1, long: [50, 120],  fall: [9, 22],   turn: 24 },
  speed:     { id: 'speed',     name: 'Speed slide',     rad: 0.58, open: 1.22, slope: [0.26, 0.50],  flow: 38,  lanes: [1, 3], craft: 0,    riders: 1, drag: 0.74, mu: 0.075, ending: 1, long: [38, 95],   fall: [12, 30],  turn: 40 },
  raft:      { id: 'raft',      name: 'Raft slide',      rad: 1.18, open: 1.92, slope: [0.06, 0.115], flow: 150, lanes: [1, 1], craft: 34,   riders: 3, drag: 2.60, mu: 0.100, ending: 0, long: [90, 250],  fall: [8, 19],   turn: 9 },
  bowl:      { id: 'bowl',      name: 'Bowl',            rad: 0.66, open: 3.15, slope: [0.09, 0.16],  flow: 70,  lanes: [1, 1], craft: 6,    riders: 1, drag: 1.10, mu: 0.090, ending: 0, long: [45, 120],  fall: [7, 16],   turn: 7 },
  boomerang: { id: 'boomerang', name: 'Half-pipe',       rad: 1.24, open: 1.84, slope: [0.07, 0.125], flow: 165, lanes: [1, 1], craft: 34,   riders: 2, drag: 2.70, mu: 0.100, ending: 0, long: [50, 110],  fall: [8, 17],   turn: 11 },
  drop:      { id: 'drop',      name: 'Drop hatch',      rad: 0.56, open: 3.15, slope: [0.40, 0.72],  flow: 28,  lanes: [1, 4], craft: 0,    riders: 1, drag: 0.74, mu: 0.075, ending: 1, long: [34, 70],   fall: [13, 28],  turn: 45 },
  wide:      { id: 'wide',      name: 'Family slide',    rad: 1.85, open: 1.25, slope: [0.07, 0.125], flow: 120, lanes: [1, 1], craft: 20,   riders: 4, drag: 2.30, mu: 0.090, ending: 2, long: [40, 110],  fall: [5, 12],   turn: 14 },
  toddler:   { id: 'toddler',   name: 'Toddler slide',   rad: 0.40, open: 1.57, slope: [0.08, 0.15],  flow: 8,   lanes: [1, 3], craft: 0,    riders: 1, drag: 0.60, mu: 0.085, ending: 2, long: [6, 16],    fall: [1.1, 2.6], turn: 4 },
  river:     { id: 'river',     name: 'Lazy river',      rad: 1.9,  open: 1.05, slope: [0, 0.004],    flow: 300, lanes: [1, 1], craft: 18,   riders: 4, drag: 2.9,  mu: 0.030, ending: 2, long: [120, 900], fall: [0, 1.2],  turn: 6 }
};
export const KINDLY = Object.values(FAM);
// what the limits of slides.rs allow a rider: speed 18, 2.6 g into the shell, 1.5 g sideways after the bank, never below 1.1 m/s
export const LIMITS = { speed: 18, force: 2.6, side: 1.5, press: 0.12, stop: 1.1, board: 0.25, clear: 0.6, bank: 1.0 };
export const wallOfFam = k => FAM[k].rad * (1 - Math.cos(Math.min(FAM[k].open, Math.PI / 2 * 1.999)));
export const closedFam = k => FAM[k].open > 3;
export const wideOfFam = k => 2 * FAM[k].rad * Math.max(Math.sin(FAM[k].open), closedFam(k) ? 1 : 0.4) + 0.14;
const SECT = { tube: { r: 0.6, closed: 1 }, body: { r: 0.6, closed: 0 }, tube2: { r: 0.78, closed: 0 }, raft: { r: 1.15, closed: 0 }, speed: { r: 0.55, closed: 0 } };
// one line from a tower to a landing. It is marched, not drawn: heading turns no faster than the speed allows, the fall is held inside
// the family's slope, and where the turn is tight the shell leans into it
export function march(seed, from, to, o = {}) {
  const f = run(H(seed, Math.round(from[0]), Math.round(from[1])) * 4294967296 | 0), kind = o.kind || f.of(['tube', 'tube', 'body', 'raft', 'racer', 'speed', 'wide', 'boomerang', 'bowl', 'drop', 'toddler']);
  const K = FAM[kind] || FAM.tube, S = SECT[kind] || { r: K.rad, closed: closedFam(kind) ? 1 : 0 }, ds = FLUME.step;
  const mass = 78 * K.riders + K.craft, mu = K.mu, drag = K.drag / mass, lanes = K.lanes[0] + Math.floor(f() * (K.lanes[1] - K.lanes[0] + 1));
  const end = o.end || [to[0], to[1], 3.2], pts = [[from[0], from[1], from[2]]], bank = [0], vel = [1.4], rad = [1e4], jet = [0];
  let x = from[0], y = from[1], z = from[2], v = 1.4, a = Math.atan2(end[1] - y, end[0] - x) + f.r(-0.5, 0.5), bk = 0, n = 0, pumped = 0;
  const lim = o.loop === undefined ? 1 : o.loop, swing = f.r(0.5, 1.6) * (f() < 0.5 ? -1 : 1), wind = f.r(0.004, 0.022), far0 = Math.hypot(end[0] - from[0], end[1] - from[1]);
  const cap = o.cap || 1e9; let run_ = 0;
  while (n++ < 2600 && run_ < cap) {
    const dx = end[0] - x, dy = end[1] - y, far = Math.hypot(dx, dy), want = Math.atan2(dy, dx);
    if (far < 9 && z < end[2] + 2.5) break;
    // how far the line may turn in this step: the tighter the bend the more the rider is thrown sideways, and a shell only leans so far
    const amax = G * (Math.sin(FLUME.bank) + FLUME.side * Math.cos(FLUME.bank)) * (S.closed ? 1.25 : 1), rmin = Math.max(K.turn, v * v / amax), dmax = ds / rmin;
    // a flume does not head straight for its landing: it swings out while it is high and comes home as it runs out of height
    const lean = o.coil ? swing * o.coil * Math.sin(n * wind * (o.twist || 2.6)) * clamp(far / 12, 0, 1) : lim ? swing * Math.sin(n * wind) * clamp(far / far0, 0, 1) * clamp((z - end[2]) / 24, 0, 1) : 0;
    let d = want + lean - a; d = Math.atan2(Math.sin(d), Math.cos(d)); d = clamp(d, -dmax, dmax); a += d;
    const r = Math.abs(d) > 1e-5 ? ds / Math.abs(d) : 1e4;
    // the fall. Friction of 0.09 eats everything under about a tenth, so a flume that only falls is a flume that stops: the slope is
    // held between 10.5 and 20 per cent while there is height to spend. When the height is gone and the landing is still far off, the
    // shell levels out and jets drive the rider on — EN type 8, the water coaster, which is how a ride crosses a kilometre of rock
    const lo = o.lo ?? Math.max(K.slope[0], mu * 1.12), hi = o.hi ?? K.slope[1], need = (z - end[2]) / Math.max(far + 6, 1);
    const pump = need < lo * 0.92 && far > 14, slope = pump ? Math.max(-0.035, need) : clamp(need * 1.12, lo, hi), th = Math.atan(slope);
    const nn = G * Math.cos(th) + v * v / r, push = pump ? clamp(2.6 - v * 0.24, 0, 2.6) : 0, along = G * Math.sin(th) - mu * nn - drag * v * v + push;
    if (pump) pumped += ds;
    v = Math.sqrt(Math.max(0.45, v * v + 2 * along * ds));
    x += Math.cos(a) * ds * Math.cos(th); y += Math.sin(a) * ds * Math.cos(th); z -= ds * Math.sin(th);
    if (far > 55) z = Math.max(z, o.cross ?? 7.5);        // out over the rock the shell stays up on its masts, clear of the street
    const askBank = clamp(Math.atan2(v * v / r, G) * Math.sign(d || 1), -FLUME.bank, FLUME.bank); bk += clamp(askBank - bk, -0.12, 0.12);
    run_ += ds; pts.push([x, y, z]); bank.push(bk); vel.push(v); rad.push(r); jet.push(pump ? 1 : 0);
    if (z <= end[2] + 0.4 && far < 16) break;
  }
  let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
  const fall = from[2] - pts[pts.length - 1][2];
  return { kind, fam: K, name: K.name, lanes, ending: K.ending, r: K.rad, open: K.open, closed: closedFam(kind) ? 1 : 0, pts, bank, vel, rad, jet, len, fall, pumped, slope: fall / Math.max(len, 1), top: Math.max(...vel), force: Math.max(...rad.map((rr, i) => 1 + vel[i] * vel[i] / rr / G)), seed: H(seed, pts.length, 3) };
}
// the EN type a built line turns out to be, from its own slope and speed
export const enType = s => { const i = s.slope; return i >= 0.2 ? 5 : i > 0.13 ? 4 : 3; };

// where the rider is at time t, and how fast. Speed comes from the march, so the two agree
export function rider(s) {
  const T = []; let t = 0; T.push(0);
  for (let i = 1; i < s.pts.length; i++) { const d = Math.hypot(s.pts[i][0] - s.pts[i - 1][0], s.pts[i][1] - s.pts[i - 1][1], s.pts[i][2] - s.pts[i - 1][2]); t += d / Math.max(0.8, (s.vel[i] + s.vel[i - 1]) / 2); T.push(t); }
  const path = u => { const q = clamp(u, 0, T[T.length - 1]); let i = 1; while (i < T.length - 1 && T[i] < q) i++; const k = (q - T[i - 1]) / Math.max(1e-4, T[i] - T[i - 1]), A = s.pts[i - 1], B = s.pts[i]; return { x: A[0] + (B[0] - A[0]) * k, y: A[1] + (B[1] - A[1]) * k, z: A[2] + (B[2] - A[2]) * k, v: s.vel[i - 1] + (s.vel[i] - s.vel[i - 1]) * k, bank: s.bank[i - 1] + (s.bank[i] - s.bank[i - 1]) * k, dir: Math.atan2(B[1] - A[1], B[0] - A[0]), i }; };
  path.T = T[T.length - 1]; return path;
}
// a whole ride: down a flume, up the lift in the hall it lands in, down the next. Six halls is four or five kilometres of shell
export function chain(flumes, from, n = 8) {
  const by = new Map(); for (const s of flumes) { if (!by.has(s.from)) by.set(s.from, []); by.get(s.from).push(s); }
  const out = []; let at = from, seen = new Set();
  while (out.length < n) { const L = (by.get(at) || []).filter(s => !seen.has(s)); if (!L.length) break; const s = L[Math.floor(hash(out.length, at, 11) * L.length) % L.length]; seen.add(s); out.push(s); at = s.to; }
  return out;
}
// the masts under a flume: one every 3.6 + 2.6 r metres, at a flange, down to the floor
export function masts(s) { const step = 3.6 + 2.6 * s.r, out = []; let d = step; for (let i = 1; i < s.pts.length; i++) { d += Math.hypot(s.pts[i][0] - s.pts[i - 1][0], s.pts[i][1] - s.pts[i - 1][1]); if (d < step) continue; d = 0; const P = s.pts[i]; if (P[2] > 2.2) out.push({ x: P[0], y: P[1], z: P[2], r: clamp(0.06 + P[2] * 0.004, 0.07, 0.22) }); } return out; }

// ---- the rides that stay inside one hall: a tower with a bundle of shells that coil in the hall and end in its own water, a bowl, a
// half-pipe, a racer bank, a toddler cluster, and the lazy river that circles the garden (the rule is lagoon.rs: a river round the
// middle, the beach climbing in rings to the deck). Every one comes from the hall's seed, so the same hall is always the same ------
export function ridesIn(h) {
  if (h.rides) return h.rides; const I = inside(h), f = run(H(h.id, 71, h.seed) * 4294967296 | 0), R = h.R, out = [];
  const pool = I.water[0], land = pool ? [pool.x, pool.y] : [h.x, h.y];
  const n = R > 180 ? 11 + f.i(0, 6) : R > 110 ? 7 + f.i(0, 4) : R > 70 ? 4 + f.i(0, 2) : 2;
  for (let i = 0; i < n; i++) {
    const pad = I.pads[i % I.pads.length], a = f.r(0, TAU), d = f.r(0.3, 0.8) * R;
    const to = pool && f() < 0.55 ? [pool.x + f.r(-pool.r * 0.5, pool.r * 0.5), pool.y + f.r(-pool.r * 0.5, pool.r * 0.5)] : [h.x + Math.cos(a) * d, h.y + Math.sin(a) * d];
    const span = Math.hypot(to[0] - pad.x, to[1] - pad.y), grade = pad.h / Math.max(span, 1);
    const able = KINDLY.filter(K => K.id !== 'river' && span >= K.long[0] * 0.45 && pad.h >= K.fall[0] * 0.7 && grade >= K.slope[0] * 0.4 && grade <= K.slope[1] * 5);
    const K = (able.length ? able : [FAM.body])[f.i(0, Math.max(0, able.length - 1))];
    const h0 = Math.min(pad.h - f.r(0, 4), K.fall[1] * f.r(0.75, 1));
    const s = march(H(h.id, 101 + i, h.seed) * 4294967296 | 0, [pad.x, pad.y, h0], to, { kind: K.id, end: [to[0], to[1], K.ending === 2 ? 1.2 : 2.4], cross: 3.5, cap: K.long[1], coil: f.r(0.8, 1.9), twist: f.r(1.4, 3.6), lo: K.slope[0], hi: K.slope[1] });
    s.inHall = h.id; s.pad = pad; s.id = h.id * 1000 + i; out.push(s);
  }
  // the lazy river: a closed wandering loop round the middle of the hall, almost level, read as a ride with its own current
  if (R > 65) {
    const m = 42, rr = R * f.r(0.42, 0.66), w1 = f.r(0.08, 0.2), w2 = f.r(0.05, 0.16), t1 = f.r(0, TAU), t2 = f.r(0, TAU), ell = 1 + f.r(0, 0.3), tw = f.r(0, TAU), pts = [], bank = [], vel = [], rad = [], jet = [];
    for (let i = 0; i <= m; i++) { const t = i * TAU / m, r = rr * (1 + w1 * Math.sin(2 * t + t1) + w2 * Math.sin(3 * t + t2)) / Math.sqrt(Math.cos(t - tw) ** 2 / (ell * ell) + Math.sin(t - tw) ** 2); pts.push([h.x + Math.cos(t) * r, h.y + Math.sin(t) * r, 1.0]); bank.push(0); vel.push(1.1); rad.push(r); jet.push(1); }
    let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    out.push({ kind: 'river', fam: FAM.river, name: FAM.river.name, lanes: 1, ending: 2, r: FAM.river.rad, open: FAM.river.open, closed: 0, pts, bank, vel, rad, jet, len, fall: 0, pumped: len, slope: 0, top: 1.1, force: 1, seed: H(h.id, 7, 3), inHall: h.id, id: h.id * 1000 + 900, loopRide: 1 });
  }
  return (h.rides = out);
}
// ---- the net of flumes over a stretch of the world. A line leaves a tower, lands in the next hall, and the ride goes on from the
// tower there, so a run of six halls is four or five kilometres. Where two lines meet, one branches off ------------------------------
export function flumes(seed, halls, byId) {
  const out = [];
  for (const h of halls) {
    const I = inside(h); if (!I.pads.length) continue;
    for (const L of h.links || []) {
      if (!L.slide || L.a.id !== h.id) continue; const o = byId.get(L.b.id); if (!o) continue; const J = inside(o); if (!J.pads.length) continue;
      const g = run(H(L.id, 5, seed) * 4294967296 | 0), pad = I.pads[g.i(0, I.pads.length - 1)], land = J.pads[g.i(0, J.pads.length - 1)];
      // which family: the rule is the drop it has and how far it must go. A tall tower over a long gap is a tube or a raft; a short
      // tower over a short gap is a mat racer or a family slide; the steepest towers take a speed slide or a drop hatch
      const span = Math.hypot(land.x - pad.x, land.y - pad.y), grade = pad.h / Math.max(span, 1);
      const able = KINDLY.filter(K => K.id !== 'river' && K.id !== 'toddler' && span >= K.long[0] * 0.7 && span <= K.long[1] * 2.4 && pad.h >= K.fall[0] * 0.8 && grade >= K.slope[0] * 0.42);
      const fam = (able.length ? able : [FAM.tube])[g.i(0, Math.max(0, able.length - 1))];
      const s = march(H(L.id, 9, seed) * 4294967296 | 0, [pad.x, pad.y, pad.h], [land.x, land.y], { kind: fam.id, end: [land.x + g.r(-20, 20), land.y + g.r(-20, 20), 2.6] });
      s.from = h.id; s.to = o.id; s.pad = pad; s.land = land; s.id = L.id; out.push(s);
      // a second and third line beside it, of another family, so a tower is a bundle and not one pipe
      for (let q = 0; q < (g() < 0.6 ? 2 : 1); q++) {
        const K2 = able.length ? able[(g.i(0, Math.max(0, able.length - 1)) + q + 1) % able.length] : FAM.body;
        const t2 = march(H(L.id, 31 + q, seed) * 4294967296 | 0, [pad.x + g.r(-5, 5), pad.y + g.r(-5, 5), pad.h - 2 - q * 2.5], [land.x, land.y], { kind: K2.id, end: [land.x + g.r(-26, 26), land.y + g.r(-26, 26), 2.6] });
        t2.from = h.id; t2.to = o.id; t2.pad = pad; t2.land = land; t2.id = L.id * 13 + 5 + q; t2.beside = s.id; out.push(t2);
      }
      // a branch: half way down, a second shell peels off and runs to a third hall
      if (g() < 0.42 && s.pts.length > 40) { const k = Math.floor(s.pts.length * g.r(0.3, 0.6)), P = s.pts[k], third = (h.links || []).map(q => byId.get(q.b.id)).find(q => q && q.id !== o.id && q.id !== h.id); if (third && P[2] > 9) { const b = march(H(L.id, 21, seed) * 4294967296 | 0, [P[0], P[1], P[2]], [third.x, third.y], { end: [third.x + g.r(-30, 30), third.y + g.r(-30, 30), 2.6] }); b.from = h.id; b.to = third.id; b.id = L.id * 7 + 1; b.branchOf = s.id; b.at = k; out.push(b); } }
    }
  }
  return out;
}

// ====================================================================================================================================
//  the world: chunks around the viewer, made when they come near and dropped when they go. Nothing is kept but the seed
// ====================================================================================================================================
export class Deep {
  constructor(seed = 1) { this.seed = seed | 0; this.C = new Map(); this.made = 0; }
  chunk(cx, cy) {
    const k = cx * 65536 + (cy & 65535); let c = this.C.get(k); if (c) { c.hit = this.made; return c; }
    const t0 = (typeof performance !== 'undefined' ? performance.now() : 0), halls = hallsIn(this.seed, cx, cy); c = { cx, cy, halls, hit: ++this.made, ms: 0 };
    for (const h of halls) h.chunk = c; this.C.set(k, c); c.ms = (typeof performance !== 'undefined' ? performance.now() : 0) - t0; return c;
  }
  // every hall whose middle is within r of the point, with its streets, its inside and the flumes that start in it
  around(x, y, r) {
    const c0 = Math.floor((x - r) / CH), c1 = Math.floor((x + r) / CH), d0 = Math.floor((y - r) / CH), d1 = Math.floor((y + r) / CH), halls = [];
    for (let cx = c0; cx <= c1; cx++) for (let cy = d0; cy <= d1; cy++) for (const h of this.chunk(cx, cy).halls) halls.push(h);
    const wide = []; for (let cx = c0 - 2; cx <= c1 + 2; cx++) for (let cy = d0 - 2; cy <= d1 + 2; cy++) for (const h of this.chunk(cx, cy).halls) wide.push(h);
    const byId = new Map(wide.map(h => [h.id, h])), links = [], seen = new Set();
    for (const h of wide) { h.links = linksOf(this.seed, h, wide); h.door = h.links.map(L => ({ a: L.aa, w: L.w, to: L.b.id })); }
    for (const h of halls) for (const L of h.links) { if (seen.has(L.id)) continue; seen.add(L.id); links.push(L); }
    return { halls, links, byId, flumes: flumes(this.seed, halls, byId) };
  }
  drop(x, y, r) { const n = Math.ceil(r / CH) + 3; for (const [k, c] of this.C) { if (Math.abs(c.cx - Math.floor(x / CH)) > n || Math.abs(c.cy - Math.floor(y / CH)) > n) { for (const h of c.halls) { h.in = null; h.links = null; } this.C.delete(k); } } }
  hallAt(x, y) { const cx = Math.floor(x / CH), cy = Math.floor(y / CH); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const h of this.chunk(cx + i, cy + j).halls) { const a = Math.atan2(y - h.y, x - h.x); if (Math.hypot(x - h.x, y - h.y) < rimAt(h, a)) return h; } return null; }
  // ---- where a person may walk: gates, the middle of a hall, the door of every house, and the paths between them -----------------
  graph(x, y, r) {
    const { halls, links } = this.around(x, y, r), N = [], E = [], id = new Map();
    const node = (x, y, z, t, o) => { const i = N.length; N.push({ i, x, y, z, t, ...o }); return i; }, link = (a, b) => { const A = N[a], B = N[b]; E.push([a, b, Math.hypot(A.x - B.x, A.y - B.y, (A.z - B.z) * 2)]); };
    for (const h of halls) { const I = inside(h), c = node(h.x, h.y, 0, 'hall', { hall: h.id }); id.set(h.id, c);
      for (const g of h.door || []) { const [gx, gy] = rimXY(h, g.a); link(c, node(gx, gy, 0, 'gate', { hall: h.id, to: g.to })); }
      for (const t of I.terr) link(c, node(t.x, t.y, t.z, 'door', { hall: h.id, kind: t.kind }));
      for (const p of I.pads) link(c, node(p.x, p.y, 0, 'tower', { hall: h.id, top: p.h })); }
    for (const L of links) { const a = id.get(L.a.id), b = id.get(L.b.id); if (a !== undefined && b !== undefined) link(a, b); }
    return { N, E };
  }
}
export default Deep;
