// Newtonian n-body for the star system. Same scheme as nbody/src/lib.rs: Wisdom-Holman in
// democratic heliocentric coordinates with the Hernandez-Dehnen splitting. Second order,
// symplectic and time reversible, so the energy error stays bounded instead of growing.
// Planar, double precision, metres and seconds, mu = G*m in m^3/s^2 as in orbit.js.
// State: 4 numbers per body, heliocentric position x y then barycentric velocity vx vy.

// C(z) = (1-cos sqrt z)/z and S(z) = (sqrt z - sin sqrt z)/z^1.5, by series where they cancel
function stumpff(z) {
  if (Math.abs(z) < 1) { // nine terms by Horner, the factorials written out; error below 1e-13
    return [0.5 - z * (4.1666666666666664e-2 - z * (1.3888888888888889e-3 - z * (2.4801587301587302e-5 - z * (2.7557319223985893e-7
      - z * (2.0876756987868099e-9 - z * (1.1470745597729725e-11 - z * (4.7794773323873853e-14 - z * 1.5619206968586225e-16))))))),
      1 / 6 - z * (8.3333333333333333e-3 - z * (1.9841269841269841e-4 - z * (2.7557319223985893e-6 - z * (2.5052108385441719e-8
        - z * (1.6059043836821613e-10 - z * (7.6471637318198165e-13 - z * (2.8114572543455208e-15 - z * 8.2206352466243297e-18)))))))];
  }
  if (z > 0) { const r = Math.sqrt(z); return [(1 - Math.cos(r)) / z, (r - Math.sin(r)) / (z * r)]; }
  const r = Math.sqrt(-z); return [(Math.cosh(r) - 1) / -z, (Math.sinh(r) - r) / (-z * r)];
}
// advance a two-body state by dt on its conic (ellipse or hyperbola); q and w change in place
export function keplerStep(q, w, mu, dt) {
  if (!dt) return;
  const r0 = Math.hypot(q[0], q[1]), sm = Math.sqrt(mu);
  const al = 2 / r0 - (w[0] * w[0] + w[1] * w[1]) / mu, sig = (q[0] * w[0] + q[1] * w[1]) / sm, tg = sm * dt;
  let x = al > 1e-30 ? tg * al : Math.sign(dt) * Math.min(Math.abs(tg) / r0, 1e12), z = 0, c = 0, s = 0;
  for (let i = 0; i < 80; i++) {
    z = al * x * x; [c, s] = stumpff(z);
    const f = sig * x * x * c + (1 - r0 * al) * x * x * x * s + r0 * x - tg;
    const fp = x * x * c + sig * x * (1 - z * s) + r0 * (1 - z * c);
    if (!fp) break;
    const d = f / fp; x -= d;
    if (Math.abs(d) <= 1e-14 * Math.max(Math.abs(x), 1)) break;
  }
  z = al * x * x; [c, s] = stumpff(z);
  const f = 1 - x * x * c / r0, g = dt - x * x * x * s / sm;
  const nx = f * q[0] + g * w[0], ny = f * q[1] + g * w[1], r = Math.hypot(nx, ny);
  const fd = sm / (r * r0) * x * (z * s - 1), gd = 1 - x * x * c / r;
  const vx = fd * q[0] + gd * w[0], vy = fd * q[1] + gd * w[1];
  q[0] = nx; q[1] = ny; w[0] = vx; w[1] = vy;
}

export class NBody {
  constructor(mu0, mu, s, t = 0) { this.mu0 = mu0; this.mu = mu; this.s = s; this.t = t; this.n = mu.length; this.q = [0, 0]; this.w = [0, 0]; }
  // build from Kepler elements the way orbit.js does (a in metres, mean anomaly M0 at t = 0),
  // then turn the star-relative velocities into barycentric ones
  static fromKepler(mu0, list) {
    const s = new Float64Array(list.length * 4);
    list.forEach((b, i) => {
      let E = b.M0;
      for (let k = 0; k < 60; k++) { const d = (E - b.e * Math.sin(E) - b.M0) / (1 - b.e * Math.cos(E)); E -= d; if (Math.abs(d) < 1e-15) break; }
      const nu = 2 * Math.atan2(Math.sqrt(1 + b.e) * Math.sin(E / 2), Math.sqrt(1 - b.e) * Math.cos(E / 2));
      const p = b.a * (1 - b.e * b.e), r = p / (1 + b.e * Math.cos(nu)), th = b.w + nu;
      const ct = Math.cos(th), st = Math.sin(th), k = Math.sqrt(mu0 / p);
      const vr = k * b.e * Math.sin(nu), vt = k * (1 + b.e * Math.cos(nu));
      s[4 * i] = r * ct; s[4 * i + 1] = r * st; s[4 * i + 2] = vr * ct - vt * st; s[4 * i + 3] = vr * st + vt * ct;
    });
    const o = new NBody(mu0, list.map(b => b.mu), s);
    let mt = mu0, px = 0, py = 0;
    for (let i = 0; i < o.n; i++) { mt += o.mu[i]; px += o.mu[i] * s[4 * i + 2]; py += o.mu[i] * s[4 * i + 3]; }
    for (let i = 0; i < o.n; i++) { s[4 * i + 2] -= px / mt; s[4 * i + 3] -= py / mt; }
    return o;
  }
  // mutual gravity of the orbiting bodies
  kick(dt) {
    const { s, mu, n } = this;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dx = s[4 * j] - s[4 * i], dy = s[4 * j + 1] - s[4 * i + 1], r2 = dx * dx + dy * dy;
        const k = dt / (r2 * Math.sqrt(r2));
        s[4 * i + 2] += mu[j] * dx * k; s[4 * i + 3] += mu[j] * dy * k;
        s[4 * j + 2] -= mu[i] * dx * k; s[4 * j + 3] -= mu[i] * dy * k;
      }
    }
  }
  // positions drift with the summed momentum of the other bodies over the star's mass
  jump(dt) {
    const { s, mu, n } = this;
    let px = 0, py = 0;
    for (let i = 0; i < n; i++) { px += mu[i] * s[4 * i + 2]; py += mu[i] * s[4 * i + 3]; }
    for (let i = 0; i < n; i++) {
      s[4 * i] += dt * (px - mu[i] * s[4 * i + 2]) / this.mu0;
      s[4 * i + 1] += dt * (py - mu[i] * s[4 * i + 3]) / this.mu0;
    }
  }
  // each body on its own exact two-body orbit with mu0 + mu_i
  drift(dt) {
    const { s, mu, n, q, w } = this;
    for (let i = 0; i < n; i++) {
      const f = 1 + mu[i] / this.mu0;
      q[0] = s[4 * i]; q[1] = s[4 * i + 1]; w[0] = s[4 * i + 2] * f; w[1] = s[4 * i + 3] * f;
      keplerStep(q, w, this.mu0 + mu[i], dt);
      s[4 * i] = q[0]; s[4 * i + 1] = q[1]; s[4 * i + 2] = w[0] / f; s[4 * i + 3] = w[1] / f;
    }
  }
  step(dt) { this.kick(0.5 * dt); this.jump(0.5 * dt); this.drift(dt); this.jump(0.5 * dt); this.kick(0.5 * dt); this.t += dt; }
  // delta-v on one body in the inertial frame; the whole system's centre of mass shifts with it
  push(i, dvx, dvy) {
    let mt = this.mu0;
    for (let k = 0; k < this.n; k++) mt += this.mu[k];
    const sx = this.mu[i] * dvx / mt, sy = this.mu[i] * dvy / mt;
    this.s[4 * i + 2] += dvx; this.s[4 * i + 3] += dvy;
    for (let k = 0; k < this.n; k++) { this.s[4 * k + 2] -= sx; this.s[4 * k + 3] -= sy; }
  }
  // star-relative velocity: the body's barycentric velocity less the star's own
  helioV(i) {
    let px = 0, py = 0;
    for (let k = 0; k < this.n; k++) { px += this.mu[k] * this.s[4 * k + 2]; py += this.mu[k] * this.s[4 * k + 3]; }
    return [this.s[4 * i + 2] + px / this.mu0, this.s[4 * i + 3] + py / this.mu0];
  }
  // osculating semi-major axis and eccentricity around the star
  el(i) {
    const x = this.s[4 * i], y = this.s[4 * i + 1], [vx, vy] = this.helioV(i), mu = this.mu0 + this.mu[i];
    const r = Math.hypot(x, y), a = 1 / (2 / r - (vx * vx + vy * vy) / mu), h = x * vy - y * vx;
    const k = 1 - h * h / (mu * a);
    return { a, e: k > 0 ? Math.sqrt(k) : 0 };
  }
  // G times the total energy; its relative drift is the health check
  energy() {
    const { s, mu, n, mu0 } = this;
    let e = 0;
    for (let i = 0; i < n; i++) {
      const x = s[4 * i], y = s[4 * i + 1], vx = s[4 * i + 2], vy = s[4 * i + 3];
      e += mu[i] * (mu0 + mu[i]) * (vx * vx + vy * vy) / (2 * mu0) - mu0 * mu[i] / Math.hypot(x, y);
      for (let j = i + 1; j < n; j++) {
        const mm = mu[i] * mu[j];
        e += mm * (vx * s[4 * j + 2] + vy * s[4 * j + 3]) / mu0 - mm / Math.hypot(s[4 * j] - x, s[4 * j + 1] - y);
      }
    }
    return e;
  }
  dump() { return { mu0: this.mu0, mu: Array.from(this.mu), t: this.t, s: Array.from(this.s) }; }
  static load(d) { return new NBody(d.mu0, d.mu.slice(), Float64Array.from(d.s), d.t); }
  // Run a copy ahead and report the worst close approach, measured in that pair's own mutual Hill
  // radius. Pass a delta-v to ask what the push would do. Coarse step, so it stays cheap: 2000
  // years is about 73k steps, half a second for seven planets.
  warn(id, years = 2000, dvx = 0, dvy = 0, dtDays = 10) {
    const c = NBody.load(this.dump());
    if (dvx || dvy) c.push(id, dvx, dvy);
    const a = [], pairs = [];
    for (let k = 0; k < c.n; k++) a.push(Math.abs(c.el(k).a));
    for (let k = 0; k < c.n; k++) for (let j = k + 1; j < c.n; j++)
      pairs.push([k, j, 0.5 * (a[k] + a[j]) * Math.cbrt((c.mu[k] + c.mu[j]) / (3 * c.mu0))]);
    const dt = dtDays * 86400, steps = Math.ceil(years * 365.25 * 86400 / dt);
    let worst = Infinity, dist = 0, pair = null, year = 0;
    for (let n = 0; n < steps; n++) {
      c.step(dt);
      for (const [k, j, h] of pairs) {
        const r = Math.hypot(c.s[4 * k] - c.s[4 * j], c.s[4 * k + 1] - c.s[4 * j + 1]) / h;
        if (r < worst) { worst = r; dist = r * h; pair = [k, j]; year = n * dt / (365.25 * 86400); }
      }
    }
    const escaped = [...Array(c.n).keys()].filter(k => !(c.el(k).a > 0) || c.el(k).e >= 1);
    return { safe: worst > 3 && !escaped.length, hills: worst, dist, pair, year, escaped };
  }
}
