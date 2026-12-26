// sim/battle: the mind of a fleet in a fight. Once a second each side looks at what its own sensors know and gives every warship a place
// and a target. Ships that nobody commands fight as before, on their own. It knows nothing the ships do not know.
import { clamp } from './util.js';
import { knows } from './signal.js';
const HUMAN = 1, FAR = 7000;
// how much of a ship is still there, against the best it has been: metal, and guns that still have a mount
export function shape(s) { let h = 0, m = 0; for (const b of s.blocks) { h += Math.max(0, b.hp); m += b.mx; } const g = s.guns.length; if (s.refit) s.bestM = s.bestG = 0; s.bestM = Math.max(s.bestM || 0, m); s.bestG = Math.max(s.bestG || 0, g); return { hp: h, whole: h / Math.max(1, s.bestM), guns: g, armed: g / Math.max(1, s.bestG) }; }
const able = s => s.m && !s.dead && !s.debris && !s.slip && !s.fixed && !s.nav && (s.role === 'raider' || s.role === 'hive' || s.role === 'escort' && !(s.order && (s.order.form || s.order.k === 'hold')));
// W.dumb: sides that fight without a commander, only for tools/lab/duel.mjs
export function command(W) {
  for (const s of W.ships) if (able(s)) shape(s);     // how whole a ship is, is measured from its best day, not from the first shot
  const teams = new Map(); for (const s of W.ships) if (able(s) && !(W.dumb && W.dumb.has(s.team))) teams.has(s.team) ? teams.get(s.team).push(s) : teams.set(s.team, [s]);
  for (const [team, all] of teams) {
    const free = new Set(all); for (const first of all) {
      if (!free.has(first)) continue; const S = all.filter(s => free.has(s) && Math.hypot(s.x - first.x, s.y - first.y) < FAR); S.forEach(s => free.delete(s));
      const E = W.ships.filter(o => o.m && !o.dead && !o.debris && o.team && o.team !== team && S.some(s => Math.hypot(o.x - s.x, o.y - s.y) < FAR && knows(W, s, o)));
      if (!E.length) { for (const s of S) s.bp = null; continue; } orders(W, team, S, E);
    }
  }
}
function orders(W, team, S, E) {
  const F = new Map([...S, ...E].map(s => [s.id, shape(s)])), force = L => L.reduce((v, s) => v + F.get(s.id).guns * Math.sqrt(clamp(F.get(s.id).whole, 0, 1)), 0), mid = L => { let x = 0, y = 0, m = 0; for (const s of L) { x += s.x * s.m; y += s.y * s.m; m += s.m; } return [x / m, y / m]; };
  const we = force(S), they = force(E.filter(e => !e.fixed)), [ex, ey] = mid(E), odds = we / Math.max(0.1, we + they);
  // a ship that is half gone or has lost its guns leaves the line and comes back when it is whole. Raiders with no chance all run. Whoever is told to attack attacks, whatever it costs
  const told = s => s.order && s.order.k === 'attack' && E.find(e => e.id === s.order.t);
  const run = team !== HUMAN && S[0].role === 'raider' && S.length + E.length > 3 && odds < 0.22; let out = 0;
  for (const s of S) { const f = F.get(s.id), was = s.bk; if (told(s)) { s.bk = false; continue; } s.bk = run || f.guns === 0 || (was ? f.whole < 0.72 || f.armed < 0.5 : f.whole < 0.5 || f.armed < 0.34); if (s.bk) out++; }
  if (!run && out === S.length) for (const s of S) if (F.get(s.id).guns) s.bk = false;                       // nobody left to hide behind
  const line = S.filter(s => !s.bk), [cx, cy] = mid(line.length ? line : S), dx = cx - ex, dy = cy - ey, face = Math.atan2(dy, dx);
  // everybody on as few targets as it takes: near, dangerous and already hurt first. Whoever has a target keeps it unless another is clearly better
  const got = new Map();
  const avg = S.reduce((v, s) => v + F.get(s.id).guns, 0) / S.length, hpE = E.reduce((v, e) => v + F.get(e.id).hp, 0) / E.length, room = e => Math.max(2, Math.ceil(line.length / E.length * 1.6 * Math.sqrt(F.get(e.id).hp / Math.max(1, hpE)))) * Math.max(1, avg);
  line.sort((a, b) => Math.hypot(a.x - ex, a.y - ey) - Math.hypot(b.x - ex, b.y - ey));
  for (const s of line) {
    let b = told(s) || null, bs = 1e9; if (!b) for (const e of E) {
      const f = F.get(e.id), d = Math.hypot(e.x - s.x, e.y - s.y), full = (got.get(e.id) || 0) / room(e), v = d / Math.max(500, s.reach || 1500) + 0.9 * clamp(f.whole, 0, 1) - 0.5 * Math.min(1, f.guns / 12) + (full >= 1 ? 1.5 * full : -0.35 * full) - (s.bp && s.bp.t === e.id ? 0.35 : 0) + (f.guns ? 0 : 0.8); if (v < bs) { bs = v; b = e; } }
    if (!b) { s.bp = null; continue; } got.set(b.id, (got.get(b.id) || 0) + F.get(s.id).guns); const light = s.m < 9e4, quick = s.jetF / s.m > 6 || light;
    s.bp = { t: b.id, at: W.t, back: false, side: s.bp && s.bp.side || (((s.x - cx) * -dy + (s.y - cy) * dx) >= 0 ? 1 : -1), flank: quick && line.length > 2, face };
  }
  // the hurt go behind the line, out of reach, with the line between them and the guns
  const R = Math.max(2200, ...E.map(e => e.reach || 0)) * (run ? 4 : 1.1); let k = 0; for (const s of S) if (s.bk) { const q = (k & 1 ? 1 : -1) * Math.ceil(k / 2) * (s.rad * 2 + 60); k++; if (team === HUMAN && !s.told && W.say) W.say(s.name + ': falling back', s.id); s.told = true; s.bp = { t: E[0].id, at: W.t, back: true, x: ex + Math.cos(face) * (R + Math.hypot(dx, dy)) - Math.sin(face) * q, y: ey + Math.sin(face) * (R + Math.hypot(dx, dy)) + Math.cos(face) * q }; } else s.told = false;
}
export const planOf = (W, s) => s.bp && W.t - s.bp.at < 3 ? s.bp : null;
