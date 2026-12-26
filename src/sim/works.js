// sim/works: the supply chain on a station. Demand pulls: every resource has a target stock, the need runs backwards through the
// recipes, and each machine takes the recipe whose product is most missing and whose inputs are there. Nothing is made to be made.
import { heal, regrid } from './lattice.js';
import { DEF, RES, RI, RECIPES, RATE, CLOCK, T, UNIT, blockCost, blockKg } from './data.js';
import { use, mass, rebuild, block, N2 } from './ship.js';
import { kinds, share } from './aboard.js';
import { chamber, BATH, GAS, press } from './gas.js';
import { area, join, overlap } from './shape.js';
import { GOODS, bill, goodsOf, wanted, shop, site, layerOf, reachOf, LAYERS, strike, TOOL } from './goods.js';
const BY = {}; for (const r of RECIPES) (BY[r.machine] || (BY[r.machine] = [])).push(r);
const ORDER = [...RECIPES].sort((a, b) => RES[b.main].stage - RES[a.main].stage);
export const targetOf = (s, i) => s.targets && s.targets[i] !== undefined ? s.targets[i] : RES[i].target;
// what is short, in kg, run backwards from the finished goods to the rock it starts as
export function demand(s) {
  const need = new Float64Array(RES.length); for (const r of RES) need[r.i] = Math.max(0, targetOf(s, r.i) - s.stock[r.i]); for (const q of s.queue || []) for (const [i, kg] of q.need || []) need[i] += Math.max(0, kg - s.stock[i]);
  for (const r of ORDER) { const o = r.out[0], short = need[o[0]]; if (short <= 0) continue; const f = short / o[1]; for (const [i, kg] of r.in) need[i] += Math.max(0, kg * f - Math.max(0, s.stock[i] - targetOf(s, i) * 0.5)); }
  return need;
}
export function works(s, dt) {     // once a second
  if (!s.mach.length || s.hush) return; const st = s.stock; s.flow = s.flow || new Float64Array(RECIPES.length); for (let i = 0; i < s.flow.length; i++) s.flow[i] *= 0.9;
  s.need = demand(s); wanted(s, s.open || []); for (let i = 0; i < GOODS.length; i++) { const w = s.lean ? 0 : s.gneed[i]; if (w > 0) s.need[GOODS[i].of] += Math.max(0, w - s.stock[GOODS[i].of] * 0.2); }
  for (const b of s.mach) {
    const D = DEF[b.t], pace = (D.speed || 1) * (b.eff === undefined ? 1 : b.eff) * (s.pace_ || 1), list = BY[DEF[b.t].mach]; let best = null, bv = 0;
    for (const r of list) { if (D.only && !D.only.includes(RES[r.main].id)) continue; const o = r.out[0], tg = targetOf(s, o[0]); let v = tg > 0 ? Math.max(0, 1 - st[o[0]] / tg) : 0; if (s.need[o[0]] > 0) v = Math.max(v, Math.min(1.2, s.need[o[0]] / (tg + 2000) * 0.6)); if (r.main === RI.scrap && st[RI.scrap] > 2000) v = 0.8; /* the last kilos of an order count as much as the first tonnes */ if (s.lean && s.need[o[0]] > 1e-3) v = Math.max(v, 0.05); if (v <= 0.02) continue;
      let f = 1; for (const [i, kg] of r.in) f = Math.min(f, st[i] / (kg / r.kg * RATE[r.machine] * b.k * dt)); if (f < (s.lean ? 1e-7 : 0.05)) continue; v *= 0.3 + 0.7 * f; if (r === b.rec) v *= 1.15; if (v > bv) { bv = v; best = r; } }
    // pieces come first when a building site waits for them, and fill the shelf when nothing else presses
    const kind = D.mach; if (TOOL[kind] && (best === null || bv < 0.5 || s.open && s.open.length)) { const made = shop(s, b, kind, pace * (s.craft_ || 1) * (b.good >= 0 ? 0.12 + 0.88 * chamber(s, b, BATH[RES[GOODS[b.good].of].id], dt) : 1), dt, MJ => use(s, MJ, b)); if (made > 0) { b.rec = null; b.busy = Math.min(1, made / (TOOL[kind] * b.k * dt)); b.dark = false; continue; } } b.good = -1;
    b.rec = best; b.busy = 0; if (!best) { b.bath = null; continue; } const pure = 0.12 + 0.88 * chamber(s, b, BATH[RES[best.main].id], dt);
    const full = RATE[best.machine] * b.k * dt; let kg = Math.min(full * pace * pure, (b.belt || 0) * dt * 2 + (b.cart || 0)); b.cart = Math.max(0, (b.cart || 0) - Math.max(0, kg - (b.belt || 0) * dt * 2)); for (const [i, q] of best.in) kg = Math.min(kg, st[i] / (q / best.kg)); const MJ = kg * best.e * (D.ef || 1) / CLOCK; b.draw = MJ / dt; if (!use(s, MJ, b)) { b.dark = true; continue; } b.dark = false;
    for (const [i, q] of best.in) st[i] = Math.max(0, st[i] - kg * q / best.kg); for (const [i, q] of best.out) { st[i] += kg * q / best.kg; if (s.made) s.made[i] += kg * q / best.kg; } b.kgs = kg / dt;
    b.busy = kg / full; s.flow[best.i] += kg / dt * 0.1;
  }
  // tanks fill from stock, and the station vents nothing it can use: slag is cast into shielding blocks and shipped off
  for (const [k, i] of [[0, RI.hydrogen], [1, RI.oxygen]]) for (const b of s.tanks[k]) { const f = Math.min(b.cap - b.q, st[i], 60 * dt); b.q += f; st[i] -= f; }
  if (st[RI.slag] > 60000) st[RI.slag] = 60000; if (st[RI.grit] > 200000) st[RI.grit] = 200000;
}
// a dock welds: it brings a ship back to its design, block by block, out of the station's stock. rate in kg/s
const sig = d => d[0] + ':' + (d[2] || 0) + ':' + Math.round((d[3] || 0) * 50) + ':' + d[1].map(v => Math.round(v * 20)).join();
// one second in any yard, the proving ground's or the player's: the same welders, the same speed
export const PASSES = 6;
export function build(st, s, ev, n = PASSES) { for (let i = 0; i < n; i++) if (weld(st, s, 1, ev)) return true; return false; }
export function weld(st, s, dt, ev) {
  if (!s.design) return true; st.open = st.open || []; let budget = st.yards.reduce((a, b) => a + DEF[b.t].yard * b.k * (b.eff === undefined ? 1 : b.eff), 0) * dt + (st.weldLeft || 0), changed = false, left = false, lack = null; if (!s.want) { s.want = new Map(s.design.map(d => [sig(d), d])); s.nbr = null; } const want = s.want, have = new Set(), stop = () => { st.weldLeft = Math.min(budget, 120000); if (changed) { rebuild(s); regrid(s); } return false; };
  // taking apart goes the other way: from the inside out, and no wall is cut while there is air behind it. The pumps bring it back first
  const inner = b => DEF[b.t].g === 'hull' ? 2 : DEF[b.t].walk ? 1 : 0; for (const b of [...s.blocks].sort((a, b) => inner(a) - inner(b))) { const k = sig([b.t, b.p, b.m, b.r0 ?? b.r]); if (want.has(k)) { have.add(k); continue; }
    if (b !== s.core && b.air && press(b.air) > 2) { b.atm = 'void'; const f = Math.min(0.9, 0.3 * dt); st.stock[RI.oxygen] += b.air.o2 * f * 0.032; for (const g of GAS) b.air[g] -= (b.air[g] || 0) * f; left = true; continue; }
    // the bridge moves last: weld the new one first if it is somewhere else, or change the shape around it at once
    if (b === s.core && b.t === T.core) { const d = s.design.find(q => q[0] === T.core && !s.blocks.some(o => o !== b && overlap(o.p, q[1]) > 0.1 && want.has(sig([o.t, o.p, o.m, o.r0 ?? o.r])))); if (s.blocks.some(o => o !== b && !want.has(sig([o.t, o.p, o.m, o.r0 ?? o.r])))) { left = true; continue; } if (!d) continue; const nb = block(d); nb.air = nb.air && b.air ? { ...nb.air } : nb.air; s.blocks[s.blocks.indexOf(b)] = nb; s.core = nb; have.add(sig(d)); changed = true; for (const [i, kg] of blockCost(b.t, b.k, b.m)) st.stock[i] += kg * 0.9; for (const [i, kg] of blockCost(nb.t, nb.k, nb.m)) st.stock[i] = Math.max(0, st.stock[i] - kg); continue; }
    if (budget < b.kg * 0.3) return stop(); budget -= b.kg * 0.3; for (const [i, kg] of blockCost(b.t, b.k, b.m)) st.stock[i] += kg * 0.9 * b.hp / b.mx; if (b.q) st.stock[DEF[b.t].tank ? RI.oxygen : RI.hydrogen] += b.q; s.blocks.splice(s.blocks.indexOf(b), 1); changed = true; }
  for (const b of s.blocks.filter(b => b.hp < b.mx).sort((a, b) => inner(b) - inner(a))) { const kg = Math.min(budget, (b.mx - b.hp) / b.mx * b.kg * 0.5); if (kg <= 0) { left = true; break; } if (!pay(st, b, kg)) { left = true; continue; } budget -= kg; b.hp = Math.min(b.mx, b.hp + kg / (b.kg * 0.5) * b.mx); heal(s, b); s.look = (s.look || 0) + 1; if (b.hp < b.mx - 1e-6) left = true; }
  // outward from what stands: a site opens when a part or a finished skeleton it touches is there. A site takes its next layer only when
  // everything round it has the layer before: the work runs through a ship as a wave, bones first, and nothing is wired before it is tight
  if (!s.nbr) { const L = s.design.map(d => ({ d, p: d[1], k: sig(d) })); join(L); s.nbr = L; } const Z = [], lv = new Map(), at_ = k => have.has(k) ? 5 : lv.get(k) ?? 0; let bare = 0, far = -1;
  for (const q of s.nbr) if (!have.has(q.k)) { const z = s.sites && s.sites.get(q.k); if (z) { const l = layerOf(z); Z.push([z, q]); lv.set(q.k, l); if (!l) bare++; } } else if (s.sites) s.sites.delete(q.k); if (!have.size && !Z.length) { const q = s.nbr.find(n => n.d[0] === T.core) || s.nbr[0]; if (q) { Z.push([site(s, q.k, q.d), q]); bare++; } }
  for (const q of s.nbr) { if (have.has(q.k)) continue; left = true; if (s.sites && s.sites.has(q.k)) continue; if (bare >= 16) break; if (!q.nb.some(([o]) => at_(o.k) > 0)) continue; bare++; Z.push([site(s, q.k, q.d), q]); }
  for (const [z, q] of Z) { const l = layerOf(z); let gate = l; for (const [o] of q.nb) { const a = at_(o.k); gate = Math.min(gate, a ? a + 2 : 0); } z.gate = gate; far = Math.max(far, gate); if (!st.open.includes(z)) st.open.push(z); z.work = false; if (l > gate) continue; const at = reachOf(z, l);
    if (at < z.top[l] - 1e-6 && lack === null) for (const i of z.ord) { const e = z.bill[i]; if (z.lay[i] !== l || e[2] - z.got[i] - z.fly[i] <= 1e-6) continue; const r = e[0] >= 0 ? GOODS[e[0]].of : -1 - e[0]; if (st.stock[r] < 1 && !(e[0] >= 0 && st.goods && st.goods[e[0]] > 1)) { lack = r; break; } }
    z.work = at > z.weld + 1e-6; if (l !== z.lnow) { z.lnow = l; if (l && z.sec[l - 1].redo && s.role !== 'player') (s.news = s.news || []).push(`a seam of the ${DEF[z.d[0]].n} fails the test: cut out and welded again`); } const kg = Math.min(budget, at - z.weld, (z.top[l] - (l ? z.top[l - 1] : 0)) / z.sec[l].sec * (1 + (z.hands || 0) * 2) * dt); if (kg > 0) { z.weld += kg; budget -= kg; ev.push(['weld', s.id, +z.x.toFixed(2), +z.y.toFixed(2)]); } if (layerOf(z) < 5) continue; const b = block(z.d); if (b.q !== undefined) b.q = 0; if (b.air) for (const g of GAS) b.air[g] = 0; s.blocks.push(b); have.add(z.key); s.sites.delete(z.key); st.open.splice(st.open.indexOf(z), 1); changed = true; }     // what it was made of is in the ship now, and on no list any more
  st.open.sort((a, b) => b.weld / b.kg - a.weld / a.kg);     // finish what is begun before anything new gets pieces
  if (far > (s.stage ?? -1) && far < 5) { s.stage = far; (s.news = s.news || []).push(`layer ${far + 1} of 5: ${LAYERS[far]}`); } if (!left) s.stage = undefined;
  if (s.sites) for (const k of [...s.sites.keys()]) if (!want.has(k)) strike(st, s, k);
  st.weldLeft = 0; s.lack = lack; if (changed) { rebuild(s); regrid(s); } return !left;
}
const pay = (st, b, kg) => { const c = blockCost(b.t, b.k, b.m); if (c.some(([i, q]) => st.stock[i] < q * kg / b.kg)) return false; for (const [i, q] of c) st.stock[i] -= q * kg / b.kg; return true; };
export function designCost(blocks) { const c = new Map(); let kg = 0; for (const d of blocks) for (const [i, q] of blockCost(d[0], area(d[1]) / UNIT, d[2])) { c.set(i, (c.get(i) || 0) + q); kg += q; } return { list: [...c].sort((a, b) => b[1] - a[1]), kg }; }
// a docked ship: propellant, oxygen and ammunition out of stock, cargo into it
export function serve(st, s, dt, unload = true) {
  for (const [k, i] of [[0, RI.hydrogen], [1, RI.oxygen]]) for (const b of s.tanks[k]) { const f = Math.min(b.cap - b.q, st.stock[i], 90 * dt); if (f > 0) { b.q += f; st.stock[i] -= f; } }
  const ammo = kinds(s); let moved = false; const keep = new Set([RI.nitrogen, RI.argon, RI.food, RI.water, RI.frame, RI.fuelrod]);
  for (const [i, kg] of [[RI.food, s.berths * 25], [RI.frame, s.berths * 30], [RI.nitrogen, s.rooms.length * 12], [RI.argon, s.rooms.some(b => b.atm) || s.mach.length ? 60 : 0], [RI.water, s.green.length ? 500 : 0], [RI.fuelrod, s.gens.reduce((a, b) => a + (DEF[b.t].rods ? 40 * b.k : 0), 0)]]) { const f = Math.min(kg - s.stock[i], st.stock[i], 60 * dt); if (f > 0) { s.stock[i] += f; st.stock[i] -= f; moved = true; } }
  for (const a of ammo) { const i = RI[a], cap = s.mag * share(s, a), f = Math.min(cap - s.stock[i], st.stock[i], 400 * dt); if (f > 0) { s.stock[i] += f; st.stock[i] -= f; moved = true; } }
  if (unload) for (let i = 0; i < s.stock.length; i++) if (s.stock[i] > 0 && !ammo.has(RES[i].id) && !keep.has(i)) { const f = Math.min(s.stock[i], 9000 * dt); s.stock[i] -= f; st.stock[i] += f; moved = true; }
  if (s.charge < s.store) { const f = Math.min(s.store - s.charge, 200 * dt, Math.max(0, st.charge - 50)); s.charge += f; st.charge -= f; } if (s.T > 300) s.T += (300 - s.T) * Math.min(1, dt * 0.05); for (const b of s.rooms) if (!b.atm) { b.air.n2 += (N2 * b.k - b.air.n2) * dt * 0.05; }
  if (st.crew > 0 && s.crew < s.berths) { s.crew = s.berths; } mass(s); return moved;
}
