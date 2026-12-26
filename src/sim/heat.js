// sim/heat: where every watt aboard ends up. Each part has a temperature of its own. Each room has air with the heat capacity of the
// moles really in it, warmed by the walls and by the people in it, and traded with the next room through whatever the door is doing.
// The coolant is a real fluid: so many kilograms a second, set by the pumps and by how thick the pipe is, cold out of the radiators,
// hot back into them. A part far down a thin pipe gets little; a part behind a cut pipe gets none and cooks. Radiators shine sigma A
// T^4 at the temperature of the coolant that reaches them. Nothing here is solved by hand-waving: what is made, plus the change in
// what is stored, equals what is shone away plus what is blown overboard, and sim/heat checks it every beat (s.heatErr).
import { DEF, RI } from './data.js';
import { BIT, door } from './lines.js';
import { GAS, press } from './gas.js';
import { clamp } from './util.js';
import { SIGMA, RGAS, LAW } from '../matter/law.js';

// every number here comes out of matter/law: steel holds and shines what steel holds and shines, water carries what water carries
const SPACE = 3.5, SUN0 = 1361, SKIN_E = LAW.composite.em, ABS = LAW.aluminium.ab, CPS = LAW.steel.cp;   // sky, sunlight here; the skin is white over foil, so it shines well and takes little sun; J/kg/K of structure
const CPC = LAW.water.cp, CVA = LAW.air.cp * LAW.air.M - RGAS, LW = LAW.water.Lv + LAW.water.cp * 100, LH2 = LAW.fuel.Lv, LO2 = 2.13e5;   // coolant, air at constant volume, water boiled off, hydrogen, oxygen
const HAIR = 20, HDOOR = 900, KCOND = 150;           // room air against its own walls W/m2K, an open door W/K, metal carrying heat through a metre of seam W/K
const KF = 40;                                // kg/s of coolant for each MW per kelvin of pipe, at pump 1
const live = b => clamp(Math.min(b.f === undefined ? 1 : b.f, b.hp / b.mx) * 1.25, 0, 1);
const PIPE = [], pipeOf = d => PIPE[d.i] !== undefined ? PIPE[d.i] : (PIPE[d.i] = d.pipe !== undefined ? d.pipe : d.gen ? 0.9 : d.F ? 0.6 : d.air ? 0.04 : d.g === 'hull' ? 0.08 : 0.2);
const COOL = [], coolOf = d => COOL[d.i] !== undefined ? COOL[d.i] : (COOL[d.i] = d.cool !== undefined ? d.cool : d.g === 'hull' ? 0.01 : d.air ? 0.03 : 0.12);
const cmass = d => Math.max(2, coolOf(d) * 140);        // kg of coolant standing in a part, for each unit of area
const FREEZE = 180, LCOOL = LAW.water.Lv;              // below this the fluid sets in the pipe and the pump cannot shift it; what boiling a kilogram of it takes
const wants = d => d.cool !== undefined || d.rad || d.gen || d.F || d.mach || d.wpn || d.comp || d.chill || d.therm || d.pw > 0;   // built with a cooling jacket on it
// how much of the power a part draws comes back out as heat where it stands. Racks of machines give all of it back and that is the whole
// point of them; a motor turns most of it into movement, a radar sends most of it away as radio, a drive throws it out of the bell, an air
// plant carries most of it off in the gas, a lamp shines out through the window. Only a machine working on matter keeps half of it.
const WASTE = [], waste = d => WASTE[d.i] !== undefined ? WASTE[d.i] : (WASTE[d.i] = d.comp ? 1 : d.F ? 0.08 : d.mach || d.yard ? 0.5 : d.see || d.jam || d.radio || d.laser || d.wave || d.field ? 0.2 : 0.1);
const feedOf = b => b.feed === undefined ? 1 : clamp(b.feed, 0, 1);
// two lumps of heat meeting over a conductance, worked out as the exponential it is, so no step size can make it ring
const give = (dT, UA, Ca, Cb, dt) => { const r = UA * (1 / Ca + 1 / Cb); return r > 1e-12 ? dT * UA * (1 - Math.exp(-r * dt)) / r : 0; };
// a surface shining into the sky, held back half a step so T^4 cannot overshoot
const shine = (T, A, dt, C, e = 1) => { if (!(A > 0) || !(T > SPACE)) return 0; const q = SIGMA * e * A * (T ** 4 - SPACE ** 4) * dt; return Math.min(q / (1 + 4 * SIGMA * e * A * T ** 3 * dt / C), C * (T - SPACE) * 0.6); };
export const radW = (T, A) => SIGMA * A * Math.max(0, T ** 4 - SPACE ** 4);     // watts off one square metre of radiator, both sides counted in A
// how fast a body moves and how fast it is hurt by the air it is standing in. A machinery space has no air of its own: whoever stands at
// its console breathes what the rooms around it breathe, not the casing of the machine, so a part with no air counts as cabin air
export const roomT = b => b.Ta === undefined ? 294 : b.Ta;
// and only as much as there is air to carry it: thin air hardly touches a body, which is why a room open to space kills by vacuum, not by heat
const thick = b => b.air ? clamp(press(b.air) / 60, 0, 1) : 0;
export const pace = b => { const T = roomT(b), g = thick(b), q = T > 308 ? clamp(1 - (T - 308) / 34, 0.3, 1) : T < 283 ? clamp(1 - (283 - T) / 34, 0.3, 1) : 1; return 1 - (1 - q) * g; };
export const harm = b => { const T = roomT(b), g = thick(b); return g <= 0 ? 0 : g * (T > 325 ? Math.min(0.05, (T - 325) / 1400) : T < 263 ? Math.min(0.05, (263 - T) / 1400) : 0); };

// ---- the coolant networks: the tree Vitruvian laid, grown out to whatever else touches a pipe ----------------------------------------
function wire(s) {
  if (s.nets && s.netV === s.ver && s.netP === s.pipes) return s.nets;
  s.netV = s.ver; s.netP = s.pipes; const B = s.blocks, G = new Map(), nb = new Map();
  for (const [a, c, g] of s.heatL || []) { G.set(a.i * 1048576 + c.i, g); G.set(c.i * 1048576 + a.i, g); const x = nb.get(a.i), y = nb.get(c.i); if (x) x.push(c.i); else nb.set(a.i, [c.i]); if (y) y.push(a.i); else nb.set(c.i, [a.i]); }
  // every part gets the same set of fields in the same order, once, so that the hot loops below see one shape and not three hundred
  const nets = [], seen = new Set();
  for (const b of B) { const d = DEF[b.t]; b.net = -1; b.nx = -1; b.flow = 0; if (b.Tc === undefined) b.Tc = b.T;
    if (b.Ta === undefined) b.Ta = d.air ? Math.min(b.T, 295) : undefined; if (b.want === undefined) b.want = d.air ? d.grow ? 297 : 294 : undefined;
    if (b.Ca === undefined) b.Ca = 0; if (b.C === undefined) b.C = Math.max(150, b.now || b.kg) * CPS * (d.cp || 1);
    if (b.qa === undefined) b.qa = 0; if (b.glow === undefined) b.glow = 0; if (b.made === undefined) b.made = 0; if (b.skin === undefined) b.skin = 2 * b.A;
    if (b.liv === undefined) b.liv = 1; if (b.useW === undefined) b.useW = 0; if (b.steam === undefined) b.steam = 0; if (b.boil === undefined) b.boil = 0; if (b.duty === undefined) b.duty = d.comp ? 1 : undefined; }
  const build = (roots, up) => {
    const kids = new Map(); if (up) for (const [i, u] of up) { const L = kids.get(u); if (L) L.push(i); else kids.set(u, [i]); }
    const Q = []; for (const i of roots) if (s.byI.get(i) && !seen.has(i)) { seen.add(i); Q.push(i); } if (!Q.length) return;
    const at = new Map(), ord = [], par = [], cap = [], rad = []; let M = 0;
    for (let h = 0; h < Q.length; h++) { const i = Q[h], b = s.byI.get(i); if (!b) continue; const u = up ? up.get(i) : undefined, p = u !== undefined && at.has(u) ? at.get(u) : -1;
      at.set(i, ord.length); ord.push(b); par.push(p); cap.push(p < 0 ? 1e9 : Math.max(0.01, G.get(u * 1048576 + i) || 0.05)); M += cmass(DEF[b.t]) * b.k; if (DEF[b.t].rad) rad.push(b);
      for (const j of kids.get(i) || []) if (!seen.has(j) && s.byI.get(j)) { seen.add(j); Q.push(j); } }
    // whatever else leans on a part of this net and was built to be cooled joins it as a leaf: a server hall beside the pipe run is on it
    for (let h = 0; h < ord.length; h++) { const b = ord[h]; for (const j of nb.get(b.i) || []) { if (seen.has(j)) continue; const o = s.byI.get(j); if (!o || !wants(DEF[o.t])) continue; seen.add(j); at.set(j, ord.length); ord.push(o); par.push(h); cap.push(Math.max(0.01, G.get(b.i * 1048576 + j) || 0.05)); M += cmass(DEF[o.t]) * o.k; if (DEF[o.t].rad) rad.push(o); } }
    let boil = 4000; for (const b of ord) if (coolOf(DEF[b.t]) > 0.05) boil = Math.min(boil, DEF[b.t].Tmax || 1200);    // the thinnest-rated pipe on the run decides what the fluid may be
    const n = ord.length, net = { ord, rad, par: Int32Array.from(par), cap: Float64Array.from(cap), own: new Float64Array(n), need: new Float64Array(n), fl: new Float64Array(n), ua: new Float64Array(n), sc: new Float64Array(n), M0: Math.max(25, M), M: Math.max(25, M), boil, ice: 0, leak: 0, Tb: ord[0].T, Ts: ord[0].T, Tr: ord[0].T };
    ord.forEach((b, i) => { b.net = nets.length; b.nx = i; }); nets.push(net);
  };
  const trees = s.pipes && s.pipes.L ? s.pipes.L.filter(t => t.k === 'cool') : [];
  for (const t of trees) build([...t.src], t.up);
  if (!nets.length) {       // no tree laid yet: one net per lump of touching parts, rooted at a radiator if there is one
    const rad = B.filter(b => DEF[b.t].rad).map(b => b.i), start = rad.length ? rad : B.map(b => b.i);
    for (const r of start) { if (seen.has(r)) continue; const up = new Map(), Q = [r], got = new Set([r]); for (let h = 0; h < Q.length; h++) for (const j of nb.get(Q[h]) || []) if (!got.has(j) && !seen.has(j)) { got.add(j); up.set(j, Q[h]); Q.push(j); } build([r], up); }
  }
  s.doorC = (s.links || []).map(([a, c]) => door(s, a, c));      // the same door record every beat, found once instead of by name
  s.nets = nets; return nets;
}

// ---- one beat ------------------------------------------------------------------------------------------------------------------------
export function thermal(s, dt) {
  const B = s.blocks; if (!B || !B.length || !(dt > 0)) return;
  if (!(s.pump >= 0)) s.pump = 1; if (!(s.fins >= 0)) s.fins = 1;
  // somebody outside wrote to s.T: a dock warming a cold ship, a client told what the server sees, a piece that broke away. Honour it on the
  // structure, never on the air people breathe, and never let an outside hand push a ship past a liveable mean: a dock does not cook a hull
  if (s.T0 !== undefined && s.T !== s.T0 && Number.isFinite(s.T - s.T0)) { const d = Math.min(s.T - s.T0, Math.max(0, 300 - s.T0)); if (d < 0 || d > 0) for (const b of B) b.T += d; }
  const nets = wire(s), per = s.per || 1, sun = s.sun === undefined ? 1 : clamp(s.sun, 0, 8);
  if (!(s.Atot > 0) || s.atotV !== s.ver) { let a = 0; for (const b of B) a += b.A; s.Atot = Math.max(1, a); s.atotV = s.ver; }
  const spread = (s.heat || 0) * 1e6 / Math.max(1, s.m || 1); s.heat = 0;
  let IN = 0, OUT = 0, E0 = 0, E1 = 0, glow = 0;
  // 1. what every part is, and what was put into it since the last beat
  for (const b of B) { const d = DEF[b.t], kg = Math.max(150, b.now || b.kg), C = b.C = kg * CPS * (d.cp || 1); E0 += C * b.T;
    if (b.air) { if (b.Ta === undefined) b.Ta = Math.min(b.T, 295); if (b.want === undefined) b.want = d.grow ? 297 : 294; }
    let J = (b.heat || 0) * 1e6 + spread * kg; b.heat = 0;
    J += (b.useW || 0) * feedOf(b) * 1e6 * waste(d) * dt;       // what a part draws comes back out as heat where it is used, less whatever left the ship as work, light or gas
    const lv = b.liv = live(b), sk = b.skin = 2 * b.A * lv; J += SUN0 * ABS * sun * sk * 0.32 * dt;    // both faces of the plate see space; about a third of them face the star
    IN += J; b.qa = 0; b.glow = 0; b.made = J / dt; b.T += J / C; }
  // 2. people: a hundred watts each, in the room they are standing in
  for (const f of s.folk || []) if (!f.bot && f.b && f.b.air && f.hp > 0 && s.byI.get(f.b.i) === f.b) f.b.qa += 100 * per;
  // 3. the air of every room: moles say what it can hold, the walls and the open doors say where it goes
  for (const b of B) { if (!b.air) continue; const a = b.air; let n = 0; for (const g of GAS) n += a[g] || 0;
    const Ca = b.Ca = Math.max(150, n * CVA); E0 += Ca * b.Ta; IN += b.qa * dt; b.Ta += b.qa * dt / Ca;
    const dT = b.Ta - b.T; if (dT > 0.02 || dT < -0.02) { const q = give(dT, HAIR * b.A * 2 * b.liv, Ca, b.C, dt); b.Ta -= q / Ca; b.T += q / b.C; } }
  { const L = s.links || [], D = s.doorC; for (let i = 0; i < L.length; i++) { const a = L[i][0], c = L[i][1]; if (!a.air || !c.air) continue; const dT = a.Ta - c.Ta; if (dT < 0.02 && dT > -0.02) continue; const q = give(dT, HDOOR * clamp(D[i].o, 0, 1), a.Ca, c.Ca, dt); a.Ta -= q / a.Ca; c.Ta += q / c.Ca; } }
  // the ducts: fans push the air of the whole ship round one header, so a hot room is everybody's warm room. A cut duct leaves a room out
  { let Cs = 0, Es = 0; for (const b of B) if (b.air && !(b.cut & BIT.air)) { Cs += b.Ca; Es += b.Ca * b.Ta; }
    if (Cs > 0) { const f = 1 - Math.exp(-clamp(0.05 + (s.aux ? s.aux.duct : 1) * 0.04, 0, 0.25) * dt), Tm = Es / Cs; for (const b of B) if (b.air && !(b.cut & BIT.air)) b.Ta += (Tm - b.Ta) * f; } }
  // 4. air conditioners: a heat pump out of the room air into the metal, Carnot-limited, paid for out of the batteries
  for (const b of B) { const d = DEF[b.t]; if (!d.acon || !b.air) continue; const duty = clamp((b.Ta - b.want) / 3, 0, 1) * b.liv * feedOf(b); if (duty <= 0.01) continue;
    const q = d.acon * 1e6 * b.k * duty, Tc = Math.max(200, b.Ta), Th = Math.max(Tc + 2, b.T + 10), cop = clamp(0.45 * Tc / (Th - Tc), 0.5, 9), MJ = q / cop * dt / 1e6;
    if (s.charge < MJ) continue; s.charge -= MJ; const J = Math.min(q * dt, Math.max(0, b.Ca * (b.Ta - 250))); b.Ta -= J / b.Ca; b.T += (J + q / cop * dt) / b.C; IN += q / cop * dt; }
  // 5. the coolant, network by network: how much flows where, what it picks up, what the radiators shine away
  let lw = 0, lwT = 0;
  for (const net of nets) { const { ord, par, cap, own, need, fl, ua, sc } = net, n = ord.length;
    // what each part asks for: kilograms a second enough to carry the heat it is making away at a twelve kelvin rise, and to bring
    // whatever it is already holding above the supply back down within the minute. Never more than its own jacket could use
    for (let i = 0; i < n; i++) { const b = ord[i], d = DEF[b.t]; ua[i] = coolOf(d) * b.k * b.liv * 1e6;
      need[i] = own[i] = Math.min(ua[i] / CPC, 0.05 + Math.max(0, (b.made || 0) + (b.T - net.Ts) * b.C / 60) / (CPC * 12)); }
    for (let i = n - 1; i > 0; i--) need[par[i]] += need[i];
    let cR = 0; for (const b of net.rad) cR += pipeOf(DEF[b.t]) * b.k * b.liv; if (!net.rad.length) cR = pipeOf(DEF[ord[0].t]) * ord[0].k; const Mdot0 = Math.max(0.05, cR * KF * s.pump);
    for (let i = 0; i < n; i++) { const b = ord[i], d = DEF[b.t], p = par[i];
      let a = p < 0 ? Math.min(need[i], Mdot0) : Math.min(cap[i] * KF * s.pump * Math.min(b.liv, ord[p].liv), need[i] * sc[p]);   // a torn part passes little and a dead one passes nothing
      if ((b.cut & BIT.cool) || net.ice) a = 0; if (d.therm) a *= clamp(((b.Ta === undefined ? b.T : b.Ta) - (b.want === undefined ? 294 : b.want)) / 4 + 0.12, 0, 1);
      sc[i] = need[i] > 1e-9 ? clamp(a / need[i], 0, 1) : 0; fl[i] = own[i] * sc[i];
      if (!d.rad && b.T <= net.Ts + 1) fl[i] = 0; }      // every branch has its bypass: coolant hotter than the part is let past it, not through it
    const Mcp = net.M * CPC; let Q = 0, mix = 0, mf = 0, cold = 0;
    for (let i = 0; i < n; i++) { const b = ord[i]; b.flow = fl[i]; if (!(fl[i] > 1e-6) || !(ua[i] > 0)) { b.Tc = net.Ts; continue; }
      const k = fl[i] * CPC * (1 - Math.exp(-ua[i] / (fl[i] * CPC))), q = (b.T - net.Ts) * (1 - Math.exp(-k * dt / b.C)) * b.C;
      b.T -= q / b.C; Q += q; b.Tc = net.Ts + q / dt / (fl[i] * CPC); mix += b.Tc * fl[i]; mf += fl[i]; }
    E0 += Mcp * net.Tb; net.Tb += Q / Mcp; net.Tr = mf > 0 ? mix / mf : net.Tb;
    for (const b of ord) { const d = DEF[b.t]; if (!d.chill) continue; const q = d.chill * 1e6 * b.k * b.liv * feedOf(b); if (q <= 0) continue;
      const Tc = Math.max(90, net.Tb - 40), Th = net.Tb + 25, cop = clamp(0.45 * Tc / Math.max(2, Th - Tc), 0.4, 9), MJ = q / cop * dt / 1e6;
      if (s.charge < MJ) continue; s.charge -= MJ; net.Tb += q / cop * dt / Mcp; IN += q / cop * dt; cold += q; }
    let A = 0; for (const b of net.rad) A += (DEF[b.t].rad || 0) * b.k * b.liv; A *= clamp(s.fins, 0, 1);
    const Qr = shine(net.Tb, A, dt, Mcp); net.Tb = Math.max(SPACE, net.Tb - Qr / Mcp); OUT += Qr; glow += Qr / dt;
    if (A > 0) for (const b of net.rad) { const sh = (DEF[b.t].rad || 0) * b.k * b.liv / (A / Math.max(1e-9, clamp(s.fins, 0, 1))); b.glow = (b.glow || 0) + Qr / dt * sh / 1e6; }
    // a holed part on the run bleeds the loop into space and the fluid takes its heat with it; too cold and it sets in the pipe; too hot
    // for the pipe it was built from and it boils out, which cools hard once and leaves the run dry
    { let hole = 0; for (const b of ord) hole += b.hole || 0; let lost = 0;
      if (hole > 0.02) lost = Math.min(net.M - 1, net.M * (1 - Math.exp(-Math.min(0.25, hole * 0.04) * dt)));
      if (net.Tb > net.boil && net.M > 1) { const kg = Math.min(net.M - 1, Mcp * (net.Tb - net.boil) / LCOOL); lost += kg; net.Tb = net.boil; OUT += kg * LCOOL; }
      if (lost > 0) { OUT += lost * CPC * net.Tb; net.M = Math.max(1, net.M - lost); } net.leak = lost / dt;
      if (!(hole > 0.02) && net.M < net.M0) { const add = Math.min(net.M0 - net.M, net.M0 * 0.02 * dt); net.M += add; IN += add * CPC * net.Tb; }   // mended: topped up again, at the temperature of what is already in there
      net.ice = net.Tb < FREEZE ? 1 : net.ice && net.Tb < FREEZE + 12 ? 1 : 0; }
    net.Ts = Math.max(60, net.Tb - (mf > 0 ? Math.min(60, cold / (mf * CPC)) : 0));
    E1 += net.M * CPC * net.Tb; lw += mf; lwT += net.Tr * mf; }
  // 5b. metal touching metal: a seam carries heat whether a pipe runs through it or not
  { const H = s.heatL || []; for (let i = 0; i < H.length; i++) { const e = H[i], a = e[0], c = e[1], dT = a.T - c.T; if (dT < 0.02 && dT > -0.02) continue; const q = give(dT, KCOND * e[2] * (a.liv < c.liv ? a.liv : c.liv), a.C, c.C, dt); a.T -= q / a.C; c.T += q / c.C; } }
  // 6. the bare hull shines, a radiator with no pipe to it shines on its own, a steam vent throws water overboard, a warm tank boils off;
  // and then what being too hot or too cold does, and the last tidy-up. One pass, because every part is walked here
  const fin = clamp(s.fins, 0, 1); let C = 0, E = 0;
  for (const b of B) { const d = DEF[b.t], Cb = b.C;
    const q = shine(b.T, b.skin * SKIN_E, dt, Cb, 1) + (d.rad && b.net < 0 ? shine(b.T, d.rad * b.k * b.liv * fin, dt, Cb) : 0);
    b.T -= q / Cb; OUT += q; glow += q / dt; b.glow += q / dt / 1e6; b.steam = 0;
    if (d.boil && b.T > 850 && s.stock[RI.water] > 1) { const kg = Math.min(s.stock[RI.water], d.boil * b.k * dt); s.stock[RI.water] -= kg; b.T -= kg * LW / Cb; OUT += kg * LW; b.steam = kg / dt; }
    if (d.tank !== undefined && b.q > 0 && b.T > 90) { const kg = Math.min(b.q, b.q * 1e-7 * clamp((b.T - 90) / 200, 0, 3) * (d.seal === undefined ? 1 : d.seal) * dt), L = d.tank === 0 ? LH2 : LO2;
      if (kg > 1e-9) { b.q -= kg; b.T -= kg * L / Cb; OUT += kg * L; b.boil = kg / dt; s.massT = 1; } else b.boil = 0; }
    const T0 = b.T; b.T = clamp(b.T, 60, 3600); OUT += (T0 - b.T) * Cb;
    if (b.Ta !== undefined) { const A0 = b.Ta; b.Ta = clamp(b.Ta, 60, 1800); OUT += (A0 - b.Ta) * b.Ca; E1 += b.Ca * b.Ta; }
    E1 += b.C * b.T; C += b.C; E += b.C * b.T;
    if (d.comp) { const lim = d.Tmax || 330, hot = Math.max(b.T, b.Ta === undefined ? 0 : b.Ta); b.duty = hot < lim ? 1 : hot < lim + 15 ? 1 - (hot - lim) / 15 : 0; b.man = b.duty;
      if (hot > lim + 60 && !s.fixed) { (s.wounds = s.wounds || []).push([b, (hot - lim - 60) / 200 * 0.5 * dt * b.k]); if (hot > lim + 120 && b.air && !b.fire) b.fire = 0.12; } }
    else { const lim = d.Tmax || 1900; if (b.T > lim && !s.fixed) (s.wounds = s.wounds || []).push([b, (b.T - lim) / 200 * 0.6 * dt * b.k]); } }
  s.T = s.T0 = E / C; s.radW = glow / 1e6; s.loop = lw > 0 ? lwT / lw : nets.length ? nets[0].Tb : s.T;
  const scale = Math.max(1, Math.abs(IN), Math.abs(OUT), Math.abs(E1 - E0)); s.heatErr = Math.abs(IN - OUT - (E1 - E0)) / scale;
}
