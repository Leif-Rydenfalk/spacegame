// deck/fabric: how a ship is built, worked out from what stands where. Give it the parts (outline, neighbours, what each makes and
// needs) and it answers with the thickness of every wall, the posts where walls meet, and the way of every duct, pipe and cable from the
// machine that makes a thing to each place that uses it. Drawing and physics both read this one answer, so what you see is what breaks.
//
// The rules:
//   a wall is as thick as its work: air against vacuum, shielding at a reactor, a blast wall at a magazine, a thin screen between cabins
//   three walls that meet stand on a post
//   a main follows walls and never crosses a floor. It prefers dead space, then walks, and goes through a cabin only when it must
//   a main is as wide as all that hangs on it, and gets thinner after every branch
//   what the ship cannot live without is led twice, the second time by another way
const hyp = Math.hypot, TAU = Math.PI * 2;
// speed or density of the flow in each kind of line, and the sizes it is made in (metres). off: how far from the wall it runs, z: height
export const LINES = {
  air: { n: 'air duct', v: 9, lo: 0.16, hi: 0.62, off: 0.4, z: 0.62, flat: 0.62, twice: 0 },
  fuel: { n: 'fuel main', v: 0.32, lo: 0.09, hi: 0.36, off: 0.2, z: 0.24, twice: 1 },
  ox: { n: 'oxygen line', v: 0.4, lo: 0.06, hi: 0.2, off: 0.13, z: 0.46, twice: 0 },
  cool: { n: 'coolant loop', v: 1.3, lo: 0.08, hi: 0.3, off: 0.3, z: 0.4, twice: 0 },
  power: { n: 'power cable', v: 60, lo: 0.1, hi: 0.42, off: 0.14, z: 0.86, flat: 0.25, twice: 1 },
  data: { n: 'signal cable', v: 90, lo: 0.05, hi: 0.12, off: 0.07, z: 1, flat: 0.5, twice: 1 },
};
// a wall between a and b (b missing: open space). a, b: { air, hot (reactor), boom (magazine), tank, walk, quiet (cabin), solid }
export function wallOf(a, b) {
  if (a.solid || b && b.solid) return 0.12; let t;
  if (!b) t = a.air ? 0.44 : 0.3; else if (a.hot || b.hot) t = 0.62; else if (a.boom || b.boom) t = 0.54; else if (a.air !== b.air) t = 0.36; else if (!a.air) t = 0.2; else if (a.tank || b.tank) t = 0.3; else if (a.quiet && b.quiet) t = 0.2; else if (a.walk && b.walk) t = 0.1; else t = 0.28; return t;
}
const edges = p => { const o = []; for (let i = 0, n = p.length; i < n; i += 2) { const j = (i + 2) % n, dx = p[j] - p[i], dy = p[j + 1] - p[i + 1], l = hyp(dx, dy) || 1e-9; o.push({ x: p[i], y: p[i + 1], ux: dx / l, uy: dy / l, nx: dy / l, ny: -dx / l, l }); } return o; };
const lap = (e, f) => { const a = (f.x - e.x) * e.nx + (f.y - e.y) * e.ny, X = f.x + f.ux * f.l, Y = f.y + f.uy * f.l, b = (X - e.x) * e.nx + (Y - e.y) * e.ny; if (Math.abs(a) > 0.1 || Math.abs(b) > 0.1) return null; const s = (f.x - e.x) * e.ux + (f.y - e.y) * e.uy, t = (X - e.x) * e.ux + (Y - e.y) * e.uy; if (t >= s) return null; const u = Math.max(0, t), v = Math.min(e.l, s); return v - u > 0.02 ? [u, v] : null; };
// metres from a place to the nearest side; negative inside
export function deep(p, x, y) { let d = 1e18, c = false; for (let i = 0, n = p.length; i < n; i += 2) { const j = (i + 2) % n, ax = p[i], ay = p[i + 1], dx = p[j] - ax, dy = p[j + 1] - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), u = ax + dx * t - x, v = ay + dy * t - y; d = Math.min(d, u * u + v * v); if ((ay > y) !== (p[j + 1] > y) && x < dx * (y - ay) / dy + ax) c = !c; } return c ? -Math.sqrt(d) : Math.sqrt(d); }

// parts: [{ p, nb: [index...], x, y, r (largest circle), role }]; role adds to the wall words: src { line: how much it can give }, use { line: how much it takes }
export function fabric(parts, ask = Object.keys(LINES)) {
  const N = parts.length, E = parts.map(q => edges(q.p)), out = parts.map(() => ({ t: null, by: null, lines: [], holes: [], ends: [] })), seams = new Map(), key = (a, b) => a < b ? a * 65536 + b : b * 65536 + a;
  // which neighbour stands behind each side, and how thick the wall there is
  parts.forEach((q, a) => { const m = E[a].length, t = new Float32Array(m), by = new Int32Array(m).fill(-1); E[a].forEach((e, i) => { let best = 0; for (const b of q.nb) { let L = 0; for (const f of E[b]) { if (e.ux * f.ux + e.uy * f.uy > -0.9) continue; const s = lap(e, f); if (!s) continue; L += s[1] - s[0]; const k = key(a, b); let S = seams.get(k); if (!S) seams.set(k, S = { a, b, l: 0, s: [] }); if (S.a === a) { S.l += s[1] - s[0]; S.s.push([e.x + e.ux * s[0], e.y + e.uy * s[0], e.x + e.ux * s[1], e.y + e.uy * s[1]]); } } if (L > best) { best = L; by[i] = b; } } if (best < e.l * 0.3) by[i] = -1; const w = wallOf(q.role, by[i] < 0 ? null : parts[by[i]].role); t[i] = Math.min(by[i] < 0 ? w : w / 2, q.r * 0.34); }); out[a].t = t; out[a].by = by; });
  for (const S of seams.values()) S.t = wallOf(parts[S.a].role, parts[S.b].role);
  // posts: corners shared by three parts or more, or by two and the outside
  const V = new Map(); parts.forEach((q, a) => { for (let i = 0; i < q.p.length; i += 2) { const k = Math.round(q.p[i] * 4) * 100003 + Math.round(q.p[i + 1] * 4), z = V.get(k); if (z) { if (!z.q.includes(a)) z.q.push(a); } else V.set(k, { x: q.p[i], y: q.p[i + 1], q: [a] }); } }); const posts = [...V.values()].filter(v => v.q.length > 2);
  // the inner face of the walls
  parts.forEach((q, a) => { out[a].p = inner(q.p, out[a].t); });
  // ---- lines -------------------------------------------------------------------------------------------------------------------------
  const G = parts.map(() => []); for (const S of seams.values()) { if (S.l < 0.35) continue; G[S.a].push([S.b, S]); G[S.b].push([S.a, S]); }
  const cost = (q, S) => { const R = q.role; return (R.solid ? 9 : R.quiet ? 4.5 : R.hot ? 3 : R.boom ? 6 : !R.air ? 1 : R.walk ? 1.25 : 2) * (S.l < 0.8 ? 1.6 : 1); }, trees = [];
  for (const k of ask) { const K = LINES[k], used = new Set(); for (let run = 0; run <= K.twice; run++) { const T = tree(k, run, used); if (!T) break; trees.push(T); lay(T, K); } }
  function tree(k, run, used) {
    const D = new Float64Array(N).fill(1e18), up = new Int32Array(N).fill(-1), H = [], push = (d, i) => { let c = H.length; H.push([d, i]); while (c) { const f = c - 1 >> 1; if (H[f][0] <= H[c][0]) break; [H[f], H[c]] = [H[c], H[f]]; c = f; } }, pop = () => { const r = H[0], z = H.pop(); if (H.length) { H[0] = z; let c = 0; for (;;) { let m = c, l = c * 2 + 1; if (l < H.length && H[l][0] < H[m][0]) m = l; if (l + 1 < H.length && H[l + 1][0] < H[m][0]) m = l + 1; if (m === c) break; [H[m], H[c]] = [H[c], H[m]]; c = m; } } return r; };
    let any = false; parts.forEach((q, i) => { if (q.role.src[k] > 0) { D[i] = 0; push(0, i); any = true; } }); if (!any) return null;
    while (H.length) { const [d, i] = pop(); if (d > D[i]) continue; for (const [j, S] of G[i]) { const c = d + hyp(parts[i].x - parts[j].x, parts[i].y - parts[j].y) * cost(parts[j], S) + 0.5 + (run && used.has(key(i, j)) ? 60 : 0); if (c < D[j]) { D[j] = c; up[j] = i; push(c, j); } } }
    // what flows through each part's inlet: its own need and that of everything behind it
    const flow = new Float64Array(N), ord = [...Array(N).keys()].filter(i => D[i] < 1e18).sort((a, b) => D[b] - D[a]); for (const i of ord) { flow[i] += up[i] < 0 ? 0 : parts[i].role.use[k] || 0; if (up[i] >= 0) flow[up[i]] += flow[i]; }
    for (let i = 0; i < N; i++) if (up[i] >= 0 && flow[i] > 0) used.add(key(i, up[i])); return { k, run, up, flow, used: ord.filter(i => up[i] >= 0 && flow[i] > 0).reverse() };
  }
  // where a line goes through a wall: beside the door, a hand apart from the other lines
  function hole(a, b, k, run) { const S = seams.get(key(a, b)); let best = S.s[0], L = 0; for (const s of S.s) { const l = hyp(s[2] - s[0], s[3] - s[1]); if (l > L) { L = l; best = s; } } const n = Object.keys(LINES).indexOf(k), f = Math.min(0.46, Math.max(0.12, 0.62 / Math.max(L, 0.01) + 0) + n * 0.13 / Math.max(L, 1)), u = run ? 1 - f * 0.5 : f * 0.5; return [best[0] + (best[2] - best[0]) * u, best[1] + (best[3] - best[1]) * u]; }
  function lay(T, K) {
    const kids = parts.map(() => []); for (const i of T.used) kids[T.up[i]].push(i); const size = q => Math.min(K.hi, Math.max(K.lo, Math.sqrt(q / K.v)));
    for (let i = 0; i < N; i++) { const q = parts[i], o = out[i], fed = T.up[i] >= 0 && T.flow[i] > 0; if (!fed && !kids[i].length || q.role.solid && !kids[i].length) continue; const W = way(o.p, Math.min(K.off, q.r * 0.45)); if (!W) continue;
      const own = fed ? q.role.use[T.k] || 0 : 0, at = kids[i].map(c => { const [x, y] = hole(i, c, T.k, T.run); return { s: W.near(x, y), q: T.flow[c], x, y, c }; }); let s0, x0, y0;
      if (fed) { [x0, y0] = hole(i, T.up[i], T.k, T.run); s0 = W.near(x0, y0); o.holes.push({ k: T.k, x: x0, y: y0, w: size(T.flow[i]) }); } else { const c = at[0]; s0 = (c.s + W.L * 0.12) % W.L; x0 = y0 = null; }
      if (own) at.push({ s: (s0 + W.L * (0.18 + 0.2 * ((i * 0.618 + T.run * 0.4) % 1))) % W.L, q: own, end: 1 });
      // one main each way round the wall, thinner after each branch
      for (const dir of [1, -1]) { const A = at.map(c => ({ ...c, d: ((c.s - s0) * dir % W.L + W.L) % W.L })).filter(c => dir > 0 ? c.d <= W.L / 2 : c.d < W.L / 2).sort((a, b) => a.d - b.d); let left = A.reduce((a, c) => a + c.q, 0), d = 0; for (const c of A) { if (c.d - d > 0.05) { o.lines.push({ k: T.k, run: T.run, w: size(left), pts: W.path(s0 + dir * d, dir, c.d - d) }); } d = c.d; left -= c.q; const [x, y] = W.at(c.s); if (c.end) o.ends.push({ k: T.k, x, y, w: size(c.q), n: W.look(c.s) }); else o.lines.push({ k: T.k, run: T.run, w: size(c.q), pts: [[x, y], [c.x, c.y]], tee: 1 }); } }
      if (x0 !== null) { const [x, y] = W.at(s0); o.lines.push({ k: T.k, run: T.run, w: size(T.flow[i]), pts: [[x0, y0], [x, y]], tee: 1 }); } else o.ends.push({ k: T.k, x: W.at(s0)[0], y: W.at(s0)[1], w: size(at.reduce((a, c) => a + c.q, 0)), src: 1, n: W.look(s0) });
    }
  }
  return { parts: out, seams, posts, trees, key, use: (i, k) => parts[i].role.use[k] || 0 };
}
// an outline moved inwards by a different amount at each side; the corners take the larger of their two walls. Keeps the number of corners
export function inner(p, t) {
  const E = edges(p), n = E.length, o = []; for (let i = 0; i < n; i++) { const a = E[(i + n - 1) % n], b = E[i], ta = t[(i + n - 1) % n], tb = t[i], D = a.nx * b.ny - a.ny * b.nx, ca = a.nx * a.x + a.ny * a.y - ta, cb = b.nx * b.x + b.ny * b.y - tb; let x, y; if (Math.abs(D) > 0.35) { x = (ca * b.ny - cb * a.ny) / D; y = (a.nx * cb - b.nx * ca) / D; } else { const mx = a.nx + b.nx, my = a.ny + b.ny, l = hyp(mx, my) || 1, w = Math.max(ta, tb); x = b.x - mx / l * w; y = b.y - my / l * w; } const far = hyp(x - b.x, y - b.y), top = Math.max(ta, tb) * 2.2; if (far > top) { x = b.x + (x - b.x) * top / far; y = b.y + (y - b.y) * top / far; } o.push(x, y); } return o;
}
// the way round a room along its walls, at a distance. Places are metres along the wall
export function way(p, off) {
  const E = edges(p), S = [0]; for (const e of E) S.push(S.at(-1) + e.l); const L = S.at(-1); if (!(L > 1)) return null; const n = E.length;
  const at = s => { s = (s % L + L) % L; let i = 0, h = n; while (h - i > 1) { const m = i + h >> 1; if (S[m] <= s) i = m; else h = m; } const e = E[i], u = s - S[i], x = e.x + e.ux * u, y = e.y + e.uy * u; let nx = e.nx, ny = e.ny; const soft = Math.min(e.l / 2, off); if (soft > 0) { const j = u < soft ? (i + n - 1) % n : u > e.l - soft ? (i + 1) % n : -1; if (j >= 0) { const w = (u < soft ? soft - u : u - e.l + soft) / soft * 0.5; nx = nx * (1 - w) + E[j].nx * w; ny = ny * (1 - w) + E[j].ny * w; const l = hyp(nx, ny) || 1; nx /= l; ny /= l; } } for (let d = off; d > 0.03; d *= 0.6) { const X = x - nx * d, Y = y - ny * d; if (deep(p, X, Y) < -d * 0.55) return [X, Y]; } return [x - nx * 0.02, y - ny * 0.02]; };
  const near = (x, y) => { let b = 1e18, s = 0; E.forEach((e, i) => { const u = Math.max(0, Math.min(e.l, (x - e.x) * e.ux + (y - e.y) * e.uy)), d = (e.x + e.ux * u - x) ** 2 + (e.y + e.uy * u - y) ** 2; if (d < b) { b = d; s = S[i] + u; } }); return s; };
  // every corner on the way, and no more points than the bend needs
  const path = (s, dir, len) => { const o = [at(s)], C = []; for (let k = 0; k <= n; k++) for (const e of [-off, 0, off]) { const c = S[k % n] + e, d = ((c - s) * dir % L + L) % L; if (d > 0.04 && d < len - 0.04) C.push(d); } C.sort((a, b) => a - b); for (const d of C) o.push(at(s + dir * d)); o.push(at(s + dir * len)); const q = [o[0]]; for (let i = 1; i < o.length - 1; i++) { const a = q.at(-1), b = o[i], c = o[i + 1], ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1], l = hyp(ux, uy) * hyp(vx, vy); if (hyp(ux, uy) < 0.12 || l > 1e-9 && ux * vx + uy * vy > l * 0.996) continue; q.push(b); } q.push(o.at(-1)); return q; };
  return { L, at, near, path, look: s => { const a = at(s - 0.1), b = at(s + 0.1); return Math.atan2(b[1] - a[1], b[0] - a[0]); } };
}
void TAU;
