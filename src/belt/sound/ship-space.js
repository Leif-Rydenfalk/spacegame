// The acoustic space inside a ship. Copied from emberwild-soundlab/ship-engine.js
// ("Emberwild Walkable Multi-Room Spaceship & Live Symphony Acoustic Engine v2"), MIT License,
// Copyright (c) 2026 Leif Rydenfalk & Aetherplant Contributors (ce-net). The MIT text is in
// emberwild-soundlab/LICENSE-MIT.txt and in NOTICE.md next to this file.
//
// Kept word for word: the four tiers that make a pressurised metal room sound like one.
//   1  a short cavity for each object (console, duct, pipe, hull, turret), 22 to 240 ms
//   2a a dead vocal-booth stereo reverb, 0.27 s, under every room, which is what makes a hit sound physical
//   2b four convolvers that cross the ears, a tight 0.32 to 2.4 s room, damped by soft things in the room
//   2c the solid metal hull: everything under 240 Hz goes through a loudness threshold into a 1 to 3 s
//      ribbed-isogrid ring, so quiet sounds stay crisp and loud hits and heavy bass ring through the ship
// Changed for the game: the rooms are not a fixed list of five any more. setRoom() takes the numbers of
// whatever room the player stands in, worked out from the real parts, and the per-object strip is placed by
// the path the sound really took through the ship (belt/aboard-sound.js), not by a table of hop counts.

const TAU = Math.PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

function makeRng(seed) {
  let s = seed >>> 0 || 0x71e3a92b;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967295; };
}

function normalizeIR(buf, targetRms) {
  let sum = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < d.length; i++) sum += d[i] * d[i]; }
  const rms = Math.sqrt(sum / Math.max(1, buf.length * buf.numberOfChannels));
  if (rms < 1e-6) return;
  const g = targetRms / rms;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = clamp(d[i] * g, -1, 1); }
}

// ---- tier 1: the short cavity of one object ------------------------------------------------------------
export function buildObjectIR(ctx, kind) {
  const sr = ctx.sampleRate, rand = makeRng(kind.length * 1337 + kind.charCodeAt(0) * 97);
  const make = (secs, modes, decay0, decayStep, noiseDecay, lpA, mix, spike) => {
    const len = Math.floor(secs * sr), buf = ctx.createBuffer(1, len, sr), d = buf.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr; let m = 0;
      for (let k = 0; k < modes.length; k++) m += Math.sin(TAU * modes[k] * t) * Math.exp(-t * (decay0 + k * decayStep)) / (1 + k * 0.5);
      const n = (rand() * 2 - 1) * Math.exp(-t * noiseDecay);
      lp += lpA * (n - lp);
      d[i] = (i === 0 ? spike : 0) + lp * mix[0] + m * mix[1];
    }
    normalizeIR(buf, 0.47);
    return buf;
  };
  if (kind === 'console') return make(0.022, [680, 1420, 2890], 120, 75, 200, 0.5, [0.32, 0.40], 0.85);
  if (kind === 'duct') return make(0.052, [165, 332, 498, 745], 52, 26, 75, 0.28, [0.68, 0.32], 0);
  if (kind === 'pipe') return make(0.072, [92, 188, 345], 38, 20, 54, 0.16, [0.78, 0.40], 0);
  if (kind === 'speaker') return make(0.030, [135, 310, 680, 1450], 95, 60, 140, 0.34, [0.45, 0.28], 0.78);
  if (kind === 'wood') return make(0.048, [98, 212, 420, 860], 55, 35, 85, 0.22, [0.55, 0.38], 0.72);
  if (kind === 'hull') {
    // the long one: a plate that wobbles. Its own loop, because of the falling dispersion chirp
    const len = Math.floor(0.24 * sr), buf = ctx.createBuffer(1, len, sr), d = buf.getChannelData(0), modes = [44, 72, 116, 184];
    let lp1 = 0, lp2 = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr, disp = Math.sin(TAU * (60 + 900 * Math.exp(-t * 34)) * t * 0.5) * Math.exp(-t * 18) * 0.45;
      let m = 0;
      for (let k = 0; k < modes.length; k++) m += Math.sin(TAU * modes[k] * t) * Math.exp(-t * (10 + k * 6)) / (1 + k * 0.45);
      const n = (rand() * 2 - 1) * Math.exp(-t * 18);
      lp1 += 0.12 * (n - lp1); lp2 += 0.12 * (lp1 - lp2);
      d[i] = lp2 * 1.35 + m * 0.36 + disp;
    }
    normalizeIR(buf, 0.52);
    return buf;
  }
  return make(0.088, [210, 495, 980], 32, 24, 42, 0.24, [0.68, 0.42], 0);   // turret
}

// ---- tier 2a: the dead booth that is always there -------------------------------------------------------
export function buildVocalBoothStereoIR(ctx, stowageDamp = 0.65) {
  const sr = ctx.sampleRate, len = Math.floor(0.27 * sr), buf = ctx.createBuffer(2, len, sr);
  const L = buf.getChannelData(0), R = buf.getChannelData(1), rand = makeRng(777);
  // a close 3.2 x 2.5 x 3.8 m booth: its first reflections, each with the delay between the two ears
  const taps = [[0.0042, 0.85, -0.55], [0.0068, 0.72, 0.62], [0.0095, 0.64, -0.35], [0.0131, 0.55, 0.48],
    [0.0174, 0.46, -0.72], [0.0221, 0.38, 0.70], [0.0278, 0.30, -0.25], [0.0345, 0.24, 0.35]];
  for (const [t, g, pan] of taps) {
    const itd = pan * 0.00038, iL = Math.floor((t - itd * 0.5) * sr), iR = Math.floor((t + itd * 0.5) * sr), sgn = rand() < 0.5 ? 1 : -1;
    const gL = g * (0.7 - 0.3 * pan) * sgn, gR = g * (0.7 + 0.3 * pan) * sgn;
    for (let k = 0; k < 24 && iL + k < len && iR + k < len; k++) { const e = Math.exp(-k / 6); L[iL + k] += gL * e; R[iR + k] += gR * e; }
  }
  const aHi = clamp(0.45 - stowageDamp * 0.30, 0.10, 0.45);
  let lpL = 0, lpR = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr, env = (t < 0.006 ? t / 0.006 : 1) * Math.exp(-t * 26.5);
    lpL += aHi * ((rand() * 2 - 1) * env * 0.55 - lpL); lpR += aHi * ((rand() * 2 - 1) * env * 0.55 - lpR);
    L[i] += lpL; R[i] += lpR;
  }
  normalizeIR(buf, 0.50);
  return buf;
}

// ---- tier 2b: the room itself, four ways across the ears ------------------------------------------------
export function buildTrueStereoRoomIRs(ctx, { rt60 = 1.0, steel = 0.5, stowageDamp = 0.60 } = {}) {
  const sr = ctx.sampleRate, dur = clamp(rt60, 0.32, 2.4);   // a ship room, never a six second wash
  const makeDiffuse = (seed, preS) => {
    const len = Math.floor(dur * sr), buf = ctx.createBuffer(1, len, sr), d = buf.getChannelData(0);
    const rand = makeRng(seed), pre = Math.floor(preS * sr);
    const dLo = 6.9 / dur, dHi = 6.9 / Math.max(0.18, dur * (1 - stowageDamp * 0.72));   // soft things eat the highs first
    let lo = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / sr, bloom = t < 0.018 ? t / 0.018 : 1, w = rand() * 2 - 1;
      lo += 0.065 * (w - lo);
      const hi = w - lo, breath = 1 + 0.09 * Math.sin(TAU * 0.41 * t + seed) + steel * 0.08 * Math.sin(TAU * 6.1 * t);
      d[i] = bloom * (lo * Math.exp(-dLo * t) * 1.15 + hi * Math.exp(-dHi * t) * 0.48) * breath;
    }
    normalizeIR(buf, 0.48);
    return buf;
  };
  return { LL: makeDiffuse(5005, 0.012), LR: makeDiffuse(6006, 0.022), RL: makeDiffuse(7007, 0.024), RR: makeDiffuse(8008, 0.014) };
}

// ---- tier 2c: the solid metal hull ----------------------------------------------------------------------
export function buildMetalHullResonanceIR(ctx, { isogridDamp = 0.55, steel = 0.75 } = {}) {
  // the engine let this run to 3 s. A ship's hull keeps its throb at 1.6, and the tail is paid for every sample.
  const sr = ctx.sampleRate, dur = clamp(2.4 - isogridDamp * 1.4, 0.9, 1.6);
  const len = Math.floor(dur * sr), buf = ctx.createBuffer(2, len, sr);
  const L = buf.getChannelData(0), R = buf.getChannelData(1), rand = makeRng(909);
  // the shapes a ribbed hull rings in: deep bass and low mid
  const modes = [[42.5, 0.42], [67.8, 0.62], [104.2, 0.70], [156.5, 0.52], [228.0, 0.34], [342.0, 0.20 * (1 - isogridDamp * 0.65)]];
  let lpL1 = 0, lpL2 = 0, lpR1 = 0, lpR2 = 0; const cutA = 0.042;   // only what goes through solid metal, under about 320 Hz
  for (let i = 0; i < len; i++) {
    const t = i / sr, bloom = t < 0.015 ? t / 0.015 : 1;
    let mL = 0, mR = 0;
    for (let k = 0; k < modes.length; k++) {
      const [f, w] = modes[k], dec = Math.exp(-t * (1.6 + k * 1.45) * (0.65 + isogridDamp * 1.15));   // low modes ring far longer
      mL += Math.sin(TAU * f * t + k * 0.9) * w * dec;
      mR += Math.sin(TAU * f * 1.009 * t + k * 1.8) * w * dec;
    }
    const env = Math.exp((-6.2 * t) / dur), nL = (rand() * 2 - 1) * env, nR = (rand() * 2 - 1) * env;
    lpL1 += cutA * (nL - lpL1); lpL2 += cutA * (lpL1 - lpL2);
    lpR1 += cutA * (nR - lpR1); lpR2 += cutA * (lpR1 - lpR2);
    L[i] = bloom * (lpL2 * 1.9 + mL * (0.28 + steel * 0.35));
    R[i] = bloom * (lpR2 * 1.9 + mR * (0.28 + steel * 0.35));
  }
  normalizeIR(buf, 0.56);
  return buf;
}

// quiet sounds hardly shake the hull; loud hits and heavy bass drive it
export function makeLoudnessThresholdCurve(threshold = 0.16) {
  const n = 2048, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1, ax = Math.abs(x);
    curve[i] = clamp(ax < threshold ? x * 0.20 : Math.sign(x) * (threshold * 0.20 + Math.pow((ax - threshold) / (1 - threshold), 1.35) * 1.15), -1, 1);
  }
  return curve;
}

// ---- one source in the space ----------------------------------------------------------------------------
// Put sound in at `in`. place() says where it came out: how loud, which side, how dark the way was, and how
// much of it went into the metal instead of the air.
export class Voice {
  constructor(ctx, space, irKind = 'console') {
    this.ctx = ctx; this.space = space; this.irKind = irKind;
    const G = v => { const g = ctx.createGain(); g.gain.value = v; return g; };
    this.in = G(1); this.objDry = G(0.5); this.objWet = G(0.8); this.objSum = G(1);
    this.objConv = ctx.createConvolver(); this.objConv.normalize = true; this.objConv.buffer = space.objectIR(irKind);
    // where the engine had a compressor on every object, this is a plain gain: sixteen compressors cost more
    // than they are worth, and the glue and the game's own limiter at the end do the same job once
    this.limiter = G(1);
    this.occ1 = ctx.createBiquadFilter(); this.occ1.type = 'lowpass'; this.occ1.frequency.value = 12000;
    this.occ2 = ctx.createBiquadFilter(); this.occ2.type = 'lowpass'; this.occ2.frequency.value = 14000;
    this.direct = G(0); this.pan = ctx.createStereoPanner();
    this.booth = G(0); this.boothPan = ctx.createStereoPanner();
    this.room = G(0); this.roomPan = ctx.createStereoPanner();
    this.metal = G(0);
    this.in.connect(this.objDry).connect(this.objSum);
    this.in.connect(this.objConv).connect(this.objWet).connect(this.objSum);
    this.objSum.connect(this.limiter).connect(this.occ1).connect(this.occ2);
    this.occ2.connect(this.direct).connect(this.pan).connect(space.directBus);
    this.occ2.connect(this.booth).connect(this.boothPan).connect(space.boothBus);
    this.occ2.connect(this.room).connect(this.roomPan).connect(space.roomBus);
    this.limiter.connect(this.metal).connect(space.metalBus);   // metal conducts past the air, so it taps before the muffling
  }
  // pan -1 left .. 1 right, level 0..1, lp Hz of the way the sound took, couple 0..1.4 into the hull,
  // spread 0..1 how much the room washes it round the head instead of placing it
  // The demo this came from spread everything round the head on purpose, which is lovely to walk through and
  // useless in a fight: a hit on the port side has to arrive on the port side. So the direct sound keeps more
  // of its weight, and the booth and the room keep more of their side, than in the original.
  place({ pan = 0, level = 1, lp = 12000, couple = 0.35, spread = 0.7, wet = 0.8 }, k = 0.06) {
    const t = this.ctx.currentTime, s = (p, v) => p.setTargetAtTime(v, t, k);
    s(this.occ1.frequency, clamp(lp, 180, 16000)); s(this.occ2.frequency, clamp(lp * 1.18, 200, 18000));
    s(this.objWet.gain, wet); s(this.objDry.gain, Math.max(0.22, 0.62 - wet * 0.22));
    s(this.direct.gain, level * (1 - spread * 0.25)); s(this.pan.pan, clamp(pan, -0.95, 0.95));
    s(this.booth.gain, level * 0.7); s(this.boothPan.pan, clamp(pan * 0.8, -0.92, 0.92));
    s(this.room.gain, clamp(level * (0.26 + spread * 0.45), 0.02, 1.05)); s(this.roomPan.pan, clamp(pan * (1 - spread * 0.4), -0.9, 0.9));
    s(this.metal.gain, level * couple);
  }
  silence(k = 0.08) { const t = this.ctx.currentTime; for (const g of [this.direct, this.booth, this.room, this.metal]) g.gain.setTargetAtTime(0, t, k); }
  stop() { try { this.in.disconnect(); this.objSum.disconnect(); this.limiter.disconnect(); this.occ2.disconnect(); this.pan.disconnect(); this.boothPan.disconnect(); this.roomPan.disconnect(); this.metal.disconnect(); } catch { /* already gone */ } }
}

// ---- the space -------------------------------------------------------------------------------------------
export class ShipSpace {
  constructor(ctx, out) {
    this.ctx = ctx; this.irs = new Map(); this.key = ''; this.at = -9;
    const G = v => { const g = ctx.createGain(); g.gain.value = v; return g; };
    this.directBus = G(1); this.boothBus = G(1); this.roomBus = G(1); this.metalBus = G(1);
    this.sum = G(1);
    // 2a
    this.convBooth = ctx.createConvolver(); this.convBooth.normalize = true; this.boothOut = G(0.88);
    this.convBooth.buffer = buildVocalBoothStereoIR(ctx, 0.65);
    this.boothBus.connect(this.convBooth).connect(this.boothOut).connect(this.sum);
    // 2b, the room round the head. The engine ran four convolvers, one for each way between the two ears.
    // Two do the same work here: each ear's room is its own tail, and some of it crosses to the other ear.
    // Two tails is half the cost of four, and the room is the whole cost of this file.
    const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
    this.roomBus.connect(split);
    this.LL = ctx.createConvolver(); this.RR = ctx.createConvolver();
    for (const c of [this.LL, this.RR]) c.normalize = true;
    // how much of each ear's room sound crosses to the other. The engine used 0.85, which all but joins the
    // two ears together: at 0.42 the room still wraps round you but a side is still a side.
    this.crossLR = G(0.42); this.crossRL = G(0.42);
    split.connect(this.LL, 0); this.LL.connect(merge, 0, 0); this.LL.connect(this.crossLR).connect(merge, 0, 1);
    split.connect(this.RR, 1); this.RR.connect(merge, 0, 1); this.RR.connect(this.crossRL).connect(merge, 0, 0);
    this.roomOut = G(0.64); this.roomLP = ctx.createBiquadFilter(); this.roomLP.type = 'lowpass'; this.roomLP.Q.value = 0.72; this.roomLP.frequency.value = 7000;
    merge.connect(this.roomOut).connect(this.roomLP).connect(this.sum);
    // 2c, the metal hull
    this.mLP1 = ctx.createBiquadFilter(); this.mLP1.type = 'lowpass'; this.mLP1.frequency.value = 240; this.mLP1.Q.value = 0.85;
    this.mLP2 = ctx.createBiquadFilter(); this.mLP2.type = 'lowpass'; this.mLP2.frequency.value = 260; this.mLP2.Q.value = 0.75;
    this.thresh = ctx.createWaveShaper(); this.thresh.curve = makeLoudnessThresholdCurve(0.14); this.thresh.oversample = '2x';
    this.convHull = ctx.createConvolver(); this.convHull.normalize = true; this.metalOut = G(0.6);
    // the engine fed nine objects into the hull; a ship at work feeds sixteen, and without this the 42 Hz
    // mode of the hull simply eats the rest of the sound. One compressor holds the bass where it belongs.
    this.metalHold = ctx.createDynamicsCompressor();
    this.metalHold.threshold.value = -24; this.metalHold.knee.value = 10; this.metalHold.ratio.value = 6;
    this.metalHold.attack.value = 0.008; this.metalHold.release.value = 0.25;
    this.metalBus.connect(this.mLP1).connect(this.mLP2).connect(this.thresh).connect(this.convHull)
      .connect(this.metalHold).connect(this.metalOut).connect(this.sum);
    this.directBus.connect(this.sum);
    // one way in for short sounds (a step, a hit, a door) that should be placed, ring in the room and
    // shake the hull a little, without a strip of their own
    this.shot = G(1);
    const to = (bus, v) => { const g = G(v); this.shot.connect(g).connect(bus); };
    to(this.directBus, 1); to(this.boothBus, 0.8); to(this.roomBus, 0.5); to(this.metalBus, 0.25);
    // out: a little low shelf for the pressure of a closed hull, glue, then the game's own master
    this.shelf = ctx.createBiquadFilter(); this.shelf.type = 'lowshelf'; this.shelf.frequency.value = 68; this.shelf.gain.value = 3;
    this.glue = ctx.createDynamicsCompressor();
    this.glue.threshold.value = -15; this.glue.knee.value = 14; this.glue.ratio.value = 2.4; this.glue.attack.value = 0.012; this.glue.release.value = 0.18;
    this.master = G(0);
    this.sum.connect(this.shelf).connect(this.glue).connect(this.master);
    this.master.connect(out);
    this.setRoom({ rt60: 0.9, steel: 0.7, damp: 0.5 });
  }
  objectIR(kind) { let b = this.irs.get(kind); if (!b) { b = buildObjectIR(this.ctx, kind); this.irs.set(kind, b); } return b; }
  // the numbers of the room the player stands in. The tails are only remade when they would really differ,
  // and never more than once a second, because remaking them costs a few milliseconds
  setRoom({ rt60 = 0.9, steel = 0.7, damp = 0.5, lp = 7000 }) {
    const t = this.ctx.currentTime, s = (p, v) => p.setTargetAtTime(v, t, 0.3);
    s(this.roomLP.frequency, clamp(lp, 600, 14000));
    const key = `${Math.round(rt60 * 4)}:${Math.round(steel * 5)}:${Math.round(damp * 5)}`;
    if (key === this.key || t - this.at < 1) return;
    this.key = key; this.at = t;
    const rm = buildTrueStereoRoomIRs(this.ctx, { rt60, steel: steel * 0.79, stowageDamp: damp });
    this.LL.buffer = rm.LL; this.RR.buffer = rm.RR;
    this.convBooth.buffer = buildVocalBoothStereoIR(this.ctx, damp);
    this.convHull.buffer = buildMetalHullResonanceIR(this.ctx, { isogridDamp: 0.52 + damp * 0.2, steel });
  }
  fade(v, k = 0.4) { this.master.gain.setTargetAtTime(v, this.ctx.currentTime, k); }
  voice(irKind) { return new Voice(this.ctx, this, irKind); }
}
