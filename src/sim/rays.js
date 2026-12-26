// sim/rays: what goes through walls. Reactors and drives shine, the star blows, and at a real fraction of light the thin gas between the
// worlds arrives as a beam of protons from straight ahead. Mass in the way is the only thing that helps, or a magnet for what is charged.
// Rates in mSv an hour where a body stands; a dose in Sv. One sievert makes you ill, four kill half of those who take them
import { DEF } from './data.js';
import { C, gamma, heavens } from './flight.js';
const HALF = 170, AU = 1.496e11, MP = 1.503e-10;             // kg/m2 of steel that halves hard gamma; a proton's rest energy in J
// kg of ship over each square metre between two points. Every part is taken as a disc of its own size and weight
export function mass2(s, x0, y0, x1, y1, a, b) {
  const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L; let m = 0;
  for (const q of s.blocks) { if (q === a || q === b) continue; const X = q.x - x0, Y = q.y - y0, t = X * ux + Y * uy, r = q.ri || 1; if (t < -r || t > L + r) continue; const o = Math.abs(X * uy - Y * ux); if (o >= r) continue; const in_ = Math.min(L, t + r) - Math.max(0, t - r); if (in_ <= 0) continue; m += (q.now || q.kg) / (Math.PI * r * r * 3) * Math.min(in_, 2 * Math.sqrt(r * r - o * o)); }
  return m;
}
// what a proton of this speed gets through, kg/m2
const reach = v => { const g = 1 / Math.sqrt(1 - (v / C) ** 2), MeV = (g - 1) * 938; return 77 * Math.pow(Math.max(1e-3, MeV) / 100, 1.7); };
// the star has storms: some hours in most months, out of the same numbers for everybody
export function storm(t) { const d = Math.floor(t / 86400), h = Math.sin(d * 127.1 + 3.7) * 43758.5453, u = h - Math.floor(h); return u > 0.965 ? Math.sin(Math.PI * ((t / 86400) % 1)) * (0.3 + (u - 0.965) / 0.035) : 0; }
export function rays(W, s) {
  const H = heavens(W), sun = H.L[0], R = s.rooms; if (!R || !R.length) return; const c = Math.cos(s.a), n = Math.sin(s.a), loc = (x, y) => [c * x + n * y, -n * x + c * y];
  let mag = 0; for (const b of s.blocks) if (DEF[b.t].field && b.hp > b.mx * 0.3 && (b.feed === undefined || b.feed > 0.5)) mag += DEF[b.t].field * b.k; 
  const hot = [], bend = p => Math.max(1e-9, Math.exp(-14 * mag / Math.max(0.3, p))); for (const b of s.blocks) { const d = DEF[b.t]; let q = 0; if (d.gen > 20 && !d.burn && !d.recv) q = d.gen * b.k * (d.rods ? 0.003 : 0.00125) * (1 + 40000 * Math.max(0, 0.4 - b.hp / b.mx)); else if (d.F && d.isp > 5000 && b.lv > 0.02) q = 0.5 * d.F * b.k * b.lv * d.isp * 9.81 * 1e-9 * 6e-4; if (q > 0) hot.push([b, q]); }
  const sx = sun.x - s.x, sy = sun.y - s.y, sd = Math.hypot(sx, sy) || 1, near = (AU / sd) ** 2, S = [0.02 * near + 900 * storm(W.sys.t) * near, ...loc(sx / sd, sy / sd)];
  const vx = s.vx - sun.vx, vy = s.vy - sun.vy, v = Math.hypot(vx, vy), g = gamma(vx, vy), rng = reach(v), den = 5e6 * Math.max(0.02, near), flux = den * v * g * (g - 1) * MP, head = v > 1e6 ? flux / Math.max(0.4, rng) * 3.6e6 : 0, field = bend(v / C * g), [wx, wy] = v ? loc(vx / v, vy / v) : [1, 0];      // Gy/s to mGy/h
  let worst = 0, shut = 0; for (const b of R) {
    let q = 0.03; for (const [o, p] of hot) { const r = Math.max(1.5, Math.hypot(o.x - b.x, o.y - b.y)); q += p / (r * r) * Math.pow(0.5, (o === b ? 0 : mass2(s, o.x, o.y, b.x, b.y, o, b)) / HALF); }
    const far = s.rad * 2.2, wall = 45; q += S[0] * bend(0.4) * Math.exp(-(mass2(s, b.x, b.y, b.x + S[1] * far, b.y + S[2] * far, b) + wall) / 60); if (head > 0) { const m = mass2(s, b.x, b.y, b.x + wx * far, b.y + wy * far, b) + wall; q += head * field * (m < rng ? 1 : 0.002 * Math.min(1, (rng / 900) ** 1.5) * Math.exp(-(m - rng) / 900)); if (b === s.core || !shut) shut = m; }
    b.sv = q; if (q > worst) worst = q;
  }
  s.sv = s.core && s.core.sv || worst; s.svMax = worst; s.head = { flux: flux * 1, need: rng, have: shut, on: head > 1 }; s.storm = S[0];
}
// h seconds of it, for everybody aboard
export function dose(s, h) { if (!s.folk) return; for (const f of s.folk) if (!f.bot && f.b && f.b.sv) f.sv = Math.min(200, (f.sv || 0) + f.b.sv * h / 3.6e6); }
export const ill = sv => sv < 0.5 ? '' : sv < 1 ? 'has taken more radiation than is allowed' : sv < 3 ? 'is ill from radiation' : 'is dying of radiation';
