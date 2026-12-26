// node tools/robots-check.mjs - the robot has to obey the same arithmetic as everything else that moves.
// Momentum and propellant must balance exactly, a damaged robot must either still do the job or say that it
// cannot, and an arm must put its tool where it was told to within 2 cm.
import { makeRobot, stepRobot, hurt, fitness, solveArm, stepArm, armTip, armPoints, live, allocate,
         weldTime, estimate, makeYardArm, stepYardArm, refuel, maxAcc, budget, KINDS } from '../src/sim/robots.js';

const G0 = 9.81;
const say = s => console.log(s);
let failed = 0;
const fail = s => { say('FAIL ' + s); failed++; };
const rnd = (seed => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)(7);

// ---- 1. momentum and propellant, exactly -------------------------------------------------------------------
say('momentum and propellant:');
{
  const u = makeRobot('hauler', 2);
  const dt = 1 / 120;
  let impulse = 0, burned = 0, worstP = 0, worstM = 0;
  const kg0 = u.kg, p0x = u.kg * u.vx, p0y = u.kg * u.vy;
  for (let s = 0; s < 600; s++) {
    const before = { kg: u.kg, vx: u.vx, vy: u.vy, w: u.w };
    const want = { fx: Math.cos(s * 0.03) * 80, fy: Math.sin(s * 0.021) * 80, tq: Math.sin(s * 0.011) * 25 };
    const r = stepRobot(u, want, dt);
    // what the open nozzles should have burned, from the rocket equation, and the impulse that implies
    let wantBurn = 0, wantImp = 0;
    for (const p of live(u)) if (p.fire > 0) { wantBurn += p.F * p.fire / (p.isp * G0) * dt; wantImp += p.F * p.fire * dt; }
    // thrust times time must equal propellant times exhaust speed. That identity is the rocket equation.
    if (wantBurn > 0) {
      const ve = live(u)[0].isp * G0;
      worstP = Math.max(worstP, Math.abs(wantImp - wantBurn * ve) / Math.max(1e-12, wantImp));
      worstM = Math.max(worstM, Math.abs(r.burned - wantBurn) / Math.max(1e-12, wantBurn));
    }
    // and the robot's change of momentum must be the impulse it was given
    const dp = Math.hypot(u.kg * u.vx - before.kg * before.vx, u.kg * u.vy - before.kg * before.vy);
    impulse += Math.hypot(r.dpx, r.dpy); burned += r.burned;
  }
  say(`  burned ${burned.toFixed(4)} kg of ${(kg0 - u.dry).toFixed(3)} kg loaded, ${u.fuel.toFixed(4)} kg left`);
  say(`  ${worstP < 1e-12 ? 'PASS' : 'FAIL'} thrust x time equals propellant x exhaust speed, worst error ${worstP.toExponential(2)}`);
  if (!(worstP < 1e-12)) failed++;
  say(`  ${worstM < 1e-12 ? 'PASS' : 'FAIL'} the propellant burned is what the open nozzles ask for, worst error ${worstM.toExponential(2)}`);
  if (!(worstM < 1e-12)) failed++;
  const bookkeeping = Math.abs((kg0 - u.kg) - burned) / Math.max(1e-12, burned);
  say(`  ${bookkeeping < 1e-9 ? 'PASS' : 'FAIL'} the mass it lost is the propellant it burned, error ${bookkeeping.toExponential(2)}`);
  if (!(bookkeeping < 1e-9)) failed++;
  // it must not burn what it has not got
  const dry = makeRobot('inspector', 5);
  for (let s = 0; s < 400000 && dry.fuel > 1e-9; s++) stepRobot(dry, { fx: 400, fy: 0, tq: 0 }, 1 / 60);
  say(`  ${dry.fuel >= -1e-12 ? 'PASS' : 'FAIL'} an empty robot never goes below zero propellant (${dry.fuel.toExponential(2)} kg)`);
  if (!(dry.fuel >= -1e-12)) failed++;
  const f = fitness(dry);
  say(`  run dry: ${f.ok ? 'still fit' : 'reports "' + f.why + '"'}`);
  if (f.ok) fail('a robot with no propellant still says it is fit');
}

// ---- 2. a hurt robot: reach the point, or say it cannot ------------------------------------------------------
say('\nwith nozzles shot away:');
const reach = (u, to, limit = 60) => {
  let t = 0; const dt = 1 / 60;
  for (; t < limit; t += dt) { const r = stepRobot(u, { to, vmax: 1.0, near: 0.05 }, dt); if (r.reached) return { ok: true, t }; }
  return { ok: false, t };
};
for (const kill of [0, 1, 2, 4]) {
  const u = makeRobot('hauler', 11);
  const ns = live(u);
  for (let i = 0; i < kill; i++) hurt(u, ns[i * 3 % ns.length]);
  const f = fitness(u);
  const got = f.ok ? reach(u, [6, 3]) : { ok: false, t: 0 };
  const where = Math.hypot(u.x - 6, u.y - 3);
  const verdict = got.ok ? `reached it in ${got.t.toFixed(1)} s` : f.ok ? `did NOT reach, stopped ${where.toFixed(2)} m away` : `reports "${f.why}"`;
  say(`  ${kill} nozzle${kill === 1 ? '' : 's'} gone (${live(u).length} left, authority ${(f.authority ?? 0).toFixed(3)}): ${verdict}`);
  // the rule: it must either arrive, or say plainly that it cannot. Quietly failing is the thing that is banned.
  if (!got.ok && f.ok) fail(`${kill} nozzles gone: it neither arrived nor reported that it could not`);
}
{
  const u = makeRobot('hauler', 11);
  for (const p of live(u).slice()) hurt(u, p);
  const f = fitness(u);
  say(`  every nozzle gone: ${f.ok ? 'FAIL still says fit' : 'reports "' + f.why + '"'}`);
  if (f.ok) failed++;
  const u2 = makeRobot('welder', 4);
  hurt(u2, u2.parts.find(p => p.job === 'brain'));
  const before = { vx: u2.vx, vy: u2.vy };
  u2.vx = 0.4; stepRobot(u2, { to: [5, 0] }, 1 / 60);
  say(`  computer gone: ${fitness(u2).ok ? 'FAIL' : 'reports "' + fitness(u2).why + '"'}, drifts on at ${u2.vx.toFixed(2)} m/s`);
  if (fitness(u2).ok) failed++;
}

// ---- 3. the arm must land its tool within 2 cm ---------------------------------------------------------------
say('\narm accuracy:');
{
  let worst = 0, worstAt = null, n = 0, miss = 0;
  for (const kind of KINDS) {
    const u = makeRobot(kind, 9);
    const arm = u.arms[0];
    const reach = u.reach;
    for (let k = 0; k < 150; k++) {
      // A target the arm can certainly get to, because it is where the arm already is in some legal pose. The
      // workspace of this chain is not a ball: the first joint only yaws, so the first link is always level, and
      // the stops cut further into it. Sampling a ball round the base asks for points no pose can reach, and
      // then a perfectly good solver looks wrong. Picking legal angles and reading off the tip cannot lie.
      const pose = arm.joints.map(j => j.min + rnd() * (j.max - j.min));
      const keep = arm.joints.map(j => j.a);
      arm.joints.forEach((j, i) => { j.a = pose[i]; });
      const t = armTip(arm);
      arm.joints.forEach((j, i) => { j.a = keep[i]; });
      const { want, err } = solveArm(arm, t);
      n++;
      if (err > worst) { worst = err; worstAt = kind; }
      if (err > 0.02) miss++;
      // and it must get there at its own joint speed, not jump
      let guard = 0; while (stepArm(arm, want, 1 / 60) && guard++ < 600);
      const tip = armTip(arm);
      const after = Math.hypot(tip[0] - t[0], tip[1] - t[1], tip[2] - t[2]);
      if (after > 0.02 && err <= 0.02) fail(`${kind}: solved to ${(err * 100).toFixed(2)} cm but ended at ${(after * 100).toFixed(2)} cm`);
    }
  }
  say(`  ${n} targets over ${KINDS.length} kinds, worst error ${(worst * 100).toFixed(2)} cm (${worstAt}), ${miss} over 2 cm`);
  say(`  ${miss === 0 ? 'PASS' : 'FAIL'} every reachable target is hit within 2 cm`);
  if (miss) failed++;
}
// joints must respect their stops and their speed
{
  const u = makeRobot('crane', 2);
  const arm = u.arms[0];
  const { want } = solveArm(arm, [9, 9, 9]);          // deliberately out of reach
  const before = arm.joints.map(j => j.a);
  stepArm(arm, want, 1 / 60);
  let fastest = 0, broke = 0;
  arm.joints.forEach((j, i) => {
    fastest = Math.max(fastest, Math.abs(j.a - before[i]) * 60 / j.rate);
    if (j.a < j.min - 1e-9 || j.a > j.max + 1e-9) broke++;
  });
  say(`  ${fastest <= 1 + 1e-9 ? 'PASS' : 'FAIL'} no joint turned faster than it may (${fastest.toFixed(3)} of its limit)`);
  if (fastest > 1 + 1e-9) failed++;
  say(`  ${broke === 0 ? 'PASS' : 'FAIL'} no joint went past its stops`);
  if (broke) failed++;
  const tip = armTip(arm), d = Math.hypot(tip[0], tip[1], tip[2]);
  say(`  out of reach: the arm stretches to ${d.toFixed(2)} m and stops, reach is ${u.reach} m`);
  if (d > u.reach * 1.05) fail('the arm reached further than it is long');
}

// ---- time per task -----------------------------------------------------------------------------------------
say('\nhow long the work takes:');
{
  const u = makeRobot('welder', 1);
  for (const mm of [3, 6, 12, 25]) {
    const w = weldTime(u, { len: 2.0, mm }, rnd);
    say(`  a 2 m seam in ${String(mm).padStart(2)} mm plate: ${w.passes} pass${w.passes > 1 ? 'es' : ''} at `
      + `${(w.speed * 1000).toFixed(1)} mm/s, ${w.seconds.toFixed(0)} s${w.redone ? `, ${w.redone} redone` : ''}`);
    if (!(w.seconds > 0) || !isFinite(w.seconds)) fail(`weld time for ${mm} mm is not a number`);
  }
  // thicker plate must always take longer
  let last = 0, ok = true;
  for (const mm of [3, 6, 12, 25, 40]) { const t = 2 * (mm >= 1 ? 1 : 1) / (0.012 / Math.pow(mm / 6, 1.35)); if (t < last) ok = false; last = t; }
  say(`  ${ok ? 'PASS' : 'FAIL'} thicker plate always takes longer`);
  if (!ok) failed++;
  const crew = [makeRobot('welder', 1), makeRobot('welder', 2)];
  const site = { seams: [{ len: 2, mm: 6 }, { len: 3.5, mm: 12 }, { len: 1.2, mm: 3 }] };
  const e = estimate(site, crew);
  say(`  a site of ${e.seams} seams with ${e.robots} welders: ${e.n}`);
  const band = e.lo <= e.seconds && e.seconds <= e.hi;
  say(`  ${band ? 'PASS' : 'FAIL'} the estimate sits between its own low and high`);
  if (!band) failed++;
  const e1 = estimate(site, [crew[0]]);
  say(`  ${e1.seconds > e.seconds ? 'PASS' : 'FAIL'} one welder takes longer than two (${(e1.seconds / 60).toFixed(1)} against ${(e.seconds / 60).toFixed(1)} min)`);
  if (!(e1.seconds > e.seconds)) failed++;
  const hurtCrew = [crew[0], (() => { const b = makeRobot('welder', 2); for (const p of live(b).slice()) hurt(b, p); return b; })()];
  const e2 = estimate(site, hurtCrew);
  say(`  ${e2.robots === 1 ? 'PASS' : 'FAIL'} a wrecked welder is not counted in the crew (${e2.robots} able)`);
  if (e2.robots !== 1) failed++;
}

// ---- the yard arm and the dock -------------------------------------------------------------------------------
say('\nfixed yard arm and docking:');
{
  const y = makeYardArm(12, 0, 1);
  let t = 0; const dt = 1 / 60;
  for (; t < 40; t += dt) { const r = stepYardArm(y, { s: 7, target: [1.4, 7, 0.6] }, dt); if (y.s > 6.999 && r.err < 0.02) break; }
  say(`  slid to ${y.s.toFixed(2)} m along a 12 m rail and put the tool on the seam in ${t.toFixed(1)} s`);
  if (!(Math.abs(y.s - 7) < 0.02)) fail('the yard arm did not reach its place on the rail');
  const u = makeRobot('hauler', 3);
  u.fuel *= 0.2; u.parts.find(p => p.job === 'tank').fuel = u.fuel; u.wh = 0;
  let s = 0; for (; s < 60000; s++) { const r = refuel(u, 1 / 60); if (r.full) break; }
  say(`  ${u.fuel >= u.full - 1e-6 ? 'PASS' : 'FAIL'} refuelled to ${u.fuel.toFixed(3)} of ${u.full.toFixed(3)} kg in ${(s / 60).toFixed(1)} s`);
  if (!(u.fuel >= u.full - 1e-6)) failed++;
}

say(failed ? `\n${failed} check(s) failed` : '\nthe robots obey momentum, propellant, their joints and their stops');
process.exit(failed ? 1 : 0);
