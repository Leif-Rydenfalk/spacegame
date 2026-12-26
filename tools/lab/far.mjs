// The far view: five kilometres at once must stay under 600,000 triangles, and no single piece of the work may take a frame
// longer than 8 ms. Run: node tools/lab/far.mjs
import { Deep, deepJob } from '../../src/belt/deep.js';
const now = () => Number(process.hrtime.bigint() / 1000n) / 1000;
const out = [];
for (const [name, span, lod] of [['5 km', 5760, 3], ['3 km', 3200, 2], ['1.1 km', 1100, 1], ['230 m', 230, 0]]) {
  const w = new Deep(7), r = Math.max(260, span * 0.8);
  const t0 = now(), j = deepJob(w, 985, -1300, r, lod, lod ? 0 : Math.min(400, span * 1.2));
  const slices = []; let worst = 0;
  while (!j.done) { const t = now(); j.step(6); const d = now() - t; slices.push(+d.toFixed(2)); if (d > worst) worst = d; }
  const q = j.result(); let ins = 0; for (const [, L] of q.inst) ins += L.length;
  out.push({ view: name, lod, halls: q.halls.length, pieces: j.total, solid_tris: Math.round(q.tris), instances: ins,
    build_ms: +(now() - t0).toFixed(0), worst_slice_ms: +worst.toFixed(2), slices_over_8ms: slices.filter(v => v > 8).length, slices: slices.length });
}
console.log(JSON.stringify(out, null, 1));
