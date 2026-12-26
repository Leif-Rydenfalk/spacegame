// belt/scrap3d: what metal looks like after it has been torn. A curled plate with a ragged edge and its ribs still on it, a bent beam, a bundle
// of pipes with open ends. Built from numbers, so there are as many kinds as one asks for. Unit size: about one metre from the middle to the tip
import { Geo } from './model.js';
const rnd = s => { let a = s * 7919 + 13 | 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
const PAINT = [0.62, 0.6, 0.55], BARE = [0.34, 0.35, 0.37], DARK = [0.13, 0.13, 0.14], EDGE = [0.56, 0.57, 0.6];
export const KINDS_ = 9;
export function wreckage(seed) {
  const g = new Geo(), R = rnd(seed + 1), k = seed % 3; if (k === 0 || k === 1) {     // a plate, curled round one axis and dished a little
    const n = 9, m = 6, L = 0.95, W = 0.45 + R() * 0.4, bend = (R() - 0.5) * 2.6 + (R() < 0.5 ? -0.7 : 0.7), th = 0.035, J = Array.from({ length: 2 * (n + m) }, () => R()), at = (i, j, o) => { const u = i / n * 2 - 1, v = j / m * 2 - 1, e = Math.max(Math.abs(u), Math.abs(v)) > 0.99 ? 0.72 + 0.4 * J[(i * 3 + j * 5) % J.length] : 1, x = u * L * e, y = v * W * e, a = x * bend, r = 1 / bend, d = 0.12 * Math.sin(u * 4 + seed) * v; return [Math.sin(a) * (r - o), y, (1 - Math.cos(a)) * r + o * Math.cos(a) + d]; };
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { g.mat(PAINT, 0.55, 0.35); g.quad(at(i, j, th), at(i + 1, j, th), at(i + 1, j + 1, th), at(i, j + 1, th)); g.mat(BARE, 0.45, 0.85); g.quad(at(i, j, 0), at(i, j + 1, 0), at(i + 1, j + 1, 0), at(i + 1, j, 0)); }
    g.mat(EDGE, 0.3, 0.95); for (let i = 0; i < n; i++) { g.quad(at(i, 0, 0), at(i + 1, 0, 0), at(i + 1, 0, th), at(i, 0, th)); g.quad(at(i, m, th), at(i + 1, m, th), at(i + 1, m, 0), at(i, m, 0)); } for (let j = 0; j < m; j++) { g.quad(at(0, j, th), at(0, j + 1, th), at(0, j + 1, 0), at(0, j, 0)); g.quad(at(n, j, 0), at(n, j + 1, 0), at(n, j + 1, th), at(n, j, th)); }
    g.mat(BARE, 0.5, 0.8); for (const f of [0.28, 0.7]) { const j = Math.round(f * m); for (let i = 1; i < n - 1 - (seed % 3); i++) g.rod(at(i, j, -0.05), at(i + 1, j, -0.05), 0.04, 0.04, 5, 3); }
  } else if (seed % 2) {     // an I beam with a kink
    const w = 0.14, a0 = [-0.95, 0, 0], a1 = [0.05, 0.02 + R() * 0.12, 0.05], a2 = [0.85, 0.35 + R() * 0.35, 0.25 * R()]; for (const [p, q] of [[a0, a1], [a1, a2]]) { const d = [q[0] - p[0], q[1] - p[1]], l = Math.hypot(...d), a = Math.atan2(d[1], d[0]), x = (p[0] + q[0]) / 2, y = (p[1] + q[1]) / 2, z = (p[2] + q[2]) / 2; g.mat(BARE, 0.5, 0.8); g.box(x, y, z - 0.12, l, w * 2, 0.035, a, 0.005); g.box(x, y, z + 0.12, l, w * 2, 0.035, a, 0.005); g.box(x, y, z - 0.09, l, 0.035, 0.21, a, 0.004); }
    g.mat(EDGE, 0.3, 0.95); for (let i = 0; i < 5; i++) g.rod(a2, [a2[0] + 0.12 + R() * 0.12, a2[1] + (R() - 0.4) * 0.3, a2[2] + (R() - 0.5) * 0.3], 0.03, 0.004, 4, 3);
  } else {     // pipes and wires torn out of a wall together
    for (let q = 0; q < 4; q++) { const y = (q - 1.5) * 0.17, c = [[0.5, 0.35, 0.2], BARE, [0.25, 0.4, 0.45], DARK][q], r = [0.07, 0.05, 0.06, 0.025][q], P = []; let z = 0, v = y; for (let i = 0; i < 6; i++) { P.push([-0.9 + i * (0.28 + R() * 0.08), v, z]); v += (R() - 0.5) * 0.22; z += (R() - 0.5) * 0.24; } g.mat(c, 0.45, q === 3 ? 0.1 : 0.85); g.pipe(P, r, 7); const e = P[5]; g.mat(DARK, 0.9, 0.2); g.rod(e, [e[0] + 0.004, e[1], e[2]], r * 0.8, r * 0.8, 7, 3); }
    g.mat(BARE, 0.5, 0.8); g.box(-0.2, 0, -0.08, 0.09, 0.75, 0.04, 0.2, 0.005);
  }
  return g;
}
