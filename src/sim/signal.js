// sim/signal: who can see what, and who can talk to whom. Nothing here is a circle on a map: an echo falls with the fourth power of
// the distance, a radio signal with the square, rock swallows both, a jammer drowns them, and orders travel only where a link exists.
//   wifi     every ship, a few hundred metres, fast; it carries robots and tugs too
//   cable    docked ships and platforms moored near each other: nothing can jam it
//   radio    ships with a transmitter; long wave goes through rock but is slow
//   laser    needs a clear line, very fast, cannot be jammed or overheard
//   relay    a satellite that passes everything on, so a link can go round an asteroid
import { DEF, UNIT } from './data.js';
import { TAU } from './util.js';
export const LINKS = ['wifi', 'cable', 'radio', 'laser', 'long wave'];
const HOP = 24;                                  // dB a jammer loses against sets that hop between frequencies together
const MHZ = 2, FLOOR = 3;                        // bandwidth of a radio, and the dB over the noise it needs
export const C_LIGHT = 299792458, FAR = 200;     // FAR: in vacuum an instrument reaches two hundred times as far as over ground
// metres of rock on the straight line from a to b. R is packed: x, y, radius, x, y, radius
export function rockOn(R, ax, ay, bx, by, stop = 1e9) {
  const dx = bx - ax, dy = by - ay, L = Math.sqrt(dx * dx + dy * dy) || 1, ux = dx / L, uy = dy / L; let sum = 0;
  for (let i = 0; i < R.length; i += 3) { const px = R[i] - ax, py = R[i + 1] - ay, q = R[i + 2] * 0.86, off = px * uy - py * ux; if (off >= q || off <= -q) continue; const al = px * ux + py * uy; if (al < -q || al > L + q) continue; const h = Math.sqrt(q * q - off * off), a = Math.max(0, al - h), b = Math.min(L, al + h); if (b > a) { sum += b - a; if (sum > stop) return sum; } } return sum;
}
// what the ship's own parts give it, whenever the ship changes or its power does
export function gear(s) {
  const o = { tx: 1, laser: 0, wave: 0, jam: 0, see: (s.fixed ? 2600 : 1500) * FAR, ir: 0, relay: 0 }; for (const b of s.blocks) { const d = DEF[b.t]; if (!(d.radio || d.laser || d.wave || d.jam || d.see || d.relay)) continue; const k = b.kg ? Math.sqrt(b.k || 1) : 1, on = Math.min(1, (b.feed === undefined ? 1 : b.feed) * 1.2) * (b.hp > b.mx * 0.3 ? 1 : 0); if (on < 0.1) continue;
    if (d.radio) o.tx += d.radio * k * on; if (d.laser) o.laser = Math.max(o.laser, d.laser * FAR * on); if (d.wave) o.wave = Math.max(o.wave, d.wave * k * on); if (d.jam) o.jam += d.jam * 200 * k * on; if (d.relay) o.relay = 1; if (d.see) { if (d.ir) o.ir = Math.max(o.ir, d.see * FAR * on); else o.see = Math.max(o.see, d.see * FAR * on); } } return o;
}
const noise = (J, team, x, y) => { let n = 1; for (const j of J) if (j.team !== team) { const d2 = (j.x - x) ** 2 + (j.y - y) ** 2; n += j.gear.jam * 2e7 * FAR * FAR / (d2 + 1e4); } return n; };
// the best way two ships can talk: [kind, Mbit/s, dB in hand] or null
export function link(a, b, R, J) {
  const d = Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), ga = a.gear, gb = b.gear; if (a.dock && b.role === 'station' || b.dock && a.role === 'station' || (a.fixed && b.fixed && d < 900 && a.on && b.on)) return [1, 10000, 99];
  if (d > 120000 * FAR) return null; const lg = 20 * Math.log10(Math.max(0.5, d / FAR)), hop = HOP * Math.min(1, Math.max(0, (76 + 10 * Math.log10(Math.min(ga.tx, gb.tx)) - lg) / 60))     /* a set that is barely heard has nothing to spare for hopping */, nz = Math.max(0, 10 * Math.log10(Math.max(noise(J, b.team, b.x, b.y), noise(J, a.team, a.x, a.y))) - hop)     /* near ships shout over a jammer that is further off */;
  const p = 10 * Math.log10(Math.min(ga.tx, gb.tx)), clearAir = 76 + p - lg - nz, wave = ga.wave && gb.wave ? 84 + 10 * Math.log10(Math.min(ga.wave, gb.wave)) - lg - nz * 0.6 : -99, eye = ga.laser && gb.laser && d < Math.min(ga.laser, gb.laser); if (!eye && clearAir <= FLOOR && wave <= FLOOR) return null; const rock = rockOn(R, a.x, a.y, b.x, b.y, 4000);     // rock is only looked for where a signal would arrive at all
  if (ga.laser && gb.laser && rock === 0 && d < Math.min(ga.laser, gb.laser)) return [3, 40000, 40]; const snr = clearAir - rock * 0.6;
  if (snr > FLOOR) { const rate = MHZ * Math.log2(1 + 10 ** (snr / 10)); return d < 400 && rock < 5 ? [0, rate * 40, snr] : [2, rate, snr]; } if (wave > FLOOR) { const l = wave - rock * 0.03; if (l > FLOOR) return [4, 0.02 * Math.log2(1 + 10 ** (l / 10)), l]; } return null;
}
// rocks big enough to stand in the way of anything, the largest first (they end most questions at once)
const shadows = W => { const L = W.rocks.filter(r => r.m > 0 && r.rad > 5); if (L.length > 160) { L.sort((a, b) => b.rad - a.rad); L.length = 160; } const o = new Float64Array(L.length * 3); L.forEach((r, i) => { o[i * 3] = r.x; o[i * 3 + 1] = r.y; o[i * 3 + 2] = r.rad; }); return o; };
// an echo from beside a rock drowns in the rock's own
const clutter = (R, o) => { let c = 1; for (let i = 0; i < R.length; i += 3) { const x = R[i] - o.x, y = R[i + 1] - o.y, m = R[i + 2] + 90, d2 = x * x + y * y; if (d2 < m * m) c = Math.min(c, 0.45 + 0.55 * Math.max(0, Math.sqrt(d2) - R[i + 2]) / 90); } return c; };
// the whole picture, twice a second: links between friends, which ships form one net, and every echo
export function signals(W) {
  const S = W.ships.filter(s => s.m && !s.dead && !s.debris), R = shadows(W), J = []; for (const s of S) { if (!s.gear || s.gearV !== s.ver || W.t - s.gearT > 2) { s.gear = gear(s); s.gearV = s.ver; s.gearT = W.t; } if (s.gear.jam > 0) J.push(s); s.clut = clutter(R, s); }
  const up = new Map(S.map(s => [s.id, s.id])), root = i => { while (up.get(i) !== i) { up.set(i, up.get(up.get(i))); i = up.get(i); } return i; }, L = [];
  for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) { const a = S[i], b = S[j]; if (a.team !== b.team || a.org) continue; const q = link(a, b, R, J); if (!q) continue; L.push([a.id, b.id, q[0], q[1], q[2]]); up.set(root(a.id), root(b.id)); }
  for (const s of S) s.net = root(s.id); W.links = L; const T = W.tracks || (W.tracks = { 1: new Map(), 2: new Map(), 3: new Map() });
  for (const s of S) { const M = T[s.team]; if (!M || s.org) continue; for (const o of S) { if (o.team === s.team) continue; const d = Math.hypot(o.x - s.x, o.y - s.y), e = echo(s, o, d, R, J); if (e <= 0) continue; let t = M.get(o.id); if (!t) M.set(o.id, t = { id: o.id, who: [], t: -1 }); if (t.t !== W.t) { t.t = W.t; t.who.length = 0; } t.who.push(s.net); t.x = o.x; t.y = o.y; t.vx = o.vx; t.vy = o.vy; t.q = Math.max(t.q0 === W.t ? t.q : 0, e); t.q0 = W.t; t.rad = o.rad; } }
  for (const k in T) for (const [id, t] of T[k]) if (W.t - t.t > 25 || !W.byId.has(id)) T[k].delete(id);
  // orders that could not get through go out the moment a link does
  if (W.mail && W.mail.length && !W.replica) W.mail = W.mail.filter(m => { const s = W.byId.get(m.id), f = W.byId.get(m.from); if (!s || s.dead || W.t - m.t > 600) return false; if (!f || !reach(W, f, s)) return true; W.obey(s, m.a); W.say('order reached ' + s.name, s.id); return false; });
}
// strength of the echo, 0 = nothing there. Rocks hide what is behind them and clutter what is close to them
export function echo(s, o, d, R, J) {
  const g = s.gear, hot = o.thr && o.thr.some(b => b.lv > 0.2) ? 1.7 : 1, ir = g.ir * hot; if (d < 260) return 1; const size = Math.pow(Math.max(9, o.rad * o.rad) / 400, 0.25), most = Math.max(g.see * size, ir); if (d > most) return 0; if (rockOn(R, s.x, s.y, o.x, o.y, 12) > 10) return 0;
  const clut = o.clut === undefined ? 1 : o.clut, lost = Math.pow(noise(J, s.team, s.x, s.y), 0.25), far = Math.max(g.see * size * clut / lost, ir); return d < far ? 1 - d / far + 0.05 : 0;
}
export const reach = (W, a, b) => !!(a && b) && (a === b || !W.links || a.net === undefined || b.net === undefined || a.net === b.net);
// does this ship know where that one is? Its own instruments, or anybody it is linked to
export function knows(W, s, o) { const M = W.tracks && W.tracks[s.team]; if (!M) return true; const t = M.get(o.id); return !!t && W.t - t.t < 3 && t.who.includes(s.net); }
// light needs time, and the star stands in the way: seconds one way, or null when the line passes within reach of its glare
export function lag(ax, ay, bx, by, glare = 6e9) { const dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy) || 1, al = -(ax * dx + ay * dy) / d; if (al > 0 && al < d && Math.abs(ax * dy - ay * dx) / d < glare) return null; return d / C_LIGHT; }
void UNIT; void TAU;
