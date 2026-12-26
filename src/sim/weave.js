// sim/weave: the walls, ducts, pipes and cables of a ship, from Vitruvian's rules (deck/fabric), and what they mean while it flies.
// A line is a real thing here: it leaves the machine that makes something, goes through certain walls, and whoever stands behind a
// broken wall gets nothing more, unless a second main reaches them by another way.
import { fabric } from 'vitruvian-deck';
import { DEF, T } from './data.js';
const MJ = d => (d.pw || 0) + (d.shot ? 4 : 0) + (d.mach ? 2 : 0) + (d.air ? 0.02 : 0);
export function roleOf(b) {
  const d = DEF[b.t], k = b.k, src = {}, use = {}, arm = /armou?r/.test(d.fam || '') || b.t === T.armor;
  if (d.life) { src.air = d.life * k; use.ox = 0.004 * k; } if (d.tank === 0) src.fuel = k; if (d.tank === 1) src.ox = k; if (d.gen || d.store > 200) src.power = (d.gen || 0) * k + 1; if (d.rad) src.cool = k; if (b.t === T.core) src.data = 1;
  if (d.air && !d.life) use.air = b.A * 0.0045; if (d.F) { use.fuel = Math.min(0.05, d.F * k * 6e-9) + 0.004; if (d.ox) use.ox = 0.01; } if (d.gen && /reactor|tokamak|stellar|field|spheromak|fission|fusion/.test(d.id)) use.cool = 0.02 + d.gen * k * 2e-4; else if (d.mach || d.shot || d.wpn) use.cool = 0.004 * k;
  if (!d.gen && MJ(d)) use.power = MJ(d) * k * 0.6 + 0.1; if (d.wpn || d.see || d.F || d.gen || d.mach || d.rcs || d.jam) use.data = 0.1;
  return { air: !!d.air, hot: d.gen > 0 && !d.air && !!use.cool, boom: !!d.mag, tank: d.tank !== undefined, walk: d.in === 'promenade' || d.in === 'corridor', quiet: /^(cabin|bunks|bath|quarters|study)$/.test(d.in || d.id), solid: arm, src, use };
}
export function weave(s) {
  if (s.fab && s.fab.ver === s.ver) return s.fab; const at = new Map(s.blocks.map((b, i) => [b, i])), F = fabric(s.blocks.map(b => ({ p: b.p, x: b.x, y: b.y, r: b.ri, nb: b.nb.map(z => at.get(z[0])).filter(i => i !== undefined), role: roleOf(b) }))); F.ver = s.ver; s.fab = F; s.blocks.forEach((b, i) => { b.fb = F.parts[i]; b.fb.posts = []; b.fb.sm = []; b.fb.t2 = new Map(); }); for (const v of F.posts) F.parts[Math.min(...v.q)].posts.push([v.x, v.y, v.q.length]); for (const S of F.seams.values()) { const a = s.blocks[S.a], b = s.blocks[S.b]; a.fb.sm.push(S.s); a.fb.t2.set(b.i, S.t); b.fb.t2.set(a.i, S.t); } return F;
}
