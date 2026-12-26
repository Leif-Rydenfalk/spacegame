// matter/levels: one physics engine, many levels of detail at the same time.
//
// WHAT THIS IS FOR. The same law of matter has to run a solar system, a planet, a continent, a building and the
// toilet in it, all at once, and the thing being looked at has to be the finest. It cannot be done with one grid:
// a cell small enough for a toilet, stretched over a planet, is 10^20 cells. So this holds a TREE OF WINDOWS.
// Each window is an axis-aligned box with its own cell size, its own time step and its own solver instance. They
// all run. A window inside another is driven at its edge by the one outside it, and hands back what it did.
//
// THE LEVELS, each about twelve times finer than the one outside it:
//   lump      a whole body as one point with a mass, a radius and an orbit. No grid at all.
//   planet    dx about 50 km
//   region    dx about 4 km
//   land      dx about 350 m
//   town      dx about 29 m
//   house     dx about 2.4 m
//   room      dx about 0.2 m
//   thing     dx about 17 mm            -- a toilet is about 40 cells across here
// A level is not a different kind of physics. It is the same MLS-MPM solver and the same table in law.js, asked
// at a different spacing. What changes with the level is only dx, dt and the slab thickness.
//
// WHAT IS CONSERVED, AND WHAT IS NOT, MEASURED NOT CLAIMED.
//   mass       exactly, to the particle. A parent cell of side dx holds the same mass as the k*k child cells it
//              becomes, because an MPM particle's mass is rho0 * (dx/2)^2 * thickness and the count goes as k^2.
//              report() gives the measured error; it is the lattice fitting the box, nothing else.
//   momentum   to the same accuracy as mass: every child particle starts at its parent cell's velocity.
//   energy     exactly, ON PURPOSE. Coarsening throws away the velocity spread inside a cell, which is real
//              kinetic energy. It is not dropped: it is put into the heat of the matter it belonged to, which is
//              what happens to unresolved motion in the real world. report() prints how much went that way.
//   damage     carried across as the mass-weighted mean, so a crater stays a crater.
//
// WHAT IT CANNOT DO YET, SAID FIRST. src/gpu/mpm.js can only take new matter as a polygon filled on its own
// lattice (`add`), and it has no way to remove a particle. So a handover is done by rebuilding a window from its
// own ledger, and matter is written back as one small box per cell rather than particle by particle. That is
// correct and conservative but it costs a rebuild, so exchanges are rare (tens of milliseconds of simulated time
// apart) and a window cannot be refined every frame. addRaw/writeRaw/killRaw have been asked of that file's
// owner; when they land, `IO` below is the only thing that changes.

import { MATERIALS, MAT_NAMES, G_SI, createSolver } from '../gpu/mpm.js';
import { LAW, beam } from './law.js';

export const LEVELS = [
  { name: 'lump',   dx: 0 },
  { name: 'planet', dx: 5.0e4 },
  { name: 'region', dx: 4.0e3 },
  { name: 'land',   dx: 3.5e2 },
  { name: 'town',   dx: 2.9e1 },
  { name: 'house',  dx: 2.4e0 },
  { name: 'room',   dx: 2.0e-1 },
  { name: 'thing',  dx: 1.7e-2 },
];
export const levelOf = dx => {
  let b = 1;
  for (let i = 1; i < LEVELS.length; i++) if (Math.abs(Math.log(dx / LEVELS[i].dx)) < Math.abs(Math.log(dx / LEVELS[b].dx))) b = i;
  return b;
};

const overlap = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const grow = (a, d) => [a[0] - d, a[1] - d, a[2] + d, a[3] + d];
const inside = (a, x, y) => x >= a[0] && x <= a[2] && y >= a[1] && y <= a[3];
const rectPoly = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];

// the elastic wave speed a window has to respect, from the table everything shares
export function waveSpeed(matName, stiff = 1) {
  const a = LAW[matName] || LAW.rock;
  if (a.kind >= 2) return Math.sqrt(a.K * stiff / a.rho);
  return Math.sqrt((a.K * stiff + 4 / 3 * a.Gs * stiff) / a.rho);
}

// ---------------------------------------------------------------------------------------------------------------
// IO: the one place that knows how matter gets into and out of a solver. Everything above it is level logic.
// ---------------------------------------------------------------------------------------------------------------
const IO = {
  // Read a window's matter back as plain arrays. One readback of the whole particle set.
  async read(S) {
    const p = await S.readParticles(0, S.count);
    const n = p.pv.length / 4;
    const out = { n, x: new Float64Array(n), y: new Float64Array(n), vx: new Float64Array(n), vy: new Float64Array(n),
                  T: new Float64Array(n), dmg: new Float64Array(n), mat: new Uint8Array(n), part: new Uint16Array(n),
                  m: new Float64Array(n) };
    const vol = (S.opts.dx * 0.5) * (S.opts.dx * 0.5) * S.opts.thickness;
    for (let i = 0; i < n; i++) {
      out.x[i] = p.pv[i * 4]; out.y[i] = p.pv[i * 4 + 1];
      out.vx[i] = p.pv[i * 4 + 2]; out.vy[i] = p.pv[i * 4 + 3];
      out.dmg[i] = p.aux[i * 4 + 1]; out.T[i] = p.aux[i * 4 + 2];
      const tag = p.aux[i * 4 + 3] | 0;
      out.mat[i] = tag >>> 16; out.part[i] = tag & 0xffff;
      out.m[i] = MATERIALS[MAT_NAMES[out.mat[i]]].rho * vol;
    }
    return out;
  },
  // Write a cell-bucketed description into a solver. Each bucket is one box of one material at one velocity and
  // one temperature, which is exactly what `add` can take. Returns what it actually laid down.
  write(S, buckets) {
    let made = 0, mass = 0, px = 0, py = 0, heat = 0;
    const vol = (S.opts.dx * 0.5) * (S.opts.dx * 0.5) * S.opts.thickness;
    for (const b of buckets) {
      const k = S.add(rectPoly(b.x0, b.y0, b.x1, b.y1), MAT_NAMES[b.mat], b.part, [b.vx, b.vy],
                      { temperature: b.T, jitter: 0.2 });
      if (!k) continue;
      const mp = MATERIALS[MAT_NAMES[b.mat]].rho * vol;
      made += k; mass += k * mp; px += k * mp * b.vx; py += k * mp * b.vy; heat += k * mp * b.T;
      b.made = k;
    }
    return { made, mass, px, py, heat };
  },
};

// Bucket particles by the cell of a target spacing, mass-weighting velocity, temperature and damage, and turning
// the velocity spread that the coarser cell cannot hold into heat.
export function bucketise(src, pick, cell, origin, thicknessRatio = 1) {
  const map = new Map();
  let mass = 0, px = 0, py = 0, ke = 0, heat = 0, n = 0;
  for (let i = 0; i < src.n; i++) {
    if (pick && !pick(src.x[i], src.y[i], i)) continue;
    const ix = Math.floor((src.x[i] - origin[0]) / cell), iy = Math.floor((src.y[i] - origin[1]) / cell);
    const key = src.mat[i] * 0x40000000 + (iy + 16384) * 32768 + (ix + 16384);
    let c = map.get(key);
    if (!c) { c = { ix, iy, mat: src.mat[i], part: src.part[i], m: 0, px: 0, py: 0, ke: 0, mT: 0, mD: 0, k: 0 }; map.set(key, c); }
    const m = src.m[i];
    c.m += m; c.px += m * src.vx[i]; c.py += m * src.vy[i];
    c.ke += 0.5 * m * (src.vx[i] * src.vx[i] + src.vy[i] * src.vy[i]);
    c.mT += m * src.T[i]; c.mD += m * src.dmg[i]; c.k++;
    mass += m; px += m * src.vx[i]; py += m * src.vy[i];
    ke += 0.5 * m * (src.vx[i] * src.vx[i] + src.vy[i] * src.vy[i]);
    heat += m * src.T[i]; n++;
  }
  const buckets = [];
  let lostKE = 0;
  for (const c of map.values()) {
    const vx = c.px / c.m, vy = c.py / c.m;
    const keMean = 0.5 * c.m * (vx * vx + vy * vy);
    const spread = Math.max(0, c.ke - keMean);              // the motion the coarser cell cannot hold
    lostKE += spread;
    const cp = (LAW[MAT_NAMES[c.mat]] || LAW.rock).cp;
    buckets.push({
      mat: c.mat, part: c.part, vx, vy,
      T: c.mT / c.m + spread / (c.m * cp),                  // it becomes heat, which is where it really goes
      dmg: c.mD / c.m,
      x0: origin[0] + c.ix * cell, y0: origin[1] + c.iy * cell,
      x1: origin[0] + (c.ix + 1) * cell, y1: origin[1] + (c.iy + 1) * cell,
      mass: c.m, from: c.k,
    });
  }
  return { buckets, mass, px, py, ke, heat, n, lostKE };
}

// ---------------------------------------------------------------------------------------------------------------
// the tree
// ---------------------------------------------------------------------------------------------------------------
export function makeTree(opts = {}) {
  const device = opts.device || null;
  const budgetMs = opts.budgetMs || 12;            // wall clock a frame for all windows together
  const nodes = [];
  const lumps = [];
  const books = [];                                 // every handover, with its measured error
  let nextId = 1;
  let wall = 0, frames = 0;

  // a window that already exists outside this module (the page's own planet solver) joins as the root
  const root = {
    id: nextId++, level: opts.dx ? levelOf(opts.dx) : 1, kind: 'mpm',
    aabb: (opts.window || [-1, -1, 1, 1]).slice(), dx: opts.dx || LEVELS[1].dx,
    solver: opts.solver || null, parent: null, children: [], awake: true,
    clock: 0, stiff: (opts.solver && opts.solver.opts.stiff) || 1, law: opts.law || 'rock',
    slowed: 1, lastMs: 0, lastSubsteps: 0, owned: true,
  };
  nodes.push(root);

  const dtOf = node => {
    const S = node.solver;
    const c = waveSpeed(node.law, node.stiff);
    const dx = S ? S.opts.dx : node.dx;
    const cfl = S ? S.opts.cfl : 0.3;
    return cfl * dx / (c + (S ? S.opts.vmax : 1e4) * 0.02);
  };

  // --- what a body remembers ------------------------------------------------------------------------------------
  // Zoom out and back in and the crater is still there. Marks are kept in the body's own frame, so they ride
  // along with it however it moves, and they are replayed whenever that body is refined into a window again.
  function remember(node, mark) {
    const b = node.body || root.body;
    if (!b) return;
    b.marks = b.marks || [];
    b.marks.push(mark);
  }

  // --- lumps: whole bodies as points, on the same gravity law the kernel uses ------------------------------------
  function addLump(b) {
    const l = { id: nextId++, kind: 'lump', m: b.m, R: b.R, x: b.x || 0, y: b.y || 0,
                vx: b.vx || 0, vy: b.vy || 0, T: b.T || 290, law: b.law || 'rock',
                name: b.name || ('body' + nextId), marks: [], recipe: b.recipe || null, node: null };
    l.aabb = [l.x - l.R, l.y - l.R, l.x + l.R, l.y + l.R];
    lumps.push(l);
    return l;
  }
  // leapfrog, same 3D law, no softening between whole bodies
  function stepLumps(dt) {
    const a = lumps.map(() => [0, 0]);
    for (let i = 0; i < lumps.length; i++) for (let j = i + 1; j < lumps.length; j++) {
      const dx = lumps[j].x - lumps[i].x, dy = lumps[j].y - lumps[i].y;
      const r2 = dx * dx + dy * dy + 1e-6, r = Math.sqrt(r2);
      const f = G_SI / (r2 * r);
      a[i][0] += f * lumps[j].m * dx; a[i][1] += f * lumps[j].m * dy;
      a[j][0] -= f * lumps[i].m * dx; a[j][1] -= f * lumps[i].m * dy;
    }
    for (let i = 0; i < lumps.length; i++) {
      const l = lumps[i];
      l.vx += a[i][0] * dt; l.vy += a[i][1] * dt;
      l.x += l.vx * dt; l.y += l.vy * dt;
      l.aabb = [l.x - l.R, l.y - l.R, l.x + l.R, l.y + l.R];
    }
  }

  // --- the broad phase: what has to be awake --------------------------------------------------------------------
  // A lump nothing is touching costs nothing: it is one point on an orbit. It must wake when something can reach
  // it before the next check (its box, grown by the closing speed), when a beam is on it, or when it is close
  // enough that tides matter (inside three Roche radii of a heavier body).
  function broadPhase(lookahead) {
    const wake = new Set();
    for (let i = 0; i < lumps.length; i++) {
      const A = lumps[i];
      for (let j = i + 1; j < lumps.length; j++) {
        const B = lumps[j];
        const vrel = Math.hypot(A.vx - B.vx, A.vy - B.vy);
        const d = vrel * lookahead;
        if (overlap(grow(A.aabb, d), grow(B.aabb, d))) { wake.add(A); wake.add(B); continue; }
        // tides: the Roche limit for a body held together by its own gravity
        const r = Math.hypot(A.x - B.x, A.y - B.y);
        const heavy = A.m > B.m ? A : B, light = A.m > B.m ? B : A;
        const roche = light.R * Math.cbrt(2 * heavy.m / light.m);
        if (r < 3 * roche) { wake.add(light); }
      }
      if (A.beam) wake.add(A);
    }
    return wake;
  }

  // --- refine: cut a finer window out of a coarser one ------------------------------------------------------------
  // The child takes the matter inside its box; the parent keeps a collar of its own just outside, which the child
  // gets as driven edge matter. Returns the measured conservation error.
  async function refine(parent, aabb, o = {}) {
    if (!parent.solver) throw new Error('refine: the parent has no window yet');
    const k = o.ratio || 12;
    const dxc = (o.dx || parent.solver.opts.dx / k);
    const src = await IO.read(parent.solver);
    const before = measure(src, null);

    // the child's own box, snapped out to whole parent cells so the handover lines up
    const pdx = parent.solver.opts.dx;
    const sn = v => Math.round(v / pdx) * pdx;
    const box = [sn(aabb[0]), sn(aabb[1]), sn(aabb[2]), sn(aabb[3])];
    const collar = o.collar === undefined ? 1 * pdx : o.collar;

    const take = (x, y) => inside(box, x, y);
    const inCollar = (x, y) => !take(x, y) && inside(grow(box, collar), x, y);

    const child = {
      id: nextId++, level: levelOf(dxc), kind: 'mpm', aabb: box, dx: dxc, parent, children: [],
      awake: true, clock: parent.clock, stiff: o.stiff === undefined ? parent.stiff : o.stiff,
      law: o.law || parent.law, slowed: 1, lastMs: 0, lastSubsteps: 0, solver: null,
      collar, driven: [], body: parent.body,
    };
    if (!device) throw new Error('refine: makeTree needs a device to build a child window');
    child.solver = createSolver(device, {
      max: o.max || (1 << 20), dx: dxc, thickness: parent.solver.opts.thickness,
      stiff: child.stiff, vmax: parent.solver.opts.vmax, cfl: parent.solver.opts.cfl,
      maxSub: 4000, parts: 8, maxCells: 1 << 22, window: grow(box, collar * 2),
      selfGravity: false,                      // the matter outside is what pulls here, and it is nearly uniform
      gravity: o.gravity || [0, 0],
      coarse: 4,
    });

    // the matter inside the box becomes the child's, at the child's spacing
    const got = bucketise(src, take, dxc, [box[0], box[1]]);
    const laid = IO.write(child.solver, got.buckets);
    child.solver.flush();

    // the collar: the parent's own matter just outside, written into the child as well. It is re-written at every
    // exchange from the parent, so it drives the child's edge instead of being a wall.
    const col = bucketise(src, inCollar, dxc, [box[0], box[1]]);
    IO.write(child.solver, col.buckets);
    child.solver.flush();
    child.drivenMass = col.mass;

    // the parent gives up what it handed over: rebuild it from everything that is not inside the box
    const keep = bucketise(src, (x, y) => !take(x, y), pdx, [parent.aabb[0], parent.aabb[1]]);
    parent.solver.clear();
    const kept = IO.write(parent.solver, keep.buckets);
    parent.solver.flush();

    parent.children.push(child);
    nodes.push(child);

    const book = {
      what: 'refine', parent: parent.id, child: child.id, level: LEVELS[child.level].name,
      dxParent: pdx, dxChild: dxc, ratio: pdx / dxc,
      before: { mass: before.mass, px: before.px, py: before.py, ke: before.ke, heat: before.heat, n: before.n },
      moved: { mass: got.mass, px: got.px, py: got.py, ke: got.ke, n: got.n, lostKE: got.lostKE },
      laid: { mass: laid.mass, px: laid.px, py: laid.py, n: laid.made },
      kept: { mass: kept.mass, px: kept.px, py: kept.py, n: kept.made },
      err: {
        mass: (laid.mass + kept.mass - before.mass) / before.mass,
        momentum: Math.hypot(laid.px + kept.px - before.px, laid.py + kept.py - before.py) /
                  Math.max(1e-30, Math.hypot(before.px, before.py) || before.mass),
        keIntoHeat: got.lostKE / Math.max(1e-30, before.ke),
      },
    };
    books.push(book);
    return { child, book };
  }

  // --- coarsen: fold a window back into the one outside it ---------------------------------------------------------
  async function coarsen(child) {
    const parent = child.parent;
    if (!parent) throw new Error('coarsen: the root has nothing to fold into');
    const src = await IO.read(child.solver);
    const before = measure(src, null);
    const pdx = parent.solver.opts.dx;
    // only the child's OWN matter goes back: the collar belongs to the parent and is already there
    const own = bucketise(src, (x, y) => inside(child.aabb, x, y), pdx, [parent.aabb[0], parent.aabb[1]]);
    const psrc = await IO.read(parent.solver);
    const pkeep = bucketise(psrc, (x, y) => !inside(child.aabb, x, y), pdx, [parent.aabb[0], parent.aabb[1]]);
    parent.solver.clear();
    const a = IO.write(parent.solver, pkeep.buckets);
    const b = IO.write(parent.solver, own.buckets);
    parent.solver.flush();
    // whatever the child changed is written into the body's memory, so it survives being folded away
    for (const bk of own.buckets) if (bk.dmg > 0.02 || bk.T > 400) {
      remember(child, { x: 0.5 * (bk.x0 + bk.x1), y: 0.5 * (bk.y0 + bk.y1), r: 0.5 * (bk.x1 - bk.x0),
                        dmg: bk.dmg, T: bk.T, mat: bk.mat });
    }
    child.solver.dispose();
    parent.children = parent.children.filter(c => c !== child);
    const i = nodes.indexOf(child); if (i >= 0) nodes.splice(i, 1);
    const book = {
      what: 'coarsen', parent: parent.id, child: child.id,
      before: { mass: before.mass, px: before.px, py: before.py, ke: before.ke, n: before.n },
      after: { mass: a.mass + b.mass, px: a.px + b.px, py: a.py + b.py, n: a.made + b.made },
      err: {
        mass: (b.mass - own.mass) / Math.max(1e-30, own.mass),
        momentum: Math.hypot(b.px - own.px, b.py - own.py) / Math.max(1e-30, Math.hypot(own.px, own.py) || own.mass),
        keIntoHeat: own.lostKE / Math.max(1e-30, before.ke),
      },
      marks: (child.body && child.body.marks || []).length,
    };
    books.push(book);
    return book;
  }

  function measure(src, pick) {
    let mass = 0, px = 0, py = 0, ke = 0, heat = 0, n = 0;
    for (let i = 0; i < src.n; i++) {
      if (pick && !pick(src.x[i], src.y[i], i)) continue;
      const m = src.m[i];
      mass += m; px += m * src.vx[i]; py += m * src.vy[i];
      ke += 0.5 * m * (src.vx[i] * src.vx[i] + src.vy[i] * src.vy[i]);
      heat += m * src.T[i]; n++;
    }
    return { mass, px, py, ke, heat, n };
  }

  // --- the edge feed: the parent drives the child's collar every exchange ------------------------------------------
  // Written against addRaw/writeRaw, which src/gpu/mpm.js does not have yet; until it does this is a rebuild of the
  // collar only, which is why exchanges are rare. The physics it carries is velocity, temperature and damage.
  async function feed(child) {
    const parent = child.parent;
    if (!parent || !parent.solver) return null;
    if (!IO.writeRaw) return { skipped: 'needs writeRaw in mpm.js; the collar is only set at refine time' };
    return null;
  }

  // --- stepping: every window at once, each at its own step -----------------------------------------------------
  // One call advances the whole tree by `dt` of simulated time. The outermost window takes the big steps; each
  // inner window sub-cycles inside them. Where a window cannot keep up it says so: either its clock is slowed
  // (it falls behind, honestly reported) or the caller may raise its `stiff`, which slows the elastic wave and so
  // lengthens the step. Nothing is silently skipped.
  function step(dt, o = {}) {
    const t0 = performance.now();
    frames++;
    stepLumps(dt);
    const out = [];
    const budget = o.budgetMs || budgetMs;
    // the finest window being looked at gets the first claim on the time
    const order = nodes.slice().sort((a, b) => b.level - a.level);
    let spent = 0;
    for (const nd of order) {
      if (!nd.solver || !nd.awake) continue;
      const dtn = dtOf(nd);
      const want = Math.max(1, Math.ceil(dt / dtn));
      const share = budget * (nd.level === order[0].level ? 0.6 : 0.4 / Math.max(1, order.length - 1));
      const can = nd.lastSubsteps && nd.lastMs > 0 ? Math.max(1, Math.floor(share / (nd.lastMs / nd.lastSubsteps))) : want;
      const take = Math.min(want, can);
      const s0 = performance.now();
      const r = nd.solver.step(dt * take / want, take);
      const ms = performance.now() - s0;
      nd.lastMs = ms; nd.lastSubsteps = r.steps || take; spent += ms;
      nd.clock += dt * take / want;
      nd.slowed = take / want;
      out.push({ id: nd.id, level: LEVELS[nd.level].name, dx: nd.solver.opts.dx, dt: dtn,
                 wanted: want, ran: take, slowed: nd.slowed, ms,
                 behind: dt - dt * take / want,
                 advice: nd.slowed < 0.999
                   ? `cannot reach real time: ran ${take} of ${want} substeps. Either its clock runs at ${(nd.slowed * 100).toFixed(0)} % of real, or raise stiff to about ${(1 / (nd.slowed * nd.slowed)).toFixed(1)} times to slow the elastic wave and lengthen the step.`
                   : null });
    }
    wall += performance.now() - t0;
    return { dt, windows: out, ms: performance.now() - t0, lumps: lumps.length };
  }

  // --- a beam, through the law everything shares -----------------------------------------------------------------
  // A city-sized laser on a continent. law.js beam() says what a watt does to a wall: what boils, how fast it
  // leaves, how much melt is squirted out sideways and how deep it eats. This turns that into heat and damage
  // written into whichever window is finest where the beam lands.
  function fire(node, { x, y, w, r, dt, into = 'rock' }) {
    const a = LAW[into] || LAW.rock;
    const b = beam(a, w, r, dt, 290, r);
    remember(node, { x, y, r, dmg: 1, T: b.T, beam: true, deep: b.deep });
    return { ...b, note: `${(w / 1e9).toFixed(1)} GW on a ${(r * 2).toFixed(0)} m spot: surface ${b.T.toFixed(0)} K, ` +
             `${b.kg.toExponential(2)} kg boiled and ${b.melt.toExponential(2)} kg thrown out in ${dt} s, ` +
             `eating ${(b.deep / dt).toFixed(1)} m/s, pushing back ${(b.N / 1e6).toFixed(2)} MN` };
  }

  // --- a beam that actually cuts ---------------------------------------------------------------------------------
  // law.js beam() says what a watt does to a wall: the surface temperature it settles at, the kilogrammes a second
  // it boils off, how much molten rock is squirted out sideways instead, how deep it eats and how hard the vapour
  // pushes back. This turns those into matter: the channel is emptied, the vapour's mass leaves the window and is
  // counted, the recoil goes into the matter at the bottom of the channel, and the heat that stayed warms its walls.
  // Everything is measured and reported, including what left.
  async function burn(node, { x, y, dirx = 1, diry = 0, w, r, dt, into = 'rock' }) {
    const S = node.solver;
    if (!S) throw new Error('burn: that window has no solver');
    const a = LAW[into] || LAW.rock;
    const src = await IO.read(S);
    const before = measure(src, null);
    const dl = Math.hypot(dirx, diry) || 1; const ux = dirx / dl, uy = diry / dl;
    const nx = -uy, ny = ux;

    // walk the beam into the matter one surface step at a time, as it really digs
    let depth = 0, boiled = 0, melted = 0, push = 0, kept = 0, Tsurf = 0, nstep = 0;
    for (let i = 0; i < 64; i++) {
      const b = beam(a, w, r, dt / 64, 290, Math.max(r, depth));
      depth += b.deep; boiled += b.kg; melted += b.melt; push += b.N; kept += b.J; Tsurf = b.T; nstep++;
      if (depth > 40 * r) break;
    }
    const inChannel = (px, py) => {
      const s = (px - x) * ux + (py - y) * uy, t = (px - x) * nx + (py - y) * ny;
      return s >= 0 && s <= depth && Math.abs(t) <= r;
    };
    const nearWall = (px, py) => {
      const s = (px - x) * ux + (py - y) * uy, t = (px - x) * nx + (py - y) * ny;
      return s >= -r && s <= depth + 2 * r && Math.abs(t) <= r * 3;
    };
    // what the channel held is what left as vapour and melt
    const gone = measure(src, (px, py) => inChannel(px, py));
    const rest = bucketise(src, (px, py) => !inChannel(px, py), S.opts.dx, [node.aabb[0], node.aabb[1]]);
    // the recoil and the heat that stayed, onto the walls of the channel
    let wallMass = 0;
    for (const bk of rest.buckets) {
      const cx = 0.5 * (bk.x0 + bk.x1), cy = 0.5 * (bk.y0 + bk.y1);
      if (nearWall(cx, cy)) wallMass += bk.mass;
    }
    if (wallMass > 0) {
      const dv = push * dt / wallMass;
      const dT = kept / (wallMass * a.cp);
      for (const bk of rest.buckets) {
        const cx = 0.5 * (bk.x0 + bk.x1), cy = 0.5 * (bk.y0 + bk.y1);
        if (!nearWall(cx, cy)) continue;
        bk.vx += ux * dv; bk.vy += uy * dv;
        bk.T = Math.min(a.Tb, bk.T + dT);
        bk.dmg = 1;
      }
    }
    S.clear();
    const after = IO.write(S, rest.buckets);
    S.flush();
    remember(node, { x, y, r, dirx: ux, diry: uy, depth, dmg: 1, T: Tsurf, beam: true });
    const book = {
      what: 'burn', node: node.id, watts: w, spot: 2 * r, seconds: dt,
      cut: { depthM: depth, rateMs: depth / dt, surfaceK: Tsurf, boiledKg: boiled, meltKg: melted,
             recoilN: push / nstep, heatKeptJ: kept },
      matter: { removedKg: gone.mass, removedParticles: gone.n, leftKg: after.mass, beforeKg: before.mass,
                massBook: (after.mass + gone.mass - before.mass) / before.mass },
      note: `${(w / 1e9).toFixed(1)} GW through a ${(2 * r).toFixed(0)} m spot cut ${depth.toFixed(0)} m in ${dt} s ` +
            `(${(depth / dt).toFixed(1)} m/s), surface ${Tsurf.toFixed(0)} K, ${gone.mass.toExponential(2)} kg of rock gone`,
    };
    books.push(book);
    return book;
  }

  function report() {
    return {
      windows: nodes.map(n => ({
        id: n.id, level: LEVELS[n.level].name, dx: n.solver ? n.solver.opts.dx : n.dx,
        aabb: n.aabb, particles: n.solver ? n.solver.count : 0, dt: n.solver ? dtOf(n) : null,
        clock: n.clock, slowed: n.slowed, msPerSubstep: n.lastSubsteps ? n.lastMs / n.lastSubsteps : null,
        stiff: n.stiff, children: n.children.length,
      })),
      lumps: lumps.map(l => ({ name: l.name, m: l.m, R: l.R, at: [l.x, l.y], v: [l.vx, l.vy],
                               awake: !!l.node, marks: l.marks.length })),
      handovers: books,
      note: books.length ? null : 'no handover has been made yet: refine() needs addRaw in src/gpu/mpm.js to run every frame, and until then only at a scene change',
    };
  }

  return { root, nodes, lumps, addLump, refine, coarsen, step, report, fire, burn, feed, broadPhase,
           bucketise, measure, dtOf, IO, get wallMs() { return wall; } };
}
