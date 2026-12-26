// gantry: welding barges. A truss rail with three long arms that comes out of the dock when something is being built, lies down along
// each side of the ship and welds with the robots. An arm is two booms and three joints: every joint has a top speed, the carriage
// runs along the rail, and the torch only counts as a pair of hands while its tip is really at the seam.
import { clamp, angDiff, TAU } from './util.js';
const P = [0, 0], ARMS = 3, GAP = 7;
// design place of a ship -> world
const out = (s, x, y, o = P) => { const c = Math.cos(s.a), n = Math.sin(s.a), u = x - s.com[0], v = y - s.com[1]; o[0] = s.x + c * u - n * v; o[1] = s.y + n * u + c * v; return o; };
function size(s) { if (s.gz && s.gzV === s.ver) return s.gz; s.gzV = s.ver; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; const eat = p => { for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); } }; for (const b of s.blocks) eat(b.p); for (const d of s.design || []) eat(d[1]); return s.gz = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, l: x1 - x0, h: (y1 - y0) / 2 }; }
const make = (st, side) => ({ side, x: st.x, y: st.y, a: st.a, vx: 0, vy: 0, w: 0, rail: 30, boom: 12, home: true, ship: 0, arms: Array.from({ length: ARMS }, (_, i) => ({ s: (i + 0.5) / ARMS, q: [side * -1.2, side * 2.2], z: null, e: i * 0.37 % 1, arc: false, tip: [0, 0] })) });
// the two joint angles that put the tip at (x, y) from the shoulder; the elbow bends away from the ship's middle
function reach(b, x, y, bend) { const d = clamp(Math.hypot(x, y), 0.5, b * 2 * 0.995), k = Math.acos(clamp(d / (2 * b), -1, 1)); return [Math.atan2(y, x) + bend * k, -2 * bend * k]; }
export function barges(W, st, sites, dt) {
  const L = st.gan || (st.gan = [make(st, 1), make(st, -1)]); let s = null; if (st.arms_ !== false) for (const z of sites) { const q = W.byId.get(z.ship); if (q && q.m && !q.dead && q !== st && q.blocks.length > 3) { s = q; break; } } if (!s && st.call && st.arms_ !== false) { const q = W.byId.get(st.call); if (q && q.m && !q.dead) s = q; }
  if (!s) { let any = false; for (const g of L) if (!g.home) any = true; if (!any) return; }
  for (const g of L) {
    let tx, ty, ta, vx, vy; if (s) { const z = size(s); g.ship = s.id; g.home = false; if (Math.hypot(g.x - st.x, g.y - st.y) < 4) { g.rail = clamp(z.l * 0.8, 16, 70); g.boom = clamp((z.h * 1.25 + GAP) / 1.9, 7, 24); } out(s, z.x, z.y + g.side * (z.h + GAP)); tx = P[0]; ty = P[1]; ta = s.a; vx = s.vx; vy = s.vy; } else { tx = st.x; ty = st.y; ta = st.a; vx = st.vx || 0; vy = st.vy || 0; }
    // the barge flies: a push it can also brake with, never faster than it can stop
    const dx = tx - g.x, dy = ty - g.y, d = Math.hypot(dx, dy) || 1, A = 2.2, v = Math.min(d * 0.7, Math.sqrt(2 * A * 0.6 * d), 26), ex = dx / d * v + vx - g.vx, ey = dy / d * v + vy - g.vy, e = Math.hypot(ex, ey) || 1, k = Math.min(1, A * dt / e); g.vx += ex * k; g.vy += ey * k; g.x += g.vx * dt; g.y += g.vy * dt; g.burn = k < 1 ? 1 : e / (A * dt + 1e-9) * 0.5;
    const t = angDiff(ta, g.a), wv = clamp(t * 0.8, -0.25, 0.25); g.w += clamp(wv - g.w, -0.2 * dt, 0.2 * dt); g.a += g.w * dt; if (!s && d < 6) { g.home = true; continue; }
    const there = s && d < 5 && Math.abs(t) < 0.06, c = Math.cos(g.a), n = Math.sin(g.a);
    g.arms.forEach((m, i) => {
      m.arc = false; if (m.z && (!m.z.work || !sites.includes(m.z) || m.z.ship !== s?.id)) m.z = null;
      const lo = (i + 0.12) / ARMS, hi = (i + 0.88) / ARMS;
      if (!m.z && there && (m.t = (m.t || 0) - dt) <= 0) { m.t = 0.6; let bv = 1e9; for (const z of sites) { if (!z.work || z.ship !== s.id) continue; out(s, z.x, z.y); const X = P[0] - g.x, Y = P[1] - g.y, u = c * X + n * Y, w = -n * X + c * Y, far = Math.abs(clamp(u / g.rail + 0.5, lo, hi) - 0.5 - u / g.rail) * g.rail; if (Math.hypot(far, w) > g.boom * 1.9) continue; const v = far + (z.hands || 0) * 6 + Math.abs(w) * 0.3; if (v < bv) { bv = v; m.z = z; } } }
      let want = [g.side * -0.5, g.side * -2.1], run = (i + 0.5) / ARMS; const sx = (m.s - 0.5) * g.rail;
      if (m.z && there) { const p = m.z.d[1], q = p.length / 2, h = m.e * q, j = Math.floor(h) % q, f = (j + 1) % q, r = h % 1; out(s, p[j * 2] * (1 - r) + p[f * 2] * r, p[j * 2 + 1] * (1 - r) + p[f * 2 + 1] * r); const X = P[0] - g.x, Y = P[1] - g.y, u = c * X + n * Y, w = -n * X + c * Y; run = clamp(u / g.rail + 0.5, lo, hi); want = reach(g.boom, u - sx, w, i & 1 ? 1 : -1);
        const a1 = m.q[0], a2 = a1 + m.q[1], hx = sx + Math.cos(a1) * g.boom + Math.cos(a2) * g.boom, hy = Math.sin(a1) * g.boom + Math.sin(a2) * g.boom; if (Math.hypot(hx - u, hy - w) < 0.7) { m.arc = true; m.z.hands++; m.e = (m.e + dt * 0.3 / Math.max(6, m.z.per || 10)) % 1; } }
      const mv = clamp(run - m.s, -1.6 * dt / g.rail, 1.6 * dt / g.rail); m.s += mv; m.q[0] += clamp(angDiff(want[0], m.q[0]), -0.55 * dt, 0.55 * dt); m.q[1] += clamp(want[1] - m.q[1], -0.8 * dt, 0.8 * dt); if (Math.abs(m.q[0]) > TAU) m.q[0] -= Math.sign(m.q[0]) * TAU;
    });
  }
}
// where every piece of a barge is, for whoever draws it: calls back with [kind, x, y, height, turn, length]
export function pose(g, f) {
  const c = Math.cos(g.a), n = Math.sin(g.a), at = (u, w) => [g.x + c * u - n * w, g.y + n * u + c * w]; const k = Math.max(3, Math.round(g.rail / 5)), l = g.rail / k; for (let i = 0; i < k; i++) f('rail', ...at((i + 0.5) * l - g.rail / 2, 0), 2.2, g.a, l); for (const e of [-1, 1]) f('pod', ...at(e * (g.rail / 2 + 1.6), 0), 2.2, g.a + (e < 0 ? Math.PI : 0), 3.2);
  for (const m of g.arms) { const u = (m.s - 0.5) * g.rail, a1 = m.q[0], a2 = a1 + m.q[1], b = g.boom, ex = u + Math.cos(a1) * b, ey = Math.sin(a1) * b, hx = ex + Math.cos(a2) * b, hy = ey + Math.sin(a2) * b; f('hub', ...at(u, 0), 3.7, g.a, 2.4); f('boom', ...at((u + ex) / 2, ey / 2), 4.5, g.a + a1, b); f('hub', ...at(ex, ey), 5, g.a + a1, 1.5); f('boom', ...at((ex + hx) / 2, (ey + hy) / 2), 5.4, g.a + a2, b, 0.75); const h = at(hx, hy); f('torch', ...h, 4.4, g.a + a2, 1.1); m.tip[0] = h[0]; m.tip[1] = h[1]; }
}
