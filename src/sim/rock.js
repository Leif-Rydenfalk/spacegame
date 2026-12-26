// sim/rock: asteroids as rigid bodies made of 2 m cells. Every cell has a fill (0..1) and a mineral, so mass, centre of mass and
// inertia always come from what is really there. Cutting removes mass; what is no longer attached becomes its own body.
import { B, KINDS, ROCKS } from './data.js';
import { hash, fbm, noise, TAU, clamp } from './util.js';
export const CELLKG = KINDS.map(k => k.rho * B * B * B);
let stack = new Int32Array(4096), label = new Int32Array(4096);

// a generator: it hands back control every few rows so that a new rock never costs a frame
export function genRock(...a) { const g = growRock(...a); let q; while (!(q = g.next()).done); return q.value; }
export function* growRock(id, seed, R, type, x, y) {
  const n = Math.ceil(R * 2.7 / B) + 4, d = new Float32Array(n * n), k = new Uint8Array(n * n), c = n / 2, spec = ROCKS[type], s = seed * 7919 | 0;
  const el = 1 + 0.35 * hash(s, 1, 5), th = hash(s, 2, 5) * TAU, ct = Math.cos(th), st = Math.sin(th), ph = [0, 1, 2].map(i => hash(s, 3 + i, 5) * TAU), craters = [];
  for (let i = 0; i < 3 + R / 25; i++) { const a = hash(s, 20 + i, 6) * TAU; craters.push([Math.cos(a) * R * 0.95, Math.sin(a) * R * 0.95, R * (0.1 + 0.2 * hash(s, 40 + i, 6))]); }
  for (let j = 0; j < n; j++) { if (j % 3 === 2) yield; for (let i = 0; i < n; i++) {
    const X = (i - c) * B, Y = (j - c) * B, u = (X * ct + Y * st) / Math.sqrt(el), v = (-X * st + Y * ct) * Math.sqrt(el), r = Math.hypot(u, v), a = Math.atan2(v, u);
    let edge = R * (1 + 0.1 * Math.sin(2 * a + ph[0]) + 0.07 * Math.sin(3 * a + ph[1]) + 0.035 * Math.sin(7 * a + ph[2])) + (fbm(X / 23, Y / 23, s) - 0.5) * R * 0.42 + (noise(X / 6, Y / 6, s + 3) - 0.5) * 5 - r;
    for (const q of craters) edge = Math.min(edge, Math.hypot(X - q[0], Y - q[1]) - q[2]);
    const o = j * n + i; d[o] = clamp(edge / (B * 1.6) + 0.5, 0, 1); if (i < 2 || j < 2 || i > n - 3 || j > n - 3) d[o] = 0;
    k[o] = spec.host; if (edge > -6) for (let q = 0; q < spec.veins.length; q++) { const [kind, share] = spec.veins[q], w = Math.abs(fbm(X / 34 + q * 9, Y / 34, s + 60 + q * 7) - 0.5) * 2; if (w < share * 0.42) k[o] = kind; }
  } }
  const o = { id, seed, type, x, y, vx: 0, vy: 0, a: 0, w: 0, nx: n, ny: n, d, k, cx: c, cy: c, m: 0, I: 1, rad: R, ver: 1, edits: 0, check: 0, dirty: [0, 0, n, n], mod: false };
  props(o, true); return o;
}
// mass, centre of mass, inertia, outline. Cells stay where they are when the centre of mass moves.
export function props(r, first) {
  const { d, k, nx, ny } = r; let m = 0, sx = 0, sy = 0;
  for (let j = 0, o = 0; j < ny; j++) for (let i = 0; i < nx; i++, o++) if (d[o] > 0) { const q = d[o] * CELLKG[k[o]]; m += q; sx += q * i; sy += q * j; }
  if (m < 1) { r.m = 0; return; }
  const cx = sx / m, cy = sy / m;
  if (!first) { const ox = (cx - r.cx) * B, oy = (cy - r.cy) * B, c = Math.cos(r.a), s = Math.sin(r.a), wx = c * ox - s * oy, wy = s * ox + c * oy; r.x += wx; r.y += wy; r.vx -= r.w * wy; r.vy += r.w * wx; if (r.px !== undefined) { r.px += wx; r.py += wy; } }
  let I = 0, rad = 0; const out = [], mix = r.mix = new Float64Array(KINDS.length);
  for (let j = 1, o; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) { o = j * nx + i; if (d[o] <= 0) continue; const X = (i - cx) * B, Y = (j - cy) * B, q = d[o] * CELLKG[k[o]], r2 = X * X + Y * Y; I += q * (r2 + B * B / 6); mix[k[o]] += q;
    if (d[o] > 0.5) { if (r2 > rad) rad = r2; if (d[o - 1] <= 0.5 || d[o + 1] <= 0.5 || d[o - nx] <= 0.5 || d[o + nx] <= 0.5) out.push(X, Y, k[o]); } }
  const st = Math.max(1, Math.floor(out.length / 3 / 170)), pts = [];
  for (let i = 0; i < out.length; i += 3 * st) pts.push(out[i], out[i + 1], out[i + 2]);
  r.m = m; r.I = I; r.cx = cx; r.cy = cy; r.rad = Math.sqrt(rad) + B; r.pts = pts; r.stale = false;
}
// fill at a point in the rock's own frame (metres from the centre of mass), bilinear
export function fill(r, lx, ly) {
  const gx = lx / B + r.cx, gy = ly / B + r.cy, i = Math.floor(gx), j = Math.floor(gy); if (i < 0 || j < 0 || i >= r.nx - 1 || j >= r.ny - 1) return 0;
  const o = j * r.nx + i, f = gx - i, g = gy - j, d = r.d; return (d[o] * (1 - f) + d[o + 1] * f) * (1 - g) + (d[o + r.nx] * (1 - f) + d[o + r.nx + 1] * f) * g;
}
export function kindAt(r, lx, ly) { const i = clamp(Math.round(lx / B + r.cx), 0, r.nx - 1), j = clamp(Math.round(ly / B + r.cy), 0, r.ny - 1); return r.k[j * r.nx + i]; }
const mark = (r, i0, j0, i1, j1) => { const q = r.dirty; if (q) { q[0] = Math.min(q[0], i0); q[1] = Math.min(q[1], j0); q[2] = Math.max(q[2], i1); q[3] = Math.max(q[3], j1); } else r.dirty = [i0, j0, i1, j1]; r.ver++; };
// spend energy J on the rock around a point: returns the mass broken loose per mineral (the caller makes it into chunks)
export function carve(r, lx, ly, rad, J, got) {
  const gx = lx / B + r.cx, gy = ly / B + r.cy, R = rad / B, i0 = Math.max(1, Math.floor(gx - R)), i1 = Math.min(r.nx - 2, Math.ceil(gx + R)), j0 = Math.max(1, Math.floor(gy - R)), j1 = Math.min(r.ny - 2, Math.ceil(gy + R));
  let ws = 0; for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const o = j * r.nx + i; if (r.d[o] > 0) { const q = Math.max(0, 1 - Math.hypot(i - gx, j - gy) / (R + 0.5)); ws += q; } }
  if (ws <= 0) return 0; let tot = 0, broke = false;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const o = j * r.nx + i, v = r.d[o]; if (v <= 0) continue; const q = Math.max(0, 1 - Math.hypot(i - gx, j - gy) / (R + 0.5)) / ws; if (!q) continue;
    const kd = r.k[o], f = Math.min(v, J * q / (KINDS[kd].e * CELLKG[kd])); let nv = v - f; if (nv < 0.02) nv = 0; r.d[o] = nv; const kg = (v - nv) * CELLKG[kd]; got[kd] += kg; tot += kg; if (v > 0.35 && nv <= 0.35) broke = true; }
  if (tot > 0) { mark(r, i0, j0, i1 + 1, j1 + 1); r.mod = true; r.stale = true; r.edits++; if (broke) r.check = 1; }
  return tot;
}
// a crack: a jagged line of emptied cells. Crossing the whole body it comes apart there
export function crack(r, lx, ly, ang, len, got, rnd) {
  let x = lx / B + r.cx, y = ly / B + r.cy, i0 = 1e9, j0 = 1e9, i1 = 0, j1 = 0, tot = 0;
  for (let s = 0; s < len / B; s += 0.5) { ang += (rnd() - 0.5) * 0.5; x += Math.cos(ang) * 0.5; y += Math.sin(ang) * 0.5; const i = Math.round(x), j = Math.round(y); if (i < 1 || j < 1 || i > r.nx - 2 || j > r.ny - 2) break;
    for (const o of [j * r.nx + i, j * r.nx + i + 1]) if (r.d[o] > 0) { const kg = r.d[o] * CELLKG[r.k[o]]; got[r.k[o]] += kg; tot += kg; r.d[o] = 0; }
    i0 = Math.min(i0, i); j0 = Math.min(j0, j); i1 = Math.max(i1, i + 1); j1 = Math.max(j1, j); }
  if (tot > 0) { mark(r, i0, j0, i1 + 1, j1 + 1); r.mod = r.stale = true; r.check = 1; r.edits++; }
  return tot;
}
// take the rock apart along what is no longer connected. big pieces come back as new rocks, crumbs as mass in `got`
export function separate(r, newId, got) {
  const N = r.nx * r.ny, { d, nx } = r; if (label.length < N) { label = new Int32Array(N); stack = new Int32Array(N * 4); } if (stack.length < N * 4) stack = new Int32Array(N * 4); label.fill(0, 0, N);
  const comps = []; let L = 0;
  for (let s = 0; s < N; s++) { if (label[s] || d[s] <= 0.35) continue; L++; let n = 0, top = 0, i0 = 1e9, i1 = 0, j0 = 1e9, j1 = 0; stack[top++] = s; label[s] = L;
    while (top) { const o = stack[--top], i = o % nx, j = (o / nx) | 0; n++; if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j;
      for (const q of [o - 1, o + 1, o - nx, o + nx]) if (q >= 0 && q < N && !label[q] && d[q] > 0.35) { label[q] = L; stack[top++] = q; } }
    comps.push({ L, n, i0, i1, j0, j1 }); }
  if (!comps.length) { for (let o = 0; o < N; o++) if (d[o] > 0) { got[r.k[o]] += d[o] * CELLKG[r.k[o]]; d[o] = 0; } r.m = 0; return []; }
  if (comps.length === 1 && comps[0].n > 6) { props(r); return []; }
  comps.sort((a, b) => b.n - a.n); const keep = comps[0].n > 6 ? comps.shift() : null, made = [];
  // thin cells belong to the body they touch
  for (let j = 1; j < r.ny - 1; j++) for (let i = 1; i < nx - 1; i++) { const o = j * nx + i; if (d[o] > 0 && !label[o]) { const q = label[o - 1] || label[o + 1] || label[o - nx] || label[o + nx]; if (q) label[o] = -q; } }
  const c = Math.cos(r.a), s = Math.sin(r.a);
  for (const q of comps) {
    const w = q.i1 - q.i0 + 7, h = q.j1 - q.j0 + 7, big = q.n >= 9, nd = big ? new Float32Array(w * h) : null, nk = big ? new Uint8Array(w * h) : null;
    for (let j = Math.max(0, q.j0 - 1); j <= Math.min(r.ny - 1, q.j1 + 1); j++) for (let i = Math.max(0, q.i0 - 1); i <= Math.min(nx - 1, q.i1 + 1); i++) { const o = j * nx + i; if (Math.abs(label[o]) !== q.L) continue; if (big) { const p = (j - q.j0 + 3) * w + i - q.i0 + 3; nd[p] = d[o]; nk[p] = r.k[o]; } else got[r.k[o]] += d[o] * CELLKG[r.k[o]]; d[o] = 0; }
    if (big) { for (let p = 0; p < nd.length; p++) if (!nd[p]) nk[p] = r.k[Math.min(N - 1, (Math.min(r.ny - 1, Math.max(0, ((p / w) | 0) + q.j0 - 3))) * nx + Math.min(nx - 1, Math.max(0, p % w + q.i0 - 3)))];
      // the piece's grid centre in the parent's frame: it carries the parent's motion at that point
      const lx = (q.i0 - 3 - r.cx) * B, ly = (q.j0 - 3 - r.cy) * B, x = r.x + c * lx - s * ly, y = r.y + s * lx + c * ly;
      const o = { id: newId(), seed: r.seed, type: r.type, x, y, vx: r.vx - r.w * (y - r.y), vy: r.vy + r.w * (x - r.x), a: r.a, w: r.w, nx: w, ny: h, d: nd, k: nk, cx: 0, cy: 0, m: 0, I: 1, rad: 1, ver: 1, edits: 1, check: 0, dirty: [0, 0, w, h], mod: true };
      props(o); if (o.m) made.push(o); }
  }
  if (!keep) { r.m = 0; return made; }
  for (let o = 0; o < N; o++) if (d[o] > 0 && !label[o]) { got[r.k[o]] += d[o] * CELLKG[r.k[o]]; d[o] = 0; }
  props(r); r.dirty = [0, 0, r.nx, r.ny]; r.ver++; return made;
}
export function dumpRock(r) { const n = r.d.length, b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = Math.round(r.d[i] * 31) << 3 | r.k[i]; const rle = []; for (let i = 0; i < n;) { let c = 1; while (i + c < n && c < 255 && b[i + c] === b[i]) c++; rle.push(c, b[i]); i += c; }
  let s = ''; for (let i = 0; i < rle.length; i += 4096) s += String.fromCharCode(...rle.slice(i, i + 4096)); return { id: r.id, seed: r.seed, type: r.type, p: [r.x, r.y, r.vx, r.vy, r.a, r.w], n: [r.nx, r.ny], c: [r.cx, r.cy], b: btoa(s) }; }
export function loadRock(o) { const s = atob(o.b), n = o.n[0] * o.n[1], d = new Float32Array(n), k = new Uint8Array(n); let p = 0; for (let i = 0; i < s.length; i += 2) { const c = s.charCodeAt(i), v = s.charCodeAt(i + 1); for (let j = 0; j < c; j++) { d[p] = (v >> 3) / 31; k[p++] = v & 7; } }
  const r = { id: o.id, seed: o.seed, type: o.type, x: o.p[0], y: o.p[1], vx: o.p[2], vy: o.p[3], a: o.p[4], w: o.p[5], nx: o.n[0], ny: o.n[1], d, k, cx: o.c[0], cy: o.c[1], m: 0, I: 1, rad: 1, ver: 1, edits: 1, check: 0, dirty: [0, 0, o.n[0], o.n[1]], mod: true }; props(r); return r; }
