// sim/galaxy: a hundred billion suns out of one number. Nothing is stored: a star is worked out from the place it stands in, the same
// every time and on every machine, so two players who never met see the same sky. Lengths in light years, masses in suns or earths.
import { hash, TAU, clamp } from './util.js';
export const CELL = 10, RIM = 52000, HOME_AT = [-19800, 17300], LY = 9.4607e15;
const MAIN = [['M', 0.12, 0.45, 0.765, [1, 0.42, 0.2]], ['K', 0.45, 0.8, 0.121, [1, 0.66, 0.38]], ['G', 0.8, 1.04, 0.076, [1, 0.88, 0.66]], ['F', 1.04, 1.4, 0.03, [0.95, 0.95, 1]], ['A', 1.4, 2.1, 0.006, [0.72, 0.82, 1]], ['B', 2.1, 16, 0.0013, [0.5, 0.66, 1]], ['O', 16, 60, 0.0002, [0.4, 0.55, 1]]];
// stars in a cubic light year at the mid plane: a bulge, a disc that thins outward, and two pairs of arms wound round it
export function density(x, y) { const r = Math.hypot(x, y); if (r > RIM) return 0; const a = Math.atan2(y, x), w = Math.log(Math.max(r, 900) / 900) / 0.23, arm = Math.max(0, Math.cos(2 * (a - w))) ** 5 + 0.55 * Math.max(0, Math.cos(2 * (a - w) + Math.PI)) ** 7; return 0.0042 * Math.exp(-(r - 26000) / 9500) * (0.6 + 1.1 * arm) * Math.min(1, (RIM - r) / 6000) + 1.6 * Math.exp(-r / 1100); }
const H = (i, j, k, q, seed) => hash(i * 92821 + k * 131 + q * 17, j * 68917 - k * 57 + q, (seed * 7 + q * 3 + 11) | 0);
// the suns in one cell of ten by ten light years, through the thickness we play in
export function cell(i, j, seed = 7) { const x = (i + 0.5) * CELL, y = (j + 0.5) * CELL, m = density(x, y) * CELL ** 3, n = Math.min(60, Math.floor(m + H(i, j, 0, 1, seed))), L = []; for (let k = 0; k < n; k++) L.push(star(i, j, k, seed)); return L; }
export function star(i, j, k, seed = 7) {
  let u = H(i, j, k, 2, seed), c = MAIN[0]; for (const q of MAIN) { c = q; if (u < q[3]) break; u -= q[3]; } const m = c[1] * Math.pow(c[2] / c[1], H(i, j, k, 3, seed)), lum = m < 0.43 ? 0.23 * m ** 2.3 : m < 2 ? m ** 4 : 1.4 * m ** 3.5; const syl = ['ka', 'ren', 'to', 'mi', 'sol', 'ar', 'vu', 'el', 'dra', 'ny', 'os', 'thi', 'be', 'lun', 'qa', 'ist'], n = 2 + (H(i, j, k, 4, seed) * 2 | 0); let name = ''; for (let q = 0; q < n; q++) name += syl[H(i, j, k, 5 + q, seed) * 16 | 0];
  return { id: `${i},${j},${k}`, i, j, k, x: (i + H(i, j, k, 9, seed)) * CELL, y: (j + H(i, j, k, 10, seed)) * CELL, cls: c[0] + (9 - Math.floor((m - c[1]) / (c[2] - c[1]) * 9.99)), m, lum, col: c[4], name: name[0].toUpperCase() + name.slice(1) + ' ' + (1 + (H(i, j, k, 12, seed) * 99 | 0)) };
}
// its worlds. Each stands at least nine mutual Hill radii from the last, counted from the far end of one orbit to the near end of the
// next: closer than about eight and a system shakes itself apart in the time we want it to last
const ME = 3.003e-6; export const hill = (a, m1, b, m2, M) => (a + b) / 2 * Math.cbrt((m1 + m2) * ME / (3 * M));
export function worlds(s, seed = 7) {
  const h = q => H(s.i, s.j, s.k, 40 + q, seed), L = [], snow = 2.7 * Math.sqrt(s.lum), n = Math.floor(h(0) * 9.5 * clamp(1.2 - s.m / 30, 0.2, 1)); let a = 0.04 + 0.35 * h(1) * Math.sqrt(s.m);
  for (let p = 0; p < n; p++) { const u = h(p * 7 + 2), out = a > snow, m = out ? (u < 0.45 ? 80 * Math.pow(12, h(p * 7 + 3)) : 6 * Math.pow(6, h(p * 7 + 3))) : 0.05 * Math.pow(90, h(p * 7 + 3)), e = 0.06 * h(p * 7 + 4) ** 2; const last = L.at(-1); if (last) { for (let g = 0; g < 60; g++) { if (a * (1 - e) - last.a * (1 + last.e) >= 9 * hill(last.a, last.m, a, m, s.m)) break; a *= 1.06; } } if (a > 60 * Math.sqrt(s.m)) break; const T = 278 * Math.pow(s.lum, 0.25) / Math.sqrt(a) * 0.92;
    L.push({ a, e, m, w: h(p * 7 + 5) * TAU, M0: h(p * 7 + 6) * TAU, T, year: Math.sqrt(a ** 3 / s.m), kind: m > 50 ? 'gas giant' : m > 6 ? 'ice giant' : T > 420 ? 'scorched' : T > 245 && T < 320 && m > 0.4 ? 'mild' : T < 200 ? 'frozen' : 'barren', name: s.name + ' ' + 'bcdefghijk'[p] }); a *= 1.35 + 0.9 * h(p * 7 + 8); } return L;
}
// every sun closer than r to a place, nearest first
export function around(x, y, r, seed = 7) { const L = [], i0 = Math.floor((x - r) / CELL), i1 = Math.floor((x + r) / CELL), j0 = Math.floor((y - r) / CELL), j1 = Math.floor((y + r) / CELL); for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const s of cell(i, j, seed)) { s.d = Math.hypot(s.x - x, s.y - y); if (s.d < r) L.push(s); } return L.sort((a, b) => a.d - b.d); }
export function find(id, seed = 7) { const [i, j, k] = id.split(',').map(Number); return star(i, j, k, seed); }
// how many there are, by summing the density over the disc (it is about 1300 light years thick)
export function census() { let n = 0; const d = 400; for (let x = -RIM; x < RIM; x += d) for (let y = -RIM; y < RIM; y += d) n += density(x, y) * d * d * 1300; return n; }
