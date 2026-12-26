// gpu/mpm: an MLS-MPM material solver that runs on the GPU through WebGPU compute.
//
// WHAT IT IS. Every piece of matter is a cloud of particles carrying mass, velocity, a deformation gradient and
// a damage number. Each step the particles throw their mass and momentum onto a background grid, the grid solves
// the momentum balance, and the particles read the answer back. That is MLS-MPM (Hu and others, 2018). It gives
// elastic waves, plastic flow, tearing, fragments, liquids and gases out of one solver, and contact between
// separate bodies is free because they share the grid.
//
// UNITS. SI throughout: metres, seconds, kilograms, pascals, kelvin. The simulation plane is the game's plane,
// x ahead and y to port. The third dimension is a fixed slab thickness, so this is PLANE STRAIN. Ships are about
// 2.4 m tall, so a 2.4 m slab is a whole ship and plane strain is a fair model of one. Small test pieces are run
// with their own thickness: a 30 mm shell is given a 30 mm slab.
//
// THE STIFFNESS SCALE, written down and not hidden.
//   Real steel has E = 200 GPa and a density of 7850 kg/m3, so its elastic wave speed is sqrt(E/rho) = 5048 m/s.
//   An explicit solver has to keep dt below about 0.3 dx / c. At dx = 0.16 m that is 9.5 microseconds, so one
//   sixtieth of a second of game time costs 1750 substeps. That is the real price of real steel.
//   `stiff` multiplies Young's modulus of the solids and the bulk modulus of the liquids. It does NOT touch the
//   yield stress, the strain to failure or the gas pressure.
//     stiff = 1     true material. Steel wave speed 5048 m/s. What the lab uses for the physics checks.
//     stiff = 0.01  Young's modulus one hundredth of real, wave speed one tenth, 505 m/s for steel. Time step
//                   ten times longer. The cost: the elastic strain at yield grows by the same hundred times
//                   (steel yields at 0.175 % of strain in reality, at 17.5 % here), so the metal looks springy
//                   before it gives. Yield stress and failure strain stay real, so how much energy it takes to
//                   punch a hole and how far a crack runs are unchanged.
//   Nothing else is scaled anywhere in this file.
//
// LEVEL OF DETAIL. A whole undamaged ship should stay a rigid body and cost nothing. `wake(region)` turns the
// particles inside a region into the active set, `step` only ever touches the active set, and `sleep()` hands
// back what happened per part so the rigid-body side of the game can take over again.
//
// THE WINDOW. The grid is a dense box over the part of the world that holds the active material, and its edge is
// a wall: whatever reaches it is stopped, and anything that gets past it stops where it is. Those are momentum
// sinks, and so are the floor, the speed cap and the clamp, so readback() reports `wall`: the running total of
// everything the solver has taken out. momentum + wall is the conserved quantity, except with clamp0 on, where
// the clamp holds part 0 directly and only its grid side is counted.

import { computeWGSL } from './mpm.wgsl.js';
import { LAW, heatOf } from '../matter/law.js';

// ---- materials ------------------------------------------------------------------------------------------------
// Real numbers at room temperature. E in Pa, rho in kg/m3, sigY/sigT in Pa, cp in J/(kg K).
// kind: 0 ductile metal (von Mises plus damage), 1 brittle (cracks in tension, rubble afterwards),
//       2 liquid (Tait equation of state), 3 gas (ideal gas run adiabatically).
// How a thing looks is this file's own business and nothing to do with how it behaves, so the two are kept apart.
// col is the albedo and rough the roughness the renderer wants; weibull is the spread of flaw strengths used by
// the brittle path, and visc the viscosity of a liquid. Everything else now comes from matter/law.js.
const LOOK = {
  steel:     { col: [0.30, 0.32, 0.35], rough: 0.38 },
  titanium:  { col: [0.38, 0.37, 0.34], rough: 0.45 },
  aluminium: { col: [0.46, 0.48, 0.51], rough: 0.30 },
  copper:    { col: [0.52, 0.31, 0.21], rough: 0.32 },
  tungsten:  { col: [0.28, 0.28, 0.30], rough: 0.42 },
  composite: { col: [0.10, 0.11, 0.13], rough: 0.55 },
  ceramic:   { col: [0.78, 0.76, 0.70], rough: 0.50 },
  porcelain: { col: [0.84, 0.83, 0.80], rough: 0.25 },
  glass:     { col: [0.62, 0.74, 0.80], rough: 0.08 },
  rock:      { col: [0.27, 0.24, 0.21], rough: 0.85, weibull: 6 },
  basalt:    { col: [0.21, 0.20, 0.19], rough: 0.88, weibull: 8 },
  mantle:    { col: [0.24, 0.20, 0.17], rough: 0.90, weibull: 6 },
  core:      { col: [0.34, 0.30, 0.28], rough: 0.55 },
  chondrite: { col: [0.26, 0.23, 0.20], rough: 0.92, weibull: 4 },
  ironrock:  { col: [0.33, 0.31, 0.30], rough: 0.55 },
  rubble:    { col: [0.25, 0.22, 0.19], rough: 0.95, weibull: 2 },
  dust:      { col: [0.30, 0.27, 0.24], rough: 1.0,  weibull: 2 },
  ice:       { col: [0.55, 0.70, 0.82], rough: 0.20, weibull: 5 },
  polymer:   { col: [0.36, 0.34, 0.33], rough: 0.70 },
  flesh:     { col: [0.52, 0.30, 0.28], rough: 0.80 },
  water:     { col: [0.14, 0.33, 0.46], rough: 0.05, visc: 1.0e-3 },
  fuel:      { col: [0.30, 0.26, 0.14], rough: 0.10, visc: 1.5e-3 },
  air:       { col: [0.55, 0.62, 0.70], rough: 1.0 },
  oxygen:    { col: [0.45, 0.70, 0.85], rough: 1.0 },
};
// One table of matter for the whole game. law.js decides what steel is; this file only decides how to draw it and
// how to run it on the card. The names and the meaning of kind are already the same on both sides, so the mapping
// is a rename: Y is the yield of a metal, S the tensile strength of something brittle, mu its inner friction, and
// for a liquid or a gas law.js keeps the bulk modulus or the rest pressure in the same E column.
function fromLaw(name) {
  // By name, never by position. LAWS and MAT_NAMES are in different orders on purpose (ironrock is sixth in one
  // and fifteenth in the other), so any arithmetic on an index from one table against the other is wrong. A name
  // this file asks for and law.js does not have is a mistake worth stopping for, not a silent grey default.
  const a = LAW[name];
  if (!a) throw new Error(`mpm: no matter called "${name}" in matter/law.js (names must match exactly)`);
  const look = LOOK[name] || { col: [0.5, 0.5, 0.5], rough: 0.6 };
  const m = {
    kind: a.kind, rho: a.rho, nu: a.nu, cp: a.cp, epsF: a.epsF,
    col: look.col, rough: look.rough,
    // the heat side, carried through so melting, glow and conduction all read the same numbers
    cond: a.k, Tm: a.Tm, Lf: a.Lf, Tb: a.Tb, Lv: a.Lv, Rs: a.Rs, gru: a.gru, em: a.em, ab: a.ab, M: a.M,
  };
  if (a.kind <= 1) { m.E = a.E; if (a.kind === 0) m.sigY = a.Y; else { m.sigT = a.S; m.fric = a.mu; } }
  else if (a.kind === 2) { m.K = a.E; m.gamma = 7; m.visc = look.visc || 1e-3; }
  else { m.p0 = a.E; m.gamma = a.gam; }
  if (look.weibull) m.weibull = look.weibull;
  return m;
}
export const MATERIALS = Object.fromEntries(Object.keys(LOOK).map(k => [k, fromLaw(k)]));
// Detonation products, used for the artillery and torpedo bursts. It is the same ideal gas model, started at
// the constant volume explosion pressure of a condensed explosive: p0 = E (gamma-1) / V, which for TNT at
// 4.6 MJ/kg and 1600 kg/m3 with gamma = 1.3 comes to about 2.2 GPa. 2.5e9 is used here. law.js has no entry for
// it because it is not a material anything is built from, only what is left after a charge goes off.
MATERIALS.explosive = { kind: 3, rho: 1600, p0: 2.5e9, gamma: 1.3, T0: 3200, cp: 1400, Rs: 8.314462 / 0.029,
                        cond: 0.05, Tm: 0, Lf: 0, Tb: 0, Lv: 0, gru: 0.4, em: 0.3, ab: 0.9,
                        col: [1.00, 0.72, 0.30], rough: 1.0 };
export const MAT_NAMES = Object.keys(MATERIALS);
export const MAT_ID = Object.fromEntries(MAT_NAMES.map((k, i) => [k, i]));

// elastic wave speeds for a given stiffness scale, so the lab and the tests can print the truth
export function waveSpeeds(stiff = 1) {
  const o = {};
  for (const k of MAT_NAMES) {
    const m = MATERIALS[k];
    if (m.kind <= 1) {
      const E = m.E * stiff, nu = m.nu;
      const mu = E / (2 * (1 + nu)), lam = E * nu / ((1 + nu) * (1 - 2 * nu));
      o[k] = { bar: Math.sqrt(E / m.rho), plate: Math.sqrt(E / ((1 - nu * nu) * m.rho)), p: Math.sqrt((lam + 2 * mu) / m.rho) };
    } else if (m.kind === 2) o[k] = { bar: Math.sqrt(m.K * stiff / m.rho), plate: Math.sqrt(m.K * stiff / m.rho), p: Math.sqrt(m.K * stiff / m.rho) };
    else o[k] = { bar: Math.sqrt(m.gamma * m.p0 / m.rho), plate: Math.sqrt(m.gamma * m.p0 / m.rho), p: Math.sqrt(m.gamma * m.p0 / m.rho) };
  }
  return o;
}

const MAT_SLOTS = 32;          // the shader holds 32 materials, 3 vec4 each
const T0 = 295;                // room temperature, K

// ---- polygon helpers ------------------------------------------------------------------------------------------
// polygons are flat arrays [x0,y0,x1,y1,...] in metres, the same shape the game's parts use
function polyBounds(p) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
  return [x0, y0, x1, y1];
}
function inPoly(p, x, y) {
  let c = false;
  for (let i = 0, n = p.length / 2, j = n - 1; i < n; j = i++) {
    const xi = p[i * 2], yi = p[i * 2 + 1], xj = p[j * 2], yj = p[j * 2 + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
export function polyArea(p) {
  let a = 0;
  for (let i = 0, n = p.length; i < n; i += 2) { const j = (i + 2) % n; a += p[i] * p[j + 1] - p[j] * p[i + 1]; }
  return Math.abs(a) / 2;
}
export const rect = (x, y, w, h) => [x, y, x + w, y, x + w, y + h, x, y + h];
export function disc(cx, cy, r, n = 24) {
  const p = [];
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; p.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r); }
  return p;
}

// deterministic jitter so a run repeats exactly
let seed = 1;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
export const G_SI = 6.674e-11;        // the gravitational constant, SI
// Lanczos gamma, good to about 1e-10. Only used to normalise a Weibull draw to mean 1.
function gammaFn(z) {
  const g = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
             12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gammaFn(1 - z));
  z -= 1; let x = 0.99999999999980993;
  for (let i = 0; i < g.length; i++) x += g[i] / (z + i + 1);
  const t = z + g.length - 0.5;
  return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
}

// ---- the solver -----------------------------------------------------------------------------------------------
export function createSolver(device, opts = {}) {
  const max = opts.max || 1 << 20;
  const o = {
    dx: opts.dx || 0.16,                 // grid spacing, m. Particles sit two to a cell in each direction.
    thickness: opts.thickness || 2.4,    // slab thickness, m
    stiff: opts.stiff === undefined ? 1 : opts.stiff,
    vmax: opts.vmax || 8000,             // speed cap, m/s: sets the fixed point scale and keeps a blow-up finite
    cfl: opts.cfl || 0.3,
    damp: opts.damp || 0,                // per step grid damping, 0 for honest physics
    gravity: opts.gravity || [0, 0],
    clamp0: !!opts.clamp0,               // hold every particle of part 0 still: the built-in end of a cantilever
    parts: opts.parts || 256,
    maxCells: opts.maxCells || (1 << 22),
    coarse: opts.coarse || 4,            // how many cells a coarse occupancy square covers
    floor: !!opts.floor,
    // --- self gravity. A real asteroid pulls very weakly: a 100 m rock of ordinary rock has a surface gravity
    // near 4e-5 m/s2 and an escape speed near 6 cm/s, so debris takes tens of minutes to fall back. gravBoost
    // multiplies G so that fallback can be watched in seconds. It is printed wherever the numbers are reported.
    selfGravity: !!opts.selfGravity,
    gravBoost: opts.gravBoost === undefined ? 1 : opts.gravBoost,
    gravCells: opts.gravCells || 48,
    // the shape match needs to know how far out a shard can sit and how big one is, to pick its fixed point scale
    span: opts.span || 200,
    shardR: opts.shardR || 2,
    shards: opts.shards || 0,
  };
  const nShards = Math.max(1, o.shards);

  // --- buffers
  const B = (n, usage) => device.createBuffer({ size: n, usage });
  const ST = GPUBufferUsage.STORAGE, CS = GPUBufferUsage.COPY_SRC, CD = GPUBufferUsage.COPY_DST;
  const buf = {
    pv: B(max * 16, ST | CD | CS),
    C: B(max * 16, ST | CD),
    F: B(max * 16, ST | CD),
    aux: B(max * 16, ST | CD | CS),
    idx: B(max * 4, ST | CD),
    rest: B(max * 16, ST | CD),
    sh: B(nShards * 32, ST | CD | CS),
    shRead: B(nShards * 32, GPUBufferUsage.MAP_READ | CD),
    uni: device.createBuffer({ size: 16 * 9 + MAT_SLOTS * 80, usage: GPUBufferUsage.UNIFORM | CD }),
  };
  let gridBuf = null, gvBuf = null, cmBuf = null, ggBuf = null, stBuf = null, readBuf = null;
  const shWords = nShards * 8;
  let gx = 0, gy = 0, ox = 0, oy = 0, cgx = 0, cgy = 0, stWords = 0, ggx = 0, ggy = 0, ggCell = 0;

  // --- cpu staging
  const cpu = { pv: new Float32Array(max * 4), F: new Float32Array(max * 4), aux: new Float32Array(max * 4), rest: new Float32Array(max * 4) };
  let n = 0, dirty0 = 0, dirty1 = 0;                 // dirty range of new particles not yet uploaded
  let activeN = 0, activeDirty = true;
  const idxCpu = new Uint32Array(max);
  let totalMass = 0;
  const partMass = new Float64Array(o.parts);
  let simTime = 0, stepCount = 0;

  // --- shaders
  const mod = device.createShaderModule({ code: computeWGSL(), label: 'mpm' });
  const entries = [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } }];
  for (let i = 1; i <= 12; i++) entries.push({ binding: i, visibility: GPUShaderStage.COMPUTE, buffer: { type: (i === 5 || i === 9) ? 'read-only-storage' : 'storage' } });
  const bgl = device.createBindGroupLayout({ entries });
  const pl = device.createPipelineLayout({ bindGroupLayouts: [bgl] });
  const pipes = {};
  for (const e of ['clearGrid', 'p2g', 'gridStep', 'g2p', 'stats', 'clearCoarse', 'coarseMass', 'coarseGrav', 'clearShards', 'shardReduce']) pipes[e] = device.createComputePipeline({ layout: pl, compute: { module: mod, entryPoint: e } });
  let bg = null;

  // --- timing
  const canTime = device.features.has('timestamp-query');
  let qset = null, qbuf = null, qread = null;
  if (canTime) {
    qset = device.createQuerySet({ type: 'timestamp', count: 2 });
    qbuf = B(16, GPUBufferUsage.QUERY_RESOLVE | CS);
    qread = B(16, GPUBufferUsage.MAP_READ | CD);
  }
  let lastGpuMs = 0, lastGpuPending = false;

  // --- material block in the uniform buffer
  const uni = new ArrayBuffer(16 * 9 + MAT_SLOTS * 80);
  const uf = new Float32Array(uni), uu = new Uint32Array(uni);
  function writeMaterials() {
    const base = 36;                      // 9 vec4 of header = 36 floats
    for (let i = 0; i < MAT_NAMES.length; i++) {
      const m = MATERIALS[MAT_NAMES[i]], b = base + i * 20;
      if (m.kind <= 1) {
        const E = m.E * o.stiff, nu = m.nu;
        uf[b + 0] = m.rho;
        uf[b + 1] = E / (2 * (1 + nu));
        uf[b + 2] = E * nu / ((1 + nu) * (1 - 2 * nu));
        uf[b + 3] = m.sigY || 0;
        uf[b + 4] = m.epsF || 0.01;
        uf[b + 5] = m.cp;
        uf[b + 6] = m.kind;
        uf[b + 7] = 0;
        uf[b + 8] = m.sigT || 0;
        uf[b + 9] = m.fric || 0.6;
        uf[b + 10] = 2;
        uf[b + 11] = 0;
      } else if (m.kind === 2) {
        uf[b + 0] = m.rho; uf[b + 1] = 0; uf[b + 2] = m.K * o.stiff; uf[b + 3] = 0;
        uf[b + 4] = 1; uf[b + 5] = m.cp; uf[b + 6] = 2; uf[b + 7] = m.visc;
        uf[b + 8] = 0; uf[b + 9] = 0; uf[b + 10] = m.gamma; uf[b + 11] = 0;
      } else {
        uf[b + 0] = m.rho; uf[b + 1] = 0; uf[b + 2] = 0; uf[b + 3] = 0;
        uf[b + 4] = 1; uf[b + 5] = m.cp; uf[b + 6] = 3; uf[b + 7] = 0;
        uf[b + 8] = 0; uf[b + 9] = 0; uf[b + 10] = m.gamma; uf[b + 11] = m.p0;   // gas pressure is never scaled
      }
      // m3 and m4: the heat side, the same numbers matter/law.js gives everyone else. The shader turns heat
      // content into a temperature and a melted share with these, so they must be here for every kind.
      uf[b + 12] = m.cond || 0; uf[b + 13] = m.Tm || 0; uf[b + 14] = m.Lf || 0; uf[b + 15] = m.Tb || 0;
      uf[b + 16] = m.Lv || 0;   uf[b + 17] = m.Rs || 287; uf[b + 18] = m.em || 0.5; uf[b + 19] = m.ab || 0.5;
    }
  }
  writeMaterials();

  // The top elastic wave speed among the materials that are actually in the scene. That, not the whole table,
  // is what sets the time step: a scene with no ceramic in it should not pay for ceramic's 10.4 km/s.
  const used = new Set();
  function maxSpeed() {
    const w = waveSpeeds(o.stiff);
    let c = 1;
    for (const k of (used.size ? used : new Set(MAT_NAMES))) c = Math.max(c, w[k].p);
    return c;
  }

  // --- the window: a dense grid over the part of the world that holds the active material.
  // The edge of the window is a wall: gridStep zeroes the velocity component that points out of it. Anything that
  // reaches the edge therefore loses momentum to the wall, so a window has to be wide enough for the whole flight
  // of whatever the scene throws, or the momentum books will not balance.
  function setWindow(x0, y0, x1, y1) {
    const pad = o.dx * 6;
    x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
    let w = Math.ceil((x1 - x0) / o.dx) + 1, h = Math.ceil((y1 - y0) / o.dx) + 1;
    w = Math.max(16, w); h = Math.max(16, h);
    while (w * h > o.maxCells) { w = Math.max(16, w >> 1); h = Math.max(16, h >> 1); }
    if (w !== gx || h !== gy) {
      if (gridBuf) { gridBuf.destroy(); gvBuf.destroy(); }
      gx = w; gy = h;
      gridBuf = B(gx * gy * 16, ST);
      gvBuf = B(gx * gy * 8, ST);
      cgx = Math.ceil(gx / o.coarse); cgy = Math.ceil(gy / o.coarse);
      stWords = 16 + o.parts * 8 + cgx * cgy * 2;   // two coarse maps: who owns the square, and how full it is
      if (stBuf) { stBuf.destroy(); readBuf.destroy(); }
      stBuf = B(stWords * 4, ST | CD | CS);
      readBuf = B(stWords * 4, GPUBufferUsage.MAP_READ | CD);
      // the self gravity grid. It is deliberately small: the cost of the pull is the square of the cell count,
      // and gravity is smooth, so 48 x 48 resolves a rubble pile perfectly well.
      ggx = Math.max(4, Math.min(o.gravCells, gx)); ggy = Math.max(4, Math.min(o.gravCells, gy));
      if (cmBuf) { cmBuf.destroy(); ggBuf.destroy(); }
      cmBuf = B(ggx * ggy * 16, ST | CD);
      ggBuf = B(ggx * ggy * 8, ST);
      bg = null;
    }
    ox = x0; oy = y0;
    ggCell = Math.max((x1 - x0) / ggx, (y1 - y0) / ggy);
  }
  // the window the whole scene uses. wake() narrows it onto the awake material, sleep() puts it back.
  const base = opts.window ? opts.window.slice() : [-10, -10, 10, 10];
  setWindow(base[0], base[1], base[2], base[3]);

  function bind() {
    if (bg) return bg;
    bg = device.createBindGroup({ layout: bgl, entries: [
      { binding: 0, resource: { buffer: buf.uni } }, { binding: 1, resource: { buffer: buf.pv } }, { binding: 2, resource: { buffer: buf.C } },
      { binding: 3, resource: { buffer: buf.F } }, { binding: 4, resource: { buffer: buf.aux } }, { binding: 5, resource: { buffer: buf.idx } },
      { binding: 6, resource: { buffer: gridBuf } }, { binding: 7, resource: { buffer: gvBuf } }, { binding: 8, resource: { buffer: stBuf } },
      { binding: 9, resource: { buffer: buf.rest } }, { binding: 10, resource: { buffer: buf.sh } },
      { binding: 11, resource: { buffer: cmBuf } }, { binding: 12, resource: { buffer: ggBuf } },
    ] });
    return bg;
  }

  // --- the fixed point scales. Chosen from the mass actually in the scene so an integer never overflows and
  //     about nine significant digits survive. 2^30 is the headroom, i32 holds 2^31.
  function scales() {
    const cellMassMax = 8000 * o.dx * o.dx * o.thickness * 16;      // 16 particles' worth of the densest material
    const M = Math.max(1, totalMass);
    return {
      mScale: (1 << 30) / cellMassMax,
      qScale: (1 << 30) / (cellMassMax * o.vmax),
      sMass: (1 << 29) / M,
      sMom: (1 << 29) / (M * o.vmax),
      sEnergy: (1 << 29) / (0.5 * M * o.vmax * o.vmax),
      sHeat: (1 << 29) / (M * 5000),
      // a shard holds at most the whole body, sits at most span metres out, and its rest offsets are at most
      // one shard radius. Those three bound every sum below, with 2^30 of headroom.
      sPos: (1 << 30) / (M * Math.max(1, o.span)),
      sApq: (1 << 30) / (M * Math.max(1, o.span) * Math.max(0.05, o.shardR)),
      sShHeat: (1 << 29) / (M * 5000),
      cMass: (1 << 29) / M,
      cPos: (1 << 28) / (M * Math.max(1, o.span)),
    };
  }

  function writeUniform(dt) {
    const s = scales();
    uu[0] = gx; uu[1] = gy; uu[2] = activeN; uu[3] = (o.floor ? 1 : 0) | (o.clamp0 ? 2 : 0);
    uf[4] = ox; uf[5] = oy; uf[6] = o.dx; uf[7] = 1 / o.dx;
    uf[8] = dt; uf[9] = o.thickness; uf[10] = s.mScale; uf[11] = s.qScale;
    uf[12] = o.vmax; uf[13] = o.damp; uf[14] = o.coarse; uf[15] = o.parts;
    uf[16] = s.sMass; uf[17] = s.sMom; uf[18] = s.sEnergy; uf[19] = s.sHeat;
    uf[20] = o.gravity[0]; uf[21] = o.gravity[1]; uf[22] = 0; uf[23] = 0;
    uf[24] = ggx; uf[25] = ggy; uf[26] = ggCell; uf[27] = G_SI * o.gravBoost;
    uf[28] = s.cMass; uf[29] = s.cPos; uf[30] = Math.max(ggCell * 0.5, 1e-3); uf[31] = o.selfGravity ? 1 : 0;
    uf[32] = s.sPos; uf[33] = s.sApq; uf[34] = s.sShHeat; uf[35] = nShards;
    device.queue.writeBuffer(buf.uni, 0, uni);
    return s;
  }

  // --- adding matter -------------------------------------------------------------------------------------------
  // polygon: flat [x,y,...] in metres. material: a name from MATERIALS. partId: 0..parts-1. velocity: [vx,vy].
  // opts.spin: rad/s about the polygon's centre. Spacing is always dx/2, four particles a cell, for every
  // material, so a particle's mass is always rho*(dx/2)^2*thickness and the shader needs no per particle volume.
  function add(polygon, material, partId = 0, velocity = [0, 0], a = {}) {
    const mi = MAT_ID[material];
    if (mi === undefined) throw new Error('no material ' + material);
    const m = MATERIALS[material];
    const s = o.dx * 0.5;
    const [x0, y0, x1, y1] = polyBounds(polygon);
    const start = n;
    const tag = (mi << 16) | (partId & 0xffff);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const jit = a.jitter === undefined ? 0.25 : a.jitter;
    const mp0 = m.rho * s * s * o.thickness;
    // a.shardOf(x, y) -> shard id, and a.shardC[id] = [cx, cy] its rest centroid. Without one the whole polygon
    // is a single shard, which is what every scenario that only wants physics gets.
    const shardOf = a.shardOf || null, shardC = a.shardC || null;
    // Weibull flaws. A brittle solid does not have one strength: it has a distribution of flaws, and the biggest
    // flaw in a piece sets when that piece cracks. m is the Weibull modulus: low m is badly sorted rock that
    // crumbles unevenly, high m is a uniform material that snaps cleanly. The draw is scaled so the mean is 1.
    const wm = a.weibull || m.weibull || 0, lo = a.weibullMin === undefined ? 0.25 : a.weibullMin;
    const gmean = wm > 0 ? gammaFn(1 + 1 / wm) : 1;
    // Seeded weak planes: a few straight flaws across the body. Cracks run along them, which is what turns a
    // broken rock into angular chunks instead of a uniform cloud of dust.
    const planes = [];
    for (let k = 0; k < (a.planes || 0); k++) {
      const th = rnd() * Math.PI, px0 = x0 + rnd() * (x1 - x0), py0 = y0 + rnd() * (y1 - y0);
      planes.push([Math.cos(th), Math.sin(th), px0, py0, (a.planeW || 1.5) * s, a.planeS === undefined ? 0.35 : a.planeS]);
    }
    for (let y = y0 + s * 0.5; y <= y1; y += s) {
      for (let x = x0 + s * 0.5; x <= x1; x += s) {
        const px = x + (rnd() - 0.5) * s * jit, py = y + (rnd() - 0.5) * s * jit;
        if (!inPoly(polygon, px, py)) continue;
        if (n >= max) break;
        const i = n++;
        const spin = a.spin || 0;
        cpu.pv[i * 4 + 0] = px; cpu.pv[i * 4 + 1] = py;
        cpu.pv[i * 4 + 2] = velocity[0] - spin * (py - cy);
        cpu.pv[i * 4 + 3] = velocity[1] + spin * (px - cx);
        cpu.F[i * 4 + 0] = 1; cpu.F[i * 4 + 1] = 0; cpu.F[i * 4 + 2] = 0; cpu.F[i * 4 + 3] = 1;
        const sid = shardOf ? shardOf(px, py) : partId;
        // aux.z is heat content in J/kg from 0 K, not a temperature. Melting and boiling take heat in without
        // the temperature moving, and only energy can carry that; a temperature cannot.
        cpu.aux[i * 4 + 0] = 0; cpu.aux[i * 4 + 1] = 0;
        cpu.aux[i * 4 + 2] = heatOf(m, a.temperature || m.T0 || T0);
        cpu.aux[i * 4 + 3] = (mi << 16) | (sid & 0xffff);
        const c = shardC && shardC[sid] ? shardC[sid] : [cx, cy];
        cpu.rest[i * 4 + 0] = px - c[0]; cpu.rest[i * 4 + 1] = py - c[1];
        // inverse transform sample of a Weibull, divided by its own mean so the material keeps its stated strength
        cpu.rest[i * 4 + 2] = wm > 0 ? Math.max(lo, Math.pow(-Math.log(1 - rnd() * 0.999999), 1 / wm) / gmean) : 1;
        let soft = 1;
        for (const [nx, ny, qx, qy, w, str] of planes) {
          const d = Math.abs((px - qx) * nx + (py - qy) * ny);
          if (d < w) soft = Math.min(soft, str + (1 - str) * (d / w));
        }
        cpu.rest[i * 4 + 3] = soft;
      }
    }
    const made = n - start;
    if (made) used.add(material);
    const mp = m.rho * (o.dx * 0.5) * (o.dx * 0.5) * o.thickness;
    totalMass += made * mp;
    if (partId < o.parts) partMass[partId] += made * mp;
    if (made) { dirty0 = Math.min(dirty0 === dirty1 ? start : dirty0, start); dirty1 = n; }
    activeDirty = true;
    return made;
  }

  function flush() {
    if (dirty1 > dirty0) {
      const a = dirty0, c = dirty1 - dirty0;
      device.queue.writeBuffer(buf.pv, a * 16, cpu.pv, a * 4, c * 4);
      device.queue.writeBuffer(buf.F, a * 16, cpu.F, a * 4, c * 4);
      device.queue.writeBuffer(buf.aux, a * 16, cpu.aux, a * 4, c * 4);
      device.queue.writeBuffer(buf.rest, a * 16, cpu.rest, a * 4, c * 4);
      device.queue.writeBuffer(buf.C, a * 16, new Float32Array(c * 4));
      dirty0 = dirty1 = 0;
    }
    if (activeDirty) {
      if (!awakeSet) { for (let i = 0; i < n; i++) idxCpu[i] = i; activeN = n; }
      device.queue.writeBuffer(buf.idx, 0, idxCpu, 0, Math.max(1, activeN));
      activeDirty = false;
    }
  }

  // --- level of detail -----------------------------------------------------------------------------------------
  let awakeSet = null;      // null means everything is awake
  function wake(region) {
    // region: [x0,y0,x1,y1] in metres, or a function (x,y) => boolean. Particles inside join the active set and
    // stay in it until sleep(). Everything else is skipped completely by every pass.
    // The test runs against the positions held on the CPU, which are the ones add() was given. That is right for
    // the way the game uses this: a ship sits rigid and unsimulated until something hits it, so nothing has moved
    // when wake() is called. After a stretch of simulation those positions are stale, and a second wake() would
    // be testing where the material used to be.
    const test = typeof region === 'function' ? region : (x, y) => x >= region[0] && x <= region[2] && y >= region[1] && y <= region[3];
    if (!awakeSet) awakeSet = new Uint8Array(max);
    for (let i = 0; i < n; i++) if (!awakeSet[i] && test(cpu.pv[i * 4], cpu.pv[i * 4 + 1])) awakeSet[i] = 1;
    let k = 0, x0 = 1e30, y0 = 1e30, x1 = -1e30, y1 = -1e30;
    for (let i = 0; i < n; i++) if (awakeSet[i]) {
      idxCpu[k++] = i;
      const x = cpu.pv[i * 4], y = cpu.pv[i * 4 + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    activeN = k; activeDirty = true;
    // Shrink the grid onto the awake material. Without this, waking a tenth of a ship still pays for clearing
    // and solving every cell of the whole ship's window, and the level of detail saves almost nothing: measured
    // at 23 % of the particles costing 94 % of the time before the window followed the awake set.
    // The room is for the pieces to fly in; anything that leaves is stopped, which is what asleep means.
    if (k > 0) {
      const room = Math.max(o.dx * 8, 0.35 * Math.max(x1 - x0, y1 - y0));
      setWindow(x0 - room, y0 - room, x1 + room, y1 + room);
    }
    return k;
  }
  async function sleep() {
    // hand the damage back per part and stop simulating
    const r = await readback();
    awakeSet = null; activeN = n; activeDirty = true;
    setWindow(base[0], base[1], base[2], base[3]);
    return r;
  }
  function wakeAll() { awakeSet = null; activeN = n; activeDirty = true; setWindow(base[0], base[1], base[2], base[3]); }

  // The fastest elastic wave any material here carries. Nothing can influence anything further away than this in
  // a given time, so it is what sets how wide a margin the awake set needs.
  function fastestWave(names) {
    // Only what is actually here. Taking the fastest of every material in the table would use mantle at about
    // 10,900 m/s on a ship built of steel at 6,000, which nearly doubles the radius and so the work, for matter
    // that is not present. used() is filled by add().
    let c = 0;
    for (const k of (names || [...used])) {
      const m = MATERIALS[k];
      if (!m || m.kind > 1) continue;
      const E = m.E * o.stiff, nu = m.nu;
      const mu = E / (2 * (1 + nu)), lam = E * nu / ((1 + nu) * (1 - 2 * nu));
      c = Math.max(c, Math.sqrt((lam + 2 * mu) / m.rho));
    }
    return c || 6000;
  }

  // settle: decide what still needs stepping, from where the matter actually is and how fast it is going.
  //
  // WHY A RADIUS AND NOT A RING OF NEIGHBOURS. A disturbance travels at the elastic wave speed, which in steel is
  // about 6000 m/s. Over one frame of 1/120 s that is 50 m, far more than one block of a ship. Waking only the
  // blocks touching an awake one would let the wave outrun the awake set and arrive at matter that was never
  // stepped, which changes the answer. So the margin is the distance the fastest wave can cover before the next
  // time this runs, and a block is stepped if anything stirring is within that distance.
  //
  // A block that is loaded but perfectly still needs no test of its own: it can only have been loaded by
  // something that reached it, and that something is inside the same radius.
  //
  // Particles that are asleep keep every bit of their state. They are skipped by the passes, not altered.
  async function settle(o2 = {}) {
    const vEps = o2.vEps === undefined ? 0.02 : o2.vEps;        // m/s: slower than this is not moving
    const horizon = o2.horizon === undefined ? 1 / 60 : o2.horizon;  // how long until settle runs again
    const r = await readParticles();
    if (!r || !r.count) return { awake: activeN, total: n, stirring: 0, radius: 0 };
    const pv = r.pv;   // x, y, vx, vy per particle
    const R = fastestWave() * horizon + o.dx * 2;
    // who is stirring: moving, or already broken and so still able to move
    const sx = [], sy = [];
    for (let i = 0; i < n; i++) {
      const vx = pv[i * 4 + 2], vy = pv[i * 4 + 3];
      if (vx * vx + vy * vy > vEps * vEps) { sx.push(pv[i * 4]); sy.push(pv[i * 4 + 1]); }
    }
    if (!sx.length) {                       // nothing moves anywhere: step nothing at all
      if (!awakeSet) awakeSet = new Uint8Array(max);
      awakeSet.fill(0); activeN = 0; activeDirty = true;
      return { awake: 0, total: n, stirring: 0, radius: R };
    }
    // a grid over the stirring points, so the radius test is near enough linear instead of n squared
    let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
    for (let i = 0; i < sx.length; i++) {
      if (sx[i] < gx0) gx0 = sx[i]; if (sx[i] > gx1) gx1 = sx[i];
      if (sy[i] < gy0) gy0 = sy[i]; if (sy[i] > gy1) gy1 = sy[i];
    }
    const cell = Math.max(R, o.dx);
    const nx = Math.max(1, Math.ceil((gx1 - gx0) / cell) + 1), ny = Math.max(1, Math.ceil((gy1 - gy0) / cell) + 1);
    const head = new Int32Array(nx * ny).fill(-1), next = new Int32Array(sx.length).fill(-1);
    for (let i = 0; i < sx.length; i++) {
      const cx = Math.min(nx - 1, Math.max(0, Math.floor((sx[i] - gx0) / cell)));
      const cy = Math.min(ny - 1, Math.max(0, Math.floor((sy[i] - gy0) / cell)));
      const c = cy * nx + cx; next[i] = head[c]; head[c] = i;
    }
    if (!awakeSet) awakeSet = new Uint8Array(max);
    awakeSet.fill(0);
    const R2 = R * R;
    let k = 0, x0 = 1e30, y0 = 1e30, x1 = -1e30, y1 = -1e30;
    for (let i = 0; i < n; i++) {
      const px = pv[i * 4], py = pv[i * 4 + 1];
      const cx = Math.floor((px - gx0) / cell), cy = Math.floor((py - gy0) / cell);
      let near = false;
      for (let a = -1; a <= 1 && !near; a++) for (let b = -1; b <= 1 && !near; b++) {
        const ax = cx + a, ay = cy + b;
        if (ax < 0 || ay < 0 || ax >= nx || ay >= ny) continue;
        for (let j = head[ay * nx + ax]; j >= 0; j = next[j]) {
          const dx = sx[j] - px, dy = sy[j] - py;
          if (dx * dx + dy * dy <= R2) { near = true; break; }
        }
      }
      if (!near) continue;
      awakeSet[i] = 1; idxCpu[k++] = i;
      if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
    }
    activeN = k; activeDirty = true;
    if (k > 0) {
      const room = Math.max(o.dx * 8, 0.35 * Math.max(x1 - x0, y1 - y0));
      setWindow(x0 - room, y0 - room, x1 + room, y1 + room);
    }
    return { awake: k, total: n, stirring: sx.length, radius: R };
  }

  // --- stepping ------------------------------------------------------------------------------------------------
  // dt is the game step in seconds. substeps = 0 asks the solver to pick from the CFL condition.
  function step(dt, substeps = 0) {
    flush();
    if (!activeN) return { steps: 0, dtSub: 0, simTime };
    const c = maxSpeed();
    const dtMax = o.cfl * o.dx / (c + o.vmax * 0.02);
    let k = substeps > 0 ? substeps : Math.max(1, Math.ceil(dt / dtMax));
    if (k > (o.maxSub || 4000)) k = o.maxSub || 4000;
    const dtSub = dt / k;
    const s = writeUniform(dtSub);
    const enc = device.createCommandEncoder();
    const cells = Math.ceil(gx * gy / 256), parts = Math.ceil(activeN / 256);
    const gcells = Math.ceil(ggx * ggy / 256), gwork = Math.ceil(ggx * ggy / 64);
    // Self gravity is recomputed every gravEvery substeps. It is smooth and slow next to the elastic waves, so
    // refreshing it rarely costs nothing in accuracy and keeps the n-squared cell sum off the critical path.
    const gEvery = Math.max(1, o.gravEvery || 16);
    const timing = canTime && !lastGpuPending;
    for (let i = 0; i < k; i++) {
      let tw;
      if (timing) {
        const a = i === 0 ? { beginningOfPassWriteIndex: 0 } : null, b = i === k - 1 ? { endOfPassWriteIndex: 1 } : null;
        if (a || b) tw = { querySet: qset, ...(a || {}), ...(b || {}) };
      }
      const pass = enc.beginComputePass(tw ? { timestampWrites: tw } : undefined);
      pass.setBindGroup(0, bind());
      if (o.selfGravity && i % gEvery === 0) {
        pass.setPipeline(pipes.clearCoarse); pass.dispatchWorkgroups(gcells);
        pass.setPipeline(pipes.coarseMass); pass.dispatchWorkgroups(parts);
        pass.setPipeline(pipes.coarseGrav); pass.dispatchWorkgroups(gwork);
      }
      pass.setPipeline(pipes.clearGrid); pass.dispatchWorkgroups(cells);
      pass.setPipeline(pipes.p2g); pass.dispatchWorkgroups(parts);
      pass.setPipeline(pipes.gridStep); pass.dispatchWorkgroups(cells);
      pass.setPipeline(pipes.g2p); pass.dispatchWorkgroups(parts);
      pass.end();
    }
    if (timing) { enc.resolveQuerySet(qset, 0, 2, qbuf, 0); enc.copyBufferToBuffer(qbuf, 0, qread, 0, 16); }
    device.queue.submit([enc.finish()]);
    if (timing) {
      lastGpuPending = true;
      qread.mapAsync(GPUMapMode.READ).then(() => {
        const v = new BigUint64Array(qread.getMappedRange());
        const ns = Number(v[1] - v[0]);
        if (ns > 0 && ns < 4e9) lastGpuMs = ns / 1e6;
        qread.unmap(); lastGpuPending = false;
      }).catch(() => { lastGpuPending = false; });
    }
    simTime += dt; stepCount += k;
    void s;
    return { steps: k, dtSub, simTime };
  }

  // --- reading back --------------------------------------------------------------------------------------------
  // Small and async: totals, per part, and the number of connected pieces each part has broken into.
  let readBusy = false;
  async function readback() {
    flush();
    if (readBusy) return null;
    readBusy = true;
    const s = writeUniform(0);
    // st[12] and st[13] hold the running total of the momentum the walls, the floor and the clamp have taken
    // out of the simulation, so the clear goes around them.
    const clear = new Int32Array(stWords);
    clear[0] = clear[1] = 1 << 30; clear[2] = clear[3] = -(1 << 30);
    device.queue.writeBuffer(stBuf, 0, clear, 0, 12);
    device.queue.writeBuffer(stBuf, 14 * 4, clear, 14, stWords - 14);
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setBindGroup(0, bind());
    pass.setPipeline(pipes.stats); pass.dispatchWorkgroups(Math.max(1, Math.ceil(activeN / 256)));
    pass.end();
    enc.copyBufferToBuffer(stBuf, 0, readBuf, 0, stWords * 4);
    device.queue.submit([enc.finish()]);
    await readBuf.mapAsync(GPUMapMode.READ);
    const v = new Int32Array(readBuf.getMappedRange()).slice();
    readBuf.unmap();
    readBusy = false;

    const out = {
      n: v[8],
      mass: v[4] / s.sMass,
      // the whole part plus the fraction word: see addFine in the shader for why one word is not enough
      momentum: [(v[5] + v[14] / 256) / s.sMom, (v[6] + v[15] / 256) / s.sMom],
      // what the walls, the material that left the window, the speed cap, the floor and the clamp have taken,
      // since the solver was built. Add it to momentum and the total holds whatever flies off the edge.
      wall: [v[12] / (16 * s.sMom), v[13] / (16 * s.sMom)],
      ke: v[7] / s.sEnergy,
      heat: v[8] ? (v[9] / s.sHeat) / Math.max(1e-9, v[4] / s.sMass) : T0,
      damagedMass: v[10] / s.sMass,
      bounds: [v[0] / 1000, v[1] / 1000, v[2] / 1000, v[3] / 1000],
      simTime, substeps: stepCount, gpuMs: lastGpuMs, grid: [gx, gy], dx: o.dx, stiff: o.stiff,
      parts: [],
    };
    out.vel = out.mass > 0 ? [out.momentum[0] / out.mass, out.momentum[1] / out.mass] : [0, 0];
    for (let p = 0; p < o.parts; p++) {
      const b = 16 + p * 8;
      if (!v[b + 4]) { out.parts.push(null); continue; }
      const m = v[b + 0] / s.sMass;
      out.parts.push({
        id: p, n: v[b + 4], mass: m, mass0: partMass[p], attached: partMass[p] > 0 ? m / partMass[p] : 0,
        vel: m > 0 ? [((v[b + 1] + v[b + 6] / 256) / s.sMom) / m, ((v[b + 2] + v[b + 7] / 256) / s.sMom) / m] : [0, 0],
        heat: m > 0 ? (v[b + 3] / s.sHeat) / m : T0,
        damage: m > 0 ? (v[b + 5] / s.sMass) / m : 0,
        pieces: 0,
      });
    }
    // connected pieces: label the coarse occupancy map. Cheap, and it is the only honest way to say
    // "this part is now three bits of wreckage".
    const occ = v.subarray(16 + o.parts * 8, 16 + o.parts * 8 + cgx * cgy);
    const num = v.subarray(16 + o.parts * 8 + cgx * cgy);
    // a square counts as material only when it is reasonably full. A coarse square of side coarse*dx holds
    // (2*coarse)^2 particles when solid, so a third of that keeps the solid and drops the dust.
    const need = Math.max(2, Math.round(0.33 * (2 * o.coarse) * (2 * o.coarse)));
    const lab = new Int32Array(cgx * cgy);
    const stack = new Int32Array(cgx * cgy);
    for (let i = 0; i < occ.length; i++) {
      if (!occ[i] || lab[i] || num[i] < need) continue;
      const pid = occ[i];
      let sp = 0; stack[sp++] = i; lab[i] = 1;
      while (sp) {
        const c = stack[--sp], cx = c % cgx, cy = (c / cgx) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dxx = -1; dxx <= 1; dxx++) {
          const nx = cx + dxx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= cgx || ny >= cgy) continue;
          const q = ny * cgx + nx;
          if (lab[q] || occ[q] !== pid || num[q] < need) continue;
          lab[q] = 1; stack[sp++] = q;
        }
      }
      const e = out.parts[pid - 1];
      if (e) e.pieces++;
    }
    return out;
  }

  // the raw particle state, for the checks: positions and velocities, and the per particle aux word.
  // Big, so the tests ask for it and the lab does not.
  let pread = null, aread = null;
  async function readParticles(from = 0, count = n) {
    flush();
    const c = Math.min(count, n - from);
    if (c <= 0) return { pv: new Float32Array(0), aux: new Float32Array(0), from: 0, count: 0 };
    const bytes = c * 16;
    if (!pread || pread.size < bytes) {
      if (pread) { pread.destroy(); aread.destroy(); }
      pread = B(bytes, GPUBufferUsage.MAP_READ | CD);
      aread = B(bytes, GPUBufferUsage.MAP_READ | CD);
    }
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(buf.pv, from * 16, pread, 0, bytes);
    enc.copyBufferToBuffer(buf.aux, from * 16, aread, 0, bytes);
    device.queue.submit([enc.finish()]);
    await Promise.all([pread.mapAsync(GPUMapMode.READ, 0, bytes), aread.mapAsync(GPUMapMode.READ, 0, bytes)]);
    const pvv = new Float32Array(pread.getMappedRange(0, bytes)).slice();
    const axv = new Float32Array(aread.getMappedRange(0, bytes)).slice();
    pread.unmap(); aread.unmap();
    return { pv: pvv, aux: axv, from, count: c };
  }

  // --- the shards the game draws -------------------------------------------------------------------------------
  // One readback a frame, nShards * 32 bytes. For a frigate cut into 700 shards that is 22 kB, which maps in well
  // under a millisecond. The caller gets it one or two frames late, which is invisible at 60 fps.
  //
  // Each shard comes back as a rigid placement plus a stretch: centre, the 2x2 matrix A = sum m (x outer rest),
  // polar-decomposed here into a rotation R and a symmetric stretch S. A vertex of the shard is drawn at
  // centre + R*S*(v - restCentre). While the shard is sound R*S is very nearly a pure rotation and the shard
  // looks solid; where the material has yielded S carries the real bend and the plate visibly deforms.
  let shBusy = false;
  const shardMass = new Float64Array(nShards);
  // Q is the rest covariance sum m (r outer r) of each shard, three numbers because it is symmetric: xx, yy, xy.
  // The shape fit needs its inverse, not a single number. A hull plate is long and thin, so its rest spread along
  // the plate is many times the spread across it, and one scalar for both axes stretches the thin way and squashes
  // the long way by that same ratio. That is what tore the frigate into spikes while it was still undamaged.
  const shardQxx = new Float64Array(nShards), shardQyy = new Float64Array(nShards), shardQxy = new Float64Array(nShards);
  const shardCentre = new Float64Array(nShards * 2);
  // Marks which shards have been given a resting place from the mesh. A shard can own triangles and still hold no
  // particles at all: the drawn hull covers thin fittings and edges the filled part polygons do not reach. Such a
  // shard has no centroid to measure, and left at zero it drew its triangles at the world origin, which took that
  // metal out of the hull (a hole) and piled it amidships (a black splash). Both were in the frame at rest.
  const shardSeeded = new Uint8Array(nShards);
  // live.js calls this with the mesh centre of every shard of a body, before the first step.
  function seedShardCentres(base, centre, count) {
    for (let i = 0; i < count; i++) {
      const k = base + i;
      if (k >= nShards) break;
      shardCentre[k * 2] = centre[i * 2]; shardCentre[k * 2 + 1] = centre[i * 2 + 1];
      shardSeeded[k] = 1;
    }
  }
  // Run once after every add() for a body, before the first step. It replaces each particle's rest offset with
  // one measured from its shard's true particle centroid, so sum(m * rest) is zero by construction, and hands
  // those centroids back for the renderer to measure its vertices from the same place.
  function finishShards() {
    const cx = new Float64Array(nShards), cy = new Float64Array(nShards), cm = new Float64Array(nShards);
    for (let i = 0; i < n; i++) {
      const sid = (cpu.aux[i * 4 + 3] | 0) & 0xffff;
      if (sid >= nShards) continue;
      const mi = (cpu.aux[i * 4 + 3] | 0) >>> 16;
      const mp = MATERIALS[MAT_NAMES[mi]].rho * (o.dx * 0.5) * (o.dx * 0.5) * o.thickness;
      cx[sid] += cpu.pv[i * 4] * mp; cy[sid] += cpu.pv[i * 4 + 1] * mp; cm[sid] += mp;
    }
    for (let k = 0; k < nShards; k++) {
      // A shard with particles is measured from them. One without keeps the mesh centre it was seeded with, so it
      // is drawn exactly where it rests instead of being thrown to the origin.
      if (cm[k] > 0) { shardCentre[k * 2] = cx[k] / cm[k]; shardCentre[k * 2 + 1] = cy[k] / cm[k]; }
      else if (!shardSeeded[k]) { shardCentre[k * 2] = 0; shardCentre[k * 2 + 1] = 0; }
      shardMass[k] = cm[k];
      shardQxx[k] = 0; shardQyy[k] = 0; shardQxy[k] = 0;
    }
    for (let i = 0; i < n; i++) {
      const sid = (cpu.aux[i * 4 + 3] | 0) & 0xffff;
      if (sid >= nShards) continue;
      const mi = (cpu.aux[i * 4 + 3] | 0) >>> 16;
      const mp = MATERIALS[MAT_NAMES[mi]].rho * (o.dx * 0.5) * (o.dx * 0.5) * o.thickness;
      const rx = cpu.pv[i * 4] - shardCentre[sid * 2], ry = cpu.pv[i * 4 + 1] - shardCentre[sid * 2 + 1];
      cpu.rest[i * 4 + 0] = rx; cpu.rest[i * 4 + 1] = ry;
      shardQxx[sid] += mp * rx * rx; shardQyy[sid] += mp * ry * ry; shardQxy[sid] += mp * rx * ry;
    }
    dirty0 = 0; dirty1 = n;        // the rest offsets all changed, so the whole range goes up again
    activeDirty = true;
  }
  async function readShards() {
    if (shBusy || !nShards) return null;
    shBusy = true;
    // Particles added since the last step are still only on the CPU. Reducing without sending them up first gives
    // every shard a centre of zero, which draws the whole body collapsed on the origin: that is what the frame
    // taken before the first step used to show.
    flush();
    const s = writeUniform(0);
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setBindGroup(0, bind());
    pass.setPipeline(pipes.clearShards); pass.dispatchWorkgroups(Math.ceil(nShards / 256));
    pass.setPipeline(pipes.shardReduce); pass.dispatchWorkgroups(Math.max(1, Math.ceil(activeN / 256)));
    pass.end();
    enc.copyBufferToBuffer(buf.sh, 0, buf.shRead, 0, nShards * 32);
    device.queue.submit([enc.finish()]);
    await buf.shRead.mapAsync(GPUMapMode.READ);
    const v = new Int32Array(buf.shRead.getMappedRange()).slice();
    buf.shRead.unmap();
    shBusy = false;
    const out = {
      n: nShards,
      x: new Float32Array(nShards), y: new Float32Array(nShards),
      m: new Float32Array(nShards * 4),          // the 2x2 R*S a shard is drawn with, row major
      angle: new Float32Array(nShards),
      heat: new Float32Array(nShards), dmg: new Float32Array(nShards), mass: new Float32Array(nShards),
    };
    for (let i = 0; i < nShards; i++) {
      const b = i * 8;
      const M = shardMass[i];
      // No particles, so nothing measured it moving: it stays exactly where it rests, unturned.
      if (M <= 0) {
        out.x[i] = shardCentre[i * 2]; out.y[i] = shardCentre[i * 2 + 1];
        out.m[i * 4] = 1; out.m[i * 4 + 3] = 1; out.heat[i] = 293; continue;
      }
      out.mass[i] = M;
      out.x[i] = v[b + 0] / (s.sPos * M);
      out.y[i] = v[b + 1] / (s.sPos * M);
      // A = sum m (x outer rest), measured on the card this frame.
      // The least squares fit of the shard's shape is A * Q^-1, where Q is its rest covariance. Q is anisotropic
      // for anything plate shaped, so the two axes get their own scale, which is the whole point of keeping it.
      // A shard spread over almost no area has a near singular Q and no measurable shape: it is drawn rigid.
      const qxx = shardQxx[i], qyy = shardQyy[i], qxy = shardQxy[i];
      const det = qxx * qyy - qxy * qxy;
      const floor = (M * o.dx * o.dx * 1e-3) ** 2;
      const thin = !(det > floor);
      const i00 = thin ? 1 : qyy / det, i01 = thin ? 0 : -qxy / det;
      const i10 = i01, i11 = thin ? 1 : qxx / det;
      const g00 = v[b + 2] / s.sApq, g01 = v[b + 3] / s.sApq;
      const g10 = v[b + 4] / s.sApq, g11 = v[b + 5] / s.sApq;
      const a00 = g00 * i00 + g01 * i10, a01 = g00 * i01 + g01 * i11;
      const a10 = g10 * i00 + g11 * i10, a11 = g10 * i01 + g11 * i11;
      // polar decomposition of a 2x2 in closed form: R is the rotation of (a00 + a11, a10 - a01)
      const ang = Math.atan2(a10 - a01, a00 + a11);
      out.angle[i] = ang;
      const c = Math.cos(ang), sn = Math.sin(ang);
      // S = R^T A, symmetric part. Drawing with R*S reproduces A exactly for a sound shard.
      let s00 = c * a00 + sn * a10; const s01 = c * a01 + sn * a11;
      const s10 = -sn * a00 + c * a10; let s11 = -sn * a01 + c * a11;
      let q01 = 0.5 * (s01 + s10);
      // S is the stretch left after the rotation is taken out. A piece of hull or rock can be squashed or drawn out
      // somewhat, but a shard reported as 60 times longer than it rests is a reduction that went wrong, not matter.
      // Clamping the two principal stretches keeps one bad shard from throwing geometry across the screen.
      if (thin) { s00 = 1; s11 = 1; q01 = 0; } else {
        const mid = 0.5 * (s00 + s11), dif = 0.5 * (s00 - s11);
        const rad = Math.hypot(dif, q01);
        let e0 = mid + rad, e1 = mid - rad;
        const cl = x => Math.min(3, Math.max(0.25, x));
        const c0 = cl(e0), c1 = cl(e1);
        if (c0 !== e0 || c1 !== e1) {
          // rebuild S from its own eigenvectors with the clamped values
          const ux = rad > 1e-12 ? dif + rad : 1, uy = rad > 1e-12 ? q01 : 0;
          const ul = Math.hypot(ux, uy) || 1, nx = ux / ul, ny = uy / ul;
          s00 = c0 * nx * nx + c1 * ny * ny;
          s11 = c0 * ny * ny + c1 * nx * nx;
          q01 = (c0 - c1) * nx * ny;
        }
      }
      out.m[i * 4 + 0] = c * s00 - sn * q01; out.m[i * 4 + 1] = c * q01 - sn * s11;
      out.m[i * 4 + 2] = sn * s00 + c * q01; out.m[i * 4 + 3] = sn * q01 + c * s11;
      out.heat[i] = v[b + 6] / (s.sShHeat * M);
      out.dmg[i] = v[b + 7] / (s.sShHeat * M);
    }
    return out;
  }

  function dispose() {
    for (const k in buf) buf[k].destroy();
    if (pread) { pread.destroy(); aread.destroy(); }
    if (gridBuf) gridBuf.destroy();
    if (gvBuf) gvBuf.destroy();
    if (stBuf) stBuf.destroy();
    if (readBuf) readBuf.destroy();
    if (qset) { qset.destroy(); qbuf.destroy(); qread.destroy(); }
  }

  function clear() {
    n = 0; totalMass = 0; partMass.fill(0); simTime = 0; stepCount = 0;
    awakeSet = null; activeN = 0; activeDirty = true; dirty0 = dirty1 = 0; seed = 1; used.clear();
    // the wall momentum total starts again with the scene. A new stats buffer is zero to begin with, so
    // setWindow resizing the grid also resets it: give a scenario its window once, at build.
    if (stBuf) device.queue.writeBuffer(stBuf, 12 * 4, new Int32Array(2));
    shardMass.fill(0); shardQxx.fill(0); shardQyy.fill(0); shardQxy.fill(0); shardCentre.fill(0);
  }

  const api = {
    add, step, readback, readParticles, readShards, finishShards, seedShardCentres, dispose, wake, sleep, wakeAll, settle, fastestWave, setWindow, clear, flush, buf,
    get shardMass() { return shardMass; },
    get shardCentre() { return shardCentre; },
    get count() { return n; },
    get active() { return activeN; },
    get opts() { return o; },
    get window() { return [ox, oy, ox + gx * o.dx, oy + gy * o.dx]; },
    get gridSize() { return [gx, gy]; },
    get simTime() { return simTime; },
    get gpuMs() { return lastGpuMs; },
    get totalMass() { return totalMass; },
    set stiff(v) { o.stiff = v; writeMaterials(); },
    get stiff() { return o.stiff; },
    set dx(v) { o.dx = v; },
    set thickness(v) { o.thickness = v; },
    set gravity(v) { o.gravity = v; },
    set floor(v) { o.floor = v; },
    set clamp0(v) { o.clamp0 = v; },
    set damp(v) { o.damp = v; },
    set cfl(v) { o.cfl = v; },
    set maxSub(v) { o.maxSub = v; },
    dtMax: () => o.cfl * o.dx / (maxSpeed() + o.vmax * 0.02),
    waveSpeeds: () => waveSpeeds(o.stiff),
  };
  return api;
}
