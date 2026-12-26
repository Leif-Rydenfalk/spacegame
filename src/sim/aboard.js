// sim/aboard: the inside of a ship at work. Power runs through real lines and a thin one chokes what lies beyond it. Heat is made in
// the part that makes it and has to be carried to a radiator. Ammunition reaches a gun by belt or in somebody's arms. People stand
// watch, carry, weld, fight fires, eat, sleep, breathe the air of the room they are in, and die there. Robots do what they are built for.
// Everything here runs ten times a second, for every ship, on the server as well as on the page.
import { lame } from './lines.js';
import { thermal, pace as cool, harm as swelter, roomT } from './heat.js';
import { born, full, think, note, wound, heal, legs, hands, able, learn, skFor, skill, mind, meet, mourn, dumpLife, loadLife } from './folk.js';
import { press, part, spark, locked, pass, RT, KG } from './gas.js';
import { DEF, T, RI, RES, LOAD, UNIT } from './data.js';
import { seam } from './shape.js';
import { clamp, hash } from './util.js';
const MAXF = 60, METALS = ['frame', 'plate', 'scrap', 'steel', 'iron', 'nickeliron'].map(k => RI[k]);
export const live = b => clamp(Math.min(b.f === undefined ? 1 : b.f, b.hp / b.mx) * 1.25, 0, 1);
export const wireOf = d => d.wire !== undefined ? d.wire : d.g === 'hull' ? 12 : d.gen || d.store ? 500 : d.wpn || d.mach || d.yard ? 200 : 60;
const pipeOf = d => d.pipe !== undefined ? d.pipe : d.gen ? 0.9 : d.F ? 0.6 : d.air ? 0.04 : d.g === 'hull' ? 0.08 : 0.2;
const beltOf = d => d.belt !== undefined ? d.belt : d.ammo ? 60 : 0;                                   // what passes shells and shot by itself
const cartOf = d => Math.max(beltOf(d), d.mach || d.hold || d.yard ? 400 : d.walk ? 25 : 0);            // what passes bulk goods, by chute or by trolley
export const needs = b => { const d = DEF[b.t]; return d.post ? Math.max(1, Math.round(d.post * Math.sqrt(b.k0 || b.k))) : 0; };

// the widest way from every part back to a root: a forest of the thickest links (Kruskal), walked outwards from the roots
function widest(s, cap, roots) {
  const B = s.blocks, n = B.length, E = [], P = new Int32Array(n + 1), N = Array.from({ length: n + 1 }, () => []); for (let i = 0; i <= n; i++) P[i] = i;
  const top = i => { while (P[i] !== i) { P[i] = P[P[i]]; i = P[i]; } return i; };
  for (const b of B) { const d = DEF[b.t]; for (const [o, l] of b.nb) if (b.ix < o.ix) { const c = cap(d, DEF[o.t]) * l; if (c > 0) E.push([c, b.ix, o.ix]); } } for (const b of roots) E.push([1e9, n, b.ix]);
  E.sort((a, b) => b[0] - a[0]); for (const [c, a, b] of E) { const p = top(a), q = top(b); if (p === q) continue; P[p] = q; N[a].push([b, c]); N[b].push([a, c]); }
  const up = new Int32Array(n + 1).fill(-1), c = new Float64Array(n + 1), way = new Float64Array(n + 1), ord = [n], seen = new Uint8Array(n + 1); seen[n] = 1; way[n] = 1e9; for (let i = 0; i < ord.length; i++) for (const [j, w] of N[ord[i]]) if (!seen[j]) { seen[j] = 1; up[j] = ord[i]; c[j] = w; way[j] = Math.min(way[ord[i]], w); ord.push(j); }
  return { up, cap: c, way, ord };
}
export function fit(s) {        // after the parts of a ship have changed
  const B = s.blocks; B.forEach((b, i) => { b.ix = i; if (b.T === undefined) b.T = s.T || 320; if (b.eff === undefined) { b.eff = 1; b.feed = 1; b.man = 1; } });
  if (s.core && s.core.t === T.heart) { s.org = true; return; } s.org = false; let sw = null, sv = -1; for (const b of B) { const d = DEF[b.t], v = (d.gen || 0) * b.k + (d.store || 0) * b.k * 0.01; if (v > sv) { sv = v; sw = b; } }
  s.grid = widest(s, (a, b) => Math.min(wireOf(a), wireOf(b)), sw ? [sw] : []);
  const depots = B.filter(b => DEF[b.t].mag || DEF[b.t].hold), mags = B.filter(b => DEF[b.t].mag), src = mags.length ? mags : depots; s.depots = depots; s.mags = src;
  const belt = widest(s, (a, b) => Math.min(beltOf(a), beltOf(b)), src), cart = widest(s, (a, b) => Math.min(cartOf(a), cartOf(b)), depots);
  for (const b of B) { b.line = belt.up[b.ix] >= 0 ? Math.min(400, belt.way[b.ix]) : 0; b.belt = cart.up[b.ix] >= 0 ? Math.min(4000, cart.way[b.ix]) : 0; b.via = cart.up[b.ix] >= 0 ? cart.up[b.ix] : -1; }
  s.heatL = []; for (const b of B) for (const [o, l] of b.nb) if (b.ix < o.ix) s.heatL.push([b, o, Math.min(pipeOf(DEF[b.t]), pipeOf(DEF[o.t])) * l]);
  s.ways = B.map(() => []); for (const b of B) if (DEF[b.t].walk) for (const [o, l] of b.nb) if (b.ix < o.ix && DEF[o.t].walk && l > 0.7) { const q = seam(b.p, o.p); if (!q) continue; const x = (q[0] + q[2]) / 2, y = (q[1] + q[3]) / 2; s.ways[b.ix].push([o, x, y]); s.ways[o.ix].push([b, x, y]); }
  s.fields = new Map(); s.posts = B.filter(b => DEF[b.t].post); s.hutches = B.filter(b => DEF[b.t].bots); s.spots = {}; for (const k of ['med', 'meal', 'bunk', 'fun', 'gym', 'wash', 'suit']) s.spots[k] = B.filter(b => DEF[b.t][k] || (k === 'bunk' && DEF[b.t].crew && !DEF[b.t].post)); s.auxT = 0;
}
// how far from everywhere to one part, along corridors and through doors
function field(s, to) {
  let F = s.fields.get(to.ix); if (F) return F; F = new Float32Array(s.blocks.length).fill(1e9); F[to.ix] = 0; const Q = [to]; while (Q.length) { let k = 0; for (let i = 1; i < Q.length; i++) if (F[Q[i].ix] < F[Q[k].ix]) k = i; const b = Q[k]; Q[k] = Q[Q.length - 1]; Q.pop(); for (const [o, x, y] of s.ways[b.ix]) { const c = F[b.ix] + Math.hypot(b.x - x, b.y - y) / pace(b) + Math.hypot(o.x - x, o.y - y) / pace(o) + 0.2; if (c < F[o.ix] - 1e-3) { if (F[o.ix] > 9e8) Q.push(o); F[o.ix] = c; } } }
  s.fields.set(to.ix, F); return F;
}
const pace = b => DEF[b.t].fast || (DEF[b.t].air ? 1 : 0.8);
export const reach = (s, from, to) => s.ways && s.ways[from.ix] ? field(s, to)[from.ix] : 1e9;

// ---- power: who makes it, who asks for it, and what the lines let through ----------------------------------------------------------
export function power(s, dt, draw) {
  const B = s.blocks, G = s.grid, n = B.length, flow = s.flowA && s.flowA.length === n + 1 ? s.flowA : (s.flowA = new Float64Array(n + 1)); let base = 0.4; flow.fill(0);
  for (const b of B) { const d = DEF[b.t]; let w = b.draw || 0; if (d.F) { const q = (b.lv || 0) * b.k * (d.pw || 6); w += q; base += q; } else if (d.pw && !d.wpn && !d.mach && !d.grab && !d.yard) { const q = d.pw * b.k * (d.comp ? b.duty === undefined ? 1 : clamp(b.duty, 0, 1) : 1); w += q; base += q; } flow[b.ix] = b.useW = w; if (d.wpn) b.draw = 0; else if (b.draw) b.draw *= 0.8; }
  base += s.life * 0.05; s.load = base; let room = Math.max(0, s.store - s.charge) + base * dt, made = 0; const low = s.charge < s.store * 0.6;
  for (let pass = 0; pass < 3; pass++) for (const b of s.gens) { const d = DEF[b.t], p = d.trickle || d.recv ? 0 : d.burn ? 2 : 1; if (p !== pass) continue; b.out = 0; if (room <= 0 || (d.recv && !s.lit) || (p === 2 && !low)) continue;
    let mk = Math.min(room, d.gen * b.k * (b.feed || 0) * b.man * live(b) * clamp(((d.Tmax || 1750) - b.T) / 250, 0, 1) * (d.cool && (b.cut & 8) ? 0.06 : 1) * dt); if (mk <= 0) continue;   // coolant line cut: the interlock scrams it down to decay heat
    if (d.rods) { if (b.rods === undefined) b.rods = 1; if (b.rods <= 0.02 && s.stock[RI.fuelrod] > 5 * b.k) { const kg = Math.min(s.stock[RI.fuelrod], 40 * b.k); s.stock[RI.fuelrod] -= kg; b.rods = Math.min(1, b.rods + kg / (40 * b.k)); } if (b.rods <= 0) continue; b.rods = Math.max(0, b.rods - mk / (d.gen * b.k) / 10800); }
    if (d.burn) { const h = d.burn.hydrogen * mk, o = d.burn.oxygen * mk, q = [0, 0]; for (let k = 0; k < 2; k++) for (const t of s.tanks[k]) q[k] += t.q; const f = Math.min(1, q[0] / h, q[1] / o); if (f <= 0) continue; mk *= f; draw(s.tanks[0], h * f); draw(s.tanks[1], o * f); s.stock[RI.water] += (h + o) * f; }
    b.out = mk / dt; flow[b.ix] -= b.out; made += mk; room -= mk; b.heat = (b.heat || 0) + mk * (d.burn ? 0.6 : 0.35); }
  s.charge = clamp(s.charge - base * dt + made, 0, s.store); s.out = made / dt; const dead = s.charge <= 0.5;
  // from the outermost parts inwards, what each line carries; then outwards again, what gets through
  const ord = G.ord; for (let i = ord.length - 1; i > 0; i--) flow[G.up[ord[i]]] += flow[ord[i]];
  for (const b of B) b.feed = 0; for (let i = 1; i < ord.length; i++) { const j = ord[i], b = B[j], u = G.up[j], cap = u === n ? 1e9 : G.cap[j] * live(b) * live(B[u]), f = Math.abs(flow[j]), g = f > cap ? cap / f : 1; b.wireF = u === n ? 0 : cap > 0 ? f / cap : f > 0 ? 9 : 0; b.feed = Math.min(u === n ? 1 : B[u].feed, g); if (u !== n && f > 1) b.heat = (b.heat || 0) + Math.min(f, cap) * dt * 0.008 * Math.min(1, b.wireF); }
  if (dead) for (const b of B) b.feed = Math.min(b.feed, DEF[b.t].gen ? 1 : 0.1);
}
// ---- heat: every part, every room and every pipe has its own temperature. The work is in sim/heat.js ---------------------------------
// a ship in peace is reckoned every other beat, over the whole time that went by; one that burns or fights, every beat
export function heat(s, dt) { s.heatT = (s.heatT || 0) + dt; if (!(s.alert > 0) && !s.nfire && (s.beat + s.id) % 2) return; const t = s.heatT; s.heatT = 0; thermal(s, t); }
// what the special rooms add up to, once a second
function aux(s) {
  const a = { aim: 1, see: 1500, jam: 1, fix: 1, fire: 0, duct: 0, patch: 0, robo: 0, mood: 0, eng: 0 }; for (const b of s.blocks) { const d = DEF[b.t], q = Math.min(1, b.feed * 1.2) * live(b) * (b.man === undefined ? 1 : b.man); if (q <= 0.05) continue; if (d.aim) a.aim *= 1 - d.aim * q; if (d.see) a.see = Math.max(a.see, d.see * q); if (d.jam) a.jam *= 1 - d.jam * q; if (d.fix) a.fix += d.fix * q; if (d.fire) a.fire += d.fire * b.k * q; if (d.duct) a.duct += d.duct * b.k * q; if (d.patch) a.patch = 1; if (d.robo) a.robo = Math.max(a.robo, d.robo * q); if (d.mood) a.mood += d.mood; if (d.eng) a.eng += d.eng * q; }
  a.jam = 1 - a.jam; a.mood = Math.min(0.15, a.mood); a.eng = Math.min(0.2, a.eng); s.aux = a;
}
// ---- ammunition: every gun has its own rack -------------------------------------------------------------------------------------------
export const rackCap = b => { const d = DEF[b.t]; if (!d.ammo) return 0; const K = b.size || 1; return d.slugT ? d.slugT * 4 : Math.max(d.slug * K * 5, d.slug * K * (d.spin || d.id === 'gun' ? 1 : d.bar || 1) / d.rof * 25); };
export function kinds(s) { const U = new Set(); for (const g of s.guns) if (DEF[g.t].ammo) U.add(DEF[g.t].ammo); return U; }
export function share(s, k) { const U = kinds(s); if (!U.has(k)) return 0; let w = 0; for (const q of U) w += LOAD[q]; return LOAD[k] / w; }
function racks(s, dt) { for (const g of s.guns) { const d = DEF[g.t]; if (!d.ammo) continue; const i = RI[d.ammo], cap = rackCap(g); let f; if (g.rack === undefined) { g.rack = 0; f = cap; } else if (g.line > 0) f = g.line * dt; else if (s.dock || s.fixed) f = 60 * dt; else continue; const kg = Math.min(cap - g.rack, f, s.stock[i]); if (kg > 0) { g.rack += kg; s.stock[i] -= kg; s.massT = 1; } } }

// ---- people and machines ------------------------------------------------------------------------------------------------------------------
export const NAMES = ['Asta', 'Bo', 'Cem', 'Dag', 'Ebba', 'Femi', 'Gro', 'Hana', 'Ivo', 'Juno', 'Kai', 'Lin', 'Mira', 'Nils', 'Oda', 'Pim', 'Quin', 'Runa', 'Sami', 'Tove', 'Uma', 'Vera', 'Wen', 'Yara', 'Zeno', 'Alva', 'Bror', 'Dina', 'Elio', 'Freja', 'Goran', 'Hedda', 'Isak', 'Jun', 'Kirsi', 'Leif', 'Maja', 'Noor', 'Olle', 'Petra'];
const ROLE = ['pilot', 'gunner', 'engineer', 'loader', 'medic', 'deckhand'], BOT = { porter: { kg: 220, v: 1.9, does: 'c' }, loader: { kg: 900, v: 1.1, does: 'c' }, mender: { kg: 60, v: 1.8, does: 'xf' }, fireman: { kg: 0, v: 2.4, does: 'f' }, mite: { kg: 25, v: 3, does: 'cxf' } };
const one = (s, b, bot) => { const f = maid(s, b, bot); return bot ? f : born(s, f); }, maid = (s, b, bot) => { const id = s.nf = (s.nf || 0) + 1, h = k => hash(s.id, id, k); return { id, bot: bot || '', role: bot || ROLE[(id - 1) % 6], name: NAMES[Math.floor(h(1) * NAMES.length)], b, x: b.x + (h(2) - 0.5) * b.ri, y: b.y + (h(3) - 0.5) * b.ri, a: h(4) * 6.28, job: null, hp: 1, o: 1, food: 0.55 + 0.45 * h(5), rest: 0.5 + 0.5 * h(6), fun: 0.7, c: null, w: h(7) * 3 }; };
const spot = (f, b) => { const r = Math.min(b.ri * 0.55, 2.2), a = hash(b.i, f.id, 9) * 6.283; return [b.x + Math.cos(a) * r, b.y + Math.sin(a) * r]; };
const go = (f, k, b, o) => { f.job = { k, b, at: false, t: 0, ...o }; };
export const WORK = { post: 'on watch at the', ammo: 'carrying ammunition to the', fix: 'repairing the', fire: 'fighting the fire in the', eat: 'eating in the', sleep: 'asleep in the', med: 'being treated in the', fun: 'off duty in the', air: 'getting to air in the', cart: 'hauling goods to the', cool: 'out of the heat in the' };
export function crew(s, dt, ev) {
  const F = s.folk || (s.folk = []), walks = s.walks || (s.walks = []); if (s.wv !== s.ver) { s.wv = s.ver; s.walks = s.blocks.filter(b => DEF[b.t].walk); } if (!s.walks.length) return; void walks;
  // the number aboard is kept in s.crew; more than sixty and each figure stands for several
  const men = F.reduce((n, f) => n + (f.bot ? 0 : 1), 0), per = s.per = Math.max(1, s.crew / MAXF), want = Math.min(MAXF, Math.round(s.crew / per)); if (men < want) { const home = s.spots.bunk[0] || s.core || s.walks[0]; for (let i = men; i < want; i++) F.push(one(s, i === men && s.core ? s.core : s.rooms.length ? s.rooms[Math.floor(hash(s.id, i, 5) * s.rooms.length)] : home)); } else if (men > want) { let k = men - want; for (let i = F.length - 1; i >= 0 && k > 0; i--) if (!F[i].bot) { F.splice(i, 1); k--; } }
  let slots = 0; for (const h of s.hutches) { const [kind, n] = DEF[h.t].bots, q = Math.max(1, Math.round(n * h.k)); slots += q; if (h.hp > h.mx * 0.4 && F.length < 140) { let m = 0; for (const f of F) if (f.bot && f.hut === h.i) m++; if (m < q) { h.make = (h.make || 0) + dt / 30 + ((s.clock || 0) < 2 ? 1 : 0); if (h.make >= 1) { h.make = 0; const f = one(s, h, kind); f.hut = h.i; F.push(f); } } } }
  if (!s.aux || (s.auxT = (s.auxT || 0) - dt) <= 0) { s.auxT = 1; aux(s); if (s.wasAlert > 0 && !(s.alert > 0)) for (const f of F) think(s, f, 'fight'); s.wasAlert = s.alert; minds(s, F); plan(s); if (s.news) { if (ev && s.team === 1) ev.push(['say', s.id, s.news.join(' ')]); s.news = null; } }
  for (const b of s.blocks) b.hands = 0; let sum = 0, n = 0; s.lostNow = 0;
  for (let i = F.length - 1; i >= 0; i--) { const f = F[i]; if (s.byI.get(f.b.i) !== f.b) { let q = null, bd = 3.5; for (const b of s.walks) { const d = Math.hypot(b.x - f.x, b.y - f.y) - b.ri; if (d < bd) { bd = d; q = b; } } if (!q) { F.splice(i, 1); if (!f.bot) gone(s, f, ev, 'thrown into space'); continue; } f.b = q; f.job = null; }
    f.lx = f.x; f.ly = f.y; body(s, f, dt); if (f.hp <= 0) { F.splice(i, 1); if (!f.bot) gone(s, f, ev, f.why || 'killed'); continue; } act(s, f, dt, ev); if (!f.bot) { sum += f.hp; n++; } }
  s.crewHp = n ? sum / n : s.crew ? 0 : s.crewHp; const mood = s.aux.mood;
  for (const b of s.posts) { const d = DEF[b.t], q = Math.min(1, b.hands / needs(b)), a = Math.min(1, d.auto + s.aux.robo); b.man = Math.min(1.12, a + (1 - a) * q + mood * q + (d.F || d.gen ? s.aux.eng * q : 0)); } for (const b of s.blocks) { if (b.man === undefined) b.man = 1; const d = DEF[b.t], hot = d.wpn || d.mach ? clamp(((d.Tmax || 1900) - b.T) / 200, 0.1, 1) : 1; b.eff = clamp(b.man * (d.pw || d.shot || d.mach ? Math.max(0.05, b.feed) : 1) * hot * lame(b), 0, 1.12); }
  racks(s, dt);
}
function minds(s, F) {
  const at = new Map(); for (const f of F) { if (f.bot) continue; mind(s, f, 1, f.safe !== false ? co2(f.b) > 2.2 ? 1 : 0 : part(f.b.air || VOID, 'smoke') > 1 ? 2 : 3); if (f.job && f.job.k !== 'fun' || f.brk) continue; const o = at.get(f.b.i); if (o && hash(f.id, o.id, Math.floor(s.clock || 0)) < 0.05) meet(s, o, f); else at.set(f.b.i, f); }
}
const VOID = { V: 1 };
function gone(s, f, ev, how) { mourn(s, s.folk, f); (s.tale = s.tale || []).push([Math.floor((s.clock || 0) / 90) + 1, `${full(f)}, ${f.role}, ${how}`]); s.crew = Math.max(0, s.crew - (s.per || 1)); if (s.crew < 0.5) s.crew = 0; s.dead1 = (s.dead1 || 0) + 1; if (ev) { const c = Math.cos(s.a), n = Math.sin(s.a), x = f.x - s.com[0], y = f.y - s.com[1]; ev.push(['man', s.x + c * x - n * y, s.y + n * x + c * y, s.vx, s.vy, s.id]); ev.push(['say', s.id, s.crew ? `${full(f)}, ${f.role}, ${how}` : 'crew lost: ' + s.name]); } if (f.c) s.stock[f.c[0]] += f.c[1] * 0; }
// what happens to a body where it stands
const kPa = b => b.air ? press(b.air) : 0, o2 = b => b.air ? b.air.o2 * 8.314 * 295 / b.air.V / 1000 : 0, co2 = b => b.air ? b.air.co2 * 8.314 * 295 / b.air.V / 1000 : 0;
export const fresh = b => !!b.air && kPa(b) > 40 && o2(b) > 9 && co2(b) < 6 && part(b.air, 'smoke') < 1.2;
function body(s, f, dt) {
  const b = f.b, hurt = (b.hpl === undefined ? 0 : Math.max(0, b.hpl - b.hp) / b.mx); if (hurt > 0.03) wound(s, f, hurt * (f.bot ? 0.8 : 1.6) * hash(s.id * 31 + f.id, Math.floor(s.clock || 0), 3), 'cut', 'killed by the hit on the ' + DEF[b.t].n); if (b.fire > 0.1) wound(s, f, b.fire * dt * (f.bot === 'fireman' ? 0.004 : f.bot ? 0.012 : 0.03), 'burn', 'lost in the fire');
  // the air of the room: above 308 K or below 283 K the work slows, past 325 or 263 it takes the body apart
  { const hz = swelter(b); if (hz > 0) { const hot = roomT(b) > 300; wound(s, f, hz * dt * (f.bot ? 0.15 : 1), hot ? 'burn' : 'cut', hot ? 'died of the heat' : 'froze to death'); } } if (f.bot) { if (s.charge > 5 && f.hp < 1) f.hp = Math.min(1, f.hp + dt / 200); return; }
  // a room emptying through a hole a person fits through takes the people with it, unless they hold on
  if (b.wind > 0.7 && kPa(b) > 12 && hash(s.id * 17 + f.id, s.beat || 0, 5) < dt * Math.min(2.5, b.wind * 0.35)) { f.hp = 0; f.why = 'blown out into space'; return; }
  const well = fresh(b); f.safe = well; if (well) f.o = Math.min(1, f.o + dt / 8); else { f.o -= dt / 420; if (f.o <= 0) { f.o = 0; wound(s, f, dt / 45, 'breath', 'ran out of air'); } }
  // radiation: the dose stays for weeks, a medic washes some of it out, and past one sievert it takes life every minute
  if (f.sv > 0) { if (f.sv > 1 && !(f.svN > 0)) { f.svN = 1; note(s, f, 'fell ill from radiation'); if (s.team === 1) s.news = [full(f), 'is ill from radiation']; } else if (f.sv < 0.7) f.svN = 0; if (f.sv > 1) { f.hp -= dt * Math.min(0.02, (f.sv - 1) ** 2 / 9000); f.why = 'died of radiation'; f.rest = Math.max(0, f.rest - dt / 2500); } f.sv = Math.max(0, f.sv - dt * (f.job && f.job.k === 'med' ? (f.care || 0.3) / 250 : 1 / 40000)); }
  // a day is 36 minutes at the game's clock: three meals, one sleep
  f.food = Math.max(0, f.food - dt / 1500); if (!f.job || f.job.k !== 'sleep') f.rest = Math.max(0, f.rest - dt / 1900); f.fun = Math.max(0, f.fun - dt / 2400); if (f.food <= 0) { f.hp -= dt / 5000; f.why = 'starved'; } else if (well) { const care = f.job && f.job.k === 'med' ? f.care || 0 : 0, top = 1 - Math.min(0.7, heal(s, f, dt, care) * 0.6); if (f.hp < top) f.hp = Math.min(top, f.hp + dt / 900); }
}
void hands;
// walking: towards the part the job is in, one door at a time
function step(s, f, to, dt, X, Y) {
  let gx, gy, next = null; if (f.b === to) { gx = X; gy = Y; } else { const D = field(s, to); let bd = 1e9; for (const w of s.ways[f.b.ix]) { const c = D[w[0].ix] + Math.hypot(f.x - w[1], f.y - w[2]) * 0.4 + Math.hypot(w[0].x - w[1], w[0].y - w[2]) / pace(w[0]); if (c < bd) { bd = c; next = w; } } if (!next || bd > 9e8) return -1; gx = next[1]; gy = next[2]; }
  const dx = gx - f.x, dy = gy - f.y, d = Math.hypot(dx, dy), v = (f.bot ? BOT[f.bot].v : f.job && (f.job.k === 'fire' || s.alert > 0) ? 3.4 : 2.3) * pace(f.b) * (f.hp < 0.4 ? 0.5 : 1) * (f.c ? 0.8 : 1) * legs(f) * (f.bot ? 1 : cool(f.b)), q = v * dt; if (d > 0.05) f.a = Math.atan2(dy, dx); if (d <= q + 0.05) { f.x = gx; f.y = gy; if (next) { const [o] = next, shut = f.b.air && o.air && Math.abs(kPa(f.b) - kPa(o)) > 8 && Math.min(kPa(f.b), kPa(o)) < 55 || f.b.air && o.air && locked(f.b, o); if (shut && (f.lock = (f.lock || 0) + dt) < 2.5) return 0; f.lock = 0; if (shut) pass(f.b, o); f.b = o; const l = Math.hypot(o.x - gx, o.y - gy) || 1; f.x += (o.x - gx) / l * 0.06; f.y += (o.y - gy) / l * 0.06; return 0; } return 1; }
  f.x += dx / d * q; f.y += dy / d * q; return 0;
}
function act(s, f, dt, ev) {
  if (!f.job) { f.w -= dt; if (f.w < 0) { f.w = 3 + 6 * hash(f.id, Math.floor(s.clock || 0), 2); const W = s.ways[f.b.ix], safe = W.filter(w => f.bot || fresh(w[0])), L = s.spots.fun.length && !f.bot && f.fun < 0.8 ? s.spots.fun : null; if (L && hash(f.id, Math.floor(s.clock || 0), 7) < 0.5) go(f, 'fun', L[Math.floor(hash(f.id, Math.floor(s.clock || 0), 8) * L.length)]); else if (safe.length) f.idle = safe[Math.floor(hash(f.id, Math.floor(s.clock || 0), 4) * safe.length)][0]; } if (f.idle && s.byI.get(f.idle.i) === f.idle) { const [x, y] = spot(f, f.idle); if (step(s, f, f.idle, dt * 0.55, x, y)) f.idle = null; } else f.idle = null; return; }
  const j = f.job, b = j.b; if (s.byI.get(b.i) !== b) { f.job = null; return; } j.t += dt; const [x, y] = spot(f, b), r = step(s, f, b, dt, x, y); if (r < 0 || j.t > 240) { drop(s, f); f.job = null; return; } if (!r) return;
  const e = able(f, j.k, b); learn(f, skFor(j.k, b), dt); f.a = Math.atan2(b.y - f.y, b.x - f.x);
  if (j.k === 'post') { b.hands += e; j.t = 0; if (DEF[b.t].meal) b.cook = skill(f, 'cook'); }
  else if (j.k === 'ammo' || j.k === 'cart') { if (!f.c) { const kg = Math.min((f.bot ? BOT[f.bot].kg : 70) * (s.per || 1), s.stock[j.r]); if (kg < 0.5) { f.job = null; return; } s.stock[j.r] -= kg; f.c = [j.r, kg]; j.b = j.to; j.t = 0; s.massT = 1; } else { if (j.k === 'ammo') { const g = j.on, kg = s.byI.get(g.i) === g ? Math.min(f.c[1], rackCap(g) - (g.rack || 0)) : 0; g.rack = (g.rack || 0) + Math.max(0, kg); s.stock[f.c[0]] += f.c[1] - Math.max(0, kg); } else { b.cart = (b.cart || 0) + f.c[1] * 6; s.stock[f.c[0]] += f.c[1]; } f.c = null; f.job = null; s.massT = 1; } }
  else if (j.k === 'fix') { if (!f.c && !j.bare) { const m = METALS.find(q => s.stock[q] >= 5); if (m === undefined) { f.job = null; s.noMetal = 20; return; } const kg = Math.min(45 * (s.per || 1), s.stock[m]); s.stock[m] -= kg; f.c = [m, kg]; j.b = j.to; j.t = 0; return; } if (b.hp + (b.mend || 0) >= b.mx * 0.999 || !f.c || f.c[1] <= 0) { drop(s, f); f.job = null; return; } const kg = Math.min(f.c[1], 3 * dt * e * s.aux.fix * (s.per || 1), Math.max(0, 1 - (b.hp + (b.mend || 0)) / b.mx) * b.kg * 0.4 + 0.01); f.c[1] -= kg; b.mend = (b.mend || 0) + kg / (b.kg * 0.4) * b.mx; b.weld = 0.3; if (f.c[1] <= 0.01) f.c = null; j.t = 0; }
  else if (j.k === 'fire') { b.fire = Math.max(0, (b.fire || 0) - dt * 0.16 * e); if (!b.fire) f.job = null; }
  else if (j.k === 'eat') { const d = DEF[b.t]; if (s.stock[RI.food] > 0.2) { s.stock[RI.food] -= 0.6 / 12 * dt * (s.per || 1); f.food += dt / 12 * (d.meal ? Math.min(1, 0.5 + 0.5 * d.meal * (b.man || 1)) : 0.45); } else f.food += dt / 60; if (d.meal) f.fun = Math.min(1, f.fun + dt / 80); if (f.food >= 0.98 || j.t > 60) { f.food = Math.min(1, f.food); think(s, f, !d.meal ? 'cold' : b.cook > 9 ? 'feast' : 'meal'); f.job = null; } }
  else if (j.k === 'sleep') { j.t = 0; f.rest += dt / 420 * (DEF[b.t].bunk || 0.7); if (f.rest >= 0.98) { think(s, f, DEF[b.t].bunk ? 'bed' : 'floor'); f.job = null; } }
  else if (j.k === 'med') { j.t = 0; f.care = (DEF[b.t].med || 0) * (0.35 + 0.65 * (b.man || 0)); f.hp = Math.min(1, f.hp + dt / 45 * f.care); if (f.hp >= 0.99 && !f.wd.some(w => w.s > 0.03 || w.i)) { f.hp = 1; think(s, f, 'healed'); f.job = null; } }
  else if (j.k === 'fun') { f.fun = Math.min(1, f.fun + dt / 60 * (DEF[b.t].fun || 1)); if (f.fun >= 0.99 || j.t > 90) { if (/observ|dome|window|cupola|lounge/.test(DEF[b.t].id)) think(s, f, 'stars'); f.job = null; } }
  else if (j.k === 'cool') { j.t = 0; if (!swelter(b)) f.job = null; }
  else if (j.k === 'air') { if (f.o > 0.95) f.job = null; else if (DEF[b.t].suit) { if (b.sup === undefined) b.sup = DEF[b.t].suit * b.k; const q = Math.min(b.sup, dt / 4); b.sup -= q; f.o = Math.min(1, f.o + q); if (b.sup <= 0) f.job = null; } }
  void ev;
}
function drop(s, f) { if (f.c) { s.stock[f.c[0]] += f.c[1]; f.c = null; s.massT = 1; } }
// who does what. Urgent work first; for each piece of it the nearest person who is doing something less pressing
function plan(s) {
  const F = s.folk, war = s.alert > 0, J = [], near = (f, L) => { let b = null, bd = 1e8; for (const q of L) { const d = reach(s, f.b, q); if (d < bd) { bd = d; b = q; } } return b; };
  for (const f of F) { const j = f.job; if (f.bot || f.brk) continue; if (f.o < 0.45 && !f.safe) { const L = [...s.rooms.filter(fresh), ...s.spots.suit.filter(q => q.sup !== 0)], b = near(f, L); if (b && (!j || j.k !== 'air')) { drop(s, f); go(f, 'air', b); f.pr = 99; } continue; } if (swelter(f.b) > 0) { const L = s.walks.filter(q => !swelter(q) && fresh(q)), b = near(f, L); if (b && b !== f.b && (!j || j.k !== 'cool')) { drop(s, f); go(f, 'cool', b); f.pr = 90; continue; } } if ((f.hp < 0.55 || !war && f.wd.some(w => w.i || w.s > 0.12 && !w.t)) && s.spots.med.length && (!j || j.k !== 'med')) { const b = near(f, s.spots.med); if (b) { drop(s, f); go(f, 'med', b); f.pr = 92; continue; } } if (war || (j && ['eat', 'sleep', 'med', 'air'].includes(j.k))) continue;
    if (f.food < 0.35) { const b = near(f, s.spots.meal.length ? s.spots.meal : s.rooms); if (b) { drop(s, f); go(f, 'eat', b); f.pr = 58; continue; } } if (f.rest < 0.28) { const b = near(f, s.spots.bunk.length ? s.spots.bunk : s.rooms); if (b) { drop(s, f); go(f, 'sleep', b); f.pr = 56; } } }
  const busy = new Map(); for (const f of F) if (f.job) { const b = f.job.on || f.job.b, k = f.job.k + b.i; busy.set(k, (busy.get(k) || 0) + 1); }
  const add = (pr, k, b, n, o) => { const have = busy.get(k + b.i) || 0; for (let i = have; i < n; i++) J.push([pr - i * 0.5, k, b, o]); };
  for (const b of s.blocks) { if (b.fire > 0.02 && DEF[b.t].walk && !b.smo) add(95, 'fire', b, 1 + Math.ceil(b.fire * 2)); if (b.hp < b.mx * 0.985 && b.hp > 0 && !(s.noMetal > 0)) { const at = DEF[b.t].walk ? b : b.nb.map(q => q[0]).find(q => DEF[q.t].walk); if (at === b) add(war ? 50 : 62, 'fix', b, Math.min(4, Math.ceil((1 - b.hp / b.mx) * b.kg * 0.4 / 150 / (s.per || 1))), 1); } }
  if (s.noMetal > 0) s.noMetal--;
  for (const g of s.guns) { const d = DEF[g.t]; if (!d.ammo || g.line > 0) continue; const cap = rackCap(g), lack = 1 - (g.rack || 0) / cap; if (lack > 0.15 && s.stock[RI[d.ammo]] > 1) add((war ? 84 : 44) + lack * 6, 'ammo', g, Math.min(6, Math.ceil(lack * cap / 70 / (s.per || 1)) + 1), RI[d.ammo]); }
  for (const b of s.posts) { const d = DEF[b.t]; if (d.auto + s.aux.robo >= 1) continue; const pr = b === s.core ? 90 : d.wpn ? (war ? 86 : 0) : d.gen ? 72 : d.F ? 66 : d.med ? (F.some(f => f.job && f.job.k === 'med') ? 80 : 20) : d.mach || d.yard ? 48 : 40; if (pr) add(pr, 'post', b, needs(b)); }
  if (s.fixed) for (const b of s.mach) if (b.rec && b.belt < 30) add(34, 'cart', b, 2, b.rec.in[0][0]);
  J.sort((a, b) => b[0] - a[0]); const src = r => { const L = s.mags.length && (r === RI.shell || r === RI.slug || r === RI.missile || r === RI.heavy || r === RI.torpedo) ? s.mags : s.depots; return L.length ? L.filter(b => DEF[b.t].walk) : s.core ? [s.core] : []; };
  for (const [pr, k, b, o] of J.slice(0, 80)) { let best = null, bd = 1e8; const kind = k === 'fire' ? 'f' : k === 'fix' ? 'x' : k === 'post' ? 'p' : 'c', dest = DEF[b.t].walk ? b : null; const goal = dest || (b.nb.map(q => q[0]).find(q => DEF[q.t].walk)); if (!goal) continue;
    for (const f of F) { if (f.c || (f.job && (f.pr || 0) >= pr - 12)) continue; if (f.bot ? !BOT[f.bot].does.includes(kind) || s.charge < 5 : f.hp < 0.3 || f.o < 0.4 || f.brk) continue; const d = reach(s, f.b, goal) + (f.job ? 4 : 0) + (k === 'post' && !f.bot && ((DEF[b.t].wpn && f.role === 'gunner') || (b === s.core && f.role === 'pilot') || ((DEF[b.t].gen || DEF[b.t].F) && f.role === 'engineer')) ? -6 : 0) - (f.bot ? 5 : skill(f, skFor(k, b) || 'haul') * 0.7) + (k === 'fire' && !f.bot ? (f.tr.includes('burnt') ? 14 : f.tr.includes('brave') ? -8 : 0) : 0); if (d < bd) { bd = d; best = f; } }
    if (!best) continue; if (k === 'ammo' || k === 'cart' || k === 'fix') { const L = src(k === 'fix' ? RI.frame : o), a = near(best, L); if (!a) continue; go(best, k, a, { to: goal, on: b, r: o }); } else go(best, k, goal); best.pr = pr; if (k === 'fire') best.pr = 99; }
}
// ---- fire: needs heat, something to burn and oxygen. It spreads through open doors, and open space puts it out ----------------------------
export function fires(s, dt) {
  s.clock = (s.clock || 0) + dt; let war = s.cmd.fire & 5 ? 12 : 0, n = 0; for (const b of s.blocks) { const lost = b.hpl === undefined ? 0 : (b.hpl - b.hp) / b.mx; if (lost > 0.004) war = 20; if (b.air) { const O = o2(b); if (b.air.h2 > 1) { const J = spark(b, b.fire > 0.05 || lost > 0.01 || b.T > 900); if (J > 1e5) (s.bangs = s.bangs || []).push([b.x, b.y, J]); } if (!b.fire && O > 9 && ((lost > 0.05 && hash(b.i, Math.floor(s.clock * 10), 6) < Math.min(0.5, lost * 1.4)) || b.T > 1150)) b.fire = 0.12; if (b.fire > 0) { n++; const g = O > 9 ? (O - 9) / 12 * 0.045 : -0.5; b.fire = clamp(b.fire + (g - (s.aux ? Math.min(0.2, s.aux.fire * 0.03) : 0)) * dt, 0, 1); const mol = Math.min(b.air.o2, b.fire * b.k * 5 * dt); b.air.o2 -= mol; b.air.co2 += mol * 0.8; b.air.smoke += mol * 0.16; b.heat = (b.heat || 0) + b.fire * b.k * 1.4 * dt; (s.wounds = s.wounds || []).push([b, b.fire * b.k * 0.035 * dt]); if (b.fire > 0.5) for (const [o] of b.nb) if (o.air && !o.fire && o2(o) > 9 && hash(o.i, Math.floor(s.clock * 10), 7) < dt * 0.05) o.fire = 0.08; } } }
  s.nfire = n; s.alert = Math.max(war, (s.alert || 0) - dt);
}
// ---- smothering: a fire dies when its oxygen is gone. The room is shut, its valves take the oxygen back into the tanks and let nitrogen in;
// without nitrogen the room is pumped empty. Only when the walls no longer glow does it get its air back. People are warned out first
export function smother(s, dt) {
  if (s.nosup) return; for (const b of s.rooms) {
    const z = b.smo; if (!z) { if (!(b.fire > 0.14)) { b.burn = 0; continue; } b.burn = (b.burn || 0) + dt; const who = (s.folk || []).some(f => !f.bot && f.hp > 0 && f.b === b); if (b.burn < (who ? 7 : 2) || s.charge < 5) continue;
      const need = 101e3 * b.air.V / RT * KG.n2, gas = s.free || s.stock[RI.nitrogen] > need * 0.6 ? 'inert' : 'void'; b.smo = { was: b.atm || null, t: 0, gas }; b.atm = gas; (s.news = s.news || []).push(`fire in the ${DEF[b.t].n}: doors shut, ${gas === 'inert' ? 'nitrogen in, oxygen out' : 'no nitrogen left, the air is pumped out'}`); continue; }
    if (b.atm !== z.gas) { b.smo = null; continue; } z.t = b.fire > 0 || b.T > 620 ? 0 : z.t + dt; if (z.t > 5) { b.atm = z.was || undefined; b.smo = null; b.burn = 0; (s.news = s.news || []).push(`the fire in the ${DEF[b.t].n} is out: fresh air goes in`); } }
}
export const after = s => { for (const b of s.blocks) b.hpl = b.hp; };
// gardens turn what people breathe out into food and oxygen; splitters turn water into oxygen and hydrogen
export function grow(s, dt) {
  for (const b of s.green) { const d = DEF[b.t], q = Math.min(1, b.feed) * live(b) * (b.man || 1); if (d.grow && b.air) { const mol = Math.min(b.air.co2, d.grow * b.k * q * 0.09 * dt); b.air.co2 -= mol; b.air.o2 += mol; s.stock[RI.food] += mol * 0.03; }
    if (d.o2gen) { let room = 0; for (const t of s.tanks[1]) room += t.cap - t.q; if (room <= 1) continue; const o = Math.min(room, d.o2gen * b.k * q * dt), w = d.dry ? 0 : o * 1.125; if (d.dry) { if (b.dry === undefined) b.dry = 240 * b.k; if (b.dry <= 0) continue; b.dry -= o; } else if (s.stock[RI.water] < w || s.charge < o * 18) continue; s.stock[RI.water] -= w; if (w) s.charge -= o * 18; let left = o; for (const t of s.tanks[1]) { const f = Math.min(left, t.cap - t.q); t.q += f; left -= f; } if (w) { left = o * 0.125; for (const t of s.tanks[0]) { const f = Math.min(left, t.cap - t.q); t.q += f; left -= f; } } } }
}
// people breathe where they stand: 0.84 kg of oxygen a day, on the 40-to-1 clock
export function breathe(s, dt, clock) { const mol = 0.84 / 86400 * clock * dt / 0.032 * (s.per || 1); for (const f of s.folk || []) if (!f.bot && f.safe && f.b.air) { const a = f.b.air, m = Math.min(a.o2, mol); a.o2 -= m; a.co2 += m * 0.85; } }
export const dumpFolk = s => s.folk ? s.folk.map(f => [f.id, f.bot, f.b.i, +f.x.toFixed(2), +f.y.toFixed(2), +f.hp.toFixed(2), +f.o.toFixed(2), +f.food.toFixed(2), +f.rest.toFixed(2), +f.fun.toFixed(2), f.c ? [f.c[0], +f.c[1].toFixed(1)] : 0, f.hut || 0, f.bot || s.team !== 1 ? 0 : dumpLife(f), +(f.sv || 0).toFixed(3)]) : undefined;
export function loadFolk(s, L) { s.folk = []; if (!L) return; for (const q of L) { const b = s.byI.get(q[2]); if (!b) continue; s.nf = q[0] - 1; const f = one(s, b, q[1]); [f.x, f.y, f.hp, f.o, f.food, f.rest, f.fun] = q.slice(3, 10); f.c = q[10] || null; if (f.c) { s.stock[f.c[0]] += f.c[1]; f.c = null; } f.hut = q[11]; loadLife(f, q[12]); f.sv = q[13] || 0; s.folk.push(f); } s.nf = L.reduce((a, q) => Math.max(a, q[0]), 0); }
export const partDump = b => { const o = {}; if (b.T !== undefined) o.T = Math.round(b.T); if (b.rack !== undefined) o.r = +b.rack.toFixed(1); if (b.fire) o.f = +b.fire.toFixed(2); if (b.rods !== undefined) o.u = +b.rods.toFixed(4); if (b.dry !== undefined) o.d = +b.dry.toFixed(1); if (b.atm) o.a = b.atm; if (b.smo) o.z = [b.smo.was, b.smo.gas]; if (b.Ta !== undefined) o.A = Math.round(b.Ta); if (b.want !== undefined) o.W = Math.round(b.want); return o; };
export const partLoad = (b, o) => { if (!o) return; if (o.T) b.T = o.T; if (o.r !== undefined) b.rack = o.r; if (o.f) b.fire = o.f; if (o.u !== undefined) b.rods = o.u; if (o.d !== undefined) b.dry = o.d; if (o.a) b.atm = o.a; if (o.z) b.smo = { was: o.z[0], t: 0, gas: o.z[1] }; if (o.A) b.Ta = o.A; if (o.W) b.want = o.W; };
void RES; void UNIT;
