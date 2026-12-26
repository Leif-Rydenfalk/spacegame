// sim/gas: what is in every room, in moles, and who decides it. Each room has a setting: the partial pressures it should hold. A valve
// block in the wall lets gas in from the stores and pumps the wrong ones out. Two rooms with different settings have a real lock between
// them. Machines have a chamber of their own, filled with what the work needs. Hydrogen and oxygen in one room only wait for a spark.
import { DEF, RI } from './data.js';
import { clamp } from './util.js';
export const RT = 8.314 * 295, GAS = ['n2', 'o2', 'co2', 'h2', 'ar', 'smoke'], KG = { n2: 0.028, o2: 0.032, co2: 0.044, h2: 0.002, ar: 0.04, smoke: 0.03 };
export const GASN = { n2: 'nitrogen', o2: 'oxygen', co2: 'carbon dioxide', h2: 'hydrogen', ar: 'argon', smoke: 'smoke' };
// settings, kPa of each gas
export const ATM = {
  air: { n: 'air', p: { n2: 80, o2: 21.3 } }, low: { n: 'thin air, more oxygen', p: { n2: 32, o2: 24 } }, green: { n: 'garden air', p: { n2: 78, o2: 20, co2: 1.6 } },
  inert: { n: 'nitrogen', p: { n2: 101 } }, argon: { n: 'argon', p: { ar: 101 } }, h2: { n: 'hydrogen store', p: { h2: 300 } }, o2: { n: 'oxygen store', p: { o2: 300 } }, ar3: { n: 'argon store', p: { ar: 300 } }, void: { n: 'vacuum', p: {} },
};
export const fill = (V, p) => { const a = { V }; for (const g of GAS) a[g] = (p[g] || 0) * 1000 * V / RT; return a; };
export const press = a => { let n = 0; for (const g of GAS) n += a[g] || 0; return n * RT / a.V / 1000; };                 // kPa
export const part = (a, g) => (a[g] || 0) * RT / a.V / 1000;
export const wants = b => (b.atm ? typeof b.atm === 'string' ? (ATM[b.atm] || ATM.air).p : b.atm : DEF[b.t].grow ? ATM.green.p : ATM.air.p);
export const setOf = b => b.atm ? typeof b.atm === 'string' ? b.atm : 'own' : 'air';
const same = (a, b) => { if (a === b) return true; for (const g of GAS) if (Math.abs((a[g] || 0) - (b[g] || 0)) > 3) return false; return true; };
export const locked = (a, b) => (a.atm || b.atm) && !same(wants(a), wants(b));       // a lock with two doors stands between them
export function mix(a, b, k) { const V = a.V + b.V; for (const g of GAS) { const d = ((a[g] || 0) - ((a[g] || 0) + (b[g] || 0)) * a.V / V) * k; a[g] = (a[g] || 0) - d; b[g] = (b[g] || 0) + d; } }
// somebody goes through a lock: a little of each side goes along
export const pass = (a, b) => { if (a.air && b.air) mix(a.air, b.air, 0.02); };
export function spill(a, f) { for (const g of GAS) if (a[g]) a[g] -= a[g] * f; }
// kg asked of a store; what can be had. Negative puts it back
function store(s, g, kg, draw) {
  if (g === 'o2' || g === 'h2') { const T = s.tanks[g === 'o2' ? 1 : 0]; if (kg > 0) return draw(T, kg); let left = -kg; for (const t of T) { const f = Math.min(left, Math.max(0, t.cap - t.q)); t.q += f; left -= f; } return kg; }
  const i = g === 'n2' ? RI.nitrogen : g === 'ar' ? RI.argon : -1; if (i < 0) return g === 'smoke' || kg < 0 ? kg : 0; if (kg > 0) { const q = s.free ? kg : Math.min(kg, s.stock[i]); if (!s.free) s.stock[i] -= q; return q; } s.stock[i] -= kg; return kg;
}
// valves: one step of dt for every room. work is how much life support there is for the rooms, 0..1; special settings have their own pumps
export function valves(s, dt, work, draw) {
  if (s.charge < 1) return; let MJ = 0; for (const b of s.rooms) { if (b.hp < b.mx * 0.35 || b.hole > 0.4 || b.cut & 1) continue; const own = !!b.atm, f = own ? Math.min(1, dt * 0.09) : work * dt; if (f <= 0) continue; const a = b.air, p = wants(b);
    for (const g of GAS) { const want = (p[g] || 0) * 1000 * a.V / RT, d = want - (a[g] || 0); if (Math.abs(d) < 0.01) continue; if (d > 0) { if (g === 'co2') { if (own || DEF[b.t].grow) a.co2 += Math.min(d * f, 2 * dt); continue; } const kg = d * f * KG[g] * (g === 'n2' && !own ? 0.2 : 1), got = store(s, g, kg, draw); a[g] = (a[g] || 0) + got / KG[g]; MJ += got * 0.02; } else if (own || g !== 'n2' && g !== 'o2') { const m = -d * Math.min(1, f * (own ? 1 : 1)); a[g] -= m; if (g !== 'co2' && g !== 'smoke') store(s, g, -m * KG[g], draw); MJ += m * KG[g] * 0.15; } }
  }
  s.charge = Math.max(0, s.charge - MJ);
}
// hydrogen with enough oxygen, and something to light it. Returns the energy in joules, and burns it
export function spark(b, lit) { const a = b.air; if (!a || !(a.h2 > 1)) return 0; const P = press(a); if (P < 8) return 0; const x = part(a, 'h2') / P, y = part(a, 'o2') / P; if (x < 0.04 || y < 0.05 || !lit) return 0; const m = Math.min(a.h2, a.o2 * 2); a.h2 -= m; a.o2 -= m / 2; a.smoke += m * 0.05; return m * 242e3; }
// ---- the chamber of a machine -----------------------------------------------------------------------------------------------------------------
// what each product must be made in, and why: hot titanium burns in air, resin takes up oxygen, a wafer is ruined by dust
export const BATH = { tialloy: 'argon', titanium: 'argon', rare: 'argon', slug: 'argon', polymer: 'inert', composite: 'inert', charge: 'inert', missile: 'inert', torpedo: 'inert', wafer: 'void', chip: 'inert', optics: 'inert', coil: 'inert', uranium: 'argon', fuelrod: 'argon' };
export function chamber(s, b, need, dt) {        // how clean the bath is, 0..1. Filling it costs gas from the store
  if (!need) { b.bath = null; b.pure = 1; return 1; } if (b.bath !== need) { b.bath = need; b.pure = 0; }
  if (need === 'void') { b.pure = Math.min(1, b.pure + dt / 12); return b.pure; } const i = need === 'argon' ? RI.argon : RI.nitrogen, V = 6 * b.k, full = 101e3 * V / RT * (need === 'argon' ? KG.ar : KG.n2), kg = Math.min(s.stock[i], full * (Math.min(1 - b.pure, dt / 8) + 0.004 * dt)); s.stock[i] -= kg; b.pure = clamp(b.pure + kg / full - 0.004 * dt, 0, 1); return b.pure;
}
export const dumpAir = a => GAS.map(g => +(a[g] || 0).toFixed(1)).concat(+a.V.toFixed(2)), loadAir = (a, q) => { if (q.length < 7) { a.n2 = q[0]; a.o2 = q[1]; a.co2 = q[2]; if (q[3]) a.V = q[3]; return; } GAS.forEach((g, i) => { a[g] = q[i]; }); a.V = q[6]; };
