// sim/ship: ships and stations as rigid bodies made of polygons (structure), each filled with a function. Mass, centre of mass, inertia and
// thrust torque come from the blocks and what is in them. Also here: power, heat, tanks and the air the crew breathes.
import { lines, swing, gap } from './lines.js';
import { boost, gamma } from './flight.js';
import { CLOCK, DEF, T, RES, RI, UNIT, blockKg, blockHp } from './data.js';
import { dumpGoods, dumpStock, loadGoods } from './goods.js';
import { locked, mix, spill, valves, part, dumpAir, loadAir } from './gas.js';
import { fit, power, heat, crew, fires, smother, after, grow, breathe, share, dumpFolk, loadFolk, partDump, partLoad } from './aboard.js';
import { area, centroid, gyr, inside, inrad, join, edge } from './shape.js';
import { nodeAt, heal, dumpLat, loadLat } from './lattice.js';
import { clamp, angDiff, TAU } from './util.js';
export const G0 = 9.80665, RG = 8.314, SIGMA = 5.67e-8;
const AIRV = 8;                                                       // m3 in 4 m2 of pressurised structure
export const N2 = 0.79 * 101325 * AIRV / (RG * 295), O2 = 0.21 * 101325 * AIRV / (RG * 295);
let pid = 1; const HARD = { gun: 1, rail: 1, missile: 1, beam: 1, pdc: 1, mine: 1, drill: 1, spit: 1 };
// a part: t function, p polygon (ship frame, m), m metal, r direction; k = area in units of 4 m2 and scales everything it does
export const block = ([t, p, m = 0, r = 0]) => { const A = area(p), [x, y] = centroid(p), k = A / UNIT, d = DEF[t], b = { i: pid++, t, p, m, r, x, y, A, k, g2: gyr(p, x, y), ri: inrad(p, x, y), kg: blockKg(t, k, m), mx: blockHp(t, k, m), cd: 0, lv: 0 }; b.hp = b.mx; if (d.tank !== undefined) { b.cap = d.cap * k; b.q = b.cap; } if (d.air) b.air = { n2: N2 * k, o2: O2 * k, co2: 0, h2: 0, ar: 0, smoke: 0, V: AIRV * k }; if (HARD[d.wpn]) b.size = Math.min(6, k); return b; };
export const plan = b => [b.t, b.p, b.m, b.r0 ?? b.r];
// one part torn in two: each piece keeps its share of what was inside
export const clone = (b, f) => { const c = { ...b, i: pid++, nb: [], ex: b.ex, blown: b.blown }; if (b.q !== undefined) c.q = b.q * f; if (b.rack) c.rack = b.rack * f; if (b.air) { c.air = {}; for (const q in b.air) c.air[q] = b.air[q] * f; } return c; };
export const keepOf = (b, f) => { if (b.q !== undefined) b.q *= f; if (b.rack) b.rack *= f; if (b.air) for (const k in b.air) b.air[k] *= f; };
export const pressure = a => (a.n2 + a.o2 + a.co2 + a.h2 + a.ar + a.smoke) * RG * 295 / a.V;   // Pa
export const pO2 = a => a.o2 * RG * 295 / a.V, pCO2 = a => a.co2 * RG * 295 / a.V;
// what a torn tank lets go at once, joule: the gas over the cold liquid, a twentieth of the tank at five atmospheres. Alone in a vacuum there is nothing for it to burn with
export const cushion = (tank, kg) => 0.05 * kg / (tank === 0 ? 71 : 1141) * 5e5 / 0.4;
export const tankMPa = b => { const h = DEF[b.t].tank === 0; return b.q / (8 * (b.k0 || b.k)) / (h ? 0.002016 : 0.032) * RG * (h ? 60 : 150) / 1e6; };

let made = 0; export const recount = () => { pid = 1; made = 0; };     // parts are numbered through the whole process, and the numbers steer the dice. A test that plays the same fight twice starts the count again
export function makeShip(id, blocks, o = {}) {
  const s = { id, team: 0, owner: '', name: 'ship', role: '', x: 0, y: 0, vx: 0, vy: 0, a: 0, w: 0, blocks: blocks.map(block), design: blocks.map(b => [b[0], b[1], b[2] || 0, b[3] || 0]), cmd: { fx: 0, fy: 0, aim: null, assist: true, fire: 0, tx: 0, ty: 0 },
    stock: new Float64Array(RES.length), charge: 0, T: 320, ver: 0, seed: (made++ * 0.618) % 1, crew: 0, crewHp: 1, fixed: false, dead: false, com: null, ext: null, ...o };
  rebuild(s); s.charge = s.store; s.crew = o.crew !== undefined ? o.crew : s.berths; return s;
}
// the machinery a ship can be fought from when its bridge is gone
export const conn = b => DEF[b.t].gen > 20 && !(b.f < 0.5);
const CELL = 2, ck = (x, y) => (x + 512) * 1024 + y + 512;
export function rebuild(s) {
  s.byI = new Map(); s.map = new Map(); s.thr = []; s.jets = []; s.guns = []; s.tanks = [[], []]; s.rooms = []; s.mach = []; s.grabs = []; s.yards = []; s.gens = []; s.green = []; s.core = null; s.ver++;
  let gen = 0, store = 0, rad = 0, wheel = 0, hold = 0, mag = 0, life = 0, berths = 0;
  for (const b of s.blocks) { s.byI.set(b.i, b); const d = DEF[b.t], k = b.k; if (d.gen) gen += d.gen * k; if (d.store) store += d.store * k; if (d.rad) rad += d.rad * k; if (d.wheel) wheel += d.wheel * k; if (d.hold) hold += d.hold * k; if (d.mag) mag += d.mag * k; if (d.life) life += d.life * k; if (d.crew) berths += d.crew * k;
    if (d.F) s.thr.push(b); if (d.rcs) s.jets.push(b); if (d.wpn) s.guns.push(b); if (d.tank !== undefined) s.tanks[d.tank].push(b); if (d.air) s.rooms.push(b); if (d.mach) s.mach.push(b); if (d.grab) s.grabs.push(b); if (d.yard) s.yards.push(b); if (d.gen) s.gens.push(b); if (d.grow || d.o2gen) s.green.push(b); if ((b.t === T.core || b.t === T.heart) && (!s.core || b.k > s.core.k)) s.core = b;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let i = 0; i < b.p.length; i += 2) { x0 = Math.min(x0, b.p[i]); x1 = Math.max(x1, b.p[i]); y0 = Math.min(y0, b.p[i + 1]); y1 = Math.max(y1, b.p[i + 1]); } for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) for (let y = Math.floor(y0 / CELL); y <= Math.floor(y1 / CELL); y++) { const q = ck(x, y), L = s.map.get(q); if (L) L.push(b); else s.map.set(q, [b]); } }
  if (s.core) s.aft = false; else if (s.aft) for (const b of s.gens) if (conn(b) && (!s.core || b.k > s.core.k)) s.core = b;     // the bridge is lost: orders are given from the largest reactor
  Object.assign(s, { gen, store: store + 40 + gen * 2, radA: rad + 60, wheel, hold, mag: mag + s.guns.reduce((a, b) => a + 400 * b.k, 0), life, berths: Math.min(s.people || 1e9, Math.max(berths > 0 ? 1 : 0, Math.round(berths))) });
  join(s.blocks); s.links = []; for (const b of s.rooms) for (const [n, l] of b.nb) if (DEF[n.t].air && b.i < n.i && l > 0.5) s.links.push([b, n]);
  fit(s); mass(s);
  // contact points: corners and long edges that border space
  const seen = new Set(), pts = [], put = (x, y, b) => { const q = Math.round(x * 5) * 65536 + Math.round(y * 5); if (!seen.has(q)) { seen.add(q); pts.push([x, y, b]); } }; for (const b of s.blocks) for (const e of b.ex) { const E = edge(b.p, e), n = Math.max(1, Math.ceil(E.l / 2)); for (let i = 0; i <= n; i++) put(E.x0 + (E.x1 - E.x0) * i / n, E.y0 + (E.y1 - E.y0) * i / n, b); }
  s.pts = pts;
}
// what the air in a room weighs, from its moles: a ship that loses its air is lighter by just that much
export const airKg = a => a.n2 * 0.028 + a.o2 * 0.032 + a.co2 * 0.044 + a.h2 * 0.002 + a.ar * 0.04 + a.smoke * 0.03;
// mass properties: blocks, propellant in its tanks, the air in its rooms, cargo spread over the holds. Blocks stay put when the centre of mass moves
export function mass(s) {
  let stock = 0; for (let i = 0; i < s.stock.length; i++) stock += s.stock[i]; s.cargo = stock;
  let m = 0, cx = 0, cy = 0; const holds = s.hold > 0 ? stock / s.hold : 0; let nb = 0;
  for (const b of s.blocks) { let kg = b.kg; if (b.q) kg += b.q; if (holds && DEF[b.t].hold) kg += holds * DEF[b.t].hold * b.k; if (b.rack) kg += b.rack; if (b.air) kg += airKg(b.air); b.now = kg; m += kg; cx += kg * b.x; cy += kg * b.y; nb++; }
  if (!nb) { s.m = 0; s.dead = true; return; }
  if (!(m > 0)) { if (!s.com) s.com = [s.blocks[0].x, s.blocks[0].y]; s.m = 1; return; }     // all burnt away: divide() clears it, from where it was
  cx /= m; cy /= m; let I = 0, rad = 0;
  for (const b of s.blocks) { const dx = b.x - cx, dy = b.y - cy; I += b.now * (dx * dx + dy * dy + b.g2); for (let i = 0; i < b.p.length; i += 2) { const r2 = (b.p[i] - cx) ** 2 + (b.p[i + 1] - cy) ** 2; if (r2 > rad) rad = r2; } }
  if (s.com) { const ox = cx - s.com[0], oy = cy - s.com[1], c = Math.cos(s.a), n = Math.sin(s.a), wx = c * ox - n * oy, wy = n * ox + c * oy; s.x += wx; s.y += wy; s.vx -= s.w * wy; s.vy += s.w * wx; if (s.px !== undefined) { s.px += wx; s.py += wy; } }
  s.com = [cx, cy]; s.m = m; s.I = I; s.rad = Math.sqrt(rad) + 0.2; s.massT = 0;
  let jets = 0, tq = s.wheel, fwd = 0, back = 0, side = 0; const L = Math.sqrt(I / m);
  // each drive as a column: the push it gives, and its turning about the centre of mass (scaled to a force by the radius of gyration)
  for (const b of s.thr) { const F = Math.max(1, DEF[b.t].F * b.k * (b.eff === undefined ? 1 : b.eff)), dx = Math.cos(b.r), dy = Math.sin(b.r); b.F = F; b.dx = dx; b.dy = dy; b.tq = ((b.x - cx) * dy - (b.y - cy) * dx) * F; b.c = [dx * F, dy * F, b.tq / L]; b.c2 = b.c[0] ** 2 + b.c[1] ** 2 + b.c[2] ** 2; fwd += Math.max(0, dx) * F; back += Math.max(0, -dx) * F; side += Math.abs(dy) * F / 2; }
  let ji = 0; for (const b of s.jets) { const f = DEF[b.t].rcs * b.k * (b.eff === undefined ? 1 : Math.max(0.1, b.eff)); jets += f; ji += f * (DEF[b.t].isp || 2500); tq += f * Math.hypot(b.x - cx, b.y - cy); } s.jetF = jets; s.jetI = jets ? ji / jets : 2500; s.tq = tq; s.fwd = fwd; s.back = back; s.side = side; s.gyR = L; s.wmax = clamp(Math.sqrt(tq / I) * 1.6, 0.25, 2.2);
}
export const fuel = s => { let q = 0, c = 0; for (const b of s.tanks[0]) { q += b.q; c += b.cap; } return [q, c]; };
export const oxy = s => { let q = 0, c = 0; for (const b of s.tanks[1]) { q += b.q; c += b.cap; } return [q, c]; };
function draw(tanks, kg) { let q = 0; for (const b of tanks) q += b.q; if (q <= 0) return 0; const f = Math.min(1, kg / q); for (const b of tanks) b.q -= b.q * f; return q * f; }
export const worldOf = (s, lx, ly, out) => { const c = Math.cos(s.a), n = Math.sin(s.a), x = lx - s.com[0], y = ly - s.com[1]; out[0] = s.x + c * x - n * y; out[1] = s.y + n * x + c * y; return out; };
export const blockAt = (s, wx, wy) => { const dx = wx - s.x, dy = wy - s.y; if (dx * dx + dy * dy > s.rad * s.rad) return null; const c = Math.cos(s.a), n = Math.sin(s.a); const lx = c * dx + n * dy + s.com[0], ly = -n * dx + c * dy + s.com[1]; if (s.lat) { const i = nodeAt(s.lat, lx, ly); return i < 0 ? null : s.lat.own[i]; } return partAt(s, lx, ly); };
export const partAt = (s, lx, ly) => { const L = s.map.get(ck(Math.floor(lx / CELL), Math.floor(ly / CELL))); if (L) for (const b of L) if (inside(b.p, lx, ly)) return b; return null; };
export const drift = (s, x, y) => [s.vx - s.w * (y - s.y), s.vy + s.w * (x - s.x)];
export function push(s, jx, jy, x, y) { if (s.fixed) return; s.vx += jx / s.m; s.vy += jy / s.m; s.w += ((x - s.x) * jy - (y - s.y) * jx) / s.I; }

// ---- one step of flight -------------------------------------------------------------------------------------------
// cmd: fx, fy in -1..1 in the ship's frame (the pilot), or acc = [ax, ay] world m/s2 (the autopilot); aim = heading or null
export function fly(s, dt) {
  const c = s.cmd, cs = Math.cos(s.a), sn = Math.sin(s.a); s.jl = [0, 0]; s.burn = 0;
  if (s.fixed) { s.vx = s.vy = 0; s.a += s.w * dt; return; }
  const [h2, cap] = s.fq = fuel(s), org = s.core && s.core.t === T.heart, held = !(s.numb > 0 && (s.numb -= dt) > 0), can = held && (h2 > 0 || org) && s.core && !s.dead, on = can && (s.charge > 0 || org);
  let ax = 0, ay = 0, free = [1, 1];
  if (c.acc) { ax = cs * c.acc[0] + sn * c.acc[1]; ay = -sn * c.acc[0] + cs * c.acc[1]; }
  else { const rx = s.vx - (c.rvx || 0), ry = s.vy - (c.rvy || 0), lvx = cs * rx + sn * ry, lvy = -sn * rx + cs * ry; if (c.fx) { ax = c.fx * 1e4; free[0] = 0; } if (c.fy) { ay = c.fy * 1e4; free[1] = 0; }
    if (c.assist) { if (free[0]) ax = -lvx * 1.5; if (free[1]) ay = -lvy * 1.5;
      // parked: hold the place, not only the speed, or the pull of the collector walks the ship away
      if (free[0] && free[1] && !c.rvx && !c.rvy && lvx * lvx + lvy * lvy < 9) { if (!s.park) s.park = [s.x, s.y]; const px = clamp(s.park[0] - s.x, -4, 4) * 0.5, py = clamp(s.park[1] - s.y, -4, 4) * 0.5; ax += cs * px + sn * py; ay += -sn * px + cs * py; } else s.park = null; } else s.park = null; }
  let Fx = 0, Fy = 0, Tq = 0, mdot = 0, ox = 0, top = 0; const wx = ax * s.m, wy = ay * s.m, W = Math.hypot(wx, wy), dead = 0.03 * s.m, main = on && W > (c.acc || !free[0] || !free[1] ? dead : Math.max(dead, s.jetF * 0.8));
  // heading: a rate that can still be stopped in the angle that is left, then a torque towards that rate
  let wT = 0; if (c.aim !== null && c.aim !== undefined) { const e = angDiff(c.aim, s.a), al = s.tq / s.I * 0.55; wT = Math.sign(e) * Math.min(s.wmax, Math.sqrt(2 * al * Math.abs(e)), Math.abs(e) * 5); } else if (c.rot) wT = c.rot * s.wmax;
  const pw = s.charge > 0 || org ? 1 : 0.15, needT = held && !s.dead && s.core ? (wT - s.w) * s.I * 9 : 0;
  // drives point anywhere, so ask which mix of them comes closest to the push and the turn that is wanted. A few sweeps of
  // coordinate descent, started from the last answer, settle it in microseconds
  if (s.thr.length) {
    const T3 = clamp(needT, -s.tq * 0.2, s.tq * 0.2) / s.gyR; let r0 = main ? wx : 0, r1 = main ? wy : 0, r2 = main ? T3 : 0; const cap = main ? 1 : 0; for (const b of s.thr) { b.l0 = cap ? b.want || 0 : 0; r0 -= b.c[0] * b.l0; r1 -= b.c[1] * b.l0; r2 -= b.c[2] * b.l0; }
    if (main) for (let k = 0; k < 4; k++) for (const b of s.thr) { const g = (r0 * b.c[0] + r1 * b.c[1] + r2 * b.c[2]) / b.c2, l = clamp(b.l0 + g - 0.012, 0, 1), d = l - b.l0; if (d) { b.l0 = l; r0 -= b.c[0] * d; r1 -= b.c[1] * d; r2 -= b.c[2] * d; } }
    for (const b of s.thr) { b.want = b.l0; b.lv += (b.l0 - b.lv) * Math.min(1, dt * (b.l0 > b.lv ? 9 : 13)); if (b.lv < 0.002) { b.lv = 0; continue; } const f = b.F * b.lv; Fx += b.dx * f; Fy += b.dy * f; Tq += b.tq * b.lv; { const D = DEF[b.t], q = f / (D.isp * G0); if (D.ox) { ox += q * D.ox / (1 + D.ox); mdot += q / (1 + D.ox); } else mdot += q; b.heat = (b.heat || 0) + b.lv * b.k * 2.2 * dt; } if (b.lv > top) top = b.lv; }
  }
  s.top = top;
  if (on) { const jx = clamp(wx - Fx, -s.jetF, s.jetF), jy = clamp(wy - Fy, -s.jetF, s.jetF); if (Math.abs(jx) > dead * 0.3) { Fx += jx; mdot += Math.abs(jx) / (2500 * G0); s.jl[0] = jx / (s.jetF || 1); } if (Math.abs(jy) > dead * 0.3) { Fy += jy; mdot += Math.abs(jy) / (2500 * G0); s.jl[1] = jy / (s.jetF || 1); } }
  if (held && !s.dead && s.core) Tq += clamp(needT - Tq, -s.tq * pw, s.tq * pw);
  if (mdot > 0 && !org) { s.burn = mdot; draw(s.tanks[0], mdot * dt); if (ox > 0) { const got = draw(s.tanks[1], ox * dt), sh = 1 - got / (ox * dt); if (sh > 0.01) for (const b of s.thr) if (DEF[b.t].ox) { const f = b.F * b.lv * sh; Fx -= b.dx * f; Fy -= b.dy * f; } } }
  if (s.ext) { s.vx += s.ext[0] / s.m * dt; s.vy += s.ext[1] / s.m * dt; s.ext = null; }
  { const k = dt / (s.m * gamma(s.vx, s.vy)); boost(s, (cs * Fx - sn * Fy) * k, (sn * Fx + cs * Fy) * k); } s.w += Tq / s.I * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.a += s.w * dt; s.acc = Math.hypot(Fx, Fy) / s.m;
}
export const use = (s, MJ, b) => { if (s.charge < MJ) return false; s.charge -= MJ; if (b) b.heat = (b.heat || 0) + MJ * 0.35; else s.heat = (s.heat || 0) + MJ * 0.35; return true; };

// ---- power, heat, air, tanks: ten times a second --------------------------------------------------------------------
export function systems(s, dt, ev) { s.beat = (s.beat || 0) + 1;
  if (!s.m) return; if (s.dead) return adrift(s, dt, ev); const org = s.core && s.core.t === T.heart;
  if (org) { for (const b of s.blocks) { if (b.hp < b.mx) { b.hp = Math.min(b.mx, b.hp + b.mx * 0.006 * dt); if (s.lat && b.hp / b.mx - (b.gr || 0) > 0.04) { b.gr = b.hp / b.mx; heal(s, b); } } } s.charge = s.store; return; }
  lines(s, dt, ev); fires(s, dt); smother(s, dt); power(s, dt, draw); heat(s, dt);
  leaks(s, dt, ev); air(s, dt, ev); if (s.green.length) grow(s, dt); crew(s, dt, ev); after(s);
}
// a piece that broke off has no crew and no power, but gas does not know that: its tanks and rooms empty through the torn side and push it, it keeps
// its heat and shines it away. When nothing is left to leak it only cools
function adrift(s, dt, ev) {
  if (s.blocks[0] && s.blocks[0].T === undefined) for (const b of s.blocks) b.T = s.T || 320; if (s.heatL) heat(s, dt); if (s.spent === s.blocks.length) return;
  if (s.tanks) leaks(s, dt, ev); if (s.rooms && s.links) air(s, dt, ev, true); else for (const b of s.rooms || []) b.wind = 0; let left = 0; for (const b of s.rooms || []) if (gap(b) > 0.0012) left += pressure(b.air) > 60 ? 1 : 0; for (const k of [0, 1]) for (const b of s.tanks && s.tanks[k] || []) if ((b.hole || 0) > 0.02 && b.q > 1) left++; if (!left && (s.beat % 60) === 0) s.spent = s.blocks.length;
}
function leaks(s, dt, ev) {
  // tanks: the pipes level them; a holed tank vents and the jet pushes the ship
  for (let k = 0; k < 2; k++) { let q = 0, c = 0; for (const b of s.tanks[k]) { q += b.q; c += b.cap; } for (const b of s.tanks[k]) { b.q += (q * b.cap / c - b.q) * Math.min(1, dt * 0.5); const A = (b.hole || 0) * (DEF[b.t].seal || 1); if (A > 0.02 && b.q > 1) { const kg = Math.min(b.q, b.q * (1 - Math.exp(-Math.min(0.16, A * 0.05) * dt))); b.q -= kg; vent(s, b, kg * (k ? 110 : 320), ev, k ? 1 : 0, kg / dt);      // some of it goes inwards, and hydrogen in a room full of air only waits for a spark
      for (const [o] of b.nb) if (o.air && (o.hole > 0.02 || o.hp < o.mx * 0.8) && part(o.air, k ? 'o2' : 'h2') < 45) { o.air[k ? 'o2' : 'h2'] += Math.min(kg * 0.06, 0.05 * o.k * dt) / (k ? 0.032 : 0.002); break; } } } }
}
function vent(s, b, J, ev, gas, rate) {   // J = momentum kg m/s. The jet leaves through the open side
  let E; if (b.hx !== undefined) { let nx = b.hx - b.x, ny = b.hy - b.y, l = Math.hypot(nx, ny); if (l < 0.3) { nx = b.x - s.com[0]; ny = b.y - s.com[1]; l = Math.hypot(nx, ny) || 1; } E = { nx: nx / l, ny: ny / l, mx: b.hx, my: b.hy }; } else if (b.ex.length) E = edge(b.p, b.ex[0]); else { const nx = b.x - s.com[0], ny = b.y - s.com[1], l = Math.hypot(nx, ny) || 1; E = { nx: nx / l, ny: ny / l, mx: b.x, my: b.y }; } const c = Math.cos(s.a), n = Math.sin(s.a), dx = c * E.nx - n * E.ny, dy = n * E.nx + c * E.ny, w = worldOf(s, E.mx, E.my, [0, 0]);
  push(s, -dx * J, -dy * J, w[0], w[1]); if (ev) ev.push(['vent', +(w[0] + dx).toFixed(1), +(w[1] + dy).toFixed(1), +(s.vx + dx * 60).toFixed(1), +(s.vy + dy * 60).toFixed(1), gas, +Math.min(9, rate).toFixed(1)]);
}
// air, per pressurised block, in moles. Doors equalise neighbours and shut when one side has lost its pressure
function air(s, dt, ev, dead = false) {
  if (!s.rooms.length) return; let n = 0;
  for (const [a, b] of s.links) { if (locked(a, b)) continue; const pa = pressure(a.air), pb = pressure(b.air), o = swing(s, a, b, pa, pb, dt); if (o < 0.5) n++; if (o < 0.01) continue; const g = Math.min(0.45, dt * (2 + (s.aux ? s.aux.duct * 0.4 : 0)) * o); if (g > 0) { mix(a.air, b.air, g); const P = Math.abs(pa - pb); if (P > 3e4) { const l = pa > pb ? b : a; l.gust = Math.max(l.gust || 0, P * o); } } }
  s.shut = n; let co2 = 0, o2 = 0, p = 0;
  for (const b of s.rooms) { b.wind = 0; const a = b.air, open = gap(b); if (open > 0.0012) { const P = pressure(a); if (P > 50) {     // choked flow through the hole: Cd A P / sqrt(T) for air
      const A = open * (DEF[b.t].seal || 1) * (s.aux && s.aux.patch ? 0.35 : 1), tot = a.n2 + a.o2 + a.co2 + a.h2 + a.ar + a.smoke, kg = Math.min(tot * 0.029, 0.0404 * 0.7 * A * P / Math.sqrt(295) * dt), f = kg / 0.029 / tot; spill(a, f); b.wind = A * P / 1e5; vent(s, b, kg * 500, ev, 2, kg / dt); } } }
  if (dead) return;
  // people: 0.84 kg of oxygen a day each, 1.0 kg of CO2 out, on the 40-to-1 clock, breathed where the pressure is
  const ok = s.rooms.filter(b => pressure(b.air) > 40e3 && pO2(b.air) > 8e3); s.refuge = ok.length;
  breathe(s, dt, CLOCK);
  // life support: scrubs CO2, tops oxygen up from the tanks to 21 kPa. It needs power
  let L = 0; for (const b of s.rooms) if (DEF[b.t].life) L += DEF[b.t].life * b.k * Math.min(1, b.feed) * Math.min(1, b.hp / b.mx * 1.2) * Math.min(1, b.man || 1); s.lifeNow = L; valves(s, dt, Math.min(1 / dt, L / Math.max(1, s.rooms.length) * 0.12), draw);
  for (const b of ok) { o2 += pO2(b.air); co2 += pCO2(b.air); p += pressure(b.air); } const k = ok.length || 1; s.air = [p / k, o2 / k, co2 / k];
}

// ---- magazines, damage -------------------------------------------------------------------------------------------
export const AMMO = ['shell', 'slug', 'missile'];
export function ammoCap(s, k) { return s.mag * share(s, k); }
export function takeAmmo(s, k, kg, g) { if (s.free) return true; if ((g.rack || 0) < kg) return false; g.rack -= kg; return true; }
export function islands(s) {
  const seen = new Set(), out = [], order = s.core && s.blocks.includes(s.core) ? [s.core, ...s.blocks] : s.blocks;
  for (const b0 of order) { if (seen.has(b0)) continue; const isl = [b0], q = [b0]; seen.add(b0); while (q.length) { const b = q.pop(); for (const [n] of b.nb) if (!seen.has(n)) { seen.add(n); isl.push(n); q.push(n); } } out.push(isl); }
  return out;
}
export const dumpShip = s => ({ id: s.id, pp: s.people, team: s.team, owner: s.owner, name: s.name, role: s.role, p: [s.x, s.y, s.vx, s.vy, s.a, s.w], l: dumpLat(s), b: s.blocks.map(b => [b.t, b.p, b.m, b.r0 ?? b.r, b.i, +b.hp.toFixed(2), b.q === undefined ? -1 : +b.q.toFixed(1), b.air ? dumpAir(b.air) : 0, partDump(b)]), folk: dumpFolk(s), goods: dumpGoods(s), d: s.design, k: dumpStock(s), c: +s.charge.toFixed(1), T: +s.T.toFixed(1), crew: s.crew, ch: +s.crewHp.toFixed(3), fixed: s.fixed, debris: s.debris, free: s.free, job: s.job, on: s.on, order: s.order, home: s.home, queue: s.queue, targets: s.targets, refit: s.refit, slip: s.slip, aft: s.aft || undefined, numb: s.numb > 0 ? +s.numb.toFixed(2) : undefined, best: s.bestM ? [Math.round(s.bestM), s.bestG, s.bk ? 1 : 0, s.told ? 1 : 0] : undefined });
export function loadShip(o) {
  const s = makeShip(o.id, o.b.map(b => b.slice(0, 4)), { people: o.pp, team: o.team, owner: o.owner, name: o.name, role: o.role, fixed: o.fixed, crew: o.crew }); o.b.forEach((q, i) => { const b = s.blocks[i]; b.i = q[4]; pid = Math.max(pid, q[4] + 1); b.hp = q[5]; if (q[6] >= 0) b.q = q[6]; if (q[7]) loadAir(b.air, q[7]); partLoad(b, q[8]); }); s.aft = !!o.aft; s.numb = o.numb || 0; loadGoods(s, o.goods); s.byI = new Map(s.blocks.map(b => [b.i, b]));
  s.design = o.d; o.k.forEach((v, i) => { s.stock[i] = v; }); s.com = null; if (o.l) { loadLat(s, o.l); rebuild(s); } else if (s.aft) rebuild(s); s.com = null; mass(s); [s.x, s.y, s.vx, s.vy, s.a, s.w] = o.p; s.charge = o.c; s.T = o.T; s.T0 = undefined; if (o.folk) loadFolk(s, o.folk); s.crewHp = o.ch; for (const k of ['debris', 'free', 'job', 'on', 'order', 'home', 'queue', 'targets', 'refit', 'slip']) if (o[k] !== undefined) s[k] = o[k]; if (!s.core || s.debris) s.dead = true; if (o.best) { [s.bestM, s.bestG] = o.best; s.bk = !!o.best[2]; s.told = !!o.best[3]; } return s;
}
