// sim/aabb: a tree of boxes. A planet and a screw can sit in the same tree, for every box has its own size. Built anew each step
// (it costs less than keeping one), then asked: what does this line pass, what does this box touch, which pairs overlap.
const LEAF = 3;
export class Boxes {
  constructor() { this.n = 0; this.o = []; this.b = new Float64Array(256); this.ix = new Int32Array(64); this.N = new Float64Array(1024); this.L = new Int32Array(512); this.k = 0; this.st = new Int32Array(128); }
  clear() { this.n = 0; this.o.length = 0; this.k = 0; return this; }
  add(o, x0, y0, x1, y1) { const i = this.n++; if (this.b.length < this.n * 4) { const q = new Float64Array(this.b.length * 2); q.set(this.b); this.b = q; } const b = this.b, j = i * 4; b[j] = x0; b[j + 1] = y0; b[j + 2] = x1; b[j + 3] = y1; this.o[i] = o; }
  round(o, x, y, r) { this.add(o, x - r, y - r, x + r, y + r); }
  build() { const n = this.n; if (this.ix.length < n) this.ix = new Int32Array(n * 2); for (let i = 0; i < n; i++) this.ix[i] = i; if (this.N.length < n * 8 + 8) { this.N = new Float64Array(n * 16 + 8); this.L = new Int32Array(n * 8 + 8); } this.k = 0; if (n) this.split_(0, n); return this; }
  // node: box in N, and in L either [first child's place, second's] or [-1 - from, count]
  split_(a, z) {
    const me = this.k++, b = this.b, ix = this.ix, N = this.N, L = this.L; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, cx0 = Infinity, cy0 = Infinity, cx1 = -Infinity, cy1 = -Infinity;
    for (let i = a; i < z; i++) { const j = ix[i] * 4, p = b[j], q = b[j + 1], r = b[j + 2], s = b[j + 3], cx = p + r, cy = q + s; if (p < x0) x0 = p; if (q < y0) y0 = q; if (r > x1) x1 = r; if (s > y1) y1 = s; if (cx < cx0) cx0 = cx; if (cx > cx1) cx1 = cx; if (cy < cy0) cy0 = cy; if (cy > cy1) cy1 = cy; }
    N[me * 4] = x0; N[me * 4 + 1] = y0; N[me * 4 + 2] = x1; N[me * 4 + 3] = y1; if (z - a <= LEAF || !(cx1 - cx0 > 0 || cy1 - cy0 > 0)) { L[me * 2] = -1 - a; L[me * 2 + 1] = z - a; return me; }
    const ax = cx1 - cx0 >= cy1 - cy0 ? 0 : 1, mid = ax ? (cy0 + cy1) / 2 : (cx0 + cx1) / 2; let i = a, k = z - 1; while (i <= k) { const j = ix[i] * 4; if (b[j + ax] + b[j + ax + 2] < mid) i++; else { const t = ix[i]; ix[i] = ix[k]; ix[k--] = t; } }
    if (i === a || i === z) i = (a + z) >> 1; const l = this.split_(a, i), r = this.split_(i, z); L[me * 2] = l; L[me * 2 + 1] = r; return me;
  }
  // everything whose box a line meets, from (x, y) along (dx, dy) for len metres, made wider by w. f(o) may give back a shorter length
  line(x, y, dx, dy, len, w, f) {
    if (!this.k) return; const N = this.N, L = this.L, S = this.st, ex = 1 / (dx || 1e-300), ey = 1 / (dy || 1e-300), b = this.b; let p = 0; S[p++] = 0;
    const meets = (A, j) => { let t0 = (A[j] - w - x) * ex, t1 = (A[j + 2] + w - x) * ex; if (t0 > t1) { const t = t0; t0 = t1; t1 = t; } let u0 = (A[j + 1] - w - y) * ey, u1 = (A[j + 3] + w - y) * ey; if (u0 > u1) { const t = u0; u0 = u1; u1 = t; } return Math.max(t0, u0, 0) <= Math.min(t1, u1, len); };
    while (p) { const k = S[--p]; if (!meets(N, k * 4)) continue; const l = L[k * 2]; if (l >= 0) { S[p++] = l; S[p++] = L[k * 2 + 1]; continue; } for (let i = -1 - l, e = i + L[k * 2 + 1]; i < e; i++) { const o = this.ix[i]; if (meets(b, o * 4)) { const v = f(this.o[o]); if (v !== undefined) { if (v === false) return; len = v; } } } }
  }
  box(x0, y0, x1, y1, f) { if (!this.k) return; const N = this.N, L = this.L, S = this.st, b = this.b; let p = 0; S[p++] = 0; const on = (A, j) => A[j] <= x1 && A[j + 2] >= x0 && A[j + 1] <= y1 && A[j + 3] >= y0; while (p) { const k = S[--p]; if (!on(N, k * 4)) continue; const l = L[k * 2]; if (l >= 0) { S[p++] = l; S[p++] = L[k * 2 + 1]; continue; } for (let i = -1 - l, e = i + L[k * 2 + 1]; i < e; i++) { const o = this.ix[i]; if (on(b, o * 4)) f(this.o[o], o); } } }
  // every pair that overlaps, each once, in a fixed order so that two machines agree
  pairs() { const P = [], b = this.b; for (let i = 0; i < this.n; i++) this.box(b[i * 4], b[i * 4 + 1], b[i * 4 + 2], b[i * 4 + 3], (o, j) => { if (j > i) P.push([i, j]); }); P.sort((p, q) => p[0] - q[0] || p[1] - q[1]); return P; }
}
