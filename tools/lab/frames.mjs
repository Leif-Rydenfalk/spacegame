// how long each picture waits for the world in the big battle: a whole step at a time, and in pieces as the page does it.
// node tools/lab/frames.mjs [steps]
import { World, DT } from '../../src/sim/world.js';
const N = +(process.argv[2] || 200), most = 22;
for (const cut of [false, true]) {
  const W = new World({ seed: 7 }).begin('yard-fleets'); W.join('me', 'me'); const F = []; let S = null, k = 0, all = 0;
  while (k < N) {
    const t = performance.now(); let u = t;
    do { if (!S) { W.cmd('me', 'view', { x: 0, y: 0, w: 900 }); S = W.steps(DT); } if (cut) { if (S.next().done) { S = null; k++; W.ev.length = 0; } } else { while (!S.next().done); S = null; k++; W.ev.length = 0; } u = performance.now(); } while (cut && S && u - t < most);
    F.push(u - t); all += u - t;
  }
  F.sort((a, b) => a - b); const q = p => F[Math.min(F.length - 1, Math.floor(F.length * p))].toFixed(0);
  console.log(cut ? 'in pieces  ' : 'whole steps', `wait for each picture: median ${q(0.5)} p95 ${q(0.95)} p99 ${q(0.99)} max ${q(1)} ms, pictures ${F.length} for ${N} steps, ${(all / N).toFixed(1)} ms a step`);
}
