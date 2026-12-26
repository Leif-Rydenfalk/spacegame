// belt/deep: what the world under the rock looks like. The layout comes from sim/deep.js; here it becomes geometry.
// Seen from straight above with the roof off. So the detail that matters is the detail that is visible from above: the layers of a
// wall read as bands (rock, insulation, panel, rib, bolt, cable tray, pipe), a floor reads as inlays, joints, drains and wear, and
// everything that stands on the floor has a top worth looking at.
// Anything there are hundreds of — trees, loungers, people, stalls, crates — is handed back as instances, not as triangles.
import { Geo, C, pack } from '3d-ui';
import { TAU, clamp, hash } from '../sim/util.js';
import { inside, rimAt, rimXY, masts, outline, chain, rider, ridesIn, Deep, G as GRAV } from '../sim/deep.js';
import { furnish, shine } from './homes.js';

const H = (a, b, c) => hash(a | 0, b | 0, c | 0);
const run = s => { let i = 0; const f = () => H(s, i++, 0x51ed); f.r = (a, b) => a + f() * (b - a); f.i = (a, b) => Math.floor(a + f() * (b - a + 1)); f.of = L => L[Math.floor(f() * L.length) % L.length]; return f; };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), dim = (c, k) => c.map(v => v * k);
// the stone of the rock, the concrete that lines it, the steel of the ribs
const ROCK = [0.17, 0.155, 0.142], ROCK2 = [0.26, 0.235, 0.205], CRETE = [0.42, 0.41, 0.385], LINER = [0.58, 0.56, 0.5], RIB = [0.3, 0.31, 0.33], DECK = [0.44, 0.4, 0.34], SAND = [0.74, 0.66, 0.49], WET = [0.03, 0.26, 0.33], SHOAL = [0.2, 0.55, 0.56], DEEP = [0.012, 0.11, 0.19], FOAM = [0.78, 0.9, 0.93], MOSS = [0.1, 0.22, 0.08], TAR = [0.11, 0.11, 0.12];
const AWN = [[0.72, 0.18, 0.1], [0.9, 0.62, 0.12], [0.1, 0.35, 0.5], [0.2, 0.42, 0.18], [0.62, 0.3, 0.55], [0.85, 0.45, 0.1]];
const FLU = [[0.12, 0.5, 0.78], [0.82, 0.22, 0.12], [0.95, 0.72, 0.1], [0.15, 0.62, 0.45], [0.6, 0.2, 0.62], [0.9, 0.42, 0.1]];

// ---- an outline, shrunk. The halls are big and round, so this is done on the radius, not by walking the edges ---------------------
const ringP = (h, off, n = 64) => { const p = new Float32Array(n * 2); for (let i = 0; i < n; i++) { const a = i / n * TAU, r = Math.max(2, rimAt(h, a) - off); p[i * 2] = h.x + Math.cos(a) * r; p[i * 2 + 1] = h.y + Math.sin(a) * r; } return p; };
const shrink = (p, k, cx, cy) => { const o = new Float32Array(p.length); for (let i = 0; i < p.length; i += 2) { const dx = p[i] - cx, dy = p[i + 1] - cy, l = Math.hypot(dx, dy) || 1, q = Math.max(0.5, l - k); o[i] = cx + dx / l * q; o[i + 1] = cy + dy / l * q; } return o; };
const mid = p => { let x = 0, y = 0; for (let i = 0; i < p.length; i += 2) { x += p[i]; y += p[i + 1]; } return [x / (p.length / 2), y / (p.length / 2)]; };

// ====================================================================================================================================
//  the wall of a hall, in layers. From the rock inwards: raw stone, sprayed lining, insulation blanket between ribs, a panel skin,
//  and on the face of it the ribs themselves with their bolts, the cable trays, the pipe runs and the vents. Every layer is a band,
//  so from above the wall is not one grey line but nine
// ====================================================================================================================================
function wallOf(g, h, f, lod) {
  const n = lod > 1 ? 40 : 96, z = h.roof, step = TAU / n;
  const band = (o0, o1, z0, z1, c, rough = 0.8, metal = 0, glow = 0) => { const a = ringP(h, o0, n), b = ringP(h, o1, n); g.mat(c, rough, metal, glow); g.loft(a, z0, b, z1); };
  // the rock, cut back. It is not smooth: every third face steps in or out
  g.mat(ROCK, 0.95); { const a = ringP(h, -14, n), b = new Float32Array(n * 2); for (let i = 0; i < n; i++) { const t = i / n * TAU, r = rimAt(h, t) + (H(h.id, i, 3) - 0.5) * clamp(h.R * 0.045, 0.6, 4); b[i * 2] = h.x + Math.cos(t) * r; b[i * 2 + 1] = h.y + Math.sin(t) * r; } g.loft(a, -1.5, b, z * 0.72); g.mat(ROCK2, 0.98); g.loft(b, z * 0.72, ringP(h, 2.6, n), z); }
  band(2.6, 2.1, z * 0.6, z * 0.6, dim(CRETE, 0.8));                       // the sprayed lining, seen edge on
  band(2.1, 1.6, 0, z * 0.62, mix(CRETE, ROCK, 0.3), 0.9);                 // insulation blanket, dull
  band(1.6, 1.15, 0, z * 0.58, LINER, 0.7);                                 // the panel skin
  band(1.15, 1.08, 0, z * 0.58, dim(LINER, 0.55), 0.8);                     // the gap behind the panel
  // the ribs: one every few metres, standing proud of the panel, each with bolts down both flanges and a lamp between every second pair
  const rn = Math.max(10, Math.round(TAU * h.R / clamp(h.R * 0.06, 3.2, 9))), rw = clamp(h.R * 0.012, 0.3, 1.1);
  for (let i = 0; i < rn; i++) {
    const a = i / rn * TAU + f.r(-0.004, 0.004), r = rimAt(h, a) - 1.1, x = h.x + Math.cos(a) * r, y = h.y + Math.sin(a) * r, t = a + Math.PI / 2, deep = clamp(h.R * 0.03, 0.9, 2.6);
    g.mat(RIB, 0.45, 0.55); g.box(x, y, 0, rw, deep, z * 0.6, t, rw * 0.22);
    if (lod < 2) { g.mat(dim(RIB, 1.5), 0.35, 0.7); for (let k = -1; k <= 1; k += 2) for (let b = 0; b < Math.max(2, Math.round(deep / 0.5)); b++) { const u = (b + 0.5) / Math.max(2, Math.round(deep / 0.5)) - 0.5; g.cyl(x + Math.cos(a) * u * deep - Math.sin(a) * 0, y + Math.sin(a) * u * deep, z * 0.6, rw * 0.13, rw * 0.1, 6); void k; } }
    if (i % 2 === 0) { g.mat(C.warm, 0.3, 0, 1.8); g.box(h.x + Math.cos(a + step * 0.5) * (r - 0.3), h.y + Math.sin(a + step * 0.5) * (r - 0.3), z * 0.58, 0.14, deep * 0.8, 0.07, t); }
    // what is racked between two ribs: books and crates in a home hall, gear and bottles elsewhere
    if (lod < 1 && H(h.id, i, 9) < 0.55) { const m = Math.max(2, Math.round(h.R * 0.012 + 3)); for (let k = 0; k < m; k++) { const b = a + step * (k + 0.6) / m * 0.9, rr = rimAt(h, b) - 1.45; for (let s = 0; s < 4; s++) { const q = H(h.id, i * 31 + k * 7 + s, 5); g.mat(q < 0.3 ? dim(C.wood, 0.8 + q) : q < 0.6 ? AWN[(i + k) % 6] : [0.3 + q * 0.4, 0.26, 0.2], 0.8); g.box(h.x + Math.cos(b) * rr, h.y + Math.sin(b) * rr, 0.3 + s * 0.52, 0.28, 0.26 + q * 0.2, 0.34 + q * 0.16, b + Math.PI / 2); } } }
  }
  // cable trays and pipe runs round the whole hall, at three heights, each a different colour
  if (lod < 2) { const P = [[0.9, 0.22, [0.42, 0.26, 0.14]], [0.72, 0.16, C.copper], [0.55, 0.12, [0.1, 0.3, 0.45]], [0.4, 0.1, [0.5, 0.5, 0.52]]];
    for (const [k, w, c] of P) { const q = ringP(h, 0.75, n); g.mat(c, 0.4, 0.6); for (let i = 0; i < n; i++) { const j = (i + 1) % n, A = [q[i * 2], q[i * 2 + 1], z * 0.6 * k], B = [q[j * 2], q[j * 2 + 1], z * 0.6 * k]; g.rod(A, B, w, w, 6, 0); } } }
  // vents and hatches in the panel, far apart
  const vn = Math.max(3, Math.round(TAU * h.R / 38)); for (let i = 0; i < vn; i++) { const a = (i + 0.37) / vn * TAU, r = rimAt(h, a) - 1.2, x = h.x + Math.cos(a) * r, y = h.y + Math.sin(a) * r, t = a + Math.PI / 2, q = H(h.id, i, 17);
    if (q < 0.45) { g.mat(TAR, 0.7, 0.3); g.box(x, y, z * 0.2, 0.3, 2.6, 2.2, t); g.mat(C.steel, 0.45, 0.7); for (let k = 0; k < 7; k++) g.box(x - Math.cos(a) * 0.18, y - Math.sin(a) * 0.18, z * 0.2 + 0.2 + k * 0.28, 0.12, 2.3, 0.14, t); }
    else if (q < 0.7) { g.mat(C.gun, 0.5, 0.5); g.box(x, y, 0, 0.36, 2.2, 2.5, t, 0.12); g.mat(C.orange, 0.5); g.box(x - Math.cos(a) * 0.19, y - Math.sin(a) * 0.19, 0.3, 0.06, 1.7, 1.9, t); g.mat(C.steel, 0.3, 0.9); g.cyl(x - Math.cos(a) * 0.26, y - Math.sin(a) * 0.26, 1.1, 0.22, 0.09, 12); }
    else { g.mat(dim(C.cyan, 0.6), 0.1, 0.2, 0.5); g.box(x, y, 1.4, 0.2, 3.2, 2.1, t); g.mat(C.gun, 0.5, 0.5); g.box(x, y, 1.2, 0.34, 3.5, 0.24, t); g.box(x, y, 3.5, 0.34, 3.5, 0.24, t); }
  }
}

// ---- the terraces of homes round the rim. Each dwelling is a room with a floor, three walls, a door onto the walk and, when the
// eye is near enough, the whole of homes.js inside it --------------------------------------------------------------------------
function terraceOf(g, h, I, f, lod, near, L) {
  const steps = h.R > 150 ? 3 : h.R > 85 ? 2 : 1, wide = clamp(h.R * 0.09, 6, 13), lit = { p: ringP(h, 0, 24), A: 1e6, ri: h.R, x: h.x, y: h.y }, s0 = g.a.length;
  // the walk in front of the houses follows only the stretches they stand in: where there are none, the ribbed wall of the hall is bare
  const PT = (a, o) => { const r = rimAt(h, a) - o; return [h.x + Math.cos(a) * r, h.y + Math.sin(a) * r]; }, drop = clamp(h.roof * 0.11, 3.2, 5.5);
  for (let s = 0; s < steps; s++) { const back = 2 + s * (wide + 3.5), z = s * drop, out = back + wide + 3.4;
    for (const [u0, u1] of (h.runs || [[0, TAU]])) { const m = Math.max(4, Math.round((u1 - u0) * h.R / (lod > 1 ? 9 : 3.2)));
      for (let i = 0; i < m; i++) { const a = u0 + (u1 - u0) * i / m, b = u0 + (u1 - u0) * (i + 1) / m, A0 = PT(a, back), A1 = PT(a, out), B0 = PT(b, back), B1 = PT(b, out);
        g.mat(DECK, 0.8); g.quad([A0[0], A0[1], z + 0.02], [B0[0], B0[1], z + 0.02], [B1[0], B1[1], z + 0.02], [A1[0], A1[1], z + 0.02]);
        g.mat(mix(CRETE, DECK, 0.35), 0.75); g.quad([A1[0], A1[1], z + 0.02], [B1[0], B1[1], z + 0.02], [B1[0], B1[1], z - (s ? drop : 1.4)], [A1[0], A1[1], z - (s ? drop : 1.4)]);
        if (lod < 1 && i % 2 === 0) { g.mat(dim(DECK, 0.72), 0.85); g.rod([A0[0], A0[1], z + 0.03], [A1[0], A1[1], z + 0.03], 0.06, 0.06, 4, 0); }
        g.mat(C.warm, 0.3, 0, 1.3); const q0 = PT(a, out - 0.25), q1 = PT(b, out - 0.25); if (i % 2 === 0) g.rod([q0[0], q0[1], z + 0.05], [q1[0], q1[1], z + 0.05], 0.05, 0.05, 4, 0);
        g.mat(C.steel, 0.35, 0.8); g.rod([A1[0], A1[1], z + 1.05], [B1[0], B1[1], z + 1.05], 0.035, 0.035, 5, 0); if (i % 2 === 0) g.rod([A1[0], A1[1], z], [A1[0], A1[1], z + 1.05], 0.03, 0.03, 5, 0);
        // one stair down to the terrace below, half way along each stretch
        if (s && i === (m >> 1)) for (let k = 0; k < 10; k++) { const c = PT(a, out + 0.4 + k * 0.42); g.mat(dim(DECK, 0.95), 0.8); g.box(c[0], c[1], z - drop * (k / 9), 0.42, 2.6, 0.22, a + Math.PI / 2); }
      } }
  }
  shine(g, s0, lit, L, 0.17);
  for (const t of I.terr) {
    const k0 = g.a.length, c = Math.cos(t.t), s = Math.sin(t.t), w = t.w, d = t.d, P = (u, v) => [t.x + c * u - s * v, t.y + s * u + c * v];
    // the box: floor, two side walls, a back wall, a lintel over the door. The front is open to the walk, as it is in the pictures
    g.mat(dim(mix(CRETE, LINER, H(h.id, t.a * 97 | 0, 2)), 0.62), 0.78); g.box(t.x, t.y, t.z - 0.12, d + 0.5, w + 0.5, 0.14, t.t);
    const wallc = mix(mix([0.36, 0.33, 0.3], [0.5, 0.42, 0.34], H(h.id, t.a * 61 | 0, 8)), AWN[Math.floor(H(h.id, t.a * 37 | 0, 11) * 6)], 0.12 + 0.2 * H(h.id, t.a * 17 | 0, 13));
    g.mat(wallc, 0.75); for (const v of [-1, 1]) g.box(...P(0, v * w / 2), t.z, d, 0.26, 2.5, t.t, 0.03);
    g.box(...P(-d / 2, 0), t.z, 0.3, w, 2.6, t.t, 0.03); g.box(...P(d / 2, 0), t.z + 2.2, 0.26, w, 0.5, t.t);
    g.mat(dim(wallc, 0.6), 0.8); g.box(...P(-d / 2 + 0.17, 0), t.z + 0.05, 0.05, w - 0.1, 2.4, t.t);     // the shadow line where wall meets wall
    g.mat(C.warm, 0.35, 0, 1.1); g.box(...P(d / 2 - 0.18, 0), t.z + 2.16, 0.07, w * 0.7, 0.05, t.t);     // the lamp over the door
    if (lod < 1 && near && near(t.x, t.y)) {
      shine(g, k0, lit, L, 0.19);
      // the whole room, by the same rules as a cabin aboard ship: Vitruvian furniture, a floor laid in boards, lamps with falloff
      const hw = w / 2 - 0.35, hd = d / 2 - 0.35, p = [], N = 14;
      for (let i = 0; i < N; i++) { const a = i / N * TAU, u = Math.cos(a) * hd * (i % 7 ? 1 : 0.86), v = Math.sin(a) * hw; const [x, y] = P(u, v); p.push(x, y); }
      const b = { x: t.x, y: t.y, p, ri: Math.min(hw, hd), A: w * d, nb: [], t: 0, ship: h.id, r: t.t };
      try { furnish(g, b, p, [[...P(hd, 0), 0.8]], t.kind, g.a.length); } catch (e) { void e; }
    } else if (lod < 2) {
      // too far for furniture: the things big enough to make out from up here, so the room is never an empty box
      const r = run(H(h.id, t.a * 211 | 0, 4));
      g.mat(mix(DECK, C.wood, r()), 0.7); g.box(t.x, t.y, t.z - 0.02, d - 0.5, w - 0.5, 0.05, t.t);
      if (t.kind === 'cabin' || t.kind === 'bunks') { g.mat([0.5, 0.47, 0.42], 0.9); g.box(...P(-d * 0.22, w * 0.18), t.z + 0.05, 1.95, 1.5, 0.55, t.t, 0.08); g.mat(C.white, 0.95); g.box(...P(-d * 0.22 - 0.6, w * 0.18), t.z + 0.6, 0.6, 1.3, 0.14, t.t, 0.06); g.mat(mix([0.3, 0.1, 0.1], [0.1, 0.2, 0.3], r()), 0.95); g.box(...P(-d * 0.22 + 0.4, w * 0.18), t.z + 0.6, 1.1, 1.44, 0.1, t.t, 0.04); }
      else if (t.kind === 'kitchen') { g.mat([0.2, 0.22, 0.24], 0.5, 0.3); g.box(...P(0, -w * 0.33), t.z + 0.05, d - 1, 0.7, 0.9, t.t, 0.03); g.mat(C.wood, 0.6); g.box(...P(d * 0.1, w * 0.2), t.z + 0.05, 1.3, 1.0, 0.76, t.t, 0.04); }
      else { g.mat(mix([0.26, 0.1, 0.07], [0.1, 0.16, 0.2], r()), 0.95); g.box(...P(-d * 0.2, 0), t.z + 0.05, 0.95, w * 0.62, 0.42, t.t, 0.12); g.mat([0.4, 0.33, 0.25], 0.95); g.box(...P(d * 0.08, 0), t.z + 0.04, d * 0.45, w * 0.5, 0.02, t.t); }
      shine(g, k0, lit, L, 0.19);
    } else shine(g, k0, lit, L, 0.19);
  }
}

// ---- water, as one surface and not as strips. The bed is modelled first: deep in the middle, shoaling to nothing at the shore.
// A wave train runs in from the deep end. Where it shoals the rules are the ordinary ones of shallow water: the wave goes as fast
// as root(g * depth), so it slows and its length shortens in the same ratio, and its height grows as the fourth root of that
// slowing (Green's law). It breaks where the height reaches about 0.78 of the depth (McCowan), and past that point the height is
// held to the depth. The crest skews forward as it steepens, so the back is long and the face is short and steep, and foam is laid
// on the breaking face and trails behind it as lace. Colour comes from the depth under each point, not from a ring of discs -----
const GW = 9.81;
function rayTable(p, cx, cy, N = 192) {
  const T = new Float32Array(N), n = p.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, x0 = p[i * 2] - cx, y0 = p[i * 2 + 1] - cy, x1 = p[j * 2] - cx, y1 = p[j * 2 + 1] - cy;
    const steps = Math.max(2, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(1, Math.hypot(x0, y0)) * N / 3) + 2);
    for (let k = 0; k <= steps; k++) { const t = k / steps, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, r = Math.hypot(x, y); const bi = ((Math.round((Math.atan2(y, x) + Math.PI) / TAU * N) % N) + N) % N; if (r > T[bi]) T[bi] = r; }
  }
  for (let k = 0; k < N; k++) if (!T[k]) { let l = k - 1, r = k + 1, g1 = 0, g2 = 0; while (!(g1 = T[((l % N) + N) % N]) && k - l < N) l--; while (!(g2 = T[r % N]) && r - k < N) r++; T[k] = (g1 + g2) / 2 || 1; }
  return a => { const u = (a + Math.PI) / TAU * N, i = Math.floor(u), t = u - i; return T[((i % N) + N) % N] * (1 - t) + T[(((i + 1) % N) + N) % N] * t; };
}
// the one-dimensional run of the wave train from the deep end to the beach: length, height, whether it has broken, foam left behind
function train(dmax, reach_, H0, L0) {
  const M = 220, du = reach_ * 2 / M, out = []; let phase = 0, broken = 0, lace = 0;
  const c0 = Math.sqrt(GW * Math.max(dmax, 0.4));
  for (let i = 0; i <= M; i++) {
    const u = -reach_ + i * du, s = clamp((reach_ - u) / (reach_ * 2), 0, 1);               // 1 at the deep end, 0 at the beach
    const d = Math.max(0.1, dmax * Math.pow(s, 0.4));
    const c = Math.sqrt(GW * d), L = Math.max(1.2, L0 * c / c0), Hs = H0 * Math.pow(c0 / c, 0.5);
    const lim = 0.78 * d; let Hh = Hs; broken = Hs > lim ? 1 : 0; if (broken) Hh = lim;
    lace = Math.max(broken ? 1 : 0, lace * Math.pow(0.78, du));
    phase += TAU * du / L;
    out.push({ u, d, L, h: Hh, steep: clamp(Hh / Math.max(d, 0.1) / 0.78, 0, 1), phase, foam: lace });
  }
  return { out, at: u => { const k = clamp((u + reach_) / (reach_ * 2) * M, 0, M), i = Math.floor(k), t = k - i, A = out[i], B = out[Math.min(M, i + 1)]; return { d: A.d + (B.d - A.d) * t, h: A.h + (B.h - A.h) * t, steep: A.steep + (B.steep - A.steep) * t, phase: A.phase + (B.phase - A.phase) * t, foam: A.foam + (B.foam - A.foam) * t }; } };
}
function waterOf(g, h, I, f, lod) {
  for (const w of I.water) {
    const [cx, cy] = [w.x, w.y], shore = I.sand.some(s => s.x === w.x && s.y === w.y), Z = 0.17, R = rayTable(w.p, cx, cy);
    if (!shore) { g.mat([0.52, 0.5, 0.46], 0.4); g.loft(w.p, 0, shrink(w.p, -0.9, cx, cy), 0.26); g.face(shrink(w.p, -0.9, cx, cy), 0.26); g.mat(dim(CRETE, 0.75), 0.5); g.loft(w.p, 0.26, w.p, 0.1); }
    const dmax = clamp(w.r * 0.055, 0.9, 3.4), a0 = I.sand[0] && I.sand[0].x === w.x ? I.sand[0].a + Math.PI : f.r(0, TAU), ca = Math.cos(a0), sa = Math.sin(a0);
    const H0 = w.wave ? clamp(dmax * 0.17, 0.22, 0.6) : 0.045, L0 = w.wave ? clamp(w.r * 0.34, 9, 36) : 6, T = train(dmax, w.r, H0, L0);
    const M = lod > 1 ? 40 : lod ? 72 : 128, K = lod > 1 ? 7 : lod ? 14 : 24;
    // the bed under the water, so the shallows show sand through the surface and the middle shows none
    const bed = (ax, k) => { const rr = R(ax) * k; return [cx + Math.cos(ax) * rr, cy + Math.sin(ax) * rr]; };
    for (let i = 0; i < M; i++) { const a1 = i * TAU / M, a2 = (i + 1) * TAU / M;
      for (let k = 0; k < K; k++) { const s1 = k / K, s2 = (k + 1) / K, P = [bed(a1, s1), bed(a2, s1), bed(a2, s2), bed(a1, s2)];
        const dd = dmax * Math.pow(1 - (s1 + s2) / 2, 0.22); g.mat(mix(mix(SAND, [0.5, 0.45, 0.33], 0.4), dim(WET, 0.8), clamp(dd / dmax, 0, 1)), 0.9);
        g.quad([P[0][0], P[0][1], Z - 0.3 - dd], [P[1][0], P[1][1], Z - 0.3 - dd], [P[2][0], P[2][1], Z - 0.3 - dmax * Math.pow(1 - s2, 0.22)], [P[3][0], P[3][1], Z - 0.3 - dmax * Math.pow(1 - s2, 0.22)], [0, 0, 1]); } }
    if (lod > 1) { g.mat(mix(WET, DEEP, 0.5), 0.07, 0.1, 0.03); g.face(w.p, Z); continue; }
    // the surface itself: one mesh, its height from the train, its colour from the depth under it and the foam on it
    const sur = new Array(M + 1), c0 = Math.sqrt(GW * Math.max(dmax, 0.4)); const jit = (x, y) => Math.sin(x * 0.21 + y * 0.13) * 0.5 + Math.sin(x * 0.07 - y * 0.31) * 0.5;
    // where the train first breaks, walking from the deep middle out to the shore: past it the water is white and laced
    let sBreak = 1.2; for (let i = 0; i < 200; i++) { const ss = i / 199, dl = Math.max(0.1, dmax * Math.pow(1 - ss, 0.22)); if (H0 * Math.sqrt(c0 / Math.sqrt(GW * dl)) > 0.78 * dl) { sBreak = ss; break; } }
    for (let i = 0; i <= M; i++) { const ax = i * TAU / M, rr = R(ax), row = []; 
      for (let k = 0; k <= K; k++) { const s = k / K, x = cx + Math.cos(ax) * rr * s, y = cy + Math.sin(ax) * rr * s;
        const u0 = (x - cx) * ca + (y - cy) * sa, v = -(x - cx) * sa + (y - cy) * ca;
        // refraction: as the water shallows the crest swings round to lie along the depth contour, so it meets the beach square on
        const shal = clamp(1 - Math.pow(1 - s, 0.22), 0, 1), kk = Math.pow(shal, 1.7) * 0.8, u = u0 * (1 - kk) + (w.r * (2 * s - 1)) * kk;
        const q = T.at(clamp(u, -w.r, w.r));
        // the height is worked out from the depth under THIS point, not from a line across the pool, so every shore has its surf
        const dloc = Math.max(0.1, dmax * Math.pow(1 - s, 0.22)), Hs = H0 * Math.sqrt(c0 / Math.sqrt(GW * dloc)), lim = 0.78 * dloc;
        const Hh = Math.min(Hs, lim), steep = clamp(Hh / dloc / 0.78, 0, 1), lace = clamp((s - sBreak) / 0.07, 0, 1) * Math.pow(0.5, clamp((s - sBreak) / 0.1, 0, 9));
        const edgeFade = clamp((1 - s) * 6.5, 0, 1), ph = q.phase + jit(x, y) * 0.55 + v * 0.008;
        // the crest leans forward as it steepens: a long back and a short, steep face
        const sk = 0.9 * steep;
        // a second, shorter swell across the first, and a fine chop on both, so the surface is never a smooth plank
        const cross = Math.sin((u0 * 0.55 - v * 1.25) * 0.09 + 1.7) * Hh * 0.2, chop = (Math.sin(x * 1.21 + y * 0.77) + Math.sin(x * 0.63 - y * 1.44) * 0.8) * 0.024;
        const eta = ((Hh / 2) * Math.cos(ph + sk * Math.sin(ph)) + cross + chop) * edgeFade;
        const face = -Math.sin(ph + sk * Math.sin(ph));                                        // positive on the shoreward face
        const foam = clamp(steep * 3.4 - 2.1, 0, 1) * clamp(face * 1.5 + 0.5, 0, 1) + lace * 0.6 * clamp(0.25 + 0.75 * Math.cos(ph * 1.9 + jit(x * 3, y * 3) * 2), 0, 1) + clamp((s - 0.95) * 20, 0, 1) * 0.8;
        const dep = clamp(dloc / dmax, 0, 1);
        row.push([x, y, Z + eta, clamp(foam, 0, 1), dep]);
      } sur[i] = row; }
    for (let i = 0; i < M; i++) for (let k = 0; k < K; k++) {
      const A = sur[i][k], B = sur[i + 1][k], Cq = sur[i + 1][k + 1], D = sur[i][k + 1], fm = (A[3] + B[3] + Cq[3] + D[3]) / 4, dp = (A[4] + B[4] + Cq[4] + D[4]) / 4;
      const base = mix(SHOAL, DEEP, Math.pow(dp, 0.75)), col = mix(base, FOAM, Math.pow(fm, 1.25) * 0.95);
      g.mat(col, 0.06 + fm * 0.6, 0.18 * (1 - fm), 0.012 + fm * 0.03);
      g.quad([A[0], A[1], A[2]], [B[0], B[1], B[2]], [Cq[0], Cq[1], Cq[2]], [D[0], D[1], D[2]]);
    }
    // a ladder at the deep end
    for (let i = 0; i < 3; i++) { const a = f.r(0, TAU), x = cx + Math.cos(a) * R(a) * 0.9, y = cy + Math.sin(a) * R(a) * 0.9; g.mat(C.steel, 0.25, 0.9); for (const o of [-0.25, 0.25]) { const X = x - Math.sin(a) * o, Y = y + Math.cos(a) * o; g.rod([X, Y, Z], [X, Y, 1.1], 0.045, 0.045, 6, 0); } g.rod([x - Math.sin(a) * 0.25, y + Math.cos(a) * 0.25, 1.05], [x + Math.sin(a) * 0.25, y - Math.cos(a) * 0.25, 1.05], 0.035, 0.035, 5, 0); }
  }
}
// the beach: sand that climbs out of the water, towels, loungers in rows along the shore, umbrellas
function sandOf(g, h, I, f, lod, add) {
  for (const s of I.sand) {
    // the beach climbs out of the water: the shore line is at the water, the back of it a metre up, and in between the sand is laid
    // in long ribs so the slope can be read from straight above
    const n = s.p.length / 2, inP = s.in;
    g.mat(dim(SAND, 0.74), 1); g.loft(s.p, 0.9, inP, -0.3);                             // the slope itself, dark where it is wet
    for (let k = 1; k <= 5; k++) { const t = k / 6, q = new Float32Array(s.p.length); for (let i = 0; i < s.p.length; i += 2) { q[i] = inP[i] + (s.p[i] - inP[i]) * t; q[i + 1] = inP[i + 1] + (s.p[i + 1] - inP[i + 1]) * t; } g.mat(dim(SAND, 0.74 + 0.1 * k), 1); g.loft(q, 0.9 * t * t + 0.02, inP, -0.28); }
    g.mat(dim(SAND, 0.9), 1); g.loft(s.p, 0.9, s.p, 0.05);      // the back of the beach, where it drops to the floor of the hall
    if (lod > 1) continue;
    // what is on it: loungers in short rows facing the water, parasols, towels, people
    const rows = Math.max(3, Math.round(s.deep / 1.7)), per = Math.max(5, Math.round(n * 1.1));
    for (let r = 0; r < rows; r++) for (let i = 0; i < per; i++) {
      const t = (i + 0.5) / per, j = Math.floor(t * n) * 2, k = (r + 0.7) / (rows + 0.6);
      const x = inP[j] + (s.p[j] - inP[j]) * k + f.r(-0.35, 0.35), y = inP[j + 1] + (s.p[j + 1] - inP[j + 1]) * k + f.r(-0.35, 0.35);
      if (Math.hypot(x - s.x, y - s.y) < s.r * 1.02 || !I.free(x, y, 1)) continue;
      const a = Math.atan2(s.y - y, s.x - x) + f.r(-0.3, 0.3), q = f();
      if (q < 0.52) add('lounger', x, y, a, f.r(0.9, 1.1), AWN[f.i(0, 5)]);
      else if (q < 0.68) add('brolly', x, y, a, f.r(0.9, 1.3), AWN[f.i(0, 5)]);
      else if (q < 0.84) add('folk', x, y, a, f.r(0.94, 1.06), null);
      else { g.mat(AWN[f.i(0, 5)], 0.98); g.box(x, y, 0.4 + 0.5 * k, f.r(1.4, 2), f.r(0.7, 1), 0.02, a); }
    }
  }
}
// ---- paths: paving with a kerb, a worn middle, lamps, benches, and at the edge of a park the grass creeping in -------------------
function pathsOf(g, h, I, f, lod, add) {
  for (const P of I.paths) { const p = P.p, m = p.length / 2, w = P.w;
    for (let i = 0; i + 1 < m; i++) { const x0 = p[i * 2], y0 = p[i * 2 + 1], x1 = p[i * 2 + 2], y1 = p[i * 2 + 3], a = Math.atan2(y1 - y0, x1 - x0), l = Math.hypot(x1 - x0, y1 - y0);
      g.mat(mix(DECK, CRETE, 0.5), 0.85); g.box((x0 + x1) / 2, (y0 + y1) / 2, 0, l + 0.2, w, 0.1, a);
      g.mat(dim(DECK, 1.15), 0.8); g.box((x0 + x1) / 2, (y0 + y1) / 2, 0.1, l + 0.2, w * 0.55, 0.012, a);
      if (lod < 1) { g.mat(dim(CRETE, 0.6), 0.9); for (let k = 0; k * 1.4 < l; k++) { const t = (k + 0.5) * 1.4 / l; g.box(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 0.102, 0.05, w, 0.008, a); } }
      g.mat(dim(CRETE, 0.9), 0.85); for (const v of [-1, 1]) g.box((x0 + x1) / 2 - Math.sin(a) * v * w / 2, (y0 + y1) / 2 + Math.cos(a) * v * w / 2, 0, l + 0.2, 0.22, 0.17, a);
    } }
  for (const L of I.lamps) { if (lod > 1) continue; g.mat(C.gun, 0.5, 0.5); g.cyl(L.x, L.y, 0, 0.2, 0.12, 10); g.mat(C.steel, 0.4, 0.75); g.rod([L.x, L.y, 0], [L.x, L.y, L.h], 0.07, 0.045, 7, 0); g.mat([0.1, 0.1, 0.11], 0.5, 0.4); g.cyl(L.x, L.y, L.h, 0.34, 0.1, 12, 0.04); g.mat(C.warm, 0.3, 0, 2.4); g.cyl(L.x, L.y, L.h - 0.1, 0.27, 0.1, 12); if (L.rim) { g.mat(C.gun, 0.5, 0.5); g.box(L.x, L.y, 1.1, 0.5, 0.12, 0.7, Math.atan2(L.y - h.y, L.x - h.x)); } void add; }
}
// ---- a market row: a table, crates of goods on it, an awning over, a crate stack beside -----------------------------------------
function stallsOf(g, h, I, f, lod, add) {
  for (const s of I.stalls) { const c = Math.cos(s.a), n = Math.sin(s.a), P = (u, v) => [s.x + c * u - n * v, s.y + n * u + c * v];
    g.mat(dim(C.wood, 0.9), 0.8); g.box(s.x, s.y, 0, s.d, s.w, 0.86, s.a, 0.03);
    g.mat(mix(C.wood, DECK, 0.4), 0.7); g.box(s.x, s.y, 0.86, s.d + 0.2, s.w + 0.2, 0.07, s.a, 0.02);
    if (lod < 1) { const rows = Math.max(2, Math.round(s.w / 0.5)); for (let i = 0; i < rows; i++) for (let j = 0; j < 2; j++) { const q = H(s.x * 13 | 0, s.y * 7 + i * 3 + j, 5); const [x, y] = P((j - 0.5) * s.d * 0.42, (i + 0.5 - rows / 2) * s.w / rows); g.mat(q < 0.4 ? AWN[(i + j) % 6] : q < 0.7 ? [0.3, 0.42, 0.14] : [0.6, 0.5, 0.3], 0.85); if (q < 0.35) { g.box(x, y, 0.93, 0.34, s.w / rows * 0.8, 0.14, s.a, 0.03); for (let k = 0; k < 4; k++) g.ball(x + (H(i, j * 7 + k, 3) - 0.5) * 0.24, y + (H(i + 9, j + k, 4) - 0.5) * 0.26, 1.04, 0.06, 6); } else g.box(x, y, 0.93, 0.3, s.w / rows * 0.75, 0.2 + q * 0.2, s.a, 0.03); } }
    g.mat(C.steel, 0.4, 0.75); for (const u of [-1, 1]) for (const v of [-1, 1]) { const [x, y] = P(u * s.d * 0.5, v * s.w * 0.5); g.rod([x, y, 0.86], [x, y, 2.4], 0.035, 0.03, 6, 0); }
    g.mat(AWN[s.c], 0.9); for (let i = 0; i < 5; i++) { const u = (i / 4 - 0.5) * (s.d + 0.9); const [x, y] = P(u, 0); g.box(x, y, 2.4 + Math.cos((i / 4 - 0.5) * 2.2) * 0.22, (s.d + 0.9) / 4.4, s.w + 0.9, 0.05, s.a); }
    if (lod < 1) { add('crate', ...P(-s.d * 0.9, s.w * 0.4), s.a, 1, null); add('folk', ...P(-s.d * 0.78, 0), s.a, 1, null); }
  }
}
// ---- the things that make a floor a place: a pavilion, a café under an awning, a play frame, benches, a pond, planters, a court,
// a bandstand. All of them round or bent, none of them on a grid -------------------------------------------------------------
function propsOf(g, h, I, f, lod, add) {
  for (const P of I.props || []) { const { x, y, r, a } = P, c = AWN[P.c];
    if (P.kind === 'pavilion' || P.kind === 'bandstand') {
      const n = P.kind === 'bandstand' ? 8 : 6; g.mat(dim(CRETE, 1.05), 0.75); g.cyl(x, y, 0.01, r, 0.35, n * 3, 0.06);
      g.mat(mix(C.wood, DECK, 0.3), 0.7); g.cyl(x, y, 0.36, r - 0.4, 0.05, n * 3);
      g.mat(C.steel, 0.4, 0.75); for (let i = 0; i < n; i++) { const t = a + i / n * TAU; g.rod([x + Math.cos(t) * (r - 0.5), y + Math.sin(t) * (r - 0.5), 0.36], [x + Math.cos(t) * (r - 0.5), y + Math.sin(t) * (r - 0.5), 3.2], 0.08, 0.07, 6, 0); }
      g.mat(c, 0.85); for (let i = 0; i < n; i++) { const t0 = a + i / n * TAU, t1 = a + (i + 1) / n * TAU; g.tri([x, y, 4.3], [x + Math.cos(t0) * (r + 0.5), y + Math.sin(t0) * (r + 0.5), 3.2], [x + Math.cos(t1) * (r + 0.5), y + Math.sin(t1) * (r + 0.5), 3.2]); }
      g.mat(dim(c, 0.6), 0.85); for (let i = 0; i < n; i++) { const t = a + i / n * TAU; g.rod([x, y, 4.3], [x + Math.cos(t) * (r + 0.5), y + Math.sin(t) * (r + 0.5), 3.2], 0.07, 0.07, 5, 0); }
      if (lod < 1) for (let i = 0; i < n; i++) { const t = a + (i + 0.5) / n * TAU; add('folk', x + Math.cos(t) * r * 0.6, y + Math.sin(t) * r * 0.6, t, 1, null); }
    } else if (P.kind === 'cafe') {
      g.mat(mix(DECK, C.wood, 0.4), 0.7); g.cyl(x, y, 0.01, r * 1.2, 0.08, 26);
      g.mat(mix(LINER, DECK, 0.4), 0.78); g.box(x, y, 0.08, r * 0.9, r * 0.8, 3, a, 0.1);
      g.mat(c, 0.85); for (let i = 0; i < 4; i++) g.box(x + Math.cos(a) * (r * 0.45 + i * 0.5), y + Math.sin(a) * (r * 0.45 + i * 0.5), 2.8 - i * 0.1, 0.5, r * 0.85, 0.06, a);
      g.mat(C.warm, 0.3, 0, 1.6); g.box(x + Math.cos(a) * r * 0.46, y + Math.sin(a) * r * 0.46, 2.5, 0.08, r * 0.6, 0.1, a);
      if (lod < 1) for (let i = 0; i < 5; i++) { const t = a + 1.2 + i * 0.45, d = r * (0.9 + 0.25 * (i & 1)); g.mat(C.white, 0.5); g.cyl(x + Math.cos(t) * d, y + Math.sin(t) * d, 0, 0.1, 0.72, 8); g.cyl(x + Math.cos(t) * d, y + Math.sin(t) * d, 0.72, 0.5, 0.05, 16); add('folk', x + Math.cos(t) * (d + 0.8), y + Math.sin(t) * (d + 0.8), t + Math.PI, 1, null); }
    } else if (P.kind === 'play') {
      g.mat(mix(SAND, [0.6, 0.5, 0.36], 0.4), 1); g.cyl(x, y, 0.02, r, 0.1, 24);
      for (let i = 0; i < 4; i++) { const t = a + i * 1.57, X = x + Math.cos(t) * r * 0.45, Y = y + Math.sin(t) * r * 0.45; g.mat(AWN[(P.c + i) % 6], 0.6); g.box(X, Y, 0.1, 1.5, 1.5, 1.2 + i * 0.5, t, 0.1); g.mat(FLU[(P.c + i) % 6], 0.25, 0.05, 0.1); g.rod([X, Y, 1.3 + i * 0.5], [x + Math.cos(t) * r * 1.1, y + Math.sin(t) * r * 1.1, 0.3], 0.35, 0.35, 8, 0); }
      g.mat(C.steel, 0.4, 0.7); g.rod([x, y, 0.1], [x, y, 3.4], 0.1, 0.08, 7, 0); g.mat(mix(FOAM, [0.4, 0.85, 1], 0.4), 0.06, 0, 0.5); g.cyl(x, y, 3.4, r * 0.4, 0.12, 18, 0.04);
      if (lod < 1) for (let i = 0; i < 5; i++) add('folk', x + Math.cos(a + i * 1.3) * r * 0.8, y + Math.sin(a + i * 1.3) * r * 0.8, i, 0.7, null);
    } else if (P.kind === 'pond') {
      g.mat([0.4, 0.38, 0.34], 0.7); g.cyl(x, y, 0, r, 0.3, 30, 0.08); g.mat(mix(WET, DEEP, 0.5), 0.05, 0.1, 0.06); g.cyl(x, y, 0.3, r - 0.5, 0.03, 28);
      g.mat(mix(MOSS, [0.2, 0.4, 0.14], 0.5), 0.9); for (let i = 0; i < 6; i++) { const t = a + i * 1.05; g.cyl(x + Math.cos(t) * r * 0.6, y + Math.sin(t) * r * 0.6, 0.33, 0.6 + f.r(0, 0.5), 0.02, 9); }
      g.mat(C.steel, 0.3, 0.85); g.rod([x, y, 0.3], [x, y, 1.4], 0.08, 0.05, 7, 0); g.mat(FOAM, 0.08, 0, 0.6); g.ball(x, y, 1.5, 0.22, 8);
    } else if (P.kind === 'planter') {
      g.mat(mix(CRETE, C.wood, 0.3), 0.8); for (let i = 0; i < 3; i++) { const t = a + i * 2.1, X = x + Math.cos(t) * r * 0.5, Y = y + Math.sin(t) * r * 0.5, rr = r * 0.45; g.cyl(X, Y, 0, rr, 0.7, 16, 0.08); g.mat([0.07, 0.045, 0.03], 1); g.cyl(X, Y, 0.7, rr - 0.22, 0.06, 14); g.mat(mix(CRETE, C.wood, 0.3), 0.8); add('tree' + (i & 3), X, Y, t, 4.5 + f.r(0, 2.5), null); }
    } else if (P.kind === 'court') {
      g.mat([0.12, 0.2, 0.3], 0.9); g.box(x, y, 0.012, r * 2, r * 1.3, 0.02, a); g.mat([0.75, 0.72, 0.6], 0.8); for (const v of [-1, 1]) g.box(x - Math.sin(a) * v * r * 0.65, y + Math.cos(a) * v * r * 0.65, 0.02, r * 2, 0.1, 0.01, a);
      g.box(x, y, 0.02, 0.1, r * 1.3, 0.01, a); g.mat(C.steel, 0.4, 0.75); for (const u of [-1, 1]) { const X = x + Math.cos(a) * u * r * 0.95, Y = y + Math.sin(a) * u * r * 0.95; g.rod([X, Y, 0], [X, Y, 3], 0.06, 0.05, 6, 0); g.ring(X - Math.cos(a) * u * 0.5, Y - Math.sin(a) * u * 0.5, 2.9, 0.3, 0.03, 14, 4); }
    } else {
      // benches round a tree, which is where people sit in every one of the pictures
      g.mat(mix(CRETE, DECK, 0.5), 0.8); g.cyl(x, y, 0, r * 0.5, 0.25, 20, 0.05); g.mat([0.07, 0.045, 0.03], 1); g.cyl(x, y, 0.25, r * 0.45, 0.04, 18);
      add('tree' + (P.c & 3), x, y, a, 6 + P.s * 6, null);
      for (let i = 0; i < 5; i++) { const t = a + i / 5 * TAU; g.mat(C.wood, 0.75); g.box(x + Math.cos(t) * (r * 0.5 + 0.6), y + Math.sin(t) * (r * 0.5 + 0.6), 0.42, 0.5, 1.9, 0.08, t + Math.PI / 2, 0.02); g.mat(C.gun, 0.5, 0.4); g.box(x + Math.cos(t) * (r * 0.5 + 0.6), y + Math.sin(t) * (r * 0.5 + 0.6), 0, 0.12, 1.4, 0.42, t + Math.PI / 2); }
    }
  }
}
// ---- a theatre: arcs of seats stepping up round a stage, with a rail at the back of each block --------------------------------
function seatsOf(g, h, I, f, lod) {
  if (!I.stage) return; const S = I.stage;
  g.mat(mix(C.wood, DECK, 0.3), 0.6); g.cyl(S.x, S.y, 0, S.r, 0.72, 40, 0.05); g.mat(dim(C.wood, 1.2), 0.5); g.cyl(S.x, S.y, 0.72, S.r - 0.2, 0.06, 40);
  g.mat([0.08, 0.05, 0.1], 0.8); g.ring(S.x, S.y, 0.78, S.r - 0.5, 0.06, 36, 4);
  for (const R of I.seats) { const dz = R.z;
    g.mat(dim(CRETE, 0.85), 0.85); for (let i = 0; i < R.n; i++) { const a = R.a0 + (R.a1 - R.a0) * (i + 0.5) / R.n; g.box(R.x + Math.cos(a) * R.r, R.y + Math.sin(a) * R.r, 0, (R.a1 - R.a0) * R.r / R.n + 0.1, 1.3, dz + 0.4, a + Math.PI / 2); }
    if (lod > 1) continue;
    for (let i = 0; i < R.n; i++) { const a = R.a0 + (R.a1 - R.a0) * (i + 0.5) / R.n, x = R.x + Math.cos(a) * R.r, y = R.y + Math.sin(a) * R.r, t = a + Math.PI; const c = AWN[(R.c + i) % 6];
      g.mat(dim(c, 0.65), 0.95); g.box(x, y, dz + 0.4, 0.5, 0.52, 0.1, t, 0.04); g.box(x - Math.cos(a) * 0.28, y - Math.sin(a) * 0.28, dz + 0.42, 0.1, 0.5, 0.55, t, 0.04); }
  }
  g.mat(C.steel, 0.35, 0.8); const last = I.seats[I.seats.length - 1]; if (last) for (let i = 0; i <= 20; i++) { const a = last.a0 + (last.a1 - last.a0) * i / 20, x = S.x + Math.cos(a) * (last.r + 1.1), y = S.y + Math.sin(a) * (last.r + 1.1); g.rod([x, y, last.z + 0.4], [x, y, last.z + 1.4], 0.03, 0.03, 5, 0); }
}
// ---- a flume tower: a lattice mast, landings, stairs that wind round it, a queue rail at the foot ---------------------------
function towerOf(g, h, p, f, lod) {
  const r = clamp(p.h * 0.1, 1.6, 3.4), lev = Math.max(2, Math.round(p.h / 6));
  g.mat(dim(CRETE, 0.9), 0.85); g.cyl(p.x, p.y, -0.3, r + 1.5, 0.5, 20, 0.1);
  g.mat(C.gun, 0.45, 0.6); for (let i = 0; i < 4; i++) { const a = p.a + i * TAU / 4 + 0.4; g.rod([p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, 0], [p.x + Math.cos(a) * r * 0.62, p.y + Math.sin(a) * r * 0.62, p.h], 0.16, 0.12, 8, 0); }
  for (let k = 1; k <= lev; k++) { const z = p.h * k / lev, rr = r * (1 - 0.38 * k / lev) + 2.2;
    g.mat(dim(DECK, 0.9), 0.8); g.cyl(p.x, p.y, z - 0.14, rr + 0.9, 0.14, 22, 0.04);
    // the arms that carry the starts: a landing juts out where each flume leaves, with its mouth painted
    if (lod < 2) for (let i = 0; i < 2 + (k & 1); i++) { const a = p.a + i * TAU / 3 + k * 0.5, L = rr + 3.6 + (k % 3) * 1.4;
      g.mat(dim(DECK, 0.86), 0.8); g.box(p.x + Math.cos(a) * L * 0.6, p.y + Math.sin(a) * L * 0.6, z - 0.14, L, 2.4, 0.16, a);
      g.mat(C.steel, 0.4, 0.75); for (const v of [-1.2, 1.2]) { const x = p.x + Math.cos(a) * L - Math.sin(a) * v, y = p.y + Math.sin(a) * L + Math.cos(a) * v; g.rod([x, y, z], [x, y, z + 1], 0.03, 0.03, 5, 0); }
      g.mat(FLU[(k + i) % 6], 0.2, 0.05, 0.12); g.rod([p.x + Math.cos(a) * (L - 0.4), p.y + Math.sin(a) * (L - 0.4), z + 0.5], [p.x + Math.cos(a) * (L + 2.2), p.y + Math.sin(a) * (L + 2.2), z + 0.1], 0.72, 0.68, 10, 0); }
    if (lod < 2) { g.mat(C.steel, 0.35, 0.8); for (let i = 0; i < 14; i++) { const a = i / 14 * TAU; g.rod([p.x + Math.cos(a) * (rr + 0.85), p.y + Math.sin(a) * (rr + 0.85), z], [p.x + Math.cos(a) * (rr + 0.85), p.y + Math.sin(a) * (rr + 0.85), z + 1], 0.03, 0.03, 5, 0); } const q = []; for (let i = 0; i <= 22; i++) { const a = i / 22 * TAU; q.push([p.x + Math.cos(a) * (rr + 0.85), p.y + Math.sin(a) * (rr + 0.85), z + 1]); } g.pipe(q, 0.035, 5); }
    if (k === lev) { g.mat(C.orange, 0.5); g.cyl(p.x, p.y, z, rr * 0.5, 0.3, 14, 0.05); g.mat(C.warm, 0.3, 0, 2); g.ring(p.x, p.y, z + 0.32, rr * 0.5, 0.05, 16, 4); }
  }
  // the stair: a run of treads winding up round the mast
  if (lod < 2) { const n = Math.round(p.h / 0.22); g.mat(mix(C.gun, DECK, 0.4), 0.7, 0.3); for (let i = 0; i < n; i++) { const t = i / n, a = p.a + t * TAU * (p.h / 7), z = t * p.h, rr = (r + 1.2) * (1 - 0.1 * t); g.box(p.x + Math.cos(a) * rr, p.y + Math.sin(a) * rr, z, 1.5, 0.21, 0.05, a + Math.PI / 2); } }
  // the queue: a snake of rail at the foot
  if (lod < 1) { g.mat(C.steel, 0.4, 0.8); for (let i = 0; i < 4; i++) { const a = p.a + Math.PI + (i - 1.5) * 0.3; for (let k = 0; k < 9; k++) { const d = r + 2 + k * 0.9; g.rod([p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, 0], [p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, 1], 0.025, 0.025, 5, 0); } } }
}

// ====================================================================================================================================
//  a flume. A shell of translucent plastic in sections, a bolted flange between every two, the water running down the invert, a
//  saddle and a mast under every joint, and a splash pool where it lands
// ====================================================================================================================================
// ---- the bore a flume runs through between halls: a floor of raw rock under the shell, with a lip each side, so the ride is seen
// to pass through rock and casts its shadow on it instead of hanging in the dark -----------------------------------------------
export function boreGeo(g, s, lod) {
  const st = lod > 1 ? 14 : lod ? 7 : 4, P = s.pts, n = P.length; if (n < 8) return;
  const w = clamp(6 + s.r * 5, 7, 16), f = (s.seed * 7919) % 1;
  for (let i = 0; i + st < n; i += st) {
    const A = P[i], B = P[Math.min(i + st, n - 1)], dx = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
    const k = 0.78 + 0.34 * ((Math.sin(i * 0.7 + f * 9) + 1) / 2), wa = w * k, wb = w * (0.78 + 0.34 * ((Math.sin((i + st) * 0.7 + f * 9) + 1) / 2));
    const za = Math.min(A[2] - 3.4, -0.5), zb = Math.min(B[2] - 3.4, -0.5);
    g.mat(dim(ROCK, 0.82 + 0.2 * k), 0.97);
    g.quad([A[0] - nx * wa, A[1] - ny * wa, za], [B[0] - nx * wb, B[1] - ny * wb, zb], [B[0] + nx * wb, B[1] + ny * wb, zb], [A[0] + nx * wa, A[1] + ny * wa, za], [0, 0, 1]);
    g.mat(dim(ROCK2, 0.7), 0.98);
    for (const sg of [-1, 1]) g.quad([A[0] + sg * nx * wa, A[1] + sg * ny * wa, za], [B[0] + sg * nx * wb, B[1] + sg * ny * wb, zb], [B[0] + sg * nx * wb * 1.16, B[1] + sg * ny * wb * 1.16, zb + 3.2], [A[0] + sg * nx * wa * 1.16, A[1] + sg * ny * wa * 1.16, za + 3.2]);
  }
}
export function flumeGeo(g, s, lod) {
  const col = FLU[Math.floor(s.seed * 6) % 6], step = lod > 1 ? 6 : lod ? 3 : 1, n = s.pts.length, N = lod > 1 ? 6 : lod ? 8 : 12;
  // an open shell is a 117 degree trough under the rider, as the mouldings really are; a closed one is the whole ring
  const half = s.open ? Math.min(s.open, Math.PI * 0.95) : Math.PI * 0.33, lo = s.closed ? 0 : Math.PI * 1.5 - half, hi = s.closed ? TAU : Math.PI * 1.5 + half;
  const frame = i => { const A = s.pts[Math.max(0, i - 1)], B = s.pts[Math.min(n - 1, i + 1)], dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2], l = Math.hypot(dx, dy, dz) || 1, T = [dx / l, dy / l, dz / l], hz = Math.hypot(T[0], T[1]) || 1, R0 = [T[1] / hz, -T[0] / hz, 0], U0 = [R0[1] * T[2] - R0[2] * T[1], R0[2] * T[0] - R0[0] * T[2], R0[0] * T[1] - R0[1] * T[0]], c = Math.cos(s.bank[i]), q = Math.sin(s.bank[i]); return [[R0[0] * c + U0[0] * q, R0[1] * c + U0[1] * q, R0[2] * c + U0[2] * q], [U0[0] * c - R0[0] * q, U0[1] * c - R0[1] * q, U0[2] * c - R0[2] * q]]; };
  const at = (i, a, k = 1) => { const [R, U] = frame(i), P = s.pts[i], c = Math.cos(a) * s.r * k, u = Math.sin(a) * s.r * k; return [P[0] + R[0] * c + U[0] * u, P[1] + R[1] * c + U[1] * u, P[2] + R[2] * c + U[2] * u]; };
  // the shell
  g.mat(col, 0.18, 0.05, 0.1);
  for (let i = 0; i + step < n; i += step) { for (let k = 0; k < N; k++) { const a0 = lo + (hi - lo) * k / N, a1 = lo + (hi - lo) * (k + 1) / N; g.quad(at(i, a0), at(i + step, a0), at(i + step, a1), at(i, a1)); g.quad(at(i, a1), at(i + step, a1), at(i + step, a0), at(i, a0)); } }
  // the water running down inside it, a bright strip on the invert
  g.mat(mix(FOAM, [0.4, 0.85, 1], 0.5), 0.06, 0, 0.55);
  for (let i = 0; i + step < n; i += step) { const a0 = Math.PI * 1.5 - 0.46, a1 = Math.PI * 1.5 + 0.46; g.quad(at(i, a1, 0.88), at(i + step, a1, 0.88), at(i + step, a0, 0.88), at(i, a0, 0.88)); }
  if (lod > 1) return;
  // flanges, every two or three metres, and the rolled lip of an open shell
  const fl = Math.max(1, Math.round(2.6 / 4));
  g.mat(dim(col, 0.55), 0.4, 0.3); for (let i = 0; i < n; i += Math.max(step, fl)) { for (let k = 0; k < N; k++) { const a0 = lo + (hi - lo) * k / N, a1 = lo + (hi - lo) * (k + 1) / N; g.quad(at(i, a0, 1.09), at(i, a1, 1.09), at(Math.min(n - 1, i + 1), a1, 1.09), at(Math.min(n - 1, i + 1), a0, 1.09)); } }
  if (!s.closed) { g.mat(dim(col, 1.5), 0.25); for (const a of [lo, hi]) for (let i = 0; i + step < n; i += step) g.rod(at(i, a, 1.03), at(i + step, a, 1.03), 0.05, 0.05, 5, 0); }
  // masts and saddles
  g.mat(C.steel, 0.4, 0.75); for (const m of masts(s)) { g.rod([m.x, m.y, 0], [m.x, m.y, m.z - s.r * 1.1], m.r * 1.6, m.r, 8, 0); g.mat(dim(CRETE, 0.9), 0.9); g.box(m.x, m.y, -0.2, m.r * 9, m.r * 9, 0.35, 0); g.mat(C.steel, 0.4, 0.75); }
  g.mat(C.gun, 0.45, 0.6); for (let i = 0; i < n; i += Math.max(6, step * 3)) { const [R] = frame(i), P = s.pts[i]; g.rod([P[0] - R[0] * s.r * 1.2, P[1] - R[1] * s.r * 1.2, P[2] - R[2] * s.r * 1.2], [P[0] + R[0] * s.r * 1.2, P[1] + R[1] * s.r * 1.2, P[2] + R[2] * s.r * 1.2], 0.06, 0.06, 5, 0); }
  // the splash pool it lands in
  const E = s.pts[n - 1]; g.mat([0.52, 0.5, 0.46], 0.4); g.cyl(E[0], E[1], -0.1, 5.2, 0.3, 28, 0.08); g.mat(mix(WET, DEEP, 0.4), 0.04, 0.08, 0.25); g.cyl(E[0], E[1], 0.12, 4.6, 0.06, 26); g.mat(FOAM, 0.1, 0, 0.8); g.cyl(E[0], E[1], 0.17, 1.5, 0.05, 16);
}

// ---- the street between two halls: a cut through the rock, a paved floor, a kerb, lamps, and shops let into the sides ----------
export function streetGeo(g, L, lod) {
  const [ax, ay] = rimXY(L.a, L.aa), [bx, by] = rimXY(L.b, L.ab), dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy); if (l < 2) return;
  const a = Math.atan2(dy, dx), mx = (ax + bx) / 2, my = (ay + by) / 2, w = L.w;
  // the cut itself: the rock stands on both sides and the sky of it is open, because this is seen from above with the roof off
  g.mat(ROCK, 0.95); for (const v of [-1, 1]) { const x = mx - Math.sin(a) * v * (w / 2 + 2.6), y = my + Math.cos(a) * v * (w / 2 + 2.6); g.box(x, y, -1.2, l, 5.2, 6.2, a); g.mat(ROCK2, 0.96); g.box(x - Math.sin(a) * v * -2.1, y + Math.cos(a) * v * -2.1, -1.2, l, 1.1, 5.4, a); g.mat(ROCK, 0.95); }
  g.mat(mix(DECK, CRETE, 0.55), 0.85); g.box(mx, my, 0, l, w, 0.12, a);
  g.mat(dim(CRETE, 0.8), 0.85); for (const v of [-1, 1]) g.box(mx - Math.sin(a) * v * w / 2, my + Math.cos(a) * v * w / 2, 0, l, 0.3, 0.22, a);
  if (lod > 1) return;
  g.mat(dim(DECK, 1.1), 0.8); for (let u = -l / 2 + 2; u < l / 2 - 1; u += 3.2) g.box(mx + Math.cos(a) * u, my + Math.sin(a) * u, 0.122, 0.06, w - 0.8, 0.008, a);
  const n = Math.max(2, Math.round(l / 16)); for (let i = 0; i < n; i++) { const u = (i + 0.5) / n * l - l / 2; for (const v of [-1, 1]) { const x = mx + Math.cos(a) * u - Math.sin(a) * v * (w / 2 - 0.5), y = my + Math.sin(a) * u + Math.cos(a) * v * (w / 2 - 0.5);
    g.mat(C.steel, 0.4, 0.75); g.rod([x, y, 0], [x, y, 4.2], 0.06, 0.04, 6, 0); g.mat(C.warm, 0.3, 0, 2.2); g.cyl(x, y, 4.1, 0.3, 0.1, 10);
    if (lod < 1 && H(Math.round(x), Math.round(y), 3) < 0.4) { const t = a + v * Math.PI / 2; g.mat(mix(LINER, DECK, 0.4), 0.8); g.box(x + Math.cos(t) * 1.6, y + Math.sin(t) * 1.6, 0, 3, 4, 3, t, 0.05); g.mat(AWN[Math.floor(H(Math.round(y), Math.round(x), 7) * 6)], 0.9); g.box(x + Math.cos(t) * 0.5, y + Math.sin(t) * 0.5, 2.5, 1.6, 3.6, 0.07, t); g.mat(C.warm, 0.3, 0, 1.4); g.box(x + Math.cos(t) * 0.2, y + Math.sin(t) * 0.2, 2.3, 0.1, 2.4, 0.1, t); } } }
  if (lod < 1) { const q = []; for (let u = -l / 2; u < l / 2; u += 6) q.push([mx + Math.cos(a) * u, my + Math.sin(a) * u, 5.6]); if (q.length > 1) { g.mat([0.4, 0.3, 0.2], 0.5, 0.5); g.pipe(q, 0.22, 6); } }
}

// ====================================================================================================================================
//  the things there are hundreds of. One mesh each, placed by a matrix. A tree is grown once per kind and then stood up everywhere
// ====================================================================================================================================
import { tree } from './homes.js';
let PROTO = null;
export function protos() {
  if (PROTO) return PROTO; PROTO = {};
  for (let k = 0; k < 4; k++) { const g = new Geo(); tree(g, { x: k * 3.1, y: k * 1.7, t: 0 }, 0, 0, 1, k * 7 + 1); PROTO['tree' + k] = g; }
  { const g = new Geo(); g.mat([0.62, 0.6, 0.56], 0.8); g.box(0, 0, 0.3, 1.9, 0.62, 0.09, 0, 0.03); g.box(-0.72, 0, 0.36, 0.56, 0.6, 0.1, 0.22, 0.03); g.mat(C.steel, 0.35, 0.8); for (const u of [-0.7, 0.7]) for (const v of [-0.26, 0.26]) g.rod([u, v, 0], [u, v, 0.3], 0.025, 0.025, 5, 0); g.mat([1, 1, 1], 0.95); g.box(0.1, 0, 0.4, 1.3, 0.5, 0.025); PROTO.lounger = g; }
  { const g = new Geo(); g.mat(C.steel, 0.35, 0.8); g.rod([0, 0, 0], [0, 0, 2.2], 0.035, 0.03, 6, 0); g.mat([1, 1, 1], 0.9); for (let i = 0; i < 8; i++) { const a = i / 8 * TAU, b = (i + 1) / 8 * TAU; g.tri([0, 0, 2.2], [Math.cos(a) * 1.5, Math.sin(a) * 1.5, 1.82], [Math.cos(b) * 1.5, Math.sin(b) * 1.5, 1.82]); } PROTO.brolly = g; }
  { const g = new Geo(); g.mat(C.skin, 0.75); g.rod([0, 0, 0.1], [0, 0, 0.85], 0.1, 0.11, 7); g.mat([0.3, 0.35, 0.45], 0.85); g.rod([0, 0, 0.8], [0, 0, 1.45], 0.17, 0.2, 9); g.mat(C.skin, 0.7); g.ball(0, 0, 1.62, 0.13, 9); g.rod([0, 0.2, 1.4], [0.06, 0.26, 1.0], 0.055, 0.045, 6); g.rod([0, -0.2, 1.4], [0.06, -0.26, 1.0], 0.055, 0.045, 6); PROTO.folk = g; }
  { const g = new Geo(); g.mat(C.wood, 0.85); g.box(0, 0, 0, 0.72, 0.72, 0.6, 0, 0.02); g.mat(dim(C.wood, 1.3), 0.8); for (let i = 0; i < 3; i++) g.box(0, 0, 0.08 + i * 0.22, 0.75, 0.75, 0.05); PROTO.crate = g; }
  { const g = new Geo(); g.mat([0.3, 0.26, 0.2], 0.95); g.ball(0, 0, 0, 1, 10, 0.55, -0.2); PROTO.rock = g; }
  return PROTO;
}

// ====================================================================================================================================
//  one hall, made. `lod` 0 is everything, 1 drops the small things, 2 is what you can see from five kilometres up
// ====================================================================================================================================
export function hallGeo(h, lod = 0, near = null) {
  const g = new Geo(), I = inside(h), f = run(H(h.id, 77, h.seed) * 4294967296 | 0), inst = [];
  const add = (n, x, y, a, s, c) => inst.push([n, x, y, I.zAt ? I.zAt(x, y) : 0, a, s, c, null]);
  // ---- the light of the hall. Every lamp throws a warm pool and the rest falls away: that is what makes a place look lived in
  // rather than lit by nothing. The same pass the ships use
  const L = []; for (const q of I.lamps) L.push([q.x, q.y, q.h, q.rim ? 0.42 : 0.55, q.rim ? 10 : 14, 0.8, 0.5]);
  for (const t of I.terr) L.push([t.x, t.y, t.z + 2.4, 0.3, 7, 0.82, 0.58]);
  for (const p of I.pads) L.push([p.x, p.y, p.h, 0.8, 26, 0.86, 0.62]);
  for (const w of I.water) L.push([w.x, w.y, 0.6, 0.35, w.r * 0.9, 1.05, 1.3]);        // the water throws light up into the hall
  if (I.plaza) L.push([I.plaza.x, I.plaza.y, 3.6, 0.6, I.plaza.r * 1.6, 0.86, 0.62]);
  for (const q of I.props || []) if (q.kind === 'cafe' || q.kind === 'pavilion' || q.kind === 'bandstand' || q.kind === 'play') L.push([q.x, q.y, 3, 0.5, q.r * 3.4, 0.88, 0.6]);
  L.push([h.x, h.y, h.roof * 0.9, 0.46, h.R * 1.1, 0.9, 0.84]);          // and what hangs from the roof, far up
  const n = lod > 1 ? 32 : 72, floor = ringP(h, 0, n);
  // the floor of the hall: rock, then a slab, then the inlays — rings of a paler stone, the joints between pours, drains, and the
  // dark patch where the ground is worn by feet
  g.mat(dim(ROCK, 0.7), 0.98); g.face(floor, -2.2); g.loft(floor, -2.2, floor, -0.3);
  const BASE = [0.19, 0.185, 0.175];                              // the slab is dark: everything laid on it has to be read against it
  g.mat(BASE, 0.9); g.face(ringP(h, 0.2, n), 0);
  if (lod < 2) {
    // the joints between pours, and the fall of the floor shown by rings of a paler mix
    g.mat(dim(BASE, 0.55), 0.95); for (let k = 1; k < 9; k++) { const q = ringP(h, h.R * k * 0.1, n); for (let i = 0; i < n; i++) { const j = (i + 1) % n; g.rod([q[i * 2], q[i * 2 + 1], 0.005], [q[j * 2], q[j * 2 + 1], 0.005], 0.08, 0.08, 4, 0); } }
    const sp = Math.max(8, Math.round(h.R / 8)); for (let i = 0; i < sp; i++) { const a = i / sp * TAU, r0 = rimAt(h, a); g.rod([h.x + Math.cos(a) * r0 * 0.1, h.y + Math.sin(a) * r0 * 0.1, 0.005], [h.x + Math.cos(a) * r0 * 0.97, h.y + Math.sin(a) * r0 * 0.97, 0.005], 0.08, 0.08, 4, 0); }
    // the patches: grass, dark stone, pale slab, timber deck, glazed tile. Each one a blob with its own edge
    const ZC = { grass: [MOSS, 1], dark: [[0.1, 0.1, 0.105], 0.9], slab: [[0.46, 0.44, 0.4], 0.75], deck: [[0.3, 0.19, 0.1], 0.65], tile: [[0.22, 0.34, 0.36], 0.35] };
    for (const z of I.zones || []) { const [c, ro] = ZC[z.kind] || ZC.slab;
      g.mat(dim(c, 0.6), ro); g.face(z.p, 0.012); g.mat(c, ro); g.face(shrink(z.p, 0.45, z.x, z.y), 0.02);
      if (lod < 1) { if (z.kind === 'grass') { g.mat(dim(MOSS, 1.5), 1); for (let k = 0; k < 4; k++) g.face(shrink(z.p, 0.6 + k * z.r * 0.18, z.x, z.y), 0.022 + k * 0.004); }
        else if (z.kind === 'deck') { g.mat(dim(c, 0.55), 0.7); for (let u = -z.r; u < z.r; u += 0.42) { const a = z.r * 0.9; g.box(z.x + Math.cos(z.r) * 0 + u * 1, z.y, 0.024, 0.035, a * 1.4, 0.004, 0); } }
        else if (z.kind === 'tile' || z.kind === 'slab') { g.mat(dim(c, 0.62), ro); for (let u = -z.r; u < z.r; u += 1.1) { g.box(z.x + u, z.y, 0.024, 0.05, z.r * 1.5, 0.004, 0); g.box(z.x, z.y + u, 0.024, z.r * 1.5, 0.05, 0.004, 0); } } }
    }
    // the terraces: a blob of ground lifted or sunk, a battered cliff of raw rock under its edge, a kerb, a rail, flights of steps
    // cut through the cliff and one ramp, so every level can be reached and the height is plain from above
    const LC = { rock: [ROCK2, 0.98], moss: [MOSS, 1], deck: [[0.3, 0.19, 0.1], 0.6], tile: [[0.22, 0.34, 0.36], 0.35], sand: [SAND, 0.9], slab: [[0.42, 0.4, 0.37], 0.72] };
    for (const Lv of I.levels || []) {
      const [c, ro] = LC[Lv.kind] || LC.rock, up = Lv.z > 0, m = Lv.p.length / 2, foot = shrink(Lv.p, up ? Math.min(1.4, Lv.z * 0.5) : -Math.min(1.4, -Lv.z * 0.5), Lv.x, Lv.y);
      g.mat(dim(ROCK2, 0.66), 0.99); if (up) g.loft(foot, 0, Lv.p, Lv.z); else g.loft(Lv.p, 0, foot, Lv.z);
      // the strata of the cut rock, so the cliff is not one blank face
      if (lod < 1) { g.mat(dim(ROCK, 0.85), 0.99); const st = Math.max(2, Math.round(Math.abs(Lv.z) / 0.7)); for (let k = 1; k < st; k++) { const t = k / st, q = shrink(Lv.p, (up ? Math.min(1.4, Lv.z * 0.5) : -Math.min(1.4, -Lv.z * 0.5)) * (1 - t), Lv.x, Lv.y), zz = Lv.z * t; for (let i = 0; i < m; i++) { const j = (i + 1) % m; g.rod([q[i * 2], q[i * 2 + 1], zz], [q[j * 2], q[j * 2 + 1], zz], 0.07, 0.07, 3, 0); } } }
      g.mat(c, ro); g.face(Lv.p, Lv.z);
      g.mat(dim(c, 0.55), ro); for (let i = 0; i < m; i++) { const j = (i + 1) % m; g.rod([Lv.p[i * 2], Lv.p[i * 2 + 1], Lv.z + 0.01], [Lv.p[j * 2], Lv.p[j * 2 + 1], Lv.z + 0.01], 0.3, 0.3, 3, 0); }
      const near_ = a => Lv.stairs.some(sa => Math.abs(Math.atan2(Math.sin(a - sa), Math.cos(a - sa))) < 0.34) || Math.abs(Math.atan2(Math.sin(a - Lv.ramp), Math.cos(a - Lv.ramp))) < 0.3;
      if (up && lod < 2) { for (let i = 0; i < m; i++) { const px = Lv.p[i * 2], py = Lv.p[i * 2 + 1], a = Math.atan2(py - Lv.y, px - Lv.x); if (near_(a)) continue;
        if (i % 3 === 0) { g.mat(C.steel, 0.3, 0.85); g.rod([px, py, Lv.z], [px, py, Lv.z + 1.0], 0.025, 0.022, 5); }
        const j = (i + 1) % m, qx = Lv.p[j * 2], qy = Lv.p[j * 2 + 1]; if (near_(Math.atan2(qy - Lv.y, qx - Lv.x))) continue;
        g.mat([0.09, 0.15, 0.22], 0.05, 0.35, 0.05); g.quad([px, py, Lv.z + 0.1], [qx, qy, Lv.z + 0.1], [qx, qy, Lv.z + 0.9], [px, py, Lv.z + 0.9]);
        g.mat(C.steel, 0.25, 0.9); g.rod([px, py, Lv.z + 1.0], [qx, qy, Lv.z + 1.0], 0.026, 0.026, 4); } }
      // the flights: treads 0.3 m deep and 0.17 m high, the going worked out from the drop, with a landing at the foot
      for (const sa of Lv.stairs) { const nT = Math.max(3, Math.round(Math.abs(Lv.z) / 0.17)), wdt = Math.min(3.4, Lv.r * 0.4), cs = Math.cos(sa), sn = Math.sin(sa);
        let rr = 0; for (let i = 0; i < m; i++) { const px = Lv.p[i * 2] - Lv.x, py = Lv.p[i * 2 + 1] - Lv.y; const d = px * cs + py * sn; if (d > rr && Math.abs(-px * sn + py * cs) < wdt) rr = d; }
        if (!rr) rr = Lv.r;
        for (let k = 0; k < nT; k++) { const t = k / nT, zz = Lv.z * (1 - t), d = rr + t * nT * 0.3 * (up ? 1 : -1);
          g.mat(k & 1 ? [0.42, 0.4, 0.37] : [0.36, 0.34, 0.31], 0.8); g.box(Lv.x + cs * d, Lv.y + sn * d, Math.min(zz, Lv.z * (1 - (k + 1) / nT)), 0.32, wdt, Math.max(0.05, Math.abs(Lv.z) / nT), sa, 0.01); }
        g.mat(C.warm, 0.3, 0, 1.4); g.box(Lv.x + cs * (rr + nT * 0.15), Lv.y + sn * (rr + nT * 0.15), Lv.z * 0.5, nT * 0.32, 0.05, 0.03, sa); }
      // one ramp, so a chair or a cart can get up
      { const cs = Math.cos(Lv.ramp), sn = Math.sin(Lv.ramp), run = Math.abs(Lv.z) * 12, wdt = 2.2;
        let rr = 0; for (let i = 0; i < m; i++) { const px = Lv.p[i * 2] - Lv.x, py = Lv.p[i * 2 + 1] - Lv.y, d = px * cs + py * sn; if (d > rr && Math.abs(-px * sn + py * cs) < wdt) rr = d; } if (!rr) rr = Lv.r;
        g.mat([0.33, 0.315, 0.29], 0.82); const A = [Lv.x + cs * rr, Lv.y + sn * rr], B = [Lv.x + cs * (rr + run), Lv.y + sn * (rr + run)], nx = -sn * wdt / 2, ny = cs * wdt / 2;
        g.quad([A[0] + nx, A[1] + ny, Lv.z], [A[0] - nx, A[1] - ny, Lv.z], [B[0] - nx, B[1] - ny, 0], [B[0] + nx, B[1] + ny, 0]); }
    }
    // the bridges: a timber deck on stone piers, with a rail, straight over the water
    for (const B of I.bridges || []) { const cs = Math.cos(B.a), sn = Math.sin(B.a), nx = -sn * B.w / 2, ny = cs * B.w / 2, np = Math.max(2, Math.round(B.len / 11));
      for (let k = 0; k <= np; k++) { const t = k / np - 0.5, px = B.x + cs * B.len * t, py = B.y + sn * B.len * t; g.mat(dim(CRETE, 0.7), 0.9); g.cyl(px, py, -1.2, 0.46, B.z + 1.2, 10, 0.06); }
      g.mat([0.3, 0.19, 0.1], 0.68); for (let k = 0; k < Math.round(B.len / 0.42); k++) { const t = (k + 0.5) / Math.round(B.len / 0.42) - 0.5, px = B.x + cs * B.len * t, py = B.y + sn * B.len * t; g.mat(k & 1 ? [0.3, 0.19, 0.1] : [0.26, 0.16, 0.085], 0.68); g.box(px, py, B.z, 0.38, B.w, 0.14, B.a, 0.01); }
      g.mat(C.steel, 0.3, 0.85); for (const sg of [-1, 1]) { g.rod([B.x + cs * B.len * -0.5 + sg * nx, B.y + sn * B.len * -0.5 + sg * ny, B.z + 1.05], [B.x + cs * B.len * 0.5 + sg * nx, B.y + sn * B.len * 0.5 + sg * ny, B.z + 1.05], 0.03, 0.03, 5);
        for (let k = 0; k <= np * 2; k++) { const t = k / (np * 2) - 0.5; g.rod([B.x + cs * B.len * t + sg * nx, B.y + sn * B.len * t + sg * ny, B.z], [B.x + cs * B.len * t + sg * nx, B.y + sn * B.len * t + sg * ny, B.z + 1.05], 0.022, 0.02, 4); } } }
    // the plaza: a round floor of set stone with rings and spokes, a rim of benches, and a thing worth standing round in the middle
    const P = I.plaza; if (P) { g.mat([0.4, 0.38, 0.34], 0.72); g.cyl(P.x, P.y, 0.015, P.r, 0.02, 48);
      g.mat([0.26, 0.24, 0.21], 0.8); for (let k = 1; k <= P.ring; k++) g.ring(P.x, P.y, 0.035, P.r * k / (P.ring + 0.6), 0.05, 44, 4);
      for (let i = 0; i < 16; i++) { const a = P.a + i / 16 * TAU; g.rod([P.x + Math.cos(a) * P.r * 0.1, P.y + Math.sin(a) * P.r * 0.1, 0.035], [P.x + Math.cos(a) * P.r * 0.97, P.y + Math.sin(a) * P.r * 0.97, 0.035], 0.05, 0.05, 4, 0); }
      g.mat([0.5, 0.48, 0.44], 0.4); g.cyl(P.x, P.y, 0.03, P.r * 0.17, 0.5, 24, 0.06); g.mat(mix(WET, FOAM, 0.35), 0.04, 0.05, 0.4); g.cyl(P.x, P.y, 0.5, P.r * 0.14, 0.05, 22);
      g.mat(C.steel, 0.3, 0.85); g.rod([P.x, P.y, 0.5], [P.x, P.y, 3.4], 0.12, 0.05, 8, 0); g.mat(FOAM, 0.1, 0, 0.9); g.ball(P.x, P.y, 3.5, 0.3, 9);
      if (lod < 1) for (let i = 0; i < 10; i++) { const a = P.a + i / 10 * TAU + 0.1, x = P.x + Math.cos(a) * P.r * 0.84, y = P.y + Math.sin(a) * P.r * 0.84; g.mat(C.wood, 0.75); g.box(x, y, 0.3, 0.5, 1.9, 0.09, a + Math.PI / 2, 0.02); g.mat(C.gun, 0.5, 0.4); for (const v of [-0.7, 0.7]) g.box(x - Math.sin(a + Math.PI / 2) * v, y + Math.cos(a + Math.PI / 2) * v, 0, 0.1, 0.4, 0.3, a); } }
    // drains where the floor falls, and the dark bloom where feet have worn it
    const dr = Math.max(3, Math.round(h.R / 24)); for (let i = 0; i < dr; i++) { const a = f.r(0, TAU), d = f.r(0.2, 0.85) * h.R, x = h.x + Math.cos(a) * d, y = h.y + Math.sin(a) * d; if (!I.free(x, y, 1)) continue; g.mat([0.2, 0.2, 0.21], 0.7, 0.5); g.cyl(x, y, 0.02, 0.44, 0.045, 14); g.mat([0.045, 0.045, 0.05], 0.9); for (let k = -2; k <= 2; k++) g.box(x - Math.sin(a) * k * 0.14, y + Math.cos(a) * k * 0.14, 0.055, 0.76, 0.07, 0.02, a); }
    g.mat(dim(BASE, 1.3), 0.96); for (let i = 0; i < Math.round(h.R * 0.7); i++) { const a = f.r(0, TAU), d = Math.sqrt(f()) * h.R * 0.9, x = h.x + Math.cos(a) * d, y = h.y + Math.sin(a) * d; if (!I.free(x, y, 2)) continue; g.cyl(x, y, 0.008, f.r(1.2, 5.5), 0.003, 9); }
  }
  wallOf(g, h, f, lod);
  waterOf(g, h, I, f, lod);
  sandOf(g, h, I, f, lod, add);
  pathsOf(g, h, I, f, lod, add);
  stallsOf(g, h, I, f, lod, add);
  propsOf(g, h, I, f, lod, add);
  seatsOf(g, h, I, f, lod);
  for (const p of I.pads) towerOf(g, h, p, f, lod);
  for (const r of I.rocks) add('rock', r.x, r.y, f.r(0, TAU), r.r, null);
  // far off only the big trees are worth drawing: at lod 1 one in three, and the small ones go first
  for (const t of I.trees) { if (lod > 1) break; if (lod && (t.h < 9 || (t.s * 7 | 0) % 3)) continue; add('tree' + t.k, t.x, t.y, t.s * TAU, t.h, null); }
  // people, where people would be: on the paths, on the sand, in the market, by the water
  if (lod < 1) { const pn = Math.round(h.R * 0.5); for (let i = 0; i < pn; i++) { const P = I.paths[f.i(0, Math.max(0, I.paths.length - 1))]; if (!P) break; const k = f.i(0, P.p.length / 2 - 1); add('folk', P.p[k * 2] + f.r(-1.4, 1.4), P.p[k * 2 + 1] + f.r(-1.4, 1.4), f.r(0, TAU), f.r(0.9, 1.1), null); } }
  shine(g, 0, { p: floor, A: 1e6, ri: h.R, x: h.x, y: h.y }, L, 0.17);
  terraceOf(g, h, I, f, lod, near, L);
  // the same light on the instances, so a tree in a dark corner is dark
  for (const it of inst) { let r = 0.17, gr = 0.17, b = 0.18; for (const q of L) { const dx = it[1] - q[0], dy = it[2] - q[1], dz = q[2] - 1.5, d2 = dx * dx + dy * dy + dz * dz, k = q[3] / (1 + d2 / (q[4] * q[4])); r += k; gr += k * q[5]; b += k * q[6]; } it[7] = [Math.min(1.9, r), Math.min(1.9, gr), Math.min(1.9, b)]; }
  return { g, inst, h };
}

// ---- everything within reach of the eye, as one packed block plus the instance lists ------------------------------------------
// ---- the far view ---------------------------------------------------------------------------------------------------------------
// Five kilometres at once cannot be the real thing: at lod 3 a hall is its own shadow. The rock, the floor and the water read as
// flat shapes, every lamp as one bright patch, and a ride as a ribbon one triangle wide. Nothing is instanced and nothing is lit
// from the side, so the whole picture is shape and light -- which is all that can be told apart at four metres to the pixel.
function silGeo(g, h, lod) {
  const n = lod > 3 ? 12 : 18, p = ringP(h, 0, n), I = inside(h);
  g.mat(dim(ROCK, 0.5), 1); g.face(ringP(h, -h.R * 0.1, n), -0.9);          // the rock the hall is cut out of
  g.mat([0.2, 0.19, 0.175], 0.95); g.face(p, 0);
  // the terraces as flat steps, each a shade lighter the higher it stands
  for (const L of I.levels || []) { const t = clamp(L.z / 6, -0.5, 1); g.mat([0.2 + t * 0.14, 0.195 + t * 0.13, 0.18 + t * 0.11], 0.95); g.face(L.p, 0.02 + L.z * 0.01); }
  for (const z of I.zones || []) if (z.r > h.R * 0.14) { g.mat(z.kind === 'grass' ? dim(MOSS, 1.2) : z.kind === 'deck' ? [0.28, 0.18, 0.1] : [0.3, 0.29, 0.27], 0.95); g.face(z.p, 0.04); }
  for (const q of I.sand || []) { g.mat(dim(SAND, 0.75), 0.95); g.fan([q.x, q.y], 0.05, [0, 0, 1], q.r, 14); }
  for (const w of I.water) { g.mat(mix(SHOAL, DEEP, 0.72), 0.06, 0.2, 0.05); g.face(w.p || ringAt(w, 20), 0.07); }
  // the lights: one bright patch each, which is what carries five kilometres
  const lamps = [...(I.pads || []).map(q => [q.x, q.y, Math.max(6, q.r || 8)]), ...(I.plaza ? [[I.plaza.x, I.plaza.y, I.plaza.r]] : []), [h.x, h.y, h.R * 0.1]];
  for (const [lx, ly, lr] of lamps) { g.mat([1, 0.86, 0.6], 0.1, 0, 2.2); g.fan([lx, ly], 0.12, [0, 0, 1], Math.min(lr, h.R * 0.3), 9); }
}
const ringAt = (w, n) => { const P = []; for (let i = 0; i < n; i++) { const a = i / n * TAU; P.push(w.x + Math.cos(a) * w.r, w.y + Math.sin(a) * w.r); } return P; };
function silFlume(g, s) {
  const A = s.pts, w = Math.max(1.6, s.r * 1.6), st = A.length > 60 ? 4 : 2;
  g.mat(s.fam === 'river' ? mix(SHOAL, DEEP, 0.5) : [0.62, 0.68, 0.76], 0.3, 0.2, 0.25);
  for (let i = 0; i + st < A.length; i += st) { const a = A[i], b = A[i + st], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l * w, ny = dx / l * w;
    g.quad([a[0] + nx, a[1] + ny, a[2]], [b[0] + nx, b[1] + ny, b[2]], [b[0] - nx, b[1] - ny, b[2]], [a[0] - nx, a[1] - ny, a[2]], [0, 0, 1]); }
}
// the work, cut into pieces. One piece is one hall or one bundle of rides, so a frame can do as much of it as it has time for
export function deepJob(world, x, y, r, lod = 0, nearR = 0) {
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()), t0 = now();
  const { halls, links, flumes } = world.around(x, y, r), inst = new Map(), parts = [];
  const near = nearR ? (px, py) => (px - x) * (px - x) + (py - y) * (py - y) < nearR * nearR : null;
  let tris = 0, ms = 0; const keep = a => { if (a.length) { parts.push(a); tris += a.length / 39; } };
  const Q = [];
  if (lod >= 3) {
    for (const h of halls) Q.push(() => { const g = new Geo(); silGeo(g, h, lod); for (const s of ridesIn(h)) silFlume(g, s); keep(g.a); });
    Q.push(() => { const g = new Geo(); for (const L of links) streetGeo(g, L, 3); keep(g.a); });
    for (let i = 0; i < flumes.length; i += 12) Q.push(() => { const g = new Geo(); for (const s of flumes.slice(i, i + 12)) silFlume(g, s); keep(g.a); });
  } else {
    for (const h of halls) Q.push(() => { const q = hallGeo(h, lod, near); keep(q.g.a); for (const it of q.inst) { const L = inst.get(it[0]) || inst.set(it[0], []).get(it[0]); L.push(it); } });
    Q.push(() => { const g = new Geo(); for (const L of links) streetGeo(g, L, lod); keep(g.a); });
    for (const h of halls) Q.push(() => { const g = new Geo(); for (const s of ridesIn(h)) flumeGeo(g, s, lod); keep(g.a); });
    for (const s of flumes) Q.push(() => { const g = new Geo(); boreGeo(g, s, lod); flumeGeo(g, s, lod); keep(g.a); });
  }
  let i = 0;
  return { total: Q.length, halls, links, flumes, lod,
    get at() { return i; }, get done() { return i >= Q.length; },
    step(budget = 6) { const t = now(); while (i < Q.length) { Q[i++](); if (now() - t >= budget) break; } ms += now() - t; return i >= Q.length; },
    result() { return { parts, inst, halls, links, flumes, ms: ms || now() - t0, tris, packed: () => pack(parts.map((a, k) => [a, k]), tris * 3) }; } };
}
export function deepGeo(world, x, y, r, lod = 0, nearR = 0) { const j = deepJob(world, x, y, r, lod, nearR); while (!j.step(1e9)); return j.result(); }

// ====================================================================================================================================
//  the view. three.js is handed in rather than imported, so nothing in the generator knows about a renderer. The game calls
//  view(THREE, { seed }) for its sandbox scene `deep`; deep.html calls the same thing.
//    v.at(x, y, mpp)   move the eye. Chunks come in and go out, and the level of detail follows how many metres a pixel is
//    v.group           a THREE.Group to add to any scene
//    v.ride(x, y)      the nearest flume from there, as { path, T } — path(t) gives position, height, speed, bank and heading
// ====================================================================================================================================
export function view(THREE, o = {}) {
  const { toGeo, metal } = o.three3d || {}, world = o.world || new (o.Deep || Deep)(o.seed ?? 1), group = new THREE.Group(), live = new Map(), P = protos();
  const mats = { solid: metal ? metal({}, { side: THREE.DoubleSide }) : new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide }) };
  const toBuf = q => { if (toGeo) return toGeo(q); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(q.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(q.nor, 4, true)); g.setAttribute('color', new THREE.BufferAttribute(q.col, 4, true)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5); return g; };
  // a prototype mesh for everything there are hundreds of
  const pm = {}; for (const k in P) { const a = P[k].a, n = a.length / 13, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3); for (let i = 0; i < n; i++) { for (let j = 0; j < 3; j++) { pos[i * 3 + j] = a[i * 13 + j]; nor[i * 3 + j] = a[i * 13 + 3 + j]; col[i * 3 + j] = Math.sqrt(Math.min(1, a[i * 13 + 6 + j])); } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 30); pm[k] = g; }
  const instMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.05 });
  for (const k in pm) protoSet.add(pm[k]);
  const protoSet = new Set(); const now_ = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let cur = null, job = null;
  const build = (q, x, y, r, lod) => {
    const G = new THREE.Group();
    const m = new THREE.Mesh(toBuf(q.packed()), mats.solid); m.frustumCulled = false; m.castShadow = m.receiveShadow = true; G.add(m);
    for (const [name, L] of q.inst) { const geo = pm[name]; if (!geo) continue; const im = new THREE.InstancedMesh(geo, instMat, L.length); im.frustumCulled = false; im.castShadow = im.receiveShadow = true; const M = new THREE.Matrix4(), c = new THREE.Color();
      L.forEach((it, i) => { M.makeRotationZ(it[4]); M.scale(new THREE.Vector3(it[5], it[5], it[5])); M.setPosition(it[1], it[2], it[3]); im.setMatrixAt(i, M); const t = it[6] || [1, 1, 1], g2 = it[7] || [1, 1, 1]; c.setRGB(Math.sqrt(Math.min(1, t[0] * g2[0])), Math.sqrt(Math.min(1, t[1] * g2[1])), Math.sqrt(Math.min(1, t[2] * g2[2]))); im.setColorAt(i, c); });
      im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; G.add(im); }
    return { G, q, x, y, r, lod };
  };
  // swapping what is on screen is the one step that cannot be cut up, so it happens only when the geometry is finished
  const finish = () => { const q = job.j.result(), made = build(q, job.x, job.y, job.r, job.lod);
    if (cur) { group.remove(cur.G); cur.G.traverse(n => { if (n.geometry && !protoSet.has(n.geometry)) n.geometry.dispose?.(); }); world.drop(job.x, job.y, job.r * 2.2); }
    group.add(made.G); cur = made; job = null; api.building = 0;
    api.tris = q.tris + [...q.inst].reduce((t, [k, L]) => t + L.length * (P[k].a.length / 39), 0); api.lod = made.lod; api.halls = q.halls.length; };
  const api = {
    group, world, mats, tris: 0, ms: 0, lod: 0, building: 0,
    // a host that wants a steadier frame can call this itself; at() does the same slice when it is called each frame
    tick(budget = 6) { if (!job) { api.building = 0; return true; } if (job.j.step(budget)) finish(); api.building = job ? job.j.at / job.j.total : 0; return !job; },
    at(x, y, mpp, W = 1600) {
      // a job in hand is carried on, never restarted: one frame's worth of work, then the frame is given back
      if (job) { const t0 = now_(); if (job.j.step(o.budget ?? 6)) finish(); api.ms = now_() - t0; api.building = job ? job.j.at / job.j.total : 0; return true; }
      const span = mpp * W, r = Math.max(260, span * 0.8), lod = span > 4200 ? 3 : span > 2600 ? 2 : span > 650 ? 1 : 0, nearR = lod ? 0 : Math.min(400, span * 1.2);
      if (cur && cur.lod === lod && Math.hypot(cur.x - x, cur.y - y) < cur.r * 0.25 && cur.r >= r * 0.85) return false;
      const t0 = now_(); job = { j: deepJob(world, x, y, r, lod, nearR), x, y, r, lod };
      if (job.j.step(o.budget ?? 6)) finish();
      api.ms = now_() - t0; api.building = job ? job.j.at / job.j.total : 0; return true;
    },
    // the ride: the flume whose start is nearest, and every flume it leads on to, one after another
    ride(x, y, n = 6) {
      const F = (cur && cur.q.flumes) || []; if (!F.length) return null;
      let best = F[0], bd = 1e18; for (const s of F) { const d = Math.hypot(s.pts[0][0] - x, s.pts[0][1] - y); if (d < bd) { bd = d; best = s; } }
      const C = chain(F, best.from, n), L = C.length ? C : [best], paths = L.map(s => ({ s, p: rider(s) }));
      let T = 0; for (const q of paths) { q.t0 = T; T += q.p.T + 6; }                       // six seconds to climb the next tower
      const path = t => { const u = ((t % T) + T) % T; for (const q of paths) { if (u < q.t0 + q.p.T) return { ...q.p(u - q.t0), slide: q.s }; if (u < q.t0 + q.p.T + 6) { const e = q.p(q.p.T), k = (u - q.t0 - q.p.T) / 6, pad = q.s.land || { x: e.x, y: e.y, h: 20 }; return { x: e.x + (pad.x - e.x) * k, y: e.y + (pad.y - e.y) * k, z: e.z + (pad.h - e.z) * k * k, v: 0, bank: 0, dir: e.dir, lift: 1, slide: q.s }; } } return paths[0].p(0); };
      path.T = T; path.list = L; return path;
    },
    dispose() { if (cur) group.remove(cur.G); cur = null; }
  };
  return api;
}
export { pack, Geo, inside, outline, GRAV, Deep, chain, rider };
