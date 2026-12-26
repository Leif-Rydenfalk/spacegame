// sim/flight: how things move. One clock, one law. Every world, rock and ship stands at its true distance in metres; gravity comes from
// every body; a drive changes momentum and nothing else does. The only speed limit is that of light, and it is not a wall: the closer
// you come, the less each push gives (velocities are added the way relativity adds them).
// The frame: free fall with Anchorage on its orbit round the star. (W.ox, W.oy) is where the game's origin stands in that frame; it
// follows the pilot, so metres stay exact at any distance.
import { bodies, bodyState, G0 } from '../space/orbit.js';
import { DEF } from './data.js';
import { clamp } from './util.js';
import { at, nameOf } from './sys.js';
export const C = 299792458, WARPS = [1, 4, 15, 60, 300, 1500, 1e4, 6e4, 4e5, 3e6, 2e7];
export const gamma = (vx, vy) => 1 / Math.sqrt(Math.max(1e-16, 1 - (vx * vx + vy * vy) / (C * C)));
export const kinetic = (m, v) => { const b = v / C; return b < 1e-3 ? 0.5 * m * v * v : (1 / Math.sqrt(Math.max(1e-16, 1 - b * b)) - 1) * m * C * C; };
// a change of speed (dx, dy) felt aboard, added to the ship's velocity
export function boost(s, dx, dy) {
  const v2 = s.vx * s.vx + s.vy * s.vy, d = Math.hypot(dx, dy); if (v2 < 9e10 && d < 3e5) { s.vx += dx; s.vy += dy; return; } if (!d) return;
  const w = Math.tanh(d / C) * C / d, wx = dx * w, wy = dy * w, g = gamma(s.vx, s.vy), p = s.vx * wx + s.vy * wy, k = 1 / (1 + p / (C * C)), q = 1 + g * p / (C * C * (1 + g)); let x = k * (s.vx * q + wx / g), y = k * (s.vy * q + wy / g); const v = Math.hypot(x, y), m = C * (1 - 1e-15); if (v > m) { x *= m / v; y *= m / v; } s.vx = x; s.vy = y;
}
// ---- the heavens: every body where it is now, in the game's own metres -------------------------------------------------
const A4 = [0, 0, 0, 0], B4 = [0, 0, 0, 0];
export function heavens(W) {
  const t = W.sys.t; if (W.hv && W.hv.t === t && W.hv.ox === W.ox && W.hv.oy === W.oy) return W.hv; at(-1, t, A4); const H = W.hv && W.hv.L ? W.hv : (W.hv = { L: bodies.map(b => ({ id: b.id, R: b.R, mu: b.mu, x: 0, y: 0, vx: 0, vy: 0, gone: 0 })) }); H.t = t; H.ox = W.ox; H.oy = W.oy; H.g0 = [0, 0];
  for (const b of H.L) { bodyState(b.id, t, B4); b.x = B4[0] - A4[0] - W.ox; b.y = B4[1] - A4[1] - W.oy; b.vx = B4[2] - A4[2]; b.vy = B4[3] - A4[3]; b.gone = W.broken && W.broken[b.id] ? 1 : 0; const X = b.x + W.ox, Y = b.y + W.oy, d = Math.hypot(X, Y), k = b.mu / (d * d * d); H.g0[0] += X * k; H.g0[1] += Y * k; }
  return H;
}
// what gravity does here that it does not do to Anchorage
export function gravity(W, x, y, out) { const H = heavens(W); let gx = -H.g0[0], gy = -H.g0[1]; for (const b of H.L) { const X = b.x - x, Y = b.y - y, d = Math.max(b.R, Math.hypot(X, Y)), k = b.mu / (d * d * d); gx += X * k; gy += Y * k; } out[0] = gx; out[1] = gy; return out; }
// the body whose pull rules here, and how strongly
export function ruler(W, x, y) { const H = heavens(W); let b = H.L[0]; for (const q of H.L) { const B = bodies[q.id]; if (!q.gone && B.parent >= 0 && Math.hypot(q.x - x, q.y - y) < B.soi && B.soi < (bodies[b.id].soi || Infinity)) b = q; } return b; }
export function rebase(W, dx, dy) {
  W.ox += dx; W.oy += dy; W.hv = null; W.ev.push(['rebase', dx, dy]); for (const m of W.mail || []) if (m.a.x || m.a.y) { m.a.x -= dx; m.a.y -= dy; } for (const r of W.rocks) { r.x -= dx; r.y -= dy; r.px -= dx; r.py -= dy; }
  for (const s of W.ships) { s.x -= dx; s.y -= dy; s.px -= dx; s.py -= dy; if (s.cmd && (s.cmd.tx || s.cmd.ty)) { s.cmd.tx -= dx; s.cmd.ty -= dy; } if (s.park) { s.park[0] -= dx; s.park[1] -= dy; } if (s.order && s.order.x !== undefined) { s.order.x -= dx; s.order.y -= dy; } if (s.nav && s.nav.t && s.nav.t.x !== undefined) { s.nav.t.x -= dx; s.nav.t.y -= dy; } for (const u of s.tugs || []) { u.x -= dx; u.y -= dy; } }
  for (const q of W.shots) { q.x -= dx; q.y -= dy; } const c = W.c; for (let i = 0; i < c.n; i++) { c.x[i] -= dx; c.y[i] -= dy; } for (const k in W.tracks || {}) for (const t of W.tracks[k].values()) { t.x -= dx; t.y -= dy; }
}
// ---- what a ship can do -------------------------------------------------------------------------------------------------
export function drive(s) { let F = 0, q = 0; for (const b of s.thr || []) if (b.dx > 0.5) { F += b.F; q += b.F / (DEF[b.t].isp * G0); } let h = 0; for (const b of s.tanks ? s.tanks[0] : []) h += b.q; if (!F) { F = s.jetF || 0; q = F / (2500 * G0); } const ve = F ? F / q : 0, m = s.m || 1; return { F, ve, A: Math.min(F / m, s.crew ? 58 : 400), h, dv: ve * Math.log(m / Math.max(1, m - h)), end: q ? h / q : 0 }; }
export function burn(s, dv, ve) { const kg = s.m * (1 - Math.exp(-dv / Math.max(1, ve))); let q = 0; for (const b of s.tanks[0]) q += b.q; const f = q > 0 ? Math.min(1, kg / q) : 1; for (const b of s.tanks[0]) b.q -= b.q * f; s.m -= Math.min(q, kg); s.massT = 1; }
// how fast to go when you still have to stop: never faster than the tanks can take off again, and once coasting, coast
// (keep = the share of the tanks that is not for this leg)
export const cruise = (dv, v, keep = 0.4) => v + Math.max(0, dv * (1 - keep) - v) * 0.5;
// a target: a ship or a rock by number, a body as 'b5', a place as {x, y}
export function look(W, t) { if (t && typeof t === 'object') return { x: t.x, y: t.y, vx: t.vx || 0, vy: t.vy || 0, rad: 0, name: 'the point' }; if (typeof t === 'string') { const b = heavens(W).L[+t.slice(1)]; return b ? { ...b, rad: b.R, body: b.id, name: nameOf(b.id) } : null; } const o = W.byId.get(t); return o && o.m ? { x: o.x, y: o.y, vx: o.vx || 0, vy: o.vy || 0, rad: o.rad, name: o.name || (o.d ? 'asteroid' : 'ship'), o } : null; }
// range, closing speed, sideways drift, closest approach and when: what the flight computer reads out
export function relative(s, q) { const x = q.x - s.x, y = q.y - s.y, vx = q.vx - s.vx, vy = q.vy - s.vy, d = Math.hypot(x, y) || 1, v2 = vx * vx + vy * vy, t = v2 > 1e-6 ? Math.max(0, -(x * vx + y * vy) / v2) : 0; return { d, v: Math.sqrt(v2), close: -(x * vx + y * vy) / d, side: (x * vy - y * vx) / d, t, miss: Math.hypot(x + vx * t, y + vy * t) }; }
// ---- the flight computer ------------------------------------------------------------------------------------------------
//   match  take on the target's velocity            goto   burn, turn over, brake, stand off at a distance
//   hold   keep the distance you have now            orbit  a real circular orbit round a body, a powered circle round anything else
//   ram    never brake                               pro retro in out   only point: along the motion, against it, at the target, away
export const POINT = ['pro', 'retro', 'in', 'out'];
export function engage(W, s, a) { const q = a.t === undefined || a.t === null || a.t === 0 ? null : look(W, a.t); if (!q && a.k !== 'stop') return 'no target'; const r = q ? relative(s, q) : null; s.nav = { k: a.k, t: a.t, r: a.r > 0 ? a.r : a.k === 'hold' ? Math.max(0, r.d - q.rad - s.rad) : 0, dir: r && r.side > 0 ? -1 : 1 }; s.goal = null; return ''; }
// a world on the straight line: a point beside it to fly to first
export function detour(W, s, x, y, not, keep) {
  if (keep) { const b = heavens(W).L[keep[0]], X = x - s.x, Y = y - s.y, L = Math.hypot(X, Y) || 1, k = b.R * (b.id ? 1.5 : 8) * 1.7 * keep[1]; return { x: b.x - Y / L * k, y: b.y + X / L * k, vx: b.vx, vy: b.vy, id: b.id, side: keep[1], R: b.R * (b.id ? 2.5 : 13) }; }
  const dx = x - s.x, dy = y - s.y, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L; let hit = null, first = L;
  for (const b of heavens(W).L) { if (b.gone || b.id === not) continue; const px = b.x - s.x, py = b.y - s.y, al = px * ux + py * uy, R0 = b.R * (b.id ? 1.5 : 8), R = Math.max(R0, Math.min(b.R * (b.id ? 4 : 8), R0 + al * 0.2)), off = px * uy - py * ux;     // looked for early and wide: things move while you fly
    if (al < 0 || al > L + R0 || Math.abs(off) > R || Math.hypot(x - b.x, y - b.y) < R && al > L || Math.hypot(px, py) < b.R * 1.45) continue; if (al < first) { first = al; const k = R0 * 1.7 * (off > 0 ? 1 : -1); hit = { x: b.x - uy * k, y: b.y + ux * k, vx: b.vx, vy: b.vy, id: b.id, side: off > 0 ? 1 : -1, R: b.R * (b.id ? 2.5 : 13) }; } } return hit;
}
// does the way to a point pass too near this world? Judged where the world will be when the ship gets there, not where it is now
export function blocks(W, s, x, y, vx, vy, id, wide = 1) {
  const b = heavens(W).L[id], dx = x - s.x, dy = y - s.y, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, sp = Math.max(1, (s.vx - vx) * ux + (s.vy - vy) * uy); let px = b.x - s.x, py = b.y - s.y;
  const t = Math.min(2e4, Math.max(0, px * ux + py * uy) / sp); px += (b.vx - vx) * t; py += (b.vy - vy) * t; const al = px * ux + py * uy, R0 = b.R * (b.id ? 1.5 : 8), R = Math.max(R0, Math.min(b.R * (b.id ? 4 : 8), R0 + al * 0.2)); return al > -R0 && al < L + R0 && Math.abs(px * uy - py * ux) < R * wide;
}
export function pilot(W, s, go0) {
  const go = (w, q, x, y, vx, vy, stop, aim) => { const N = q.nav, own = typeof N.t === 'string' ? +N.t.slice(1) : -1; if (N.by && !blocks(w, q, x, y, vx, vy, N.by[0], 1.25)) N.by = null; let d = N.by && detour(w, q, x, y, own, N.by); if (d && Math.hypot(d.x - q.x, d.y - q.y) < d.R * 0.7) { N.by = null; d = null; } if (!d) { d = detour(w, q, x, y, own); if (d) N.by = [d.id, d.side]; } return d ? go0(w, q, d.x, d.y, d.vx, d.vy, 0) : go0(w, q, x, y, vx, vy, stop, aim); };
  const n = s.nav, c = s.cmd, q = look(W, n.t); if (!q) { s.nav = null; W.say('target lost', s.id); return; } const D = drive(s), x = q.x - s.x, y = q.y - s.y, d = Math.hypot(x, y) || 1, ux = x / d, uy = y / d, rvx = s.vx - q.vx, rvy = s.vy - q.vy, v = Math.hypot(rvx, rvy); s.goal = null; s.keep = 0.4;
  if (n.k === 'pro' || n.k === 'retro') { if (v > 0.1) c.aim = Math.atan2(rvy, rvx) + (n.k === 'retro' ? Math.PI : 0); return; } if (n.k === 'in' || n.k === 'out') { c.aim = Math.atan2(y, x) + (n.k === 'out' ? Math.PI : 0); return; }
  const want = (ex, ey) => { const e = Math.hypot(ex, ey), a = Math.min(e * 1.5, Math.max(D.A, 0.5)); c.fx = c.fy = 0; c.acc = e < 0.03 ? [0, 0] : [ex / e * a, ey / e * a]; if (e > 2) { c.aim = Math.atan2(ey, ex); s.goal = null; } return e; };
  // a moon is reached by way of its planet: from far away its swing round the planet is not worth following
  if (q.body !== undefined && (n.k === 'orbit' || n.k === 'goto')) { const B = bodies[q.body]; if (B.parent > 0) { const P = heavens(W).L[B.parent], X = P.x - s.x, Y = P.y - s.y, dp = Math.hypot(X, Y), away = B.el.a * 1.6; n.via = dp > away * (n.via ? 1.15 : 1.5) ? 1 : 0; s.keep = n.via ? 0.62 : 0.45; if (n.via) { go(W, s, P.x - X / dp * away, P.y - Y / dp * away, P.vx, P.vy, 0); return; } } }
  if (n.k === 'match') { if (want(-rvx, -rvy) < 0.05) { s.nav = null; c.acc = [0, 0]; W.say('velocity matched with ' + q.name, s.id); } else s.goal = { x: s.x, y: s.y, vx: q.vx, vy: q.vy, stop: 0, kill: 1 }; return; }
  if (n.k === 'ram') { const T = clamp(d / Math.max(1, v), 0, 1e9), k = Math.min(1, D.A * T * 0.5 / (v + 1)), lx = -rvx + ux * (rvx * ux + rvy * uy), ly = -rvy + uy * (rvx * ux + rvy * uy), g = Math.max(0, 1 - Math.hypot(lx, ly) / Math.max(1, D.A * 4)); void k; const ax = ux * g * D.A + lx * 1.2, ay = uy * g * D.A + ly * 1.2, l = Math.hypot(ax, ay) || 1; c.fx = c.fy = 0; c.acc = [ax / l * D.A, ay / l * D.A]; c.aim = Math.atan2(ay, ax); return; }
  if (n.k === 'orbit') {
    const r0 = q.body !== undefined ? Math.max(n.r || 0, q.R * 1.2 + 2e5) : Math.max(n.r || 0, q.rad + s.rad + 150), w = n.dir, big = q.body !== undefined, vc = big ? Math.sqrt(q.mu / r0) : Math.min(60, Math.sqrt(D.A * 0.4 * r0)), tx = uy * w, ty = -ux * w;
    // far out: burn, turn over and brake for a point beside the body. Close in: at every height the sideways speed is that of a circular orbit
    // there, so gravity is always carried, and what is left of the thrust winds the ship in or out
    if (d > r0 * (n.near ? 7 : 5)) { n.near = 0; const px = -ux * 0.88 + tx * 0.48, py = -uy * 0.88 + ty * 0.48, R = r0 * (big ? 2.5 : 1), sp = big ? Math.sqrt(q.mu / R) : vc * 0.3; go(W, s, q.x + px * R, q.y + py * R, q.vx + tx * sp, q.vy + ty * sp, 0); return; } n.near = 1;
    const vl = big ? Math.sqrt(q.mu / d) : vc, gap = d - r0, vr = Math.sign(gap) * Math.min(vl * 0.8, Math.sqrt(2 * 0.25 * Math.max(0.3, D.A) * Math.abs(gap)), Math.abs(gap) * (big ? 0.02 : 0.1)), ex = tx * vl + ux * vr - rvx, ey = ty * vl + uy * vr - rvy, off = Math.hypot(ex, ey);
    if (big && !n.set && Math.abs(gap) < r0 * 0.02 && off < vl * 0.01) { n.set = 1; if (!n.told) W.say(`in orbit round ${q.name}: ${((d - q.R) / 1000).toFixed(0)} km up, ${(vl / 1000).toFixed(2)} km/s`, s.id); n.told = 1; }
    if (big && n.set) { c.acc = [0, 0]; c.fx = c.fy = 0; if (off > vl * 0.06) n.set = 0; return; } want(ex, ey); if (!big) { c.acc[0] += ux * vl * vl / d; c.acc[1] += uy * vl * vl / d; } return; }
  const off = q.rad + s.rad + (n.r || (q.body !== undefined ? q.rad * 0.5 : n.k === 'hold' ? 0 : q.o && q.o.d ? 40 : 60)); if (n.k === 'goto' && Math.abs(d - off) < Math.max(6, off * 0.02) && v < 1) { if (!n.set) { n.set = 1; W.say('arrived: ' + q.name, s.id); } }
  go(W, s, q.x - ux * off, q.y - uy * off, q.vx, q.vy, 0, v < 30 && d < off * 3 + 2000 ? Math.atan2(y, x) : null);
}
// how long until it is there
export function eta(s, q, off = 0) { const D = drive(s), r = relative(s, q), L = Math.max(0, r.d - off), A = Math.max(0.05, D.A * 0.55), vm = Math.min(C * 0.99, Math.max(20, D.dv * 0.375)), tp = Math.sqrt(L / A); return A * tp < vm ? 2 * tp : vm / A + L / vm; }
// ---- when time runs fast -------------------------------------------------------------------------------------------------
// a ship with somewhere to be, over any stretch of time: the same burn, turn and brake, in sixty-four pieces
export function rail(s, g, h, W) {
  const G = [0, 0];
  const D = drive(s), N = 64, dh = h / N, A = D.dv > 0 ? Math.max(0.05, D.A * 0.8) : 0; let x = s.x - g.x, y = s.y - g.y, vx = s.vx - g.vx, vy = s.vy - g.vy, used = 0, a = s.a; if (g.kill) { const v = Math.hypot(vx, vy), k = Math.min(1, A * h / (v || 1)), tb = Math.min(h, v / Math.max(1e-9, A)); { const T = h - tb * (1 - (1 - k)) * 0.5 - (k === 1 ? h - tb : 0); x += vx * T; y += vy * T; } vx *= 1 - k; vy *= 1 - k; used = v * k; }
  else for (let i = 0; i < N; i++) {
    const d = Math.hypot(x, y), L = d - g.stop, vm = Math.max(20, Math.min(C * 0.995, cruise(D.dv - used, Math.hypot(vx, vy), s.keep))), v = Math.min(vm, Math.sqrt(1.1 * A * Math.max(0, L))), ux = d ? -x / d : 0, uy = d ? -y / d : 0, gm = gamma(vx, vy); let ex = ux * v - vx, ey = uy * v - vy, e = Math.hypot(ex, ey); gravity(W, g.x + g.vx * dh * i + x, g.y + g.vy * dh * i + y, G); const pull = Math.hypot(G[0], G[1]), held = used >= D.dv ? 0 : Math.min(pull, A); if (pull > held) { const f = (1 - held / pull) * dh; vx += G[0] * f; vy += G[1] * f; } used += held * dh;      // the drive carries the ship against gravity first, and flies with what is left
    const most = Math.max(0, A - held) * dh / (gm * gm * gm); if (used >= D.dv) e = 0; const k = e > most ? most / e : e ? 1 : 0; vx += ex * k; vy += ey * k; used += e * k * gm * gm; if (e * k > 0.01) a = Math.atan2(ey, ex);
    const go = Math.hypot(vx, vy) * dh; if (L <= 0.5 || go >= L && k === 1) { used += Math.hypot(vx, vy); const q = d ? g.stop / d : 0; x *= Math.min(1, q); y *= Math.min(1, q); vx = vy = 0; break; } x += vx * dh; y += vy * dh; }
  s.x = g.x + g.vx * h + x; s.y = g.y + g.vy * h + y; s.vx = g.vx + vx; s.vy = g.vy + vy; s.a = a; s.w = 0; if (used > 0) burn(s, used, D.ve);
}
// anything else: gravity, and the drive if it is lit
export function coast(W, s, h, steer) {
  const G = [0, 0], N = steer ? Math.min(240, Math.max(4, Math.ceil(h / 0.25))) : Math.min(96, Math.max(8, Math.ceil(h / 60))), dh = h / N; for (let i = 0; i < N; i++) { gravity(W, s.x, s.y, G); s.vx += G[0] * dh / 2; s.vy += G[1] * dh / 2; if (s.cmd && !s.dead && s.thr) { if (steer) steer(); const c = s.cmd, on = c.acc ? Math.hypot(c.acc[0], c.acc[1]) > 0.02 : c.fx > 0; if (c.aim !== null && c.aim !== undefined) { s.a = c.aim; s.w = 0; } if (on) { const D = drive(s), dv = Math.min(D.dv, D.A * dh / gamma(s.vx, s.vy)), e = c.acc ? Math.atan2(c.acc[1], c.acc[0]) : s.a; if (dv > 0) { boost(s, Math.cos(e) * dv, Math.sin(e) * dv); burn(s, dv, D.ve); s.a = e; } } } s.x += s.vx * dh; s.y += s.vy * dh; gravity(W, s.x, s.y, G); s.vx += G[0] * dh / 2; s.vy += G[1] * dh / 2; }
}
// how fast time may run now. Nobody is carried past something that matters: it slows as you come close
export function pace(W, want) {
  if (want <= 1) return want; if (W.players.size > 1) return 1; let lim = want; const p = [...W.players.values()][0], me = p && W.byId.get(p.ship), cap = v => { if (v < lim) lim = Math.max(1, v); }; if (W.shots.length) cap(4); if (!me || !me.m) return Math.min(lim, 4); if (me.cmd.fire & 3) cap(4);
  const near = (q, rad) => { const r = relative(me, q), gap = Math.max(0, r.d - rad - me.rad); if (r.v < 1) return; if (r.close > 0 && r.miss < rad + me.rad + 200 + r.v * 2 || gap < 500 && r.v > 25) cap(1 + 1.2 * gap / Math.max(1, r.close)); }; const auto = me.nav && me.nav.k !== 'ram' && !POINT.includes(me.nav.k);
  if (!auto) { for (const r of W.rocks) near(r, r.rad); if (W.station && W.station !== me) near(W.station, W.station.rad); } else { const q = look(W, me.nav.t); if (q && me.nav.k !== 'match' && !me.nav.set) { cap(1 + 1.2 * eta(me, q, q.rad + me.rad + (me.nav.r || 0))); if (me.nav.k === 'orbit' && !me.goal) cap(1500); } if (me.nav.k === 'match') { const D = drive(me), r = q && relative(me, q); if (r) cap(1 + 1.5 * r.v / Math.max(0.1, D.A)); } }
  for (const b of heavens(W).L) { if (b.gone) continue; const d = Math.hypot(b.x - me.x, b.y - me.y); if (!auto) near(b, b.R); if (d < bodies[b.id].soi || b.id === 0) cap(Math.max(4, 3 * Math.sqrt(d * d * d / b.mu))); }
  const T = W.tracks && W.tracks[me.team]; if (T) for (const t of T.values()) { const o = W.byId.get(t.id); if (!o || !o.m || o.dead || o.fixed) continue; for (const s of W.ships) if (s.team === me.team && s.m && !s.dead && !s.debris) { const d = Math.hypot(o.x - s.x, o.y - s.y); if (d < 6e4) cap(4); else if (d < 1e6) { const r = relative(s, o); if (r.close > 5) cap(4 + (d - 6e4) / r.close); } } } return lim;
}
// ---- hitting a world -------------------------------------------------------------------------------------------------------
export const binding = b => 0.6 * b.mu * b.mu / 6.6743e-11 / b.R;            // joules it takes to pull a world apart for good
export const crater = E => 1.55e5 * Math.pow(E / 4e23, 0.29);                 // metres across, scaled from Chicxulub
