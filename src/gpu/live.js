// gpu/live: the game's way in to the material solver. Particles compute, meshes show.
//
// The solver fills a body with particles and runs the real material physics on them: elastic waves, yielding,
// heating, cracking, rubble, gas pressure, self gravity. Nothing about that is drawn. What is drawn is the
// body's own triangle mesh, the one belt/model.js already builds, cut at build time into small angular shards
// (see shards.js). Every frame this hands back one small placement per shard, and the game's own three.js
// renderer puts the mesh where the physics says it now is, with the game's own lights, shadows and materials.
//
// So the contract is the same shape the game already uses. belt/model pack() gives one block index per vertex;
// this gives one shard index per vertex, and a transform per shard. Nothing here touches WebGL.
//
// What is still particles, and must stay particles, is the stuff that has no shape of its own: the air leaving
// a holed hull, dust off a broken rock, fuel, sparks. Those come back through readParticles() with a kind on
// each one, for the game to draw as it likes.
//
// Where WebGPU is missing this module returns null from create() and does nothing else. The caller carries on
// with whatever it did before.

import { createSolver, MATERIALS, G_SI } from './mpm.js';
import { seedPoints, cutMesh, adjacency, connected } from './shards.js';

export const available = () => typeof navigator !== 'undefined' && !!navigator.gpu;

// one device for the whole game: adapters are expensive and there is no reason to hold two
let devicePromise = null;
export function getDevice() {
  if (!available()) return Promise.resolve(null);
  if (!devicePromise) {
    devicePromise = (async () => {
      try {
        const ad = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
        if (!ad) return null;
        const want = ad.features.has('timestamp-query') ? ['timestamp-query'] : [];
        return await ad.requestDevice({ requiredFeatures: want, requiredLimits: {
          maxStorageBufferBindingSize: Math.min(ad.limits.maxStorageBufferBindingSize, 1 << 30),
          maxBufferSize: Math.min(ad.limits.maxBufferSize, 1 << 30),
          // the solver binds 12 storage buffers in one group. WebGPU only promises 8 unless it is asked.
          maxStorageBuffersPerShaderStage: Math.max(12, Math.min(ad.limits.maxStorageBuffersPerShaderStage, 16)),
        } });
      } catch (e) { return null; }
    })();
  }
  return devicePromise;
}

// How hard to push. The budget is a wall clock target for the solver alone, in milliseconds a frame. quality
// walks up and down inside it: the solver measures itself and settles where it fits. A GTX 1060 and an M1 end
// up at different quality for the same budget, which is the point of doing it this way instead of by name.
const LEVELS = [
  { dx: 0.50, stiff: 0.004 },
  { dx: 0.38, stiff: 0.01 },
  { dx: 0.28, stiff: 0.02 },
  { dx: 0.20, stiff: 0.04 },
  { dx: 0.14, stiff: 0.08 },
];

export async function create(spec = {}) {
  const device = spec.device || await getDevice();
  if (!device) return null;

  const bodies = [];
  let nextShard = 0;

  // --- lay the bodies out and cut them -------------------------------------------------------------------------
  // Each body brings an outline (what gets filled with particles), a material, and optionally the mesh the game
  // will draw. A body with no mesh is still simulated, it just has nothing to show.
  for (const b of spec.bodies || []) {
    const outline = b.outline;
    if (!outline || outline.length < 6) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < outline.length; i += 2) {
      x0 = Math.min(x0, outline[i]); x1 = Math.max(x1, outline[i]);
      y0 = Math.min(y0, outline[i + 1]); y1 = Math.max(y1, outline[i + 1]);
    }
    const span = Math.max(x1 - x0, y1 - y0);
    const spacing = b.shardSize || Math.max(0.6, span / (b.shardsAcross || 18));
    const seeds = seedPoints([x0, y0, x1, y1], spacing, { focus: b.focus || [], seed: b.seed || 1 });
    const cut = b.geo ? cutMesh(b.geo, seeds, [x0, y0, x1, y1], spacing) : null;
    const count = seeds.length / 2;
    const adj = adjacency(seeds, [x0, y0, x1, y1], spacing);
    // the shard centres the physics uses must be the ones the mesh pivots about, or the drawn shard and the
    // simulated shard disagree and the body appears to shear apart while still sound
    const centre = cut ? cut.centre : seeds;
    bodies.push({
      ...b, outline, bounds: [x0, y0, x1, y1], span, spacing, seeds, cut, adj, centre,
      base: nextShard, count, material: b.material || 'rock',
    });
    nextShard += count;
  }
  if (!bodies.length) return null;

  // --- the window everything lives in --------------------------------------------------------------------------
  let wx0 = Infinity, wy0 = Infinity, wx1 = -Infinity, wy1 = -Infinity;
  for (const b of bodies) {
    wx0 = Math.min(wx0, b.bounds[0]); wy0 = Math.min(wy0, b.bounds[1]);
    wx1 = Math.max(wx1, b.bounds[2]); wy1 = Math.max(wy1, b.bounds[3]);
  }
  const room = spec.room === undefined ? 1.2 : spec.room;
  const pad = room * Math.max(wx1 - wx0, wy1 - wy0);
  const win = [wx0 - pad, wy0 - pad, wx1 + pad, wy1 + pad];
  const span = Math.max(win[2] - win[0], win[3] - win[1]);

  let level = Math.max(0, Math.min(LEVELS.length - 1, spec.quality === undefined ? 2 : spec.quality));
  const budgetMs = spec.budgetMs || 8;

  const S = createSolver(device, {
    max: spec.max || 1 << 19,
    dx: LEVELS[level].dx * (spec.dxScale || 1),
    thickness: spec.thickness || 2.4,
    stiff: LEVELS[level].stiff,
    window: win,
    span,
    shards: nextShard,
    shardR: Math.max(...bodies.map(b => b.spacing)),
    parts: Math.max(8, Math.min(256, bodies.length * 2)),
    vmax: spec.vmax || 6000,
    maxSub: spec.maxSub || 64,
    selfGravity: !!spec.selfGravity,
    gravBoost: spec.gravBoost || 1,
    gravCells: spec.gravCells || 40,
    gravEvery: spec.gravEvery || 8,
    maxCells: spec.maxCells || (1 << 21),
  });

  // --- fill the bodies -----------------------------------------------------------------------------------------
  function fill() {
    S.clear();
    for (const b of bodies) {
      const find = b.cut ? b.cut.find : null;
      const shardC = [];
      for (let i = 0; i < b.count; i++) shardC[b.base + i] = [b.centre[i * 2], b.centre[i * 2 + 1]];
      // Every shard of this body gets its resting place from the mesh first. The particle fill then improves on
      // it wherever there are particles. A shard the fill never reaches keeps this one and is drawn in place.
      S.seedShardCentres(b.base, b.centre, b.count);
      // A body may be given as its real parts, which is what a ship is: separate plates and bulkheads with
      // space between them. Filling the outline instead would make the ship a solid slab, and a slab does not
      // tear where a ship tears. Only a body with no parts falls back to its outline.
      const fills = (b.parts && b.parts.length) ? b.parts : [{ poly: b.outline, material: b.material }];
      for (const q of fills) {
        const mat = q.material || b.material;
        S.add(q.poly, mat, 0, b.velocity || [0, 0], {
          spin: b.spin || 0,
          shardOf: (x, y) => b.base + Math.max(0, find ? find(x, y) : nearestOf(b, x, y)),
          shardC,
          weibull: b.weibull === undefined ? (MATERIALS[mat] || {}).weibull : b.weibull,
          planes: b.planes === undefined ? 6 : b.planes,
          planeW: b.planeW, planeS: b.planeS,
        });
      }
    }
    S.finishShards();
  }
  const nearestOf = (b, x, y) => {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < b.count; i++) {
      const d = (b.seeds[i * 2] - x) ** 2 + (b.seeds[i * 2 + 1] - y) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    return bi;
  };
  fill();

  // --- hits ----------------------------------------------------------------------------------------------------
  // A hit is a real projectile: it is added as its own matter and left to do its own damage. That is the whole
  // point of running the material physics, and it is why a slow heavy round and a fast light one of the same
  // energy do different things to the plate.
  const pending = [];
  function hit(pos, vel, mass, radius, material = 'steel') {
    pending.push({ pos, vel, mass, radius, material });
  }
  function applyHits() {
    while (pending.length) {
      const h = pending.shift();
      const m = MATERIALS[h.material] || MATERIALS.steel;
      // a disc of the right mass for the material, so the momentum and the energy are both the caller's
      const r = h.radius || Math.sqrt(h.mass / (Math.PI * m.rho * S.opts.thickness));
      const poly = [];
      const K = 16;
      for (let i = 0; i < K; i++) {
        const a = i / K * Math.PI * 2;
        poly.push(h.pos[0] + Math.cos(a) * r, h.pos[1] + Math.sin(a) * r);
      }
      S.add(poly, h.material, 1, h.vel, { planes: 0 });
    }
  }

  // --- stepping ------------------------------------------------------------------------------------------------
  // The budget is kept by watching what the solver actually costs and moving the quality level. It never changes
  // more than one level at a time, so the picture does not pump.
  let lastMs = 0, settle = 0;
  function step(dt, budget = budgetMs) {
    applyHits();
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const r = S.step(dt, 0);
    const t1 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    lastMs = t1 - t0;
    const cost = S.gpuMs > 0 ? S.gpuMs : lastMs;
    settle++;
    if (settle > 20) {
      if (cost > budget * 1.25 && level > 0) { level--; retune(); settle = 0; }
      else if (cost < budget * 0.5 && level < LEVELS.length - 1) { level++; retune(); settle = 0; }
    }
    return { ...r, ms: lastMs, gpuMs: S.gpuMs, level, particles: S.count };
  }
  function retune() {
    // dx cannot change under a filled solver without refilling it, so only the stiffness moves at run time.
    // Stiffness is what sets the substep count, and the substep count is what the time is actually spent on.
    S.stiff = LEVELS[level].stiff;
  }

  // --- what the game draws -------------------------------------------------------------------------------------
  let last = null, busy = false;
  async function result() {
    if (busy) return last;
    busy = true;
    try { const r = await S.readShards(); if (r) last = r; } finally { busy = false; }
    return last;
  }

  // --- what has come loose -------------------------------------------------------------------------------------
  function pieces(limit = 0.6) {
    if (!last) return [];
    const out = [];
    for (const b of bodies) {
      const dmg = new Float32Array(b.count);
      for (let i = 0; i < b.count; i++) dmg[i] = last.dmg[b.base + i];
      const { groups } = connected(b.adj, dmg, limit);
      if (groups.length <= 1) continue;
      for (const g of groups) {
        let m = 0, cx = 0, cy = 0;
        for (const s of g) { const k = b.base + s, w = last.mass[k]; m += w; cx += last.x[k] * w; cy += last.y[k] * w; }
        if (m <= 0) continue;
        out.push({ body: b, shards: g.map(s => b.base + s), mass: m, x: cx / m, y: cy / m });
      }
    }
    return out;
  }

  const api = {
    device, solver: S, bodies,
    hit, step, result, pieces,
    refill: fill,
    readParticles: (...a) => S.readParticles(...a),
    readback: () => S.readback(),
    dispose: () => S.dispose(),
    get shardCount() { return nextShard; },
    get particles() { return S.count; },
    get quality() { return level; },
    set quality(v) { level = Math.max(0, Math.min(LEVELS.length - 1, v)); retune(); },
    get gpuMs() { return S.gpuMs; },
    get window() { return win; },
    // the gravity actually being used, and the gravity the real body would have, so the difference is never hidden
    gravityNote() {
      const M = S.totalMass;
      const R = Math.max(1e-6, Math.max(...bodies.map(b => b.span)) / 2);
      const real = G_SI * M / (R * R);
      return { boost: S.opts.gravBoost, realSurfaceG: real, usedSurfaceG: real * S.opts.gravBoost,
               escape: Math.sqrt(2 * G_SI * M * S.opts.gravBoost / R) };
    },
    // where a body's shards sit in the shard array, for the renderer to slice its own range out
    // The renderer must measure its vertices from the same place the solver measures its particles, which is
    // the shard's particle centroid, not the centroid of the triangles. centre is that, in world metres.
    range: i => ({ base: bodies[i].base, count: bodies[i].count,
                   shard: bodies[i].cut ? bodies[i].cut.shard : null, centre: S.shardCentre }),
  };
  return api;
}
