// gpu/lab: a proving ground for the MPM solver. Pick a scenario with a key or a click, watch it, slow it down,
// single step it, pan and zoom. The numbers in the corner are measured, not guessed: particle count, substeps,
// milliseconds a step on the GPU, the time step the CFL condition allows and the elastic wave speed that sets it.
//
// Run it with `npm run dev` and open /lab.html. The headless checks in tools/mpm-check.mjs drive the same page
// through window.LAB.

import { createSolver, MATERIALS, MAT_NAMES, waveSpeeds, rect, disc, polyArea } from './mpm.js';
import { splatWGSL, resolveWGSL, postWGSL } from './draw.wgsl.js';
import { DESIGNS, DEF } from '../sim/data.js';

// ---- small shape helpers ---------------------------------------------------------------------------------------
const H = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };
function blob(cx, cy, r, n, seedStr) {
  const p = [];
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2;
    const k = r * (0.68 + 0.42 * H(seedStr + i) + 0.14 * Math.sin(a * 3 + H(seedStr) * 6));
    p.push(cx + Math.cos(a) * k, cy + Math.sin(a) * k);
  }
  return p;
}
// the metal a game part is made of. Hull and armour carry a real metal index; everything else gets a sensible one.
function partMaterial(b) {
  const d = DEF[b[0]];
  if (d.shape) return ['steel', 'titanium', 'composite'][b[2] || 0] || 'steel';
  if (d.F || d.wpn === 'rail') return 'titanium';
  if (d.tank !== undefined) return 'composite';
  if (d.air || d.crew) return 'aluminium';
  if (d.org) return 'composite';
  return 'steel';
}
function shipBounds(design) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, area = 0;
  for (const b of design.blocks) {
    const p = b[1];
    area += polyArea(p);
    for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
  }
  return { x0, y0, x1, y1, area };
}
function addShip(S, design, partBase, offset = [0, 0], vel = [0, 0]) {
  let k = 0;
  for (const b of design.blocks) {
    const p = b[1].slice();
    for (let i = 0; i < p.length; i += 2) { p[i] += offset[0]; p[i + 1] += offset[1]; }
    S.add(p, partMaterial(b), partBase + (k % 48), vel);
    k++;
  }
  return k;
}

// ---- scenarios ---------------------------------------------------------------------------------------------------
// Every one states its own grid spacing, slab thickness and stiffness scale, because those are the three numbers
// that decide what it costs and how true it is. `run` is how many seconds of simulated time the scenario is for.
export const SCENARIOS = [
  {
    key: '1', id: 'shell', name: '30 mm shell through a plate',
    note: 'A 14 x 80 mm steel penetrator at 1200 m/s into 20 mm of steel. Slab 30 mm, the shell\'s own calibre.',
    setup: { dx: 0.004, thickness: 0.030, window: [-0.25, -0.32, 0.55, 0.32], parts: 8, vmax: 4000 },
    run: 2.6e-4, wall: 7, view: { x: 0.08, y: 0, span: 0.78 },
    build(S) {
      S.add(rect(0, -0.26, 0.020, 0.52), 'steel', 1);
      S.add(rect(-0.10, -0.007, 0.080, 0.014), 'steel', 2, [1200, 0]);
    },
  },
  {
    key: '2', id: 'arty', name: '155 mm artillery burst on armour',
    note: '7.0 kg of filler at 2.5 GPa against 90 mm of steel backed by aluminium. Slab 155 mm, the shell\'s calibre.',
    setup: { dx: 0.009, thickness: 0.155, window: [-1.1, -1.5, 1.6, 1.5], parts: 8, vmax: 8000 },
    // 0.5 ms: the fastest splinters leave at about 2 km/s, so they cover a metre and stay off the window wall,
    // which is a wall and would absorb their momentum
    run: 5e-4, wall: 8, view: { x: 0.25, y: 0, span: 2.4 },
    build(S) {
      S.add(rect(0.20, -1.1, 0.090, 2.2), 'steel', 1);
      S.add(rect(0.29, -1.1, 0.30, 2.2), 'aluminium', 2);
      S.add(disc(0.09, 0, 0.0951, 30), 'explosive', 3);
      S.add(rect(-0.12, -0.16, 0.10, 0.32), 'steel', 4);        // what is left of the shell body behind the charge
    },
  },
  {
    key: '3', id: 'rail', name: 'railgun slug lengthways through a ship',
    note: 'A 30 cm slice of a Bastion cruiser, hit end on by a 377 kg steel slug at 3200 m/s, which is 1.9 GJ in the slice.',
    // tall window: over 16 ms the side spray travels about 16 m out from the hull, and the window wall absorbs
    // whatever reaches it
    setup: { dx: 0.11, thickness: 0.30, window: [-40, -30, 45, 30], parts: 64, vmax: 8000 },
    run: 0.016, wall: 10, fit: 'cruiser',
    build(S) {
      addShip(S, DESIGNS.cruiser, 1);
      S.add(rect(-34, -0.2, 0.40, 0.40), 'steel', 60, [3200, 0]);
    },
  },
  {
    key: '4', id: 'ram', name: 'ship ram at 100 m/s',
    note: 'A Lancer frigate into a Bastion cruiser, closing at 100 m/s. Stiffness scale 0.04, so steel\'s wave speed is 1010 m/s instead of 5048; the yield stress is real, so the crush takes the right energy.',
    setup: { dx: 0.17, thickness: 2.4, stiff: 0.04, parts: 128, vmax: 2000 },
    run: 0.22, wall: 10, fit: 'ram',
    build(S) {
      addShip(S, DESIGNS.cruiser, 1, [16, 0], [0, 0]);
      addShip(S, DESIGNS.frigate, 64, [-28, 1.5], [100, 0]);
    },
  },
  {
    key: '5', id: 'torp', name: 'torpedo blast on a hull',
    note: '200 kg of filler at 2.5 GPa against 400 mm of steel armour, a void, and a 300 mm bulkhead. Slab 2.4 m.',
    setup: { window: [-3, -5.2, 9.5, 5.2], dx: 0.035, thickness: 2.4, parts: 8, vmax: 8000 },
    run: 2.4e-3, wall: 8, view: { x: 1.6, y: 0, span: 13 },
    build(S) {
      S.add(rect(0.4, -3.2, 0.40, 6.4), 'steel', 1);
      S.add(rect(2.3, -3.2, 0.30, 6.4), 'aluminium', 2);
      S.add(rect(2.6, -3.2, 2.0, 6.4), 'air', 5);
      S.add(disc(0.27, 0, 0.1292, 30), 'explosive', 3);
    },
  },
  {
    key: '6', id: 'hull', name: 'pressurised hull holed, the gas pushes the ship',
    note: 'A free 14 x 7 m aluminium hull with 250 mm walls, 101 kPa of air inside and an 0.8 m hole on the right. Momentum stays at zero: the gas goes one way, the hull the other. Stiffness scale 0.01 so the venting is affordable; the gas pressure is never scaled.',
    // Air at one atmosphere leaves into vacuum at up to 770 m/s, so 80 ms of venting needs 60 m of clear window
    // to the right of the hole. Past that the jet would pile up against the wall and push back on the ship.
    setup: { window: [-13, -15, 70, 15], dx: 0.075, thickness: 2.4, stiff: 0.01, parts: 8, vmax: 2000 },
    run: 0.08, wall: 10, view: { x: 6, y: 0, span: 38 },
    build(S) {
      const w = 14, h = 7, t = 0.25;
      S.add(rect(-w / 2, -h / 2, w, t), 'aluminium', 1);
      S.add(rect(-w / 2, h / 2 - t, w, t), 'aluminium', 1);
      S.add(rect(-w / 2, -h / 2, t, h), 'aluminium', 1);
      S.add(rect(w / 2 - t, -h / 2, t, 3.1), 'aluminium', 1);         // right wall, in two pieces
      S.add(rect(w / 2 - t, 0.4, t, 3.1), 'aluminium', 1);             // leaving an 0.8 m hole from y -0.4 to 0.4
      S.add(rect(-w / 2 + t, -h / 2 + t, w - 2 * t, h - 2 * t), 'air', 2);
    },
  },
  {
    key: '7', id: 'beam', name: 'a long beam bending under thrust',
    note: 'A 10 m steel cantilever, 0.3 m deep, 2.4 m thick, under a 2 g burn (20 m/s2). The root sees 157 MPa, well under steel\u0027s 350 MPa yield, so this stays elastic. Euler-Bernoulli says the tip drops 0.120 m; the measured tip is printed beside it.',
    setup: { window: [-1.3, -1.1, 11.3, 0.8], dx: 0.02, thickness: 2.4, parts: 8, gravity: [0, -20], clamp0: true, damp: 22, vmax: 200 },
    run: 0.34, wall: 9, view: { x: 4.8, y: -0.18, span: 12.2 },
    build(S) {
      S.add(rect(-0.8, -0.15, 0.8, 0.3), 'steel', 0);     // part 0 is held still
      S.add(rect(0, -0.15, 10.0, 0.3), 'steel', 1);
    },
    theory: { tip: 0.1198 },
  },
  {
    key: 'a', id: 'beamf', name: 'the same beam on a grid twice as fine',
    note: 'The beam scenario again at dx 0.01 instead of 0.02, so the 0.3 m depth is 30 cells rather than 15. MPM bends soft when a beam is only a few cells deep: this says by how much that improves.',
    setup: { window: [-1.3, -1.1, 11.3, 0.8], dx: 0.01, thickness: 2.4, parts: 8, gravity: [0, -20], clamp0: true, damp: 22, vmax: 200 },
    run: 0.34, wall: 9, view: { x: 4.8, y: -0.18, span: 12.2 },
    build(S) {
      S.add(rect(-0.8, -0.15, 0.8, 0.3), 'steel', 0);     // part 0 is held still
      S.add(rect(0, -0.15, 10.0, 0.3), 'steel', 1);
    },
    theory: { tip: 0.1198 },
  },
  {
    key: '8', id: 'bar', name: 'a stress wave in a bar, against theory',
    note: 'A 4 m steel bar, its left 100 mm started at 5 m/s. The pulse should travel at sqrt(E/rho) = 5048 m/s; plane strain stiffens the bar to sqrt(E/((1-nu^2)rho)) = 5274 m/s. Measured speed is printed.',
    setup: { window: [-0.3, -0.55, 4.5, 0.55], dx: 0.04, thickness: 0.24, parts: 8, vmax: 400 },
    run: 6.4e-4, wall: 9, view: { x: 2, y: 0, span: 4.6 },
    build(S) {
      S.add(rect(0, -0.12, 0.10, 0.24), 'steel', 1, [5, 0]);
      S.add(rect(0.10, -0.12, 3.90, 0.24), 'steel', 2);
    },
    theory: { bar: Math.sqrt(200e9 / 7850), plate: Math.sqrt(200e9 / ((1 - 0.29 * 0.29) * 7850)) },
  },
  {
    key: '9', id: 'rock', name: 'rock break-up',
    note: 'A 7 m basalt rock taking a 0.26 m steel slug at 900 m/s, about 1.2 kJ a kilogram of rock. Basalt pulls apart at 15 MPa, so it cracks rather than dents. Ten times this energy turns the whole rock to dust, which is also right.',
    setup: { window: [-9.5, -7.5, 9.5, 7.5], dx: 0.055, thickness: 2.4, parts: 8, vmax: 4000, coarse: 2 },
    run: 0.018, wall: 9, view: { x: 0, y: 0, span: 16 },
    build(S) {
      S.add(blob(0, 0, 3.5, 26, 'rock'), 'rock', 1);
      S.add(disc(-6.8, 0.4, 0.13, 18), 'steel', 2, [900, 0]);
    },
  },
  {
    key: '0', id: 'tank', name: 'water tank burst',
    note: 'A 5 x 3.5 m steel tank of water on the ground, holed low down by a slug at 500 m/s. Stiffness scale 0.02: water carries sound at 210 m/s here instead of 1483, which is still far above the 8 m/s the jet reaches.',
    // the window has to hold the slug where it starts: material outside the grid is skipped by every pass, so a
    // slug placed beyond the edge simply never moves
    setup: { window: [-5.0, 0.12, 9.5, 5.5], dx: 0.04, thickness: 1.0, stiff: 0.02, parts: 8, gravity: [0, -9.81], floor: true, vmax: 1200 },
    run: 0.30, wall: 10, view: { x: 1.4, y: 1.6, span: 11 },
    build(S) {
      const t = 0.06, w = 5, h = 3.5;
      S.add(rect(-w / 2, 0, w, t), 'steel', 1);
      S.add(rect(-w / 2, 0, t, h), 'steel', 1);
      S.add(rect(w / 2 - t, 0, t, h), 'steel', 1);
      S.add(rect(-w / 2 + t, t, w - 2 * t, h - t), 'water', 2);
      S.add(disc(-4.2, 0.6, 0.14, 16), 'steel', 3, [500, 0]);
    },
  },
  {
    key: 'q', id: 'glass', name: 'glass pane',
    note: 'A 3 m pane, 60 mm thick, taking a 240 mm steel ball at 80 m/s. Glass pulls apart at 50 MPa.',
    setup: { window: [-1.4, -2.3, 2.9, 2.3], dx: 0.015, thickness: 1.0, parts: 8, vmax: 1200, coarse: 2 },
    run: 0.024, wall: 9, view: { x: 0.35, y: 0, span: 4.4 },
    build(S) {
      S.add(rect(-0.03, -1.5, 0.06, 3.0), 'glass', 1);
      S.add(disc(-0.55, 0.15, 0.12, 20), 'steel', 2, [80, 0]);
    },
  },
  {
    key: 'w', id: 'bend', name: 'steel bends, ceramic snaps',
    note: 'The same 6 x 0.4 m bar twice, struck at mid span by a 0.35 m steel ball at 180 m/s. The steel should stay one piece; the ceramic should come apart.',
    setup: { window: [-8.6, -6.2, 8.6, 3.2], dx: 0.05, thickness: 1.0, parts: 8, vmax: 2000, coarse: 2 },
    run: 0.030, wall: 9, view: { x: 0, y: -1.4, span: 18 },
    build(S) {
      S.add(rect(-7.2, 0, 6, 0.4), 'steel', 1);
      S.add(disc(-4.2, 1.1, 0.35, 22), 'steel', 3, [0, -150]);
      S.add(rect(1.2, 0, 6, 0.4), 'ceramic', 2);
      S.add(disc(4.2, 1.1, 0.35, 22), 'steel', 4, [0, -150]);
    },
  },
  {
    key: 'e', id: 'mill', name: 'one million particles: how fast is it really',
    note: 'A Bastion cruiser sampled at whatever spacing puts a million particles on the grid, stepping with nothing else going on. This is the timing scenario, not a physics one.',
    setup: { dx: 0.057, thickness: 2.4, parts: 64, vmax: 2000, max: 1 << 21 },
    run: 0.004, wall: 20, fit: 'cruiser',
    build(S) {
      addShip(S, DESIGNS.cruiser, 1);
      S.add(rect(-34, -0.3, 0.6, 0.6), 'steel', 60, [1500, 0]);
    },
  },
];

// ---- the renderer ----------------------------------------------------------------------------------------------
function makeRenderer(device, canvas, format) {
  const ctx = canvas.getContext('webgpu');
  ctx.configure({ device, format, alphaMode: 'opaque' });
  const HDR = 'rgba16float';

  const uni = new ArrayBuffer(16 * 4 + 16 * 16 + 16 * 16);
  const uf = new Float32Array(uni);
  const ubuf = device.createBuffer({ size: uni.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  for (let i = 0; i < MAT_NAMES.length; i++) {
    const m = MATERIALS[MAT_NAMES[i]], b = 16 + i * 4;
    uf[b] = m.col[0]; uf[b + 1] = m.col[1]; uf[b + 2] = m.col[2]; uf[b + 3] = m.rough;
    // how solid it draws. A gas is mostly empty space, so a hold full of air has to show the hull through it;
    // detonation products sit between the two so the fireball still reads.
    uf[80 + i * 4] = m.kind === 3 ? (m.p0 > 1e7 ? 0.40 : 0.18) : m.kind === 2 ? 0.90 : 1.0;
  }

  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const splatMod = device.createShaderModule({ code: splatWGSL(), label: 'splat' });
  const resMod = device.createShaderModule({ code: resolveWGSL(), label: 'resolve' });
  const postMod = device.createShaderModule({ code: postWGSL(), label: 'post' });

  const add = { srcFactor: 'one', dstFactor: 'one', operation: 'add' };
  const splatBGL = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
    { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
    { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
    { binding: 3, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
  ] });
  const splatPipe = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [splatBGL] }),
    vertex: { module: splatMod, entryPoint: 'vs' },
    fragment: { module: splatMod, entryPoint: 'fs', targets: [{ format: HDR, blend: { color: add, alpha: add } }, { format: HDR, blend: { color: add, alpha: add } }] },
    primitive: { topology: 'triangle-list' },
  });

  const texBGL = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
    { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
    { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
    { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
  ] });
  const texPL = device.createPipelineLayout({ bindGroupLayouts: [texBGL] });
  const full = (mod, entry, fmt) => device.createRenderPipeline({
    layout: texPL, vertex: { module: mod, entryPoint: 'vs' },
    fragment: { module: mod, entryPoint: entry, targets: [{ format: fmt }] }, primitive: { topology: 'triangle-list' },
  });
  const resPipe = full(resMod, 'fs', HDR);
  const brightPipe = full(postMod, 'bright', HDR);
  const blurHPipe = full(postMod, 'blurH', HDR);
  const blurVPipe = full(postMod, 'blurV', HDR);
  const presentPipe = full(postMod, 'present', format);

  let W = 0, H = 0, tex = {}, groups = {};
  function resize(w, h) {
    if (w === W && h === H) return;
    for (const k in tex) tex[k].destroy();
    W = w; H = h;
    const mk = (ww, hh) => device.createTexture({ size: [Math.max(1, ww), Math.max(1, hh)], format: HDR, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    const qw = Math.max(1, w >> 2), qh = Math.max(1, h >> 2);
    tex = { g0: mk(w, h), g1: mk(w, h), hdr: mk(w, h), b0: mk(qw, qh), b1: mk(qw, qh) };
    const tg = (a, b) => device.createBindGroup({ layout: texBGL, entries: [
      { binding: 0, resource: { buffer: ubuf } }, { binding: 1, resource: sampler },
      { binding: 2, resource: a.createView() }, { binding: 3, resource: b.createView() } ] });
    groups = { res: tg(tex.g0, tex.g1), bright: tg(tex.hdr, tex.hdr), blurH: tg(tex.b0, tex.b0), blurV: tg(tex.b1, tex.b1), present: tg(tex.hdr, tex.b0) };
  }

  let splatGroup = null, splatFor = null;
  function draw(S, cam, mode, time) {
    const w = canvas.width, h = canvas.height;
    resize(w, h);
    S.flush();
    const sp = S.opts.dx * 0.5;
    // the blob radius is a little wider than the particle spacing so the field closes up, but never thinner
    // than a couple of pixels, or a zoomed out ship would alias into a dotted line
    const rw = Math.max(sp * 1.4, 1.8 / cam.zoom);
    const k = rw / sp;
    const dRef = Math.PI * k * k / 3;
    uf[0] = cam.x; uf[1] = cam.y; uf[2] = cam.zoom; uf[3] = rw;
    uf[4] = w; uf[5] = h; uf[6] = 1 / w; uf[7] = 1 / h;
    uf[8] = dRef; uf[9] = time; uf[10] = cam.exposure || 0.62; uf[11] = cam.bloom === undefined ? 0.75 : cam.bloom;
    // 12 draw mode, 13 and 14 the two temperatures the glow ramps between, 15 the particle spacing in metres
    uf[12] = mode; uf[13] = 760; uf[14] = 2600; uf[15] = sp;
    device.queue.writeBuffer(ubuf, 0, uni);

    // the bind group holds the solver's buffers, so it has to be rebuilt whenever the solver is
    if (!splatGroup || splatFor !== S) {
      splatGroup = device.createBindGroup({ layout: splatBGL, entries: [
        { binding: 0, resource: { buffer: ubuf } }, { binding: 1, resource: { buffer: S.buf.pv } },
        { binding: 2, resource: { buffer: S.buf.aux } }, { binding: 3, resource: { buffer: S.buf.idx } } ] });
      splatFor = S;
    }

    const enc = device.createCommandEncoder();
    const att = (t, load = 'clear') => ({ view: t.createView(), loadOp: load, storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } });
    let p = enc.beginRenderPass({ colorAttachments: [att(tex.g0), att(tex.g1)] });
    if (S.active > 0) { p.setPipeline(splatPipe); p.setBindGroup(0, splatGroup); p.draw(6, S.active); }
    p.end();
    const pass = (pipe, group, target) => { const q = enc.beginRenderPass({ colorAttachments: [att(target)] }); q.setPipeline(pipe); q.setBindGroup(0, group); q.draw(3); q.end(); };
    pass(resPipe, groups.res, tex.hdr);
    pass(brightPipe, groups.bright, tex.b0);
    pass(blurHPipe, groups.blurH, tex.b1);
    pass(blurVPipe, groups.blurV, tex.b0);
    const q = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0.004, g: 0.006, b: 0.011, a: 1 } }] });
    q.setPipeline(presentPipe); q.setBindGroup(0, groups.present); q.draw(3); q.end();
    device.queue.submit([enc.finish()]);
  }
  return { draw, resize };
}

// ---- the page --------------------------------------------------------------------------------------------------
const MODES = ['lit', 'flat colour', 'damage', 'heat', 'solidity', 'normals'];

export async function start() {
  const canvas = document.getElementById('gl');
  const hud = document.getElementById('hud');
  const err = m => { hud.innerHTML = '<div class="err">' + m + '</div>'; throw new Error(m); };
  if (!navigator.gpu) err('This browser has no WebGPU. Chrome 113 or later, or Safari 18, with hardware acceleration on.');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) err('No WebGPU adapter. The GPU is blocked or there is no driver for it.');
  const want = [];
  if (adapter.features.has('timestamp-query')) want.push('timestamp-query');
  const lim = {};
  for (const k of ['maxStorageBufferBindingSize', 'maxBufferSize', 'maxComputeInvocationsPerWorkgroup', 'maxComputeWorkgroupSizeX', 'maxStorageBuffersPerShaderStage']) {
    if (adapter.limits[k]) lim[k] = adapter.limits[k];
  }
  const device = await adapter.requestDevice({ requiredFeatures: want, requiredLimits: lim });
  const info = adapter.info || {};
  const format = navigator.gpu.getPreferredCanvasFormat();
  const R = makeRenderer(device, canvas, format);

  const state = {
    scen: SCENARIOS[0], S: null, paused: false, mode: 0, slow: 1, time: 0, wallT: 0,
    cam: { x: 0, y: 0, zoom: 100 }, stats: null, built: 0, lastErr: '',
  };
  device.lost.then(i => { state.lastErr = 'device lost: ' + i.message; });

  function fit(view, win) {
    const w = canvas.width / (window.devicePixelRatio || 1), h = canvas.height / (window.devicePixelRatio || 1);
    if (view && view.span) return { x: view.x, y: view.y, zoom: (w * 0.86) / view.span };
    const sx = (win[2] - win[0]), sy = (win[3] - win[1]);
    return { x: (win[0] + win[2]) / 2, y: (win[1] + win[3]) / 2, zoom: Math.min(w * 0.9 / sx, h * 0.86 / sy) };
  }

  function build(sc) {
    if (state.S) state.S.dispose();
    const su = { ...sc.setup };
    // the window: given, or worked out from the ship the scenario uses
    if (!su.window) {
      if (sc.fit === 'cruiser') { const b = shipBounds(DESIGNS.cruiser); su.window = [b.x0 - 38, b.y0 - 8, b.x1 + 16, b.y1 + 8]; }
      else if (sc.fit === 'ram') { const a = shipBounds(DESIGNS.cruiser), f = shipBounds(DESIGNS.frigate); su.window = [f.x0 - 34, Math.min(a.y0, f.y0) - 14, a.x1 + 24, Math.max(a.y1, f.y1) + 14]; }
      else su.window = [-20, -20, 20, 20];
    }
    const S = createSolver(device, { max: su.max || 1 << 20, ...su });
    sc.build(S);
    S.flush();
    state.S = S;
    state.time = 0; state.wallT = 0; state.stats = null; state.built++;
    state.cam = fit(sc.view, su.window);
    state.scen = sc;
    return S;
  }

  // ---- stepping
  async function advance(simSeconds) {
    const S = state.S;
    if (!S) return;
    const chunk = S.dtMax() * 240;
    let left = simSeconds, guard = 0, since = 0;
    while (left > 1e-12 && guard++ < 40000) {
      const dt = Math.min(left, chunk);
      state.lastBatch = S.step(dt, 0).steps;
      left -= dt;
      // wait for the card every few submissions: queueing a hundred thousand substeps in one go trips the
      // driver watchdog and takes the page with it
      if (++since >= 3) { since = 0; await device.queue.onSubmittedWorkDone(); }
    }
    state.time = S.simTime;
  }

  function render() {
    R.draw(state.S, state.cam, state.mode, state.wallT);
  }

  // ---- HUD
  const panel = document.createElement('div');
  panel.id = 'panel';
  hud.appendChild(panel);
  const readout = document.createElement('div');
  readout.id = 'readout';
  hud.appendChild(readout);

  function drawPanel() {
    const sc = state.scen;
    panel.innerHTML =
      '<div class="t">mpm proving ground</div>' +
      SCENARIOS.map(s => `<div class="row${s === sc ? ' on' : ''}" data-id="${s.id}"><b>${s.key}</b> ${s.name}</div>`).join('') +
      '<div class="t2">keys</div>' +
      '<div class="k">space play and pause &middot; . one step &middot; [ ] slower and faster &middot; r reset &middot; m view (' + MODES[state.mode] + ')</div>' +
      '<div class="k">drag to pan &middot; wheel to zoom &middot; f refit</div>' +
      '<div class="note">' + sc.note + '</div>';
    for (const el of panel.querySelectorAll('.row')) el.onclick = () => pick(el.dataset.id);
  }

  function drawReadout() {
    const S = state.S, sc = state.scen;
    if (!S) return;
    const ws = waveSpeeds(S.stiff);
    const st = state.stats;
    const g = (n, d = 2) => (n === undefined || !isFinite(n) ? '-' : n.toFixed(d));
    let extra = '';
    if (sc.id === 'bar' && st && st.wave) extra = `<div class="hi">wave ${g(st.wave, 0)} m/s &middot; theory thin bar ${g(sc.theory.bar, 0)} (${g(100 * (st.wave / sc.theory.bar - 1), 1)} %) &middot; plane strain ${g(sc.theory.plate, 0)} (${g(100 * (st.wave / sc.theory.plate - 1), 1)} %)</div>`;
    if ((sc.id === 'beam' || sc.id === 'beamf') && st && st.tip !== undefined) extra = `<div class="hi">tip drop ${g(st.tip, 3)} m &middot; Euler-Bernoulli ${g(sc.theory.tip, 3)} m (${g(100 * (st.tip / sc.theory.tip - 1), 1)} %)</div>`;
    readout.innerHTML =
      `<div><b>${S.count.toLocaleString()}</b> particles, <b>${S.active.toLocaleString()}</b> awake &middot; grid ${S.gridSize[0]} x ${S.gridSize[1]} at ${S.opts.dx * 100} cm &middot; slab ${S.opts.thickness} m</div>` +
      `<div>sim ${(state.time * 1000).toFixed(3)} ms of ${(sc.run * 1000).toFixed(2)} ms &middot; ${state.paused ? 'paused' : 'running'} &middot; slow motion 1/${state.slow}</div>` +
      `<div>dt ${(S.dtMax() * 1e9).toFixed(0)} ns from CFL &middot; stiffness scale ${S.stiff} &middot; steel wave ${ws.steel.bar.toFixed(0)} m/s (real ${waveSpeeds(1).steel.bar.toFixed(0)})</div>` +
      `<div>GPU ${S.gpuMs.toFixed(2)} ms for the last batch of substeps &middot; ${state.lastBatch || 0} substeps in it &middot; ${state.lastBatch ? (S.gpuMs / state.lastBatch * 1000).toFixed(1) : '-'} us a substep</div>` +
      (st ? `<div>mass ${(st.mass / 1000).toFixed(1)} t &middot; momentum ${g(Math.hypot(st.momentum[0], st.momentum[1]) / 1000, 1)} kN s &middot; kinetic ${(st.ke / 1e6).toFixed(2)} MJ &middot; mean ${g(st.heat, 0)} K &middot; broken ${(100 * st.damagedMass / Math.max(1, st.mass)).toFixed(1)} %</div>` : '<div>&nbsp;</div>') +
      extra +
      `<div class="dim">${info.vendor || '?'} ${info.architecture || ''} ${info.device || ''} ${info.description || ''}</div>` +
      (state.lastErr ? `<div class="err">${state.lastErr}</div>` : '');
  }

  // ---- measurements that only some scenarios want
  async function measure() {
    const S = state.S, sc = state.scen;
    const st = await S.readback();
    if (!st) return;
    if (sc.id === 'beam' || sc.id === 'beamf') {
      const p = await S.readParticles();
      let tip = 0, n = 0;
      for (let i = 0; i < p.count; i++) { const x = p.pv[i * 4], y = p.pv[i * 4 + 1]; if (x > 9.6) { tip += y; n++; } }
      st.tip = n ? -(tip / n) : 0;
    }
    if (sc.id === 'bar') {
      const p = await S.readParticles();
      let front = 0;
      for (let i = 0; i < p.count; i++) { const x = p.pv[i * 4], vx = p.pv[i * 4 + 2]; if (vx > 0.5 && x > front) front = x; }
      if (!state.barF0 && front > 0.6) state.barF0 = [front, S.simTime];
      if (state.barF0 && front > state.barF0[0] + 0.5) st.wave = (front - state.barF0[0]) / (S.simTime - state.barF0[1]);
      state.barLast = st.wave || state.barLast;
      if (!st.wave && state.barLast) st.wave = state.barLast;
    }
    state.stats = st;
  }

  function pick(id) {
    const sc = SCENARIOS.find(s => s.id === id || s.key === id);
    if (!sc) return;
    state.barF0 = null; state.barLast = 0;
    build(sc);
    drawPanel();
    render();
    drawReadout();
  }

  // ---- input
  let drag = null;
  canvas.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    state.cam.x -= (e.clientX - drag[0]) / state.cam.zoom;
    state.cam.y += (e.clientY - drag[1]) / state.cam.zoom;
    drag = [e.clientX, e.clientY];
  });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('wheel', e => { e.preventDefault(); state.cam.zoom *= Math.exp(-e.deltaY * 0.0014); }, { passive: false });
  addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    const sc = SCENARIOS.find(s => s.key === k);
    if (sc) { pick(sc.id); return; }
    if (k === ' ') { state.paused = !state.paused; e.preventDefault(); }
    else if (k === '.') { state.paused = true; advance(state.S.dtMax() * 40).then(measure); }
    else if (k === '[') state.slow = Math.min(4096, state.slow * 2);
    else if (k === ']') state.slow = Math.max(1, state.slow / 2);
    else if (k === 'r') pick(state.scen.id);
    else if (k === 'm') { state.mode = (state.mode + 1) % MODES.length; drawPanel(); }
    else if (k === 'f') state.cam = fit(state.scen.view, state.S.window);
    drawReadout();
  });

  function sizeCanvas() {
    const d = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(innerWidth * d);
    canvas.height = Math.round(innerHeight * d);
    canvas.style.width = innerWidth + 'px';
    canvas.style.height = innerHeight + 'px';
    state.cam.zoom = state.cam.zoom * 1;
  }
  addEventListener('resize', () => { sizeCanvas(); render(); });
  sizeCanvas();

  pick(SCENARIOS[0].id);

  // ---- the loop
  let last = performance.now(), acc = 0, measTimer = 0;
  function frame(t) {
    const dtw = Math.min(0.05, (t - last) / 1000);
    last = t;
    state.wallT += dtw;
    if (!state.paused && state.S) {
      const sc = state.scen;
      const want = sc.run / sc.wall * dtw / state.slow;
      const cap = state.S.dtMax() * 320;
      const dt = Math.min(want, cap);
      if (state.time < sc.run) {
        state.S.step(dt, 0);
        state.lastBatch = Math.max(1, Math.ceil(dt / state.S.dtMax()));
        state.time = state.S.simTime;
      }
      measTimer += dtw;
      if (measTimer > 0.25) { measTimer = 0; measure(); }
    }
    render();
    drawReadout();
    acc += dtw;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---- the hook the headless checks drive
  window.LAB = {
    info: { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description, timestamps: adapter.features.has('timestamp-query') },
    list: SCENARIOS.map(s => ({ id: s.id, name: s.name, run: s.run, note: s.note })),
    pick(id) { state.paused = true; pick(id); return { n: state.S.count, grid: state.S.gridSize, dx: state.S.opts.dx, dtMax: state.S.dtMax(), stiff: state.S.stiff, thickness: state.S.opts.thickness, mass: state.S.totalMass }; },
    pause() { state.paused = true; },
    // level of detail: wake only the material in a box, leave the rest out of every pass
    wake(region) { const k = state.S.wake(region); render(); return k; },
    wakeAll() { state.S.wakeAll(); render(); },
    async sleep() { const r = await state.S.sleep(); render(); return r ? JSON.parse(JSON.stringify(r)) : null; },
    play() { state.paused = false; },
    setMode(m) { state.mode = m; drawPanel(); },
    setCam(c) { Object.assign(state.cam, c); },
    fit() { state.cam = fit(state.scen.view, state.S.window); },
    async advance(sec) { await advance(sec); await device.queue.onSubmittedWorkDone(); return state.S.simTime; },
    async stats() { await measure(); const s = state.stats; return s ? JSON.parse(JSON.stringify(s)) : null; },
    async particles(from, count) { const p = await state.S.readParticles(from, count); return { pv: Array.from(p.pv), aux: Array.from(p.aux), count: p.count }; },
    // a thin horizontal strip of the material, for asking whether a hole really goes through
    async profile(y0, y1, x0, x1, bins) {
      const p = await state.S.readParticles();
      const out = new Array(bins).fill(0);
      for (let i = 0; i < p.count; i++) {
        const x = p.pv[i * 4], y = p.pv[i * 4 + 1];
        if (y < y0 || y > y1 || x < x0 || x > x1) continue;
        const b = Math.min(bins - 1, Math.floor((x - x0) / (x1 - x0) * bins));
        out[b]++;
      }
      return out;
    },
    async time(substeps, repeats) {
      const S = state.S;
      const dt = S.dtMax() * substeps;
      const o = [];
      for (let r = 0; r < repeats; r++) {
        const t0 = performance.now();
        S.step(dt, substeps);
        await device.queue.onSubmittedWorkDone();
        o.push(performance.now() - t0);
      }
      await new Promise(r => setTimeout(r, 60));
      return { wall: o, gpuMs: S.gpuMs, substeps, particles: S.active };
    },
    render() { render(); drawReadout(); },
    get state() { return { time: state.time, n: state.S ? state.S.count : 0, active: state.S ? state.S.active : 0, err: state.lastErr }; },
  };
  window.LAB_READY = true;
  void acc;
}

start().catch(e => {
  const hud = document.getElementById('hud');
  if (hud) hud.innerHTML = '<div class="err">' + (e && e.stack ? e.stack : e) + '</div>';
  window.LAB_ERROR = String(e && e.stack ? e.stack : e);
});
