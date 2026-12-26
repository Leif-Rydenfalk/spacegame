// sim/sys: the solar system as a logistics network. Outposts on other bodies mine what that body is rich in; freighters fly real
// transfers (Lambert: the conic that joins two moving bodies in the time you ask for). Faster costs more hydrogen, by the rocket equation.
import { bodies, stateFromEl, AU, MU_STAR, GIANT, HOME } from '../space/orbit.js';
import { RI, RES } from './data.js';
export const DAY = 86400, VE = 196000, DRY = 30000, PAY = 100000, PROP = 150000;
export const BELT = { name: 'Anchorage', el: { a: 2.62 * AU, e: 0.05, w: 0.9, dir: 1, n: Math.sqrt(MU_STAR / Math.pow(2.62 * AU, 3)), M0: 2.2, t0: 0, mu: MU_STAR } };
// what each body gives, kg a day once an outpost stands there
export const SITES = [[1, 'rareore', 700], [2, 'sulfide', 1500], [GIANT, 'hydrogen', 1100], [HOME, 'carbon', 1500], [4, 'ilmenite', 1600], [5, 'hydrogen', 2200], [6, 'ice', 4000]].map(([body, res, rate]) => ({ body, res: RI[res], rate, at: bodies[body].parent > 0 ? bodies[body].parent : body }));
export const KIT = [[RI.frame, 30000], [RI.motor, 4000], [RI.fluidics, 5000], [RI.chip, 500]], HULL = [[RI.frame, 18000], [RI.tialloy, 6000], [RI.coil, 3000], [RI.motor, 2000], [RI.chip, 300]];
// the story file still holds empty places for names: until Leif fills them a world is called by what it is
export const nameOf = i => { if (i < 0) return 'Anchorage'; const b = bodies[i], n = b.name.replace('[placeholder] ', ''); if (n === b.name) return n; return b.kind === 'star' ? 'The star' : b.kind === 'home' ? 'Home' : b.kind === 'moon' ? 'Moon' : i === GIANT ? 'World III' : 'World ' + n; };
const siteEl = b => b < 0 ? BELT.el : bodies[b].el;
export const at = (b, t, o = [0, 0, 0, 0]) => stateFromEl(siteEl(b), t, o);
// Lambert, universal variables, prograde, less than one revolution. r1, r2 in metres, T in seconds. returns [v1x, v1y, v2x, v2y] or null
export function lambert(r1, r2, T, mu = MU_STAR) {
  const a = Math.hypot(r1[0], r1[1]), b = Math.hypot(r2[0], r2[1]), cr = r1[0] * r2[1] - r1[1] * r2[0], cs = (r1[0] * r2[0] + r1[1] * r2[1]) / (a * b); let th = Math.acos(Math.max(-1, Math.min(1, cs))); if (cr < 0) th = 2 * Math.PI - th;
  const A = Math.sin(th) * Math.sqrt(a * b / (1 - Math.cos(th))); if (Math.abs(A) < 1) return null;
  const C = z => z > 1e-6 ? (1 - Math.cos(Math.sqrt(z))) / z : z < -1e-6 ? (Math.cosh(Math.sqrt(-z)) - 1) / -z : 0.5 - z / 24, S = z => { if (z > 1e-6) { const q = Math.sqrt(z); return (q - Math.sin(q)) / (q * q * q); } if (z < -1e-6) { const q = Math.sqrt(-z); return (Math.sinh(q) - q) / (q * q * q); } return 1 / 6 - z / 120; };
  const Y = z => a + b + A * (z * S(z) - 1) / Math.sqrt(C(z)), F = z => { const y = Y(z); if (y < 0) return -1; const x = Math.sqrt(y / C(z)); return (x * x * x * S(z) + A * Math.sqrt(y)) / Math.sqrt(mu) - T; };
  let lo = -400, hi = 4 * Math.PI * Math.PI - 1e-3; for (let i = 0; i < 90; i++) { const m = (lo + hi) / 2; if (F(m) < 0) lo = m; else hi = m; } const z = (lo + hi) / 2, y = Y(z); if (!(y > 0) || Math.abs(F(z)) > T * 1e-3) return null;
  const f = 1 - y / a, g = A * Math.sqrt(y / mu), gd = 1 - y / b; return [(r2[0] - f * r1[0]) / g, (r2[1] - f * r1[1]) / g, (gd * r2[0] - r1[0]) / g, (gd * r2[1] - r1[1]) / g];
}
export function leg(from, to, t, days) { const p = at(from, t), q = at(to, t + days * DAY), v = lambert(p, q, days * DAY); if (!v) return null; return { from, to, t0: t, t1: t + days * DAY, p, v, dv: Math.hypot(v[0] - p[2], v[1] - p[3]) + Math.hypot(v[2] - q[2], v[3] - q[3]) }; }
export const propFor = (dv, m) => m * (Math.exp(dv / VE) - 1);
// what a round trip costs from here, now: propellant for the way back is cargo on the way out
export function quote(body, t, days, out = 0) { const s = SITES.find(q => q.body === body); if (!s) return null; const a = leg(-1, s.at, t, days), b = leg(s.at, -1, t + days * DAY, days); if (!a || !b) return null; const back = propFor(b.dv, DRY + PAY), go = propFor(a.dv, DRY + out + back); return { a, b, prop: go + back, ok: go + back <= PROP, days }; }

export class Sys {
  constructor() { this.t = 0; this.posts = []; this.ships = [{ id: 1, k: 'home' }, { id: 2, k: 'home' }]; this.nid = 3; this.in = []; }
  step(dt) {
    this.t += dt;
    for (const p of this.posts) p.kg = Math.min(400000, p.kg + SITES.find(s => s.body === p.body).rate * dt / DAY);
    for (const f of this.ships) { if (f.k === 'home' || this.t < f.leg.t1) continue;
      if (f.k === 'out') { let p = this.posts.find(q => q.body === f.body); if (f.kit && !p) { p = { body: f.body, kg: 0 }; this.posts.push(p); this.note = 'outpost founded on ' + nameOf(f.body); } const kg = p ? Math.min(PAY, p.kg) : 0; if (p) p.kg -= kg; f.load = kg; f.k = 'back'; f.kit = false; f.leg = leg(f.leg.to, -1, this.t, f.days) || { ...f.leg, from: f.leg.to, to: -1, t0: this.t, t1: this.t + f.days * DAY }; }
      else { const s = SITES.find(q => q.body === f.body); if (f.load) this.in.push([[s.res, f.load]]); f.k = 'home'; f.load = 0; f.leg = null; this.done = true; } }
  }
  arrivals() { const a = this.in; this.in = []; return a; }
  // returns a line to show. st = the station that pays
  send(a, st) {
    if (!st) return 'no station'; const pay = c => { if (c.some(([i, q]) => st.stock[i] < q)) return false; for (const [i, q] of c) st.stock[i] -= q; return true; }, lack = c => 'needs ' + c.filter(([i, q]) => st.stock[i] < q).map(([i, q]) => (q / 1000) + ' t ' + RES[i].label).join(', ');
    if (a.k === 'hull') { if (this.ships.length > 11) return 'twelve freighters is all the dock can handle'; if (!pay(HULL)) return lack(HULL); this.ships.push({ id: this.nid++, k: 'home' }); return 'freighter ' + (this.nid - 1) + ' finished'; }
    const f = this.ships.find(q => q.k === 'home'); if (!f) return 'every freighter is under way'; const days = Math.max(40, Math.min(700, +a.days || 160)), post = this.posts.find(p => p.body === a.body), found = !post, kit = KIT.reduce((s, q) => s + q[1], 0), q = quote(a.body, this.t, days, found ? kit : 0);
    if (!q) return 'no transfer for that time'; if (!q.ok) return 'too fast: ' + Math.round(q.prop / 1000) + ' t of hydrogen, the tanks hold ' + PROP / 1000; if (st.stock[RI.hydrogen] < q.prop) return 'needs ' + Math.round(q.prop / 1000) + ' t hydrogen, there is ' + Math.round(st.stock[RI.hydrogen] / 1000); if (found && !pay(KIT)) return lack(KIT);
    st.stock[RI.hydrogen] -= q.prop; Object.assign(f, { k: 'out', body: a.body, kit: found, days, leg: q.a, load: 0 }); return `freighter ${f.id} away: ${nameOf(a.body)}, ${days} days each way, ${((q.a.dv + q.b.dv) / 1000).toFixed(1)} km/s`;
  }
  dump() { return { t: this.t, posts: this.posts, ships: this.ships, nid: this.nid, in: this.in }; }
  load(o) { if (o) Object.assign(this, JSON.parse(JSON.stringify(o))); }
}
