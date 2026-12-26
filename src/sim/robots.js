// sim/robots: a robot is a very small ship with arms. Same idea as sim/rounds.js and built the same way: a list
// of real parts out of DEF, each with its mass and its place on the body, and what the robot can do follows from
// which of those parts are still there. Shoot a nozzle off and it flies crooked. Shoot the computer and it drifts
// dead. Shoot an arm and it cannot hold anything. Nothing is a flag that says "broken": the motion is worked out
// from the nozzles that are left, so the crooked flight is the arithmetic, not a special case.
//
// Everything is SI: metres, kilograms, seconds, newtons. The plane is the game's plane, so a pose is x, y and an
// angle, and the arms reach in three dimensions above it.
import { DEF, T } from './data.js';
import { rng } from './util.js';

const G0 = 9.81;
export const JOB = { frame: 1, tank: 2, power: 4, nozzle: 8, brain: 16, eye: 32, arm: 64, tool: 128, lamp: 256 };
export const KINDS = ['hauler', 'welder', 'inspector', 'crane', 'tug', 'seamer'];
// what each kind is for, and so what it is made of. reach is arm length in metres, thrust the total it can push
// with, arms how many, anchor whether it grips the hull and works off that instead of its jets.
const SPEC = {
  hauler:    { kg: 420, arms: 1, reach: 2.4, nozzles: 12, tool: 'gripper', anchor: false, skill: 0.9 },
  welder:    { kg: 260, arms: 2, reach: 1.8, nozzles: 10, tool: 'welder',  anchor: true,  skill: 1.0 },
  inspector: { kg:  90, arms: 1, reach: 0.9, nozzles: 8,  tool: 'camera',  anchor: false, skill: 1.1 },
  // the two that work outside on hulls: hot gas instead of cold, because they carry tonnes and cross a whole yard
  tug:       { kg: 4800, arms: 2, reach: 3.6, nozzles: 12, tool: 'gripper', anchor: false, skill: 0.9, push: 15 },
  seamer:    { kg: 1100, arms: 2, reach: 2.8, nozzles: 12, tool: 'welder',  anchor: true,  skill: 1.0, push: 12 },
  crane:     { kg: 1800, arms: 2, reach: 6.5, nozzles: 8, tool: 'gripper', anchor: true,  skill: 0.8 },
};
const part = (id, kg, job, o = {}) => ({ job, id, t: T[id], kg, n: (DEF[T[id]] || {}).n || id, ...o });

// ---- making one ---------------------------------------------------------------------------------------------
// kind and seed together always give the same robot, on every machine, the way round() does.
export function makeRobot(kind, seed = 0) {
  const s = SPEC[kind]; if (!s) throw new Error(`robots: no kind "${kind}"`);
  const R = rng((KINDS.indexOf(kind) + 1) * 7919 + seed * 104729 + 23);
  const kg = s.kg * (0.9 + R() * 0.2);
  const parts = [];
  // the body: a box as long as its mass needs. Everything is placed on it in metres from the middle.
  const L = Math.cbrt(kg / 900) * 1.6, W = L * 0.62, Hh = L * 0.45;
  parts.push(part('carbon_tube_frame', kg * 0.26, 'frame', { x: 0, y: 0, z: 0, L, W, h: Hh }));
  parts.push(part('battery', kg * 0.14, 'power', { x: -L * 0.2, y: 0, z: 0, wh: kg * 0.14 * 180 }));
  parts.push(part('combat_centre', kg * 0.04, 'brain', { x: L * 0.3, y: 0, z: 0 }));
  parts.push(part('infrared_telescope', kg * 0.03, 'eye', { x: L * 0.42, y: 0, z: Hh * 0.4 }));
  parts.push(part('running_light', kg * 0.004, 'lamp', { x: L * 0.42, y: W * 0.3, z: Hh * 0.5 }));
  // propellant. Cold gas, because a robot works next to a hull and a hot exhaust is not welcome there.
  const jet = DEF[T.rcs] || { rcs: 70000, isp: 2500, kg: 800 };
  const fuel = kg * (s.push ? 0.3 : 0.12);
  parts.push(part('tankh', kg * 0.07, 'tank', { x: -L * 0.34, y: 0, z: 0, fuel, full: fuel }));
  // the nozzles: an even ring round the body, each pushing straight out, so any direction and either spin is
  // available while they all work, and the loss of any one is felt as a pull to one side.
  const nn = s.nozzles, thrust = kg * (s.push || 0.9) / nn;      // enough for about 0.9 m/s2 all together
  for (let i = 0; i < nn; i++) {
    const a = (i / nn) * Math.PI * 2 + 0.17;
    const px = Math.cos(a) * L * 0.5, py = Math.sin(a) * W * 0.5;
    // it pushes outward, so the robot is shoved the opposite way
    parts.push(part('rcs', kg * 0.012, 'nozzle', { x: px, y: py, z: 0, dx: Math.cos(a), dy: Math.sin(a),
      F: thrust, isp: s.push ? 380 : (jet.isp || 2500) * 0.05 + 50, i }));
  }
  // the arms. Six joints each, the last three close together so the tool can be pointed any way, which is what
  // a real arm does and what makes a seam reachable from more than one approach.
  const arms = [];
  for (let k = 0; k < s.arms; k++) {
    const sign = s.arms === 1 ? 1 : (k ? -1 : 1);
    arms.push(makeArm(s.reach, { x: L * 0.1, y: sign * W * 0.5, z: Hh * 0.35 }, R, k));
    parts.push(part('robot_arm', kg * 0.09, 'arm', { x: L * 0.1, y: sign * W * 0.5, z: Hh * 0.35, arm: k }));
    parts.push(part(TOOL_PART[s.tool], kg * 0.02, 'tool', { arm: k, tool: s.tool }));
  }
  const dry = parts.reduce((a, p) => a + p.kg, 0);
  const u = {
    kind, seed, parts, arms, L, W, h: Hh, skill: s.skill * (0.88 + R() * 0.24), anchor: s.anchor, anchored: false,
    kg: dry + fuel, dry, fuel, full: fuel,
    x: 0, y: 0, a: 0, vx: 0, vy: 0, w: 0,
    I: 0, gone: 0, wh: kg * 0.14 * 180, whFull: kg * 0.14 * 180,
    tool: s.tool, reach: s.reach,
  };
  u.I = inertia(u);
  u.n = `${parts.length} parts, ${u.kg.toFixed(0)} kg, ${s.arms} arm${s.arms > 1 ? 's' : ''}, ${nn} nozzles`;
  return u;
}
const TOOL_PART = { gripper: 'robot_arm', welder: 'orbital_welder', cutter: 'plasma_cutter', camera: 'infrared_telescope' };

// a chain of six joints: yaw, pitch, pitch, roll, pitch, roll. Lengths fall off down the arm the way they do on
// a real one, because the first joints carry the whole reach and the last only point the tool.
function makeArm(reach, base, R, idx) {
  const seg = [reach * 0.42, reach * 0.38, reach * 0.12, reach * 0.05, reach * 0.03];
  const AX = ['z', 'y', 'y', 'x', 'y', 'x'];
  const joints = AX.map((axis, i) => ({
    axis, a: 0, want: 0,
    min: axis === 'z' ? -Math.PI : -2.6, max: axis === 'z' ? Math.PI : 2.6,
    rate: 0.9 + 0.5 * (i > 2 ? 1 : 0),            // rad/s, the wrist is quicker than the shoulder
    len: seg[i] === undefined ? 0 : seg[i],
  }));
  return { base: { ...base }, joints, reach, idx, dead: false, grip: null };
}

// ---- where the tool actually is ------------------------------------------------------------------------------
const rot = (axis, a, v) => {
  const c = Math.cos(a), s = Math.sin(a);
  if (axis === 'z') return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]];
  if (axis === 'y') return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
  return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c];
};
// every joint's place and the tip, in the robot's own frame
export function armPoints(arm) {
  const pts = [[arm.base.x, arm.base.y, arm.base.z]];
  let p = pts[0];
  // the frame carried down the chain, as three axes
  let ex = [1, 0, 0], ey = [0, 1, 0], ez = [0, 0, 1];
  for (const j of arm.joints) {
    const ang = j.a;
    const turn = v => {
      // turn v about the joint's own axis expressed in the carried frame
      const ax = j.axis === 'z' ? ez : j.axis === 'y' ? ey : ex;
      return rodrigues(v, ax, ang);
    };
    ex = turn(ex); ey = turn(ey); ez = turn(ez);
    p = [p[0] + ex[0] * j.len, p[1] + ex[1] * j.len, p[2] + ex[2] * j.len];
    pts.push(p);
  }
  return pts;
}
export const armTip = arm => armPoints(arm).at(-1);
function rodrigues(v, k, a) {
  const c = Math.cos(a), s = Math.sin(a);
  const kd = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  const kx = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
  return [v[0] * c + kx[0] * s + k[0] * kd * (1 - c),
          v[1] * c + kx[1] * s + k[1] * kd * (1 - c),
          v[2] * c + kx[2] * s + k[2] * kd * (1 - c)];
}

// ---- reaching for a point ------------------------------------------------------------------------------------
// Cyclic coordinate descent: take each joint in turn from the tip back, and turn it the amount that brings the
// tip nearest the target, inside its stops. It converges on a chain this short in a handful of sweeps and it
// never needs a matrix to be inverted, which is what makes it safe when the arm is stretched straight out and a
// jacobian would blow up. The answer is the joint angles it WANTS; stepArm moves towards them at the joint's own
// speed, so the arm cannot teleport.
export function solveArm(arm, target, sweeps = 24) {
  const save = arm.joints.map(j => j.a);
  // Plain cyclic descent jams: a joint runs onto its stop, the ones before it are already pointed the wrong way,
  // and every further sweep asks for the same impossible turn. Measured on the crane it stuck 77 cm out and
  // stayed there however many sweeps it was given. Two things get it loose. The turn is damped, so a joint does
  // not throw itself onto a stop in one go; and if that still does not land it, the arm is folded into a few
  // different starting poses and the best answer of the lot is kept.
  const starts = [save, arm.joints.map((j, i) => (i % 2 ? 0.7 : -0.5) * Math.min(1, j.max)),
                  arm.joints.map((j, i) => (i === 0 ? 0 : 0.9) * Math.min(1, j.max)),
                  arm.joints.map(() => 0)];
  let best = null, bestErr = Infinity;
  for (const start of starts) {
    arm.joints.forEach((j, i) => { j.a = Math.max(j.min, Math.min(j.max, start[i])); });
    const got = descend(arm, target, sweeps);
    if (got.err < bestErr) { bestErr = got.err; best = got.want; }
    if (bestErr < 2e-3) break;                 // 2 mm is better than the arm can hold anyway
  }
  // A last polish from the best pose found. The restarts are there to get out of a jam, and the pose they land
  // on is usually the right shape but not yet settled; a longer run from there closes the last centimetres.
  if (bestErr > 2e-3 && best) {
    arm.joints.forEach((j, i) => { j.a = best[i]; });
    const got = descend(arm, target, sweeps * 4);
    if (got.err < bestErr) { bestErr = got.err; best = got.want; }
  }
  arm.joints.forEach((j, i) => { j.a = save[i]; });
  return { want: best, err: bestErr };
}
function descend(arm, target, sweeps) {
  const want = arm.joints.map(j => j.a);
  const save = arm.joints.map(j => j.a);
  for (let s = 0; s < sweeps; s++) {
    for (let i = arm.joints.length - 1; i >= 0; i--) {
      const pts = armPoints(arm), tip = pts.at(-1), piv = pts[i];
      const axWorld = jointAxis(arm, i);
      // A hinge turns about one axis, so only what is square to that axis can be corrected. Both arms are
      // flattened into the joint's own plane first. Using the raw angle between tip and target overshoots
      // whenever the error has a part along the axis, and the chain then wanders instead of settling.
      const flat = v => {
        const d2 = v[0] * axWorld[0] + v[1] * axWorld[1] + v[2] * axWorld[2];
        return [v[0] - d2 * axWorld[0], v[1] - d2 * axWorld[1], v[2] - d2 * axWorld[2]];
      };
      const a = flat([tip[0] - piv[0], tip[1] - piv[1], tip[2] - piv[2]]);
      const b = flat([target[0] - piv[0], target[1] - piv[1], target[2] - piv[2]]);
      const la = Math.hypot(...a), lb = Math.hypot(...b);
      if (la < 1e-7 || lb < 1e-7) continue;
      const dot = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb);
      let d = Math.acos(Math.max(-1, Math.min(1, dot)));
      if (!(d > 1e-7)) continue;
      // which way round: the sign comes from the cross product against this joint's axis
      const cr = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const sgn = Math.sign(cr[0] * axWorld[0] + cr[1] * axWorld[1] + cr[2] * axWorld[2]) || 1;
      const j = arm.joints[i];
      j.a = Math.max(j.min, Math.min(j.max, j.a + sgn * d * 0.65));   // damped, so it eases onto a stop
    }
  }
  for (let i = 0; i < arm.joints.length; i++) { want[i] = arm.joints[i].a; arm.joints[i].a = save[i]; }
  const err = (() => { const keep = arm.joints.map(j => j.a); arm.joints.forEach((j, i) => { j.a = want[i]; });
    const tip = armTip(arm); arm.joints.forEach((j, i) => { j.a = keep[i]; });
    return Math.hypot(tip[0] - target[0], tip[1] - target[1], tip[2] - target[2]); })();
  return { want, err };
}
function jointAxis(arm, i) {
  let ex = [1, 0, 0], ey = [0, 1, 0], ez = [0, 0, 1];
  for (let k = 0; k <= i; k++) {
    const j = arm.joints[k];
    const ax = j.axis === 'z' ? ez : j.axis === 'y' ? ey : ex;
    if (k === i) return ax;
    ex = rodrigues(ex, ax, j.a); ey = rodrigues(ey, ax, j.a); ez = rodrigues(ez, ax, j.a);
  }
  return [0, 0, 1];
}
// move the joints towards what solveArm asked for, no faster than each one can turn
export function stepArm(arm, want, dt) {
  let moving = false;
  arm.joints.forEach((j, i) => {
    const d = want[i] - j.a, lim = j.rate * dt;
    if (Math.abs(d) <= lim) j.a = want[i]; else { j.a += Math.sign(d) * lim; moving = true; }
  });
  return moving;
}

// ---- what the nozzles can still do ---------------------------------------------------------------------------
export const lost = (u, job) => (u.gone & JOB[job]) !== 0;
export const live = u => u.parts.filter(p => p.job === 'nozzle' && !p.dead);
function inertia(u) {
  // a box of its own size, plus every part at its own place
  let I = 0;
  for (const p of u.parts) I += p.kg * ((p.x || 0) ** 2 + (p.y || 0) ** 2);
  return Math.max(1e-3, I + u.kg * (u.L * u.L + u.W * u.W) / 12);
}
// Pick throttles for the nozzles that still work so the push and the spin come out as near to want as they can.
// Greedy and then refined: each nozzle is scored by how much of what is still wanted it would supply, the best is
// opened, the demand is reduced by what it gave, and round again. Nozzles only push, never pull, so this is the
// honest shape of the problem and a least squares fit would propose negative thrust that no jet can make.
export function allocate(u, want) {
  const ns = live(u);
  const out = new Map();
  if (!ns.length || lost(u, 'brain')) return { out, got: { fx: 0, fy: 0, tq: 0 } };
  let need = { fx: want.fx || 0, fy: want.fy || 0, tq: want.tq || 0 };
  const got = { fx: 0, fy: 0, tq: 0 };
  // the force a nozzle makes is opposite the way it points
  const of = p => ({ fx: -p.dx * p.F, fy: -p.dy * p.F, tq: p.x * (-p.dy * p.F) - p.y * (-p.dx * p.F) });
  // The two scales are what this robot can actually produce, so force and torque are compared like with like.
  // Scaling by the size of the request instead makes a request with no spin in it divide the spin term by
  // almost nothing, and the allocator then shuts every nozzle rather than push without spinning.
  const Fsum = ns.reduce((a, p) => a + p.F, 0) || 1;
  const lever = Math.max(1e-3, Math.max(u.L, u.W) * 0.5);
  const wT = Fsum, wQ = Fsum * lever;
  for (let round = 0; round < ns.length; round++) {
    let best = null, bestScore = 1e-9;
    for (const p of ns) {
      if ((out.get(p) || 0) >= 1) continue;
      const f = of(p);
      const sc = (f.fx * need.fx + f.fy * need.fy) / (wT * wT) + (f.tq * need.tq) / (wQ * wQ);
      if (sc > bestScore) { bestScore = sc; best = p; }
    }
    if (!best) break;
    const f = of(best);
    // how far to open it: enough to supply what is left in the direction it helps, never past full
    const denom = (f.fx * f.fx + f.fy * f.fy) / (wT * wT) + (f.tq * f.tq) / (wQ * wQ);
    let th = denom > 0 ? bestScore / denom : 0;
    th = Math.max(0, Math.min(1 - (out.get(best) || 0), th));
    if (th < 1e-4) break;
    out.set(best, (out.get(best) || 0) + th);
    need.fx -= f.fx * th; need.fy -= f.fy * th; need.tq -= f.tq * th;
    got.fx += f.fx * th; got.fy += f.fy * th; got.tq += f.tq * th;
  }
  return { out, got };
}

// ---- one step ------------------------------------------------------------------------------------------------
// want: { fx, fy, tq } in the robot's own frame, or { to: [x, y] } to go somewhere, or { hold: true }.
// Returns what it actually did, including the propellant it burned, so the caller can check the books.
export function stepRobot(u, want = {}, dt = 1 / 60) {
  const r = { burned: 0, dpx: 0, dpy: 0, dL: 0, thrusting: 0, reached: false, why: '' };
  if (lost(u, 'brain')) { r.why = 'computer gone'; drift(u, dt); return r; }
  let ask = want;
  if (want.to) {
    // a plain steer: push towards the point, slow down as it arrives, and hold the heading
    const dx = want.to[0] - u.x, dy = want.to[1] - u.y, d = Math.hypot(dx, dy);
    const vmax = want.vmax || 1.2, acc = maxAcc(u);
    const vwant = Math.min(vmax, Math.sqrt(Math.max(0, 2 * acc * 0.6 * Math.max(0, d - 0.02))));
    const ux = d > 1e-9 ? dx / d : 0, uy = d > 1e-9 ? dy / d : 0;
    const ex = ux * vwant - u.vx, ey = uy * vwant - u.vy;
    const k = u.kg / Math.max(dt, 1e-3) * 0.5;
    const c = Math.cos(-u.a), s = Math.sin(-u.a);
    ask = { fx: (ex * c - ey * s) * k, fy: (ex * s + ey * c) * k, tq: want.face === undefined ? -u.w * u.I * 0.8 : (Math.atan2(Math.sin(want.face - u.a), Math.cos(want.face - u.a)) * 1.6 - u.w * 1.9) * u.I };
    r.reached = d < (want.near || 0.05) && Math.hypot(u.vx, u.vy) < 0.05;
  }
  if (u.anchored) { r.why = 'anchored'; return r; }   // gripping the hull: the hull takes the loads
  for (const p of u.parts) if (p.job === 'nozzle') p.fire = 0;   // last step must not linger on a jet now shut
  const { out, got } = allocate(u, ask);
  if (!out.size) { r.why = live(u).length ? 'nothing asked' : 'no nozzles left'; drift(u, dt); return r; }
  // propellant, by the rocket equation's own bookkeeping: mdot = F / (Isp g0)
  let burn = 0;
  for (const [p, th] of out) burn += (p.F * th) / (p.isp * G0) * dt;
  const tank = u.parts.find(p => p.job === 'tank' && !p.dead);
  const have = tank ? Math.min(tank.fuel, u.fuel) : 0;
  const scale = burn > have ? (have > 0 ? have / burn : 0) : 1;
  burn *= scale;
  if (tank) tank.fuel -= burn;
  u.fuel = Math.max(0, u.fuel - burn);
  u.kg -= burn;
  r.burned = burn;
  r.thrusting = out.size;
  // the push in the world's frame
  const c = Math.cos(u.a), s = Math.sin(u.a);
  const fx = (got.fx * c - got.fy * s) * scale, fy = (got.fx * s + got.fy * c) * scale;
  r.dpx = fx * dt; r.dpy = fy * dt; r.dL = got.tq * scale * dt;
  u.vx += r.dpx / u.kg; u.vy += r.dpy / u.kg; u.w += r.dL / u.I;
  for (const [p, th] of out) p.fire = th * scale;
  move(u, dt);
  return r;
}
function drift(u, dt) { for (const p of u.parts) if (p.job === 'nozzle') p.fire = 0; move(u, dt); }
function move(u, dt) { u.x += u.vx * dt; u.y += u.vy * dt; u.a += u.w * dt; }
export const maxAcc = u => live(u).reduce((a, p) => a + p.F, 0) / Math.max(1, u.kg) * 0.3;     // a ring of jets: what points the right way adds up to about a third
// how much it can still change its speed by, which is what decides whether it can take a job at all
export const budget = u => {
  const ve = (live(u)[0]?.isp || 100) * G0;
  return ve * Math.log(u.kg / Math.max(1e-6, u.kg - u.fuel));
};

// ---- being hit -------------------------------------------------------------------------------------------------
// Takes a part off. Everything that follows (flying crooked, not being able to hold, drifting dead) comes out of
// the arithmetic above, because that only ever looks at the parts that are left.
export function hurt(u, p) {
  if (!p || p.dead) return null;
  p.dead = true;
  u.gone |= JOB[p.job] || 0;
  if (p.job === 'nozzle') { p.fire = 0; if (!live(u).length) u.gone |= JOB.nozzle; }
  if (p.job === 'arm' && u.arms[p.arm]) { u.arms[p.arm].dead = true; u.arms[p.arm].grip = null; }
  if (p.job === 'tank') { u.fuel = Math.min(u.fuel, p.fuel * 0.1); p.fuel = u.fuel; }
  if (p.job === 'power') u.wh = 0;
  u.kg -= p.kg * 0.5;                   // the piece leaves, half its mass as fragments
  u.I = inertia(u);
  return p;
}
// is the robot still able to do its work, and if not, why
export function fitness(u) {
  const ns = live(u);
  const arms = u.arms.filter(a => !a.dead);
  if (lost(u, 'brain')) return { ok: false, why: 'computer gone, drifting dead' };
  if (!ns.length) return { ok: false, why: 'every nozzle gone, cannot move' };
  if (u.fuel <= 1e-6) return { ok: false, why: 'no propellant left' };
  // can what is left still push every way and turn both ways? If not it can move but not hold a pose.
  const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  let worst = 1;
  for (const [fx, fy, tq] of dirs) {
    const want = { fx: fx * u.kg, fy: fy * u.kg, tq: tq * u.I };
    const { got } = allocate(u, want);
    const asked = Math.hypot(want.fx, want.fy) + Math.abs(want.tq);
    const gotv = (got.fx * fx + got.fy * fy) / Math.max(1e-9, Math.hypot(fx, fy) || 1) + got.tq * tq;
    worst = Math.min(worst, asked > 0 ? Math.max(0, gotv) / asked : 1);
  }
  if (worst < 0.02) return { ok: false, why: 'cannot push every way, it would only spin', authority: worst };
  return { ok: true, why: arms.length ? '' : 'can move but has no arm left', authority: worst, arms: arms.length };
}

// ---- how long a job takes ----------------------------------------------------------------------------------------
// From the physics, not from a number typed in. A weld runs at a speed set by how thick the plate is, because the
// pool has to be taken right through it; thicker plate means more passes as well as a slower one.
export const weldSpeed = mm => 0.012 / Math.max(0.25, Math.pow(Math.max(1, mm) / 6, 1.35));   // m/s of seam
export const passes = mm => Math.max(1, Math.ceil(mm / 8));
// seam: { len (m), mm (plate thickness) }. Gives seconds for this robot on this seam, with its own skill and the
// luck of the day. A weld is checked afterwards and a few per cent fail and have to be cut out and done again.
export function weldTime(u, seam, R = Math.random) {
  const sp = weldSpeed(seam.mm) * (u.skill || 1);
  const np = passes(seam.mm);
  const spread = 0.85 + R() * 0.3;                   // this task on this day
  const base = seam.len * np / Math.max(1e-6, sp) * spread;
  const setup = 6 + seam.len * 1.5;                  // getting the arm on the seam and the gas going
  let total = base + setup, redone = 0;
  const failRate = 0.03 / (u.skill || 1);
  for (let p = 0; p < np; p++) if (R() < failRate) { redone++; total += seam.len / Math.max(1e-6, sp) * 1.6 + 20; }
  return { seconds: total, passes: np, redone, speed: sp };
}
// What is left to do at a site, with a low and a high, because the retries are luck and the answer is a range.
// site: { seams: [{len, mm}], robots optional }. robots: the ones assigned.
export function estimate(site, robots) {
  const seams = site.seams || [];
  const crew = (robots || []).filter(u => fitness(u).ok && u.tool === 'welder');
  const able = crew.length || 1;
  let lo = 0, hi = 0, mid = 0;
  for (const s of seams) {
    const sp = weldSpeed(s.mm), np = passes(s.mm);
    const skill = crew.length ? crew.reduce((a, u) => a + u.skill, 0) / crew.length : 1;
    const t = s.len * np / (sp * skill) + 6 + s.len * 1.5;
    lo += t * 0.85; mid += t; hi += t * 1.15 + np * (0.03 / skill) * (s.len / sp * 1.6 + 20) * 3;
  }
  return { seconds: mid / able, lo: lo / able, hi: hi / able, robots: crew.length, seams: seams.length,
           n: `${(mid / able / 60).toFixed(1)} min, between ${(lo / able / 60).toFixed(1)} and ${(hi / able / 60).toFixed(1)}` };
}

// ---- the fixed arms on the dock -------------------------------------------------------------------------------
// A yard arm is the same chain of joints, but its base slides along a rail instead of flying, so it has no
// nozzles and no propellant and it never runs out of either.
export function makeYardArm(railLen, at = 0, seed = 0) {
  const R = rng(seed * 7919 + 101);
  const arm = makeArm(4.5, { x: 0, y: 0, z: 0 }, R, 0);
  return { rail: railLen, s: Math.max(0, Math.min(railLen, at)), rate: 0.6, arm, tool: 'welder',
           skill: 1.05, kind: 'yardarm', dead: false };
}
export function stepYardArm(y, want, dt) {
  if (want && want.s !== undefined) {
    const d = want.s - y.s, lim = y.rate * dt;
    y.s += Math.abs(d) <= lim ? d : Math.sign(d) * lim;
    y.s = Math.max(0, Math.min(y.rail, y.s));
  }
  if (want && want.target) {
    const t = [want.target[0], want.target[1] - y.s, want.target[2]];
    const { want: w, err } = solveArm(y.arm, t);
    stepArm(y.arm, w, dt);
    return { err };
  }
  return { err: 0 };
}

// ---- docking: filling up again ---------------------------------------------------------------------------------
export function refuel(u, dt, rate = 0.6, amps = 400) {
  const tank = u.parts.find(p => p.job === 'tank' && !p.dead);
  let took = 0;
  if (tank) {
    const room = tank.full - tank.fuel;
    took = Math.min(room, rate * dt);
    tank.fuel += took; u.fuel += took; u.kg += took;
  }
  if (!lost(u, 'power')) u.wh = Math.min(u.whFull, u.wh + amps * dt / 3600 * 100);
  return { fuel: took, full: u.fuel >= u.full - 1e-9 && u.wh >= u.whFull - 1e-9 };
}
