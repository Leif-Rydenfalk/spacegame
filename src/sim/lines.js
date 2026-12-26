// sim/lines: what a broken wall takes with it. The pipes, ducts and cables that Vitruvian led through the ship (sim/weave) stay where they
// were laid: when a part they pass is torn, everyone behind it goes without, unless the second main still reaches them another way.
// And the doors: leaves with a motor that close on an alarm, need time to do it, and jam in a bent frame.
import { weave } from './weave.js';
import { DEF } from './data.js';
export const BIT = { air: 1, fuel: 2, ox: 4, cool: 8, power: 16, data: 32 }, NAME = { air: 'air duct', fuel: 'fuel line', ox: 'oxygen line', cool: 'coolant line', power: 'power cable', data: 'data cable' };
const whole = b => b && b.hp > b.mx * 0.35 && (b.f === undefined || b.f > 0.45), key = (a, b) => a.i < b.i ? a.i + ':' + b.i : b.i + ':' + a.i;
// remembered by part number, so that losing a part does not lay the pipes anew
export function lay(s) {
  const F = weave(s), B = s.blocks, L = []; for (const t of F.trees) { const up = new Map(), src = new Set(); for (const i of t.used) up.set(B[i].i, B[t.up[i]].i); for (const p of up.values()) if (!up.has(p)) src.add(p); L.push({ k: t.k, up, src }); }
  const use = new Map(B.map(b => [b.i, 0])); for (const t of F.trees) for (const i of t.used) if (F.use(i, t.k) > 0) use.set(B[i].i, use.get(B[i].i) | BIT[t.k]); s.pipes = { L, use, n: B.length, ok: 0 }; return s.pipes;
}
export const budget = { n: 1 };                         // how many ships may have their pipes laid in this step: the rest wait their turn
export function lines(s, dt, ev) {
  if (s.org || !s.blocks.length) return; let P = s.pipes; const B = s.blocks;
  if (!P) { if (budget.n > 0 && ((s.beat || 0) % 24 === s.id % 24 || B.some(b => b.hp < b.mx * 0.6))) { budget.n--; P = lay(s); } else return; }
  if ((s.beat + s.id) % 5) return;                            // twice a second
  let hurt = false, grown = false; for (const b of B) { if (!whole(b) || b.hp < b.mx * 0.9) hurt = true; if (!P.use.has(b.i)) grown = true; }
  if (!hurt) { let any = false; for (const b of B) { if (b.cut) any = true; b.cut = 0; } P.ok += dt * 5; if (any) s.cuts = 0; if ((grown || P.n !== B.length && P.ok > 5) && budget.n > 0) { budget.n--; lay(s); } return; }          // mended or rebuilt: laid again
  P.ok = 0; const got = new Map(); for (const t of P.L) { const m = BIT[t.k], seen = new Map(), fed = i => { const z = seen.get(i); if (z !== undefined) return z; seen.set(i, false); const b = s.byI.get(i), u = t.up.get(i); const v = whole(b) && (t.src.has(i) || u !== undefined && fed(u)); seen.set(i, v); return v; };
    for (const [i, u] of t.up) { const b = s.byI.get(i); if (b && (P.use.get(i) & m) && b.hp > 0 && fed(u)) got.set(i, (got.get(i) || 0) | m); } }
  let n = 0; for (const b of B) { const c = (P.use.get(b.i) || 0) & ~(got.get(b.i) || 0), fresh = c & ~(b.cut || 0); b.cut = c; if (c) n++; if (fresh && ev && (DEF[b.t].F || DEF[b.t].wpn || DEF[b.t].gen)) for (const k in BIT) if (fresh & BIT[k]) { ev.push(['cut', s.id, b.i, k]); if (s.team === 1 && (fresh & 7)) s.news = [DEF[b.t].n, NAME[k] + ' cut']; break; } } s.cuts = n;
}
// what a part can still do without what it was fed
export const lame = b => { const c = b.cut; if (!c) return 1; const d = DEF[b.t]; if (d.F && (c & BIT.fuel || d.ox && c & BIT.ox)) return 0; return (c & BIT.data ? 0.45 : 1) * (c & BIT.power && (d.pw || d.shot || d.mach) ? 0.1 : 1) * (c & BIT.cool ? 0.6 : 1); };
// square metres open to space: torn seams, and the share of its metal the part has lost
export const gap = b => Math.min(12, (b.hole || 0) * 0.12 + Math.max(0, 0.98 - (b.f === undefined ? 1 : b.f)) * (b.k0 || b.k) * 2);
// ---- doors ----------------------------------------------------------------------------------------------------------------------------
export function door(s, a, b) { const D = s.doors || (s.doors = new Map()), k = key(a, b); let d = D.get(k); if (!d) D.set(k, d = { o: 1, jam: 0 }); return d; }
export function swing(s, a, b, pa, pb, dt) {
  const d = door(s, a, b), worst = Math.min(a.hp / a.mx, b.hp / b.mx), apart = Math.abs(pa - pb) > 8e3, alarm = apart && Math.min(pa, pb) < 85e3 || gap(a) > 0.05 !== gap(b) > 0.05 && Math.min(pa, pb) < 97e3, want = alarm ? 0 : apart ? d.o : 1;
  if (worst < 0.4 && !d.jam) d.jam = (a.i * 7 + b.i * 13) % 5 < 2 ? 2 : 1; if (worst > 0.6) d.jam = 0;      // 1 bent but it moves, slowly; 2 stuck where it is
  const v = d.jam === 2 ? 0 : d.jam ? 0.25 : (a.cut || 0) & (b.cut || 0) & BIT.power ? 0.4 : 1.1; d.o = want > d.o ? Math.min(want, d.o + v * dt) : Math.max(want, d.o - v * dt); return d.o;
}
