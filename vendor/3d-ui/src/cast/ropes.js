// 3d-ui/cast ropes: wires that hang. A wire is a chain of points with weight; every step keeps the lengths, a little stiffness, and lets it lie on
// whatever is below it (ground gives the height of the panel at a place). Gravity pulls down the page and in towards the panel.
export class Rope {
  constructor(a, b, o = {}) { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); this.n = o.n || Math.max(10, Math.min(30, Math.round(L / 13) + 6)); this.len = (o.len || L * (1 + (o.slack ?? 0.22)) + 26) / (this.n - 1); this.r = o.r || 4; this.g = o.g ?? 1500; this.stiff = o.stiff ?? 0.35; this.P = []; this.Q = []; this.a = a; this.b = b; for (let i = 0; i < this.n; i++) { const t = i / (this.n - 1), s = Math.sin(Math.PI * t), p = [a[0] + (b[0] - a[0]) * t + s * (o.side || 0), a[1] + (b[1] - a[1]) * t + s * L * 0.12, a[2] + (b[2] - a[2]) * t + s * 26]; this.P.push(p); this.Q.push([...p]); } this.still = 0; }
  step(dt, ground) {
    const { P, Q, n, r } = this, k = 0.955; let far = 0; for (let i = 0; i < n; i++) { const p = P[i], q = Q[i]; for (let c = 0; c < 3; c++) { const v = (p[c] - q[c]) * k; q[c] = p[c]; p[c] += v; } p[1] += this.g * dt * dt; p[2] -= this.g * 0.8 * dt * dt; }
    for (let it = 0; it < 14; it++) { this.pin(); for (let i = 0; i < n - 1; i++) this.hold(P[i], P[i + 1], this.len, 1, false); for (let i = 0; i < n - 2; i++) this.hold(P[i], P[i + 2], this.len * 1.92, this.stiff, true); }
    this.pin(); for (let i = 2; i < n - 2; i++) { const p = P[i], h = ground(p[0], p[1]) + r + 0.5; if (p[2] < h) { p[2] += Math.min(h - p[2], 9); const q = Q[i]; q[0] += (p[0] - q[0]) * 0.5; q[1] += (p[1] - q[1]) * 0.5; q[2] = p[2]; } }
    for (let i = 0; i < n; i++) far = Math.max(far, Math.abs(P[i][0] - Q[i][0]) + Math.abs(P[i][1] - Q[i][1]) + Math.abs(P[i][2] - Q[i][2]) * 0.5); this.still = far < 0.05 ? this.still + 1 : 0; return this.still < 12;
  }
  // both ends stand straight out of their plugs
  pin() { const { P, n, a, b } = this; for (const [p, q, e] of [[0, 1, a], [n - 1, n - 2, b]]) { P[p][0] = e[0]; P[p][1] = e[1]; P[p][2] = e[2]; P[q][0] += (e[0] - P[q][0]) * 0.55; P[q][1] += (e[1] + 5 - P[q][1]) * 0.55; P[q][2] = Math.max(P[q][2], e[2] + 2); } }
  hold(p, q, L, k, only) { const x = q[0] - p[0], y = q[1] - p[1], z = q[2] - p[2], d = Math.hypot(x, y, z) || 1; if (only && d > L) return; const f = (d - L) / d * 0.5 * k; p[0] += x * f; p[1] += y * f; p[2] += z * f; q[0] -= x * f; q[1] -= y * f; q[2] -= z * f; }
  settle(ground, n = 260) { for (let i = 0; i < n; i++) this.step(1 / 90, ground); for (let i = 0; i < this.n; i++) this.Q[i] = [...this.P[i]]; this.still = 99; }
  // a push from the side, as from a hand passing over
  push(x, y, vx, vy, R = 22) { let hit = false; for (let i = 2; i < this.n - 2; i++) { const p = this.P[i], d = Math.hypot(p[0] - x, p[1] - y); if (d < R) { const f = (1 - d / R) * 0.5; this.Q[i][0] -= Math.max(-7, Math.min(7, vx * f)); this.Q[i][1] -= Math.max(-7, Math.min(7, vy * f)); hit = true; } } if (hit) this.still = 0; return hit; }
}
