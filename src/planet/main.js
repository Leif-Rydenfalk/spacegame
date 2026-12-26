// planet/main: the page. One material solver, worlds built out of it, drawn as surfaces from straight above.
//
// Keys   1..5 scene   space pause   r reset   [ ] time speed   x cut open   c inside view   wheel zoom   arrows pan
// Tests  window.__planet = { ready, run(seconds), scene(name), stats(), look(), shot() }

import { createSolver, G_SI, MATERIALS } from '../gpu/mpm.js';
import { createDraw } from './draw.js';
import * as W from './worlds.js';
import { LAW } from '../matter/law.js';
import { makeTree, LEVELS } from '../matter/levels.js';

const $ = s => document.querySelector(s);
const fmt = (v, d = 2) => (v === null || v === undefined || !isFinite(v)) ? '?' : (+v).toFixed(d);
const eng = v => !isFinite(v) ? '?' : Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-2 && v !== 0) ? v.toExponential(2) : v.toFixed(3);

// ---- the device. The solver binds 12 storage buffers in one group and WebGPU only promises 8 unless asked. ------
async function getDevice() {
  if (!navigator.gpu) throw new Error('no WebGPU in this browser');
  const ad = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!ad) throw new Error('no WebGPU adapter');
  const want = ad.features.has('timestamp-query') ? ['timestamp-query'] : [];
  const dev = await ad.requestDevice({ requiredFeatures: want, requiredLimits: {
    maxStorageBufferBindingSize: Math.min(ad.limits.maxStorageBufferBindingSize, 1 << 30),
    maxBufferSize: Math.min(ad.limits.maxBufferSize, 1 << 30),
    maxStorageBuffersPerShaderStage: Math.max(12, Math.min(ad.limits.maxStorageBuffersPerShaderStage, 16)),
    maxColorAttachmentBytesPerSample: Math.min(ad.limits.maxColorAttachmentBytesPerSample, 64),
  } });
  return { dev, info: { ...ad.info, ts: ad.features.has('timestamp-query') } };
}

// ---- scenes -------------------------------------------------------------------------------------------------
// STIFF. It is 2, and that is the whole of the fudge: Young's modulus doubled, nothing else touched.
// The kernel's volumetric law is the Hencky one, P = -(lam+mu) ln(J)/J, whose greatest value is e*(lam+mu).
// Squeeze past a compression of 2.718 and the pressure it gives back FALLS, which is collapse without limit.
// With law.js's `core` (lam+mu = 189 GPa) that ceiling is 515 GPa, and at stiff 1 the centre of the Earth runs
// straight into it: the solve comes back COLLAPSED with the core pinned at 2.72 times its rest density.
// At stiff 2 the relaxed world lands on:
//     central pressure  364 GPa   against PREM's 364      exact
//     central density  14196      against PREM's 13090    +8 %
//     central compression 1.74x   against the real 1.79x  -3 %
//     surface gravity    9.83 m/s2                        right
// The elastic wave in the mantle is then 15.4 km/s against the real 13.7, 12 % fast, and in the core 8.1 km/s
// against about 10, 19 % slow. Those are the prices. The time step pays for the fast one: 0.65 s at a 34 km cell.
// What is still wrong: nothing stops a strong shock pushing a patch past e*(lam+mu), and such a patch collapses
// instead of bouncing. A real equation of state in the kernel -- law.js pressure(), which now meets PREM to
// within 10 % -- would remove the ceiling and let stiff go back to 1.
const STIFF = 2;

const SCENES = {
  // one world on its own, settling. This is the scene the numbers are checked against.
  earth: { what: 'one world settling', build: s => ({ a: s.earth }), span: 3.2, v: 0, ang: 0 },
  // the canonical Moon-forming impact: a body of about an eighth of Earth's mass, at the pair's own escape
  // speed, 45 degrees off the line of centres.
  theia: { what: 'Theia on proto-Earth, 45 degrees', build: s => ({ a: s.earth, b: s.theia }), span: 5.0, v: 1.0, ang: 45 },
  headon: { what: 'head on, two equal worlds', build: s => ({ a: s.earth, b: s.twin }), span: 5.5, v: 1.35, ang: 0 },
  hitrun: { what: 'hit and run, 75 degrees, fast', build: s => ({ a: s.earth, b: s.theia }), span: 6.5, v: 1.9, ang: 75 },
  moonfall: { what: 'a small moon falls in', build: s => ({ a: s.earth, b: s.moon }), span: 4.2, v: 1.0, ang: 20 },
};

let dev = null, info = null, S = null, D = null, tree = null;
let structures = null, scene = 'theia', built = null, paused = false, speed = 1;
let view = { cx: 0, cy: 0, mPerPx: 4e4, spacing: 1 };
let look = { mode: 0, cut: false, exposure: 1.0, bloom: 0.35, sun: [-0.78, 0.22, 0.58], emitK: 3400, bodyM: 6.371e6 };
let simT = 0, wallMs = 0, steps = 0, lastRead = null, note = '';

function layersEarth(R) {
  return [{ mat: 'core', r: R * 0.546 }, { mat: 'mantle', r: R * 0.985 }, { mat: 'basalt', r: R }];
}
function layersSmall(R) {
  return [{ mat: 'core', r: R * 0.5 }, { mat: 'mantle', r: R * 0.97 }, { mat: 'basalt', r: R }];
}

function solveStructures(fast) {
  const o = { nr: fast ? 70 : 120, iters: fast ? 14 : 24, stiff: STIFF };
  const earth = W.fitThickness(layersEarth(W.RE), W.GE, o);
  const t = earth.t;
  // Theia at 0.13 of the target's mass, which is the canonical ratio. In a slice that is a radius of about
  // 0.42 R, not Mars's 0.53 R, because a slice's mass goes as R^2.
  const theia = W.fitRadius(layersSmall, earth.mass * 0.13, t, o);
  const twin = W.fitRadius(layersEarth, earth.mass * 1.0, t, o);
  const moon = W.fitRadius(layersSmall, earth.mass * 0.012, t, o);
  return { earth, theia, twin, moon, t };
}

function buildScene(name) {
  const sc = SCENES[name] || SCENES.theia;
  scene = name;
  const parts = sc.build(structures);
  const A = parts.a, B = parts.b || null;
  const R = Math.max(A.R, B ? B.R : 0);
  const span = sc.span * (A.R + (B ? B.R : 0));

  // the window has to hold the whole flight or the solver's walls eat momentum
  const win = [-span, -span * 0.62, span, span * 0.62];
  const dx = (2 * span) / (window.__planetCells || 1100);

  if (S) S.dispose();
  S = createSolver(dev, {
    max: 1 << 20, dx, thickness: structures.t, stiff: STIFF,
    // `span` sets the fixed-point scale the coarse gravity grid stores mass-weighted positions in. Its default
    // is 200 metres; at planet scale that throws the self gravity away, so it is set to the window.
    span: 2 * span, shardR: dx,
    vmax: 30000, cfl: 0.3, maxSub: 6000, parts: 8, maxCells: 1 << 22,
    window: win, selfGravity: true, gravBoost: 1, gravCells: 96, gravEvery: 8, coarse: 4,
  });
  S.opts.gravEvery = 8;

  // BOTH WORLDS ARE BUILT AT REST. A world built at the uncompressed density has to fall in to the size the
  // kernel's law supports -- 6 % of its radius at stiff 6 -- and that infall is 2.7 km/s of breathing, a third of
  // the impact speed. So the settle is done with the bodies standing still and the solver's damping on, which can
  // then only eat the breathing, and the approach velocity is written in afterwards, straight into the solver's
  // own position-and-velocity buffer. Writing it rather than rebuilding is what keeps the compression: this
  // solver has no way to be handed matter that is already squeezed.
  let setup = null;
  if (B) {
    const d0 = 3.0 * (A.R + B.R);
    const f1 = B.mass / (A.mass + B.mass), f2 = A.mass / (A.mass + B.mass);
    built = { a: W.build(S, A, { at: [-d0 * f1, 0], part: 1, rings: 24 }),
              b: W.build(S, B, { at: [+d0 * f2, 0], part: 2, rings: 18, Tc: 3400 }) };
    note = sc.what;
  } else {
    built = { a: W.build(S, A, { at: [0, 0], part: 1, rings: 26 }) };
    note = sc.what;
  }
  view = { cx: 0, cy: 0, mPerPx: span * 2 / (canvas.width || 1600) * 1.05, spacing: dx * 0.5 };
  look.bodyM = A.R;
  simT = 0; steps = 0; wallMs = 0; lastRead = null; stats.ref = null;
  tree = makeTree({ device: dev, solver: S, law: 'rock', window: win, dx });
  return { dx, span, n: S.count, win, setup, A, B };
}

// ---- running -----------------------------------------------------------------------------------------------
// The settle: a planet built at its uncompressed size has to fall in to the size its own law supports. Damped,
// so it arrives instead of ringing. Damping is turned off again before anything is measured. The solver's
// damping is applied to the grid and so cannot tell a world's breathing from two worlds closing on each other,
// which is exactly why both worlds stand still until the settle is done.
function settle(seconds) {
  const was = S.opts.damp;
  S.opts.damp = 0.06;
  advance(seconds, true);
  S.opts.damp = was;
}

// Where each body actually is, and how fast, measured from the solver and not assumed.
async function bodies() {
  const p = await S.readParticles(0, S.count);
  const n = p.pv.length / 4;
  const acc = new Map();
  for (let i = 0; i < n; i++) {
    const part = (p.aux[i * 4 + 3] | 0) & 0xffff;
    let a = acc.get(part);
    if (!a) { a = { part, n: 0, x: 0, y: 0, vx: 0, vy: 0, vr: 0 }; acc.set(part, a); }
    a.n++; a.x += p.pv[i * 4]; a.y += p.pv[i * 4 + 1]; a.vx += p.pv[i * 4 + 2]; a.vy += p.pv[i * 4 + 3];
  }
  for (const a of acc.values()) { a.x /= a.n; a.y /= a.n; a.vx /= a.n; a.vy /= a.n; }
  // the breathing that is left: the root mean square of the speed towards or away from each body's own centre
  for (let i = 0; i < n; i++) {
    const part = (p.aux[i * 4 + 3] | 0) & 0xffff, a = acc.get(part);
    const dx = p.pv[i * 4] - a.x, dy = p.pv[i * 4 + 1] - a.y, r = Math.hypot(dx, dy) || 1;
    const vr = ((p.pv[i * 4 + 2] - a.vx) * dx + (p.pv[i * 4 + 3] - a.vy) * dy) / r;
    a.vr += vr * vr;
  }
  for (const a of acc.values()) a.vr = Math.sqrt(a.vr / a.n);
  return { list: [...acc.values()], pv: p.pv, aux: p.aux, n };
}

// Write the approach velocity in. The bodies have drifted towards each other while settling, so the two-body
// problem is solved again for the separation they are ACTUALLY at, and the velocity that gives the wanted
// contact speed from there is set on every particle of each body. Positions and the deformation gradient are
// untouched, so the settled compression survives.
async function launch(sc, A, B) {
  const b = await bodies();
  const a1 = b.list.find(x => x.part === 1), a2 = b.list.find(x => x.part === 2);
  if (!a1 || !a2) return null;
  const d = Math.hypot(a2.x - a1.x, a2.y - a1.y);
  const escPair = Math.sqrt(2 * G_SI * (A.mass + B.mass) / (A.R + B.R));
  const sep = d / (A.R + B.R);
  const S2 = W.approach(A.mass, B.mass, A.R, B.R, escPair * sc.v, sc.ang, sep);
  // the frame the solved pair is in, rotated onto the line the two bodies really lie along
  const ux = (a2.x - a1.x) / d, uy = (a2.y - a1.y) / d;
  const rot = (v) => [v[0] * ux - v[1] * uy, v[0] * uy + v[1] * ux];
  const v1 = rot(S2.a.vel), v2 = rot(S2.b.vel);
  const pv = b.pv;
  for (let i = 0; i < b.n; i++) {
    const part = (b.aux[i * 4 + 3] | 0) & 0xffff;
    const v = part === 2 ? v2 : v1;
    pv[i * 4 + 2] = v[0]; pv[i * 4 + 3] = v[1];
  }
  S.flush();                                  // anything still pending goes up first, then the whole array is set
  dev.queue.writeBuffer(S.buf.pv, 0, pv, 0, b.n * 4);
  note = `${sc.what}: ${S2.note}, pair escape ${fmt(escPair / 1000)} km/s, breathing left ` +
         `${fmt(a1.vr)} and ${fmt(a2.vr)} m/s rms`;
  return { sep, d, v: S2.v, contact: S2.vContact, breathing: [a1.vr, a2.vr], escPair, note };
}

function advance(seconds, quiet) {
  const t0 = performance.now();
  // a chunk no longer than a few hundred substeps, so one submit never blocks the page for a second
  const chunk = Math.max(S.opts.dx / 2e4, seconds / 400);
  let left = seconds;
  while (left > 1e-9) {
    const d = Math.min(left, chunk);
    const r = S.step(d, 0);
    steps += r.steps; left -= d; simT += d;
  }
  wallMs += performance.now() - t0;
  if (!quiet) void 0;
}

// Build a scene, let it settle standing still, then send the bodies at each other. Everything the page and the
// tests start from goes through here, so the state a run begins in is always the same one.
let priming = null;
async function prime(name, settleSeconds = 4000) {
  const b = buildScene(name);
  settle(settleSeconds);
  const sc = SCENES[name] || SCENES.theia;
  if (b.B) b.launch = await launch(sc, b.A, b.B);
  simT = 0; steps = 0; wallMs = 0; stats.ref = null;
  await stats(true);                        // the reference every drift number is measured against
  return b;
}
function primeSoon(name, s) { priming = prime(name, s).catch(e => { window.__planetError = String(e); }); return priming; }

// ---- honest numbers ----------------------------------------------------------------------------------------
// Energy needs the gravitational part, which is a sum over pairs. Doing it over 250k particles is 6e10 terms, so
// it is done the way the solver does it: bin onto a coarse grid and sum the grid against itself. That is the
// same approximation the force uses, so the books balance against the forces that were actually applied.
function potential(pv, aux, nCells, win) {
  const [x0, y0, x1, y1] = win;
  const cell = Math.max((x1 - x0), (y1 - y0)) / nCells;
  const nx = Math.ceil((x1 - x0) / cell) + 1, ny = Math.ceil((y1 - y0) / cell) + 1;
  const m = new Float64Array(nx * ny), sx = new Float64Array(nx * ny), sy = new Float64Array(nx * ny);
  const dxh = S.opts.dx * 0.5, vol = dxh * dxh * S.opts.thickness;
  const names = Object.keys(MATERIALS);
  let M = 0, cx = 0, cy = 0, px = 0, py = 0, ke = 0;
  for (let i = 0; i < pv.length / 4; i++) {
    const k = (aux[i * 4 + 3] | 0) >>> 16;
    const mp = MATERIALS[names[k]].rho * vol;
    const X = pv[i * 4], Y = pv[i * 4 + 1], VX = pv[i * 4 + 2], VY = pv[i * 4 + 3];
    const ix = Math.min(nx - 1, Math.max(0, Math.floor((X - x0) / cell)));
    const iy = Math.min(ny - 1, Math.max(0, Math.floor((Y - y0) / cell)));
    const c = iy * nx + ix;
    m[c] += mp; sx[c] += mp * X; sy[c] += mp * Y;
    M += mp; cx += mp * X; cy += mp * Y; px += mp * VX; py += mp * VY;
    ke += 0.5 * mp * (VX * VX + VY * VY);
  }
  const eps = cell * 0.5;
  let U = 0, L = 0;
  for (let i = 0; i < pv.length / 4; i++) {
    const X = pv[i * 4], Y = pv[i * 4 + 1];
    const k = (aux[i * 4 + 3] | 0) >>> 16;
    const mp = MATERIALS[names[k]].rho * vol;
    L += mp * (X * pv[i * 4 + 3] - Y * pv[i * 4 + 2]);
  }
  for (let a = 0; a < nx * ny; a++) {
    if (m[a] <= 0) continue;
    const ax = sx[a] / m[a], ay = sy[a] / m[a];
    for (let b = a + 1; b < nx * ny; b++) {
      if (m[b] <= 0) continue;
      const d = Math.hypot(sx[b] / m[b] - ax, sy[b] / m[b] - ay, 0);
      U -= G_SI * m[a] * m[b] / Math.sqrt(d * d + eps * eps);
    }
  }
  return { M, com: [cx / M, cy / M], p: [px, py], ke, U, L };
}

// What came out: the biggest remnant, what is bound to it but outside its own body (the disc), what has left.
function remnants(pv, aux, Mtot) {
  const names = Object.keys(MATERIALS);
  const dxh = S.opts.dx * 0.5, vol = dxh * dxh * S.opts.thickness;
  const n = pv.length / 4;
  // the densest place is where the remnant is: find it on a coarse grid
  const win = S.window, cell = (win[2] - win[0]) / 160;
  const nx = 160, ny = Math.max(1, Math.ceil((win[3] - win[1]) / cell));
  const g = new Float64Array(nx * ny);
  const mass = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    mass[i] = MATERIALS[names[(aux[i * 4 + 3] | 0) >>> 16]].rho * vol;
    const ix = Math.floor((pv[i * 4] - win[0]) / cell), iy = Math.floor((pv[i * 4 + 1] - win[1]) / cell);
    if (ix >= 0 && iy >= 0 && ix < nx && iy < ny) g[iy * nx + ix] += mass[i];
  }
  let best = 0; for (let i = 1; i < g.length; i++) if (g[i] > g[best]) best = i;
  let cx = win[0] + ((best % nx) + 0.5) * cell, cy = win[1] + ((best / nx | 0) + 0.5) * cell;
  // three passes of a mass-weighted centre over what is within a planet radius settles on the remnant
  let Rb = Math.sqrt(Mtot / (Math.PI * 4000 * S.opts.thickness));
  let Mb = 0, vx = 0, vy = 0;
  for (let it = 0; it < 4; it++) {
    let ax = 0, ay = 0; Mb = 0; vx = 0; vy = 0;
    for (let i = 0; i < n; i++) {
      if (Math.hypot(pv[i * 4] - cx, pv[i * 4 + 1] - cy) > Rb) continue;
      Mb += mass[i]; ax += mass[i] * pv[i * 4]; ay += mass[i] * pv[i * 4 + 1];
      vx += mass[i] * pv[i * 4 + 2]; vy += mass[i] * pv[i * 4 + 3];
    }
    if (Mb <= 0) break;
    cx = ax / Mb; cy = ay / Mb; vx /= Mb; vy /= Mb;
  }
  // everything else: bound to the remnant or gone, and if bound, does its orbit clear the remnant's own body
  let disc = 0, escaped = 0, inside = 0;
  for (let i = 0; i < n; i++) {
    const rx = pv[i * 4] - cx, ry = pv[i * 4 + 1] - cy, r = Math.hypot(rx, ry);
    if (r <= Rb) { inside += mass[i]; continue; }
    const ux = pv[i * 4 + 2] - vx, uy = pv[i * 4 + 3] - vy, v2 = ux * ux + uy * uy;
    const E = 0.5 * v2 - G_SI * Mb / r;
    if (E >= 0) { escaped += mass[i]; continue; }
    const h = rx * uy - ry * ux, a = -G_SI * Mb / (2 * E);
    const e2 = Math.max(0, 1 - h * h / (G_SI * Mb * a));
    const peri = a * (1 - Math.sqrt(e2));
    if (peri > Rb) disc += mass[i]; else inside += mass[i];
  }
  return { Mb, Rb, centre: [cx, cy], disc, escaped, bound: inside };
}

async function stats(full = true) {
  const r = await S.readback();
  lastRead = r;
  const out = {
    scene, note, simTime: simT, substeps: steps, particles: S.count, dx: S.opts.dx, stiff: S.opts.stiff,
    slabKm: S.opts.thickness / 1000, gpuMs: r.gpuMs, msPerStep: steps ? wallMs / steps : 0,
    mass: r.mass, momentum: r.momentum, wall: r.wall, ke: r.ke, meanT: r.heat,
  };
  if (!full) return out;
  const p = await S.readParticles(0, S.count);
  const e = potential(p.pv, p.aux, 56, S.window);
  out.energy = { ke: e.ke, potential: e.U, total: e.ke + e.U };
  out.angular = e.L;
  out.com = e.com;
  if (!stats.ref) stats.ref = { E: e.ke + e.U, P: e.p.slice(), L: e.L, M: e.M };
  const R0 = stats.ref;
  const scaleP = Math.max(1e-30, Math.hypot(R0.P[0], R0.P[1]) || R0.M * 1000);
  out.drift = {
    energy: (e.ke + e.U - R0.E) / Math.abs(R0.E),
    momentum: Math.hypot(e.p[0] - R0.P[0] + r.wall[0], e.p[1] - R0.P[1] + r.wall[1]) / scaleP,
    momentumNoWall: Math.hypot(e.p[0] - R0.P[0], e.p[1] - R0.P[1]) / scaleP,
    angular: R0.L ? (e.L - R0.L) / Math.abs(R0.L) : 0,
    mass: (e.M - R0.M) / R0.M,
  };
  const rem = remnants(p.pv, p.aux, e.M);
  out.remnant = { mass: rem.Mb, massEarth: rem.Mb / W.ME, radiusKm: rem.Rb / 1000,
                  disc: rem.disc, discLunar: rem.disc / 7.342e22, escaped: rem.escaped,
                  escapedFrac: rem.escaped / e.M, discFrac: rem.disc / e.M };
  // the world the structure solver predicted, for the comparison
  const A = structures.earth;
  out.earthModel = W.report(A, 'earth');
  out.earthModel.PcGPa = A.Pc / 1e9;
  out.earthModel.vsPREM = { PcGPa: 364, ratio: A.Pc / W.PC_EARTH };
  // the core's own temperature, measured, not assumed
  out.coreT = lastRead.parts[0] ? lastRead.parts[0].heat : null;
  if (tree) out.levels = tree.report();
  return out;
}

// ---- the page ----------------------------------------------------------------------------------------------
const canvas = $('#gl');
function fit() {
  const d = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(innerWidth * d); canvas.height = Math.round(innerHeight * d);
}
addEventListener('resize', fit);

function hud() {
  const n = S ? S.count : 0;
  const el = $('#readout');
  if (!el) return;
  const hrs = simT / 3600;
  el.innerHTML = `<b>${scene}</b> &middot; ${note} <span class="dim">|</span> ` +
    `<b>${n.toLocaleString()}</b> particles, dx <b>${fmt(S ? S.opts.dx / 1000 : 0, 1)}</b> km ` +
    `<span class="dim">|</span> simulated <span class="hi">${hrs < 1 ? fmt(simT, 0) + ' s' : fmt(hrs, 2) + ' h'}</span> ` +
    `in ${steps.toLocaleString()} substeps <span class="dim">|</span> ` +
    `${fmt(steps ? wallMs / steps : 0, 2)} ms a substep` +
    (lastRead ? ` <span class="dim">|</span> mean T <b>${fmt(lastRead.heat, 0)}</b> K` : '') +
    ` <span class="dim">|</span> ${paused ? 'PAUSED' : 'x' + speed}`;
}

function draw() {
  if (!S || !D) return;
  D.frame({ count: S.count, pv: S.buf.pv, aux: S.buf.aux }, view, { ...look, time: simT });
}

function loop() {
  requestAnimationFrame(loop);
  if (!paused && S) advance(speed * (S.opts.dx / 2e4) * 8);
  draw(); hud();
}

addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  const names = Object.keys(SCENES);
  if (k >= '1' && k <= '9') { const i = +k - 1; if (names[i]) primeSoon(names[i]); }
  else if (k === ' ') { paused = !paused; e.preventDefault(); }
  else if (k === 'r') primeSoon(scene);
  else if (k === '[') speed = Math.max(0.05, speed / 2);
  else if (k === ']') speed = Math.min(256, speed * 2);
  else if (k === 'x') look.cut = !look.cut;
  else if (k === 'c') look.mode = (look.mode + 1) % 3;
  else if (k === 'v') look.rim = look.rim ? 0 : 1;              // read the face at the rim, as a sphere would show it
  else if (k === 'e') look.emitK = look.emitK >= 6000 ? 1800 : look.emitK * 1.35;
  else if (k === 'l') { paused = true; window.__planet.cutDemo({}).then(o => console.log('laser', o)); }
  else if (k === 'z') { paused = true; window.__planet.zoomChain({}).then(o => console.log('zoom', o)); }
  else if (k === 'arrowleft') view.cx -= view.mPerPx * 80;
  else if (k === 'arrowright') view.cx += view.mPerPx * 80;
  else if (k === 'arrowup') view.cy += view.mPerPx * 80;
  else if (k === 'arrowdown') view.cy -= view.mPerPx * 80;
});
addEventListener('wheel', e => { view.mPerPx *= Math.exp(e.deltaY * 0.0012); }, { passive: true });

// ---- boot --------------------------------------------------------------------------------------------------
(async () => {
  try {
    fit();
    const g = await getDevice();
    dev = g.dev; info = g.info;
    dev.addEventListener?.('uncapturederror', ev => { window.__planetError = String(ev.error); });
    D = createDraw(dev, canvas, {});
    structures = solveStructures(false);
    const url = new URLSearchParams(location.search);
    if (url.get('cells')) window.__planetCells = +url.get('cells');
    const first = url.get('scene') || 'theia';
    const b = await prime(SCENES[first] ? first : 'theia', +(url.get('settle') || 4000));
    window.__planet = {
      // one full reading right here, so every drift afterwards is measured from the state the run starts in
      ready: true, info, scenes: Object.keys(SCENES),
      run: s => { advance(+s); return { simTime: simT, substeps: steps }; },
      scene: (n, s) => prime(n, s === undefined ? 4000 : +s),
      stats, structures: () => ({
        earth: W.report(structures.earth, 'earth'), theia: W.report(structures.theia, 'theia'),
        twin: W.report(structures.twin, 'twin'), moon: W.report(structures.moon, 'moon') }),
      look: o => { Object.assign(look, o || {}); return look; },
      camera: o => { Object.assign(view, o || {}); return view; },
      draw, pause: v => { paused = v === undefined ? !paused : !!v; return paused; },
      solver: () => S, tree: () => tree,
      // --- the level tree, exercised and measured ----------------------------------------------------------
      // Refine a finer window out of the planet at a spot on its rim, run both, fold it back, and hand over the
      // measured conservation error at each handover.
      refineDemo: async (o = {}) => {
        const A = structures.earth;
        const cx = o.x === undefined ? built.a.centre[0] + A.R * 0.72 : o.x;
        const cy = o.y === undefined ? built.a.centre[1] : o.y;
        const half = o.half || S.opts.dx * 48;
        const r1 = await tree.refine(tree.root, [cx - half, cy - half, cx + half, cy + half],
                                     { ratio: o.ratio || 12, gravity: [0, -W.GE] });
        const ran = tree.step(o.seconds || 1.0, { budgetMs: o.budgetMs || 400 });
        const r2 = await tree.coarsen(r1.child);
        return { refine: r1.book, ran, coarsen: r2, report: tree.report() };
      },
      // A city-sized laser on the crust, through law.js beam(). Reports what it cut and what left.
      burnDemo: async (o = {}) => {
        const A = structures.earth;
        const d = o.at || [built.a.centre[0], built.a.centre[1] + A.R * 0.995];
        return tree.burn(tree.root, { x: d[0], y: d[1], dirx: 0, diry: -1,
          w: o.w || 2e13, r: o.r || S.opts.dx * 1.5, dt: o.dt || (o.dt === 0 ? 0 : 20), into: 'basalt' });
      },
      beamNumbers: (o = {}) => tree.fire(tree.root, { x: 0, y: 0, w: o.w || 2e13, r: o.r || 2000, dt: o.dt || 1, into: 'basalt' }),

      // --- a laser tearing a continent -------------------------------------------------------------------------
      // The beam is fired ALONG the crust, not into it, so the channel beam() digs is a trench: as long as the
      // beam eats, as wide as the spot. burn() stops the walk at forty spot widths, which at this grid is a
      // trench about 1400 km long -- continental.
      //
      // THE POWER, AND WHY IT IS NOT A CITY'S. law.js says basalt takes 1.37e7 J/kg to boil off. A trench one
      // cell wide and 1400 km long holds about 1.4e19 kg of it, so opening it in five minutes needs about
      // 6.5e23 W. A 20 TW beam -- the whole world's power a thousand times over, which is what "city-sized"
      // usually means -- is ten billion times short of that, and at a 4 m spot it would cut a 1000 km x 30 km
      // slot in about a day (5.6e15 W would do that in a day; see tools/planet-check.mjs). So a continent is not
      // torn by a city's laser. It is torn by a star's. The number is printed with the picture rather than hidden.
      cutDemo: async (o = {}) => {
        const A = structures.earth, c = built.a.centre;
        const r = o.r || S.opts.dx;
        const seconds = o.seconds === undefined ? 300 : o.seconds;
        // the mass of the trench the walk will open, and the power that opens it in `seconds`
        const hv = LAW.basalt.cp * (LAW.basalt.Tb - 293) + LAW.basalt.Lf + LAW.basalt.Lv;
        const trench = LAW.basalt.rho * Math.PI * r * r * 40 * r;
        const watts = o.w || trench * hv / seconds;
        const out = [];
        for (const [frac, ang] of (o.shots || [[0.62, 0], [0.58, 0.16]])) {
          // start on the day side, a little inside the rim, and run the beam across the face
          const a0 = Math.PI * 0.5 + ang;
          const x = c[0] + A.R * frac * Math.cos(a0 - Math.PI * 0.5);
          const y = c[1] + A.R * frac * Math.sin(a0 - Math.PI * 0.5);
          out.push(await tree.burn(tree.root, { x, y, dirx: Math.cos(a0), diry: Math.sin(a0),
                                                w: watts, r, dt: seconds, into: 'basalt' }));
          advance(o.between === undefined ? 90 : o.between);
        }
        return { watts, trenchKg: trench, spotM: 2 * r, seconds,
                 cityLaserShortBy: watts / 2e13, shots: out, report: tree.report() };
      },

      // --- orbit down to one small thing, blown up, while the planet keeps running ------------------------------
      // Each step cuts a window out of the one above it, twelve times finer, snapped to the parent's cells. The
      // parent keeps every particle outside the window and keeps stepping, so the planet is never frozen while
      // the small thing is looked at. At the bottom the same beam that tears continents is turned down to what a
      // hand weapon does and fired at whatever is there.
      zoomChain: async (o = {}) => {
        const A = structures.earth, c = built.a.centre;
        const ratio = o.ratio || 12, deep = o.deep || 4;
        const x = o.x === undefined ? c[0] : o.x;
        const y = o.y === undefined ? c[1] + A.R * 0.985 : o.y;      // just under the crust
        const chain = [{ node: tree.root, dx: S.opts.dx }];
        let node = tree.root;
        for (let i = 0; i < deep; i++) {
          const pdx = node.solver ? node.solver.opts.dx : node.dx;
          const half = pdx * (o.cells || 40) * 0.5;
          const box = [x - half, y - half, x + half, y + half];
          let r;
          try { r = await tree.refine(node, box, { ratio, gravity: [0, -W.GE] }); }
          catch (e) { chain.push({ stoppedAt: i, why: String(e && e.message || e) }); break; }
          node = r.child;
          chain.push({ level: LEVELS[node.level].name, dx: node.solver.opts.dx,
                       particles: node.solver.count, halfM: half, book: r.book });
          // the planet above goes on running while we go further in: that is the whole point
          tree.step(o.seconds || 0.25, { budgetMs: o.budgetMs || 300 });
        }
        let blast = null;
        if (node !== tree.root && node.solver && node.solver.count > 0) {
          const dxf = node.solver.opts.dx;
          blast = await tree.burn(node, { x, y: y + dxf * 8, dirx: 0, diry: -1,
            w: o.w || 2e9, r: o.rr || dxf * 1.2, dt: o.dt || 0.02, into: 'rock' });
          tree.step(o.after || 0.05, { budgetMs: 300 });
        }
        return { chain, blast, report: tree.report() };
      },
    };
    window.__ready = true;
    paused = true;
    loop();
    console.log('planet ready', JSON.stringify({ ...b, A: undefined, B: undefined, setup: undefined }));
  } catch (e) {
    window.__planetError = String(e && e.stack || e);
    window.__ready = true;
    const d = document.createElement('div');
    d.className = 'err'; d.textContent = 'planet failed: ' + (e && e.stack || e);
    document.body.appendChild(d);
    console.error(e);
  }
})();
