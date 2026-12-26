// headless checks of src/sim/nbody.js against the real system in src/space/orbit.js
// node tools/nbody-test.mjs
import { NBody, keplerStep } from '../src/sim/nbody.js';
import { bodies, AU, MU_STAR } from '../src/space/orbit.js';

const TAU = Math.PI * 2, YEAR = 365.25 * 86400;
let fails = 0;
const ok = (name, cond, note = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${note ? '  ' + note : ''}`); if (!cond) fails++; };
const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);

// the planets of the star, in the order orbit.js lists them
const planets = bodies.filter(b => b.parent === 0).map(b => ({ mu: b.mu, a: b.el.a, e: b.el.e, w: b.el.w, M0: b.el.M0, name: b.name }));
console.log(`${planets.length} planets, a = ${planets.map(p => (p.a / AU).toFixed(2)).join(' ')} AU`);

// 1. the Kepler propagator returns a body to its start after one period
{
  let worst = 0;
  for (const e of [0, 0.1, 0.5, 0.9]) {
    const a = 2 * AU, rp = a * (1 - e), q = [rp, 0], w = [0, Math.sqrt(MU_STAR * (1 + e) / rp)];
    keplerStep(q, w, MU_STAR, TAU * Math.sqrt(a ** 3 / MU_STAR));
    worst = Math.max(worst, Math.hypot(q[0] - rp, q[1]) / rp);
  }
  ok('kepler closes the orbit', worst < 1e-11, `worst ${worst.toExponential(2)} of r`);
}

// 2. one planet alone: the splitting has nothing left to do, so it must be exact Kepler
{
  const p = planets[2], mu = MU_STAR + p.mu;
  const s = NBody.fromKepler(MU_STAR, [p]);
  const P = TAU * Math.sqrt(s.el(0).a ** 3 / mu), n = 100 * 50, dt = P / 50;
  const q = [s.s[0], s.s[1]], w = s.helioV(0).slice();
  for (let i = 0; i < n; i++) s.step(dt);
  keplerStep(q, w, mu, dt * n);
  const err = Math.hypot(s.s[0] - q[0], s.s[1] - q[1]) / p.a;
  ok('two body matches Kepler', err < 1e-10, `${err.toExponential(2)} of a after 100 orbits`);
}

// 3. energy and angular momentum of the whole system stay bounded over 3000 years
{
  const s = NBody.fromKepler(MU_STAR, planets);
  const e0 = s.energy(), dt = 3 * 86400, steps = Math.round(3000 * YEAR / dt);
  const L = o => { let l = 0; for (let i = 0; i < o.n; i++) l += o.mu[i] * (o.s[4 * i] * o.s[4 * i + 3] - o.s[4 * i + 1] * o.s[4 * i + 2]); return l; };
  const l0 = L(s);
  let first = 0, last = 0, lmax = 0;
  for (let k = 0; k < steps; k++) {
    s.step(dt);
    if (k % 64 === 0) {
      const de = rel(s.energy(), e0);
      if (k < steps / 2) first = Math.max(first, de); else last = Math.max(last, de);
      lmax = Math.max(lmax, rel(L(s), l0));
    }
  }
  ok('energy drift bounded', last < 1e-6 && last < 5 * Math.max(first, 1e-16), `first half ${first.toExponential(2)}, second ${last.toExponential(2)}`);
  ok('angular momentum kept', lmax < 1e-12, lmax.toExponential(2));
}

// 4. a push changes the orbit exactly as vis-viva says, and the body then follows the new orbit
{
  const p = planets[3], mu = MU_STAR + p.mu;
  const s = NBody.fromKepler(MU_STAR, [p]);
  const P0 = TAU * Math.sqrt(s.el(0).a ** 3 / mu);
  for (let i = 0; i < 137; i++) s.step(P0 / 400);
  const r = Math.hypot(s.s[0], s.s[1]), [vx, vy] = s.helioV(0), sp = Math.hypot(vx, vy), dv = 900;
  s.push(0, dv * vx / sp, dv * vy / sp);
  const a1 = 1 / (2 / r - ((vx + dv * vx / sp) ** 2 + (vy + dv * vy / sp) ** 2) / mu);
  const got = s.el(0);
  ok('push matches vis-viva', rel(got.a, a1) < 1e-12, `a ${(a1 / AU).toFixed(6)} AU, element ${(got.a / AU).toFixed(6)} AU`);
  const P1 = TAU * Math.sqrt(a1 ** 3 / mu), x0 = s.s[0], y0 = s.s[1];
  let rmax = 0;
  for (let i = 0; i < 2000; i++) { s.step(P1 / 2000); rmax = Math.max(rmax, Math.hypot(s.s[0], s.s[1])); }
  ok('new orbit closes after the new period', Math.hypot(s.s[0] - x0, s.s[1] - y0) / a1 < 1e-9);
  ok('new apoapsis as predicted', rel(rmax, a1 * (1 + got.e)) < 1e-5, `${(rmax / AU).toFixed(5)} vs ${(a1 * (1 + got.e) / AU).toFixed(5)} AU`);
}

// 5. dump and load give back the same run
{
  const s = NBody.fromKepler(MU_STAR, planets);
  for (let i = 0; i < 50; i++) s.step(2 * 86400);
  const b = NBody.load(JSON.parse(JSON.stringify(s.dump())));
  for (let i = 0; i < 50; i++) { s.step(2 * 86400); b.step(2 * 86400); }
  ok('dump and load round trip', s.s.every((v, i) => v === b.s[i]) && s.t === b.t);
}

// 6. warn: the system as it stands is quiet, a big push on planet IV is not
{
  const s = NBody.fromKepler(MU_STAR, planets);
  const t0 = Date.now();
  const quiet = s.warn(3, 2000);
  const ms = Date.now() - t0;
  ok("warn says the system as shipped is safe", quiet.safe,
    `closest pair ${(quiet.dist / AU).toFixed(3)} AU = ${quiet.hills.toFixed(1)} mutual Hill radii (pair ${quiet.pair}), ${ms} ms for 2000 yr`);
  const hard = s.warn(3, 2000, -12000, 0);
  ok('warn sees trouble after a 12 km/s push on IV', !hard.safe,
    `closest ${(hard.dist / AU).toFixed(4)} AU = ${hard.hills.toFixed(3)} mutual Hill radii between ${hard.pair} at year ${hard.year.toFixed(0)}, unbound: ${hard.escaped}`);
}

console.log(fails ? `\n${fails} check(s) failed` : '\nall checks passed');
process.exit(fails ? 1 : 0);
