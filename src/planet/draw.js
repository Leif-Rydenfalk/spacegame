// planet/draw: the pipelines behind src/planet/draw.wgsl.js. It reads the solver's own particle buffers
// (api.buf.pv and api.buf.aux) straight out of the solver and never copies them to the host.

import { MATERIALS, MAT_NAMES } from '../gpu/mpm.js';
import { LAW } from '../matter/law.js';
import { splatWGSL, down0WGSL, downWGSL, heightWGSL, shadeWGSL, brightWGSL, blurWGSL, toneWGSL } from './draw.wgsl.js';

const SLOTS = 32;                      // the solver's own material table is 32 long
const LEVELS = 8;                      // mip levels of coverage that build the dome
const HDR = 'rgba16float', R16 = 'r16float', RG16 = 'rg16float';

export function createDraw(device, canvas, opts = {}) {
  const ctx = canvas.getContext('webgpu');
  const fmt = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format: fmt, alphaMode: 'opaque' });

  // ---- the uniform block ---------------------------------------------------------------------------------------
  const UBYTES = 16 * 6 + SLOTS * 16 * 2;
  const ub = device.createBuffer({ size: UBYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const u = new Float32Array(UBYTES / 4);
  // the material table: albedo and the two temperatures that decide whether it is solid, molten or vapour
  for (let i = 0; i < Math.min(SLOTS, MAT_NAMES.length); i++) {
    const n = MAT_NAMES[i], m = MATERIALS[n], l = LAW[n] || m;
    const b = 24 + i * 4, b2 = 24 + SLOTS * 4 + i * 4;
    u[b + 0] = m.col[0]; u[b + 1] = m.col[1]; u[b + 2] = m.col[2];
    u[b + 3] = l && l.Tm ? l.Tm : 1500;
    u[b2 + 0] = m.kind; u[b2 + 1] = m.rough === undefined ? 0.6 : m.rough;
    u[b2 + 2] = m.kind === 3 ? 0.10 : 1.0;          // a gas draws as a wisp, not as a skin
    u[b2 + 3] = l && l.Tb ? l.Tb : 3000;
  }

  const blurDir = [0, 1].map(i => {
    const b = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, new Float32Array(i === 0 ? [2, 0, 0, 0] : [0, 2, 0, 0]));
    return b;
  });
  const samp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

  // ---- layouts and pipelines ----------------------------------------------------------------------------------
  const V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT;
  const uniEntry = v => ({ binding: 0, visibility: v, buffer: { type: 'uniform' } });
  // rgba16float is a filterable float format and r16/rg16float are not, so the two cannot share a layout entry:
  // WebGPU checks the view's format against the sampleType written here.
  const fTex = i => ({ binding: i, visibility: F, texture: { sampleType: 'float' } });
  const uTex = i => ({ binding: i, visibility: F, texture: { sampleType: 'unfilterable-float' } });

  const splatL = device.createBindGroupLayout({ entries: [
    uniEntry(V | F),
    { binding: 1, visibility: V, buffer: { type: 'read-only-storage' } },
    { binding: 2, visibility: V, buffer: { type: 'read-only-storage' } },
  ] });
  const down0L = device.createBindGroupLayout({ entries: [fTex(0)] });
  const downL = device.createBindGroupLayout({ entries: [uTex(0)] });
  const heightL = device.createBindGroupLayout({ entries: [
    uniEntry(F), fTex(1), ...Array.from({ length: LEVELS }, (_, i) => uTex(2 + i)),
  ] });
  const shadeL = device.createBindGroupLayout({ entries: [uniEntry(F), fTex(1), fTex(2), uTex(3)] });
  const brightL = device.createBindGroupLayout({ entries: [uniEntry(F), fTex(1)] });
  const blurL = device.createBindGroupLayout({ entries: [
    uniEntry(F), fTex(1), { binding: 2, visibility: F, buffer: { type: 'uniform' } } ] });
  const toneL = device.createBindGroupLayout({ entries: [
    uniEntry(F), fTex(1), fTex(2),
    { binding: 3, visibility: F, sampler: { type: 'filtering' } } ] });

  const mk = (layout, code, targets, label) => device.createRenderPipeline({
    label, layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
    vertex: { module: device.createShaderModule({ code }), entryPoint: 'vs' },
    fragment: { module: device.createShaderModule({ code }), entryPoint: 'fs', targets },
    primitive: { topology: 'triangle-list' },
  });
  const add = { color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
                alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' } };
  const P = {
    splat: mk(splatL, splatWGSL(), [{ format: HDR, blend: add }, { format: HDR, blend: add }], 'splat'),
    down0: mk(down0L, down0WGSL(), [{ format: R16 }], 'down0'),
    down: mk(downL, downWGSL(), [{ format: R16 }], 'down'),
    height: mk(heightL, heightWGSL(LEVELS), [{ format: RG16 }], 'height'),
    shade: mk(shadeL, shadeWGSL(), [{ format: HDR }], 'shade'),
    bright: mk(brightL, brightWGSL(), [{ format: HDR }], 'bright'),
    blur: mk(blurL, blurWGSL(), [{ format: HDR }], 'blur'),
    tone: mk(toneL, toneWGSL(), [{ format: fmt }], 'tone'),
  };

  // ---- the targets --------------------------------------------------------------------------------------------
  let W = 0, H = 0, T = null, BG = null;
  const T2D = (w, h, format) => device.createTexture({
    size: [Math.max(1, w), Math.max(1, h)], format,
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });

  function resize(w, h) {
    if (w === W && h === H) return;
    if (T) for (const k in T) { const v = T[k]; if (Array.isArray(v)) v.forEach(x => x.destroy()); else v.destroy(); }
    W = w; H = h;
    T = {
      acc0: T2D(w, h, HDR), acc1: T2D(w, h, HDR),
      mip: Array.from({ length: LEVELS }, (_, i) => T2D(w >> (i + 1), h >> (i + 1), R16)),
      hgt: T2D(w, h, RG16), hdr: T2D(w, h, HDR),
      b0: T2D(w >> 1, h >> 1, HDR), b1: T2D(w >> 1, h >> 1, HDR),
    };
    BG = null;
  }

  let pvBuf = null, auxBuf = null;
  function bindAll() {
    if (BG) return BG;
    const v = t => t.createView();
    BG = {
      splat: device.createBindGroup({ layout: splatL, entries: [
        { binding: 0, resource: { buffer: ub } },
        { binding: 1, resource: { buffer: pvBuf } },
        { binding: 2, resource: { buffer: auxBuf } } ] }),
      down0: device.createBindGroup({ layout: down0L, entries: [{ binding: 0, resource: v(T.acc0) }] }),
      down: T.mip.slice(1).map((_, i) => device.createBindGroup({ layout: downL, entries: [{ binding: 0, resource: v(T.mip[i]) }] })),
      height: device.createBindGroup({ layout: heightL, entries: [
        { binding: 0, resource: { buffer: ub } }, { binding: 1, resource: v(T.acc0) },
        ...T.mip.map((t, i) => ({ binding: 2 + i, resource: v(t) })) ] }),
      shade: device.createBindGroup({ layout: shadeL, entries: [
        { binding: 0, resource: { buffer: ub } }, { binding: 1, resource: v(T.acc0) },
        { binding: 2, resource: v(T.acc1) }, { binding: 3, resource: v(T.hgt) } ] }),
      bright: device.createBindGroup({ layout: brightL, entries: [
        { binding: 0, resource: { buffer: ub } }, { binding: 1, resource: v(T.hdr) } ] }),
      blurH: device.createBindGroup({ layout: blurL, entries: [
        { binding: 0, resource: { buffer: ub } }, { binding: 1, resource: v(T.b0) }, { binding: 2, resource: { buffer: blurDir[0] } } ] }),
      blurV: device.createBindGroup({ layout: blurL, entries: [
        { binding: 0, resource: { buffer: ub } }, { binding: 1, resource: v(T.b1) }, { binding: 2, resource: { buffer: blurDir[1] } } ] }),
      tone: device.createBindGroup({ layout: toneL, entries: [
        { binding: 0, resource: { buffer: ub } }, { binding: 1, resource: v(T.hdr) },
        { binding: 2, resource: v(T.b0) }, { binding: 3, resource: samp } ] }),
    };
    return BG;
  }

  const pass = (enc, view, load = 'clear') => enc.beginRenderPass({ colorAttachments: [
    { view, loadOp: load, storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } } ] });

  // ---- one frame ----------------------------------------------------------------------------------------------
  // view: { cx, cy, mPerPx }  sun: [x,y,z]  what: { count, pv, aux }
  function frame(what, view, look = {}) {
    const w = canvas.width, h = canvas.height;
    resize(w, h);
    if (pvBuf !== what.pv || auxBuf !== what.aux) { pvBuf = what.pv; auxBuf = what.aux; BG = null; }
    const B = bindAll();

    const ppm = 1 / view.mPerPx;
    // A blob must never be smaller than a couple of pixels or the field breaks up into grains, and never much
    // bigger than the real particle spacing or the world goes soft. Both limits are the honest ones.
    const rPx = Math.max(opts.minBlobPx || 2.0, view.spacing * ppm * (opts.blob || 0.95));
    u[0] = view.cx; u[1] = view.cy; u[2] = ppm; u[3] = rPx;
    u[4] = w; u[5] = h; u[6] = 1 / w; u[7] = 1 / h;
    const s = look.sun || [-0.72, 0.28, 0.62];
    const sl = Math.hypot(s[0], s[1], s[2]) || 1;
    u[8] = s[0] / sl; u[9] = s[1] / sl; u[10] = s[2] / sl; u[11] = look.sunPower === undefined ? 2.6 : look.sunPower;
    u[12] = look.exposure === undefined ? 1.0 : look.exposure;
    u[13] = look.bloom === undefined ? 0.35 : look.bloom;
    // the apparent radius of the biggest body, in pixels: that is the sphere the dome is a cap of
    u[14] = (look.bodyM === undefined ? 6.371e6 : look.bodyM) * ppm;
    u[15] = look.mode || 0;
    u[16] = look.cut ? 1 : 0; u[17] = look.cutY === undefined ? view.cy : look.cutY;
    u[18] = look.time || 0; u[19] = what.count;
    u[20] = LEVELS;
    u[21] = look.dScale === undefined ? 1.0 : look.dScale;      // calibration of the distance-to-edge field
    u[22] = look.rim === undefined ? 0 : look.rim;   // 0 read the matter where it is, 1 step out to the rim
    // the temperature the exposure is set for: below it matter is dim, far above it everything burns out.
    // Rock melts near 1700 K and a magma ocean runs 2000 to 3000 K, so 3400 K keeps a molten world readable.
    u[23] = look.emitK === undefined ? 3400 : look.emitK;
    device.queue.writeBuffer(ub, 0, u);

    const enc = device.createCommandEncoder();
    // splat into both accumulation targets in one pass
    {
      const p = enc.beginRenderPass({ colorAttachments: [
        { view: T.acc0.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } },
        { view: T.acc1.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } } ] });
      p.setPipeline(P.splat); p.setBindGroup(0, B.splat);
      if (what.count > 0) p.draw(6, what.count);
      p.end();
    }
    { const p = pass(enc, T.mip[0].createView()); p.setPipeline(P.down0); p.setBindGroup(0, B.down0); p.draw(3); p.end(); }
    for (let i = 1; i < LEVELS; i++) {
      const p = pass(enc, T.mip[i].createView()); p.setPipeline(P.down); p.setBindGroup(0, B.down[i - 1]); p.draw(3); p.end();
    }
    { const p = pass(enc, T.hgt.createView()); p.setPipeline(P.height); p.setBindGroup(0, B.height); p.draw(3); p.end(); }
    { const p = pass(enc, T.hdr.createView()); p.setPipeline(P.shade); p.setBindGroup(0, B.shade); p.draw(3); p.end(); }
    { const p = pass(enc, T.b0.createView()); p.setPipeline(P.bright); p.setBindGroup(0, B.bright); p.draw(3); p.end(); }
    { const p = pass(enc, T.b1.createView()); p.setPipeline(P.blur); p.setBindGroup(0, B.blurH); p.draw(3); p.end(); }
    { const p = pass(enc, T.b0.createView()); p.setPipeline(P.blur); p.setBindGroup(0, B.blurV); p.draw(3); p.end(); }
    { const p = pass(enc, ctx.getCurrentTexture().createView()); p.setPipeline(P.tone); p.setBindGroup(0, B.tone); p.draw(3); p.end(); }
    device.queue.submit([enc.finish()]);
  }

  return { frame, get size() { return [W, H]; } };
}
