// belt/aboard-sound: what you hear when you walk inside your own ship. The rooms of the real ship are the room:
// their size and what they are made of set the reverb, metal rings short and tight, soft rooms swallow it, and heavy
// bass and hard hits go through the hull itself. A sound reaches you along the way it really has: through doorways,
// muffled through walls, and in a room with no air only through your boots. Every source is a real part of the real
// simulation standing where it stands, and all of it is made in code, no recordings.
//
// The acoustic space is src/belt/sound/ship-space.js, taken from emberwild-soundlab (MIT, see sound/NOTICE.md).
// Use it from belt/game.js: inside(me, g.inside, dt, snd.ears) every frame while walking, outside() when you leave.
import { DEF } from '../sim/data.js';
import { clamp, hash } from '../sim/util.js';
import { ShipSpace } from './sound/ship-space.js';

const MAXV = 16;                       // voices: the nearest sixteen sources and no more
// Every flicker, beep, crackle and groan comes from here and not from Math.random. It is seeded afresh each
// time you step aboard, so a ship sounds the same twice over: a fault you heard once can be heard again, and
// tools/sound-check.mjs can measure one run against the last. There is plenty of variety left in it.
const SEED = 0x2f6b5a1d; let rr = SEED;
const rnd = () => { rr ^= rr << 13; rr ^= rr >>> 17; rr ^= rr << 5; rr >>>= 0; return rr / 4294967296; };
const kPa = b => b.air ? (b.air.n2 + b.air.o2 + b.air.co2) * 8.314 * 295 / b.air.V / 1000 : 0;
const S = { ctx: null, out: null, space: null, noise: null, on: false, live: new Map(), field: null, at: -9, scan: -9, pres: new Map(), fired: new Map(), look: null, ms: 0, dying: [], hull: 0, lastW: 0, steps: new Map() };

// ---- a little kit, so every source is a few lines ------------------------------------------------------------
// One noise buffer for the whole ship: every hiss, roar and crackle is this, filtered.
function noiseBuf(ctx) {
  const n = ctx.sampleRate * 3, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
  let r = 0x1234567, v = 0; const f = () => { r ^= r << 13; r ^= r >>> 17; r ^= r << 5; r >>>= 0; return r / 2147483648 - 1; };
  for (let i = 0; i < n; i++) { v = v * 0.86 + f() * 0.14; d[i] = v * 2.4; }   // a touch pink, it sits better under metal
  const x = 4800; for (let i = 0; i < x; i++) { const k = i / x; d[n - x + i] = d[n - x + i] * (1 - k) + d[i] * k; }
  return b;
}
function kit(ctx, dst) {
  const made = [];
  const G = (v = 1) => { const g = ctx.createGain(); g.gain.value = v; return g; };
  const F = (type, f, q = 1) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
  const O = (type, f) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.start(); made.push(o); return o; };
  const N = () => { const s = ctx.createBufferSource(); s.buffer = S.noise; s.loop = true; s.start(0, rnd() * 2.8); made.push(s); return s; };
  // a short sound: pitch, how long, how loud, and when (now by default). Two nodes that clean themselves up
  const blip = (type, f, dur, vol, f1, at) => {
    const t = at ?? ctx.currentTime, o = ctx.createOscillator(), g = G(0);
    o.type = type; o.frequency.setValueAtTime(f, t); if (f1) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + Math.min(0.006, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dst); o.start(t); o.stop(t + dur + 0.02);
    return o;
  };
  // a short burst of noise: a click, a tick, a puff of air
  const puff = (dur, vol, f0, f1, q = 1, at) => {
    const t = at ?? ctx.currentTime, s = ctx.createBufferSource(), b = F('bandpass', f0, q), g = G(0);
    s.buffer = S.noise; s.loop = true;
    b.frequency.setValueAtTime(f0, t); if (f1) b.frequency.exponentialRampToValueAtTime(Math.max(60, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + Math.min(0.004, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(b).connect(g).connect(dst); s.start(t, rnd() * 2.5); s.stop(t + dur + 0.02);
  };
  const stop = () => { for (const o of made) { try { o.stop(); } catch { /* already stopped */ } try { o.disconnect(); } catch { /* gone */ } } made.length = 0; };
  return { G, F, O, N, blip, puff, stop, ctx, dst, t: () => ctx.currentTime };
}

// ---- the sources ---------------------------------------------------------------------------------------------
// Each one: which cavity it sits in, and a make() that builds its noise and gives back a tick(p, dt).
// p is what the simulation says about it this frame: p.load, p.work, p.heat, p.v, 0 to 1 or so.
const KIND = {
  // a reactor: a deep hum that pushes harder under load, with a slow beat between two near pitches
  reactor: { ir: 'pipe', couple: 0.5, make: (k, seed) => {
    const g = k.G(0), lp = k.F('lowpass', 150, 0.8), o1 = k.O('triangle', 29.5 + seed * 2), o2 = k.O('triangle', 30.4 + seed * 2), o3 = k.O('sawtooth', 88 + seed * 4), h = k.G(0.22);
    const n = k.N(), nb = k.F('bandpass', 420, 0.8), ng = k.G(0.05);
    o1.connect(lp); o2.connect(lp); o3.connect(h).connect(lp); n.connect(nb).connect(ng).connect(lp); lp.connect(g).connect(k.dst);
    return { g, tick: (p, dt) => { const t = k.t(); g.gain.setTargetAtTime(0.1 + p.load * 0.5, t, 0.5); lp.frequency.setTargetAtTime(120 + p.load * 260, t, 0.5); h.gain.setTargetAtTime(0.1 + p.load * 0.3, t, 0.5); ng.gain.setTargetAtTime(0.02 + p.load * 0.1, t, 0.5); void dt; } };
  } },
  // a small set or a turbine: higher, busier
  genset: { ir: 'pipe', couple: 0.35, make: (k, seed) => {
    const g = k.G(0), bp = k.F('bandpass', 180, 1.4), o = k.O('sawtooth', 48 + seed * 10), o2 = k.O('square', 96 + seed * 20), q = k.G(0.1), n = k.N(), nb = k.F('bandpass', 1100, 0.7), ng = k.G(0.06);
    o.connect(bp); o2.connect(q).connect(bp); n.connect(nb).connect(ng).connect(bp); bp.connect(g).connect(k.dst);
    return { g, tick: p => { const t = k.t(); g.gain.setTargetAtTime(0.06 + p.load * 0.3, t, 0.4); o.frequency.setTargetAtTime((48 + seed * 10) * (0.9 + p.load * 0.25), t, 0.4); } };
  } },
  // a coolant pump: a tuned body note and the stroke of the piston
  pump: { ir: 'pipe', couple: 0.35, make: (k, seed) => {
    const g = k.G(0), bp = k.F('bandpass', 190 + seed * 60, 6), n = k.N(), hiss = k.F('bandpass', 2600, 1.2), hg = k.G(0.04), beat = k.G(1);
    const lfo = k.O('sine', 2.2 + seed * 3), amt = k.G(0.6);
    n.connect(bp).connect(beat); lfo.connect(amt).connect(beat.gain); n.connect(hiss).connect(hg).connect(g); beat.connect(g).connect(k.dst);
    return { g, tick: p => { const t = k.t(); g.gain.setTargetAtTime(0.03 + p.load * 0.22, t, 0.3); lfo.frequency.setTargetAtTime(1.6 + p.load * 5, t, 0.3); } };
  } },
  // fans and ducts: moving air, and the blade note behind it
  fan: { ir: 'duct', couple: 0.25, make: (k, seed) => {
    const g = k.G(0), n = k.N(), bp = k.F('bandpass', 700 + seed * 400, 0.6), o = k.O('sine', 62 + seed * 30), og = k.G(0.05), o2 = k.O('sine', (62 + seed * 30) * 2), o2g = k.G(0.02);
    n.connect(bp).connect(g); o.connect(og).connect(g); o2.connect(o2g).connect(g); g.connect(k.dst);
    return { g, tick: p => { const t = k.t(); g.gain.setTargetAtTime(0.05 + p.load * 0.14, t, 0.6); bp.frequency.setTargetAtTime((700 + seed * 400) * (0.8 + p.load * 0.5), t, 0.6); } };
  } },
  // a neon or fluorescent tube. The mains is 50 Hz, so the tube buzzes at 100, and every tube is its own tube:
  // a little off pitch, its own flicker, its own tick, its own faint ring in the glass.
  lamp: { ir: 'console', couple: 0.08, make: (k, seed) => {
    const mains = 49.3 + seed * 1.4, g = k.G(0), buzz = k.G(1);
    const o1 = k.O('square', mains * 2), o2 = k.O('sawtooth', mains * 4), o3 = k.O('sine', mains), g1 = k.G(0.5), g2 = k.G(0.16), g3 = k.G(0.1);
    const hp = k.F('highpass', 70, 0.7), ring = k.O('sine', 2300 + seed * 2600), rg = k.G(0.004);
    o1.connect(g1).connect(buzz); o2.connect(g2).connect(buzz); o3.connect(g3).connect(buzz);
    buzz.connect(hp).connect(g); ring.connect(rg).connect(g); g.connect(k.dst);
    let next = 0.5 + seed * 4, bad = seed > 0.72;      // some tubes never settle
    return { g, tick: (p, dt) => {
      const t = k.t(); g.gain.setTargetAtTime(p.load > 0.02 ? 0.028 + seed * 0.03 : 0, t, 0.25);
      if (p.load < 0.02) return;
      next -= dt;
      if (next <= 0) {
        next = bad ? 0.1 + rnd() * 1.1 : 2 + rnd() * 16;
        if (bad || rnd() < 0.4) {               // the starter flutter and the tick of the tube
          buzz.gain.setValueAtTime(0.2, t); buzz.gain.setTargetAtTime(1, t + 0.02, 0.05);
          buzz.gain.setValueAtTime(1.9, t + 0.05); buzz.gain.setTargetAtTime(1, t + 0.07, 0.04);
          k.puff(0.012, 0.05, 3400, 1800, 4);
        } else k.blip('sine', 5200 + seed * 2000, 0.02, 0.012);
      }
    } };
  } },
  // a console: it beeps when it has something to say, and its relays click
  console: { ir: 'console', couple: 0.12, make: (k, seed) => {
    const g = k.G(0.9), hum = k.O('sine', 100), hg = k.G(0.012), fan = k.N(), fb = k.F('bandpass', 1900, 0.5), fg = k.G(0.018);
    hum.connect(hg).connect(g); fan.connect(fb).connect(fg).connect(g); g.connect(k.dst);
    let next = seed * 3;
    return { g, tick: (p, dt) => {
      const t = k.t(); hg.gain.setTargetAtTime(p.load > 0.02 ? 0.012 : 0, t, 0.3); if (p.load < 0.02) return;
      next -= dt; if (next > 0) return;
      next = (p.war ? 0.4 : 1.6) + rnd() * (p.war ? 0.8 : 5);
      const r = rnd();
      if (r < 0.46) k.blip('square', 1046 + Math.floor(seed * 5) * 190, 0.045, 0.045);
      else if (r < 0.7) { k.blip('square', 1568, 0.035, 0.04); k.blip('square', 2093, 0.035, 0.03, 0, t + 0.06); }
      else if (r < 0.88) k.puff(0.01, 0.06, 2600, 900, 3);                      // a relay
      else k.blip('triangle', 420 + seed * 300, 0.09, 0.03, 300);
    } };
  } },
  // a battery room: mains hum and the whine of the coils, with a contactor now and then
  battery: { ir: 'console', couple: 0.25, make: (k, seed) => {
    const g = k.G(0), o = k.O('sine', 100), o2 = k.O('sine', 200), g2 = k.G(0.3), w = k.O('sine', 2900 + seed * 900), wg = k.G(0.012);
    o.connect(g); o2.connect(g2).connect(g); w.connect(wg).connect(g); g.connect(k.dst);
    let next = 4 + seed * 9;
    return { g, tick: (p, dt) => { const t = k.t(); g.gain.setTargetAtTime(0.02 + p.load * 0.08, t, 0.5); wg.gain.setTargetAtTime(0.004 + p.load * 0.02, t, 0.5); next -= dt; if (next <= 0) { next = 5 + rnd() * 20; k.puff(0.03, 0.13, 900, 180, 2); } } };
  } },
  // a radiator panel: it ticks as it takes up heat and lets it go
  radiator: { ir: 'duct', couple: 0.3, make: (k, seed) => {
    const g = k.G(0.6); g.connect(k.dst); let next = seed * 2;
    return { g, tick: (p, dt) => { next -= dt * (0.4 + Math.abs(p.heat) * 7); if (next <= 0) { next = 0.3 + rnd() * 2.4; k.blip('sine', 1400 + rnd() * 1900, 0.035, 0.03 + Math.abs(p.heat) * 0.05, 700); } } };
  } },
  // the factory, by what the machine is. Every one has its own body and its own rhythm.
  crusher: { ir: 'hull', couple: 0.6, make: (k, seed) => {
    const g = k.G(0), n = k.N(), bp = k.F('bandpass', 380, 0.8), grind = k.G(0.4), lfo = k.O('sine', 1.1 + seed), amt = k.G(0.7), beat = k.G(1);
    n.connect(bp).connect(grind).connect(beat); lfo.connect(amt).connect(beat.gain); beat.connect(g).connect(k.dst);
    let next = 0;
    return { g, tick: (p, dt) => { const t = k.t(); g.gain.setTargetAtTime(p.work * 0.3, t, 0.3); if (p.work < 0.05) return; next -= dt; if (next <= 0) { next = 0.7 + rnd() * 0.6; k.blip('sine', 64, 0.22, 0.3 * p.work, 36); k.puff(0.06, 0.1 * p.work, 1400, 300, 1.4); } } };
  } },
  furnace: { ir: 'hull', couple: 0.4, make: (k, seed) => {
    const g = k.G(0), n = k.N(), roar = k.F('lowpass', 420, 0.8), rg = k.G(0.5), n2 = k.N(), cr = k.F('bandpass', 2800, 1.5), cg = k.G(0.03), o = k.O('sine', 44 + seed * 8), og = k.G(0.2);
    n.connect(roar).connect(rg).connect(g); n2.connect(cr).connect(cg).connect(g); o.connect(og).connect(g); g.connect(k.dst);
    return { g, tick: p => { const t = k.t(); g.gain.setTargetAtTime(p.work * 0.34, t, 0.5); roar.frequency.setTargetAtTime(320 + p.work * 280, t, 0.5); cg.gain.setTargetAtTime(0.01 + p.work * 0.04, t, 0.5); } };
  } },
  mill: { ir: 'hull', couple: 0.5, make: (k, seed) => {
    const g = k.G(0), n = k.N(), rum = k.F('lowpass', 200, 1.2), rg = k.G(0.6), o = k.O('sawtooth', 112 + seed * 20), og = k.G(0.05);
    n.connect(rum).connect(rg).connect(g); o.connect(og).connect(g); g.connect(k.dst);
    let next = 1;
    return { g, tick: (p, dt) => { const t = k.t(); g.gain.setTargetAtTime(p.work * 0.26, t, 0.4); next -= dt; if (next <= 0 && p.work > 0.1) { next = 1.4 + rnd() * 3; k.blip('sawtooth', 1800, 0.3, 0.05 * p.work, 2600); } } };
  } },
  press: { ir: 'hull', couple: 0.7, make: (k, seed) => {
    const g = k.G(0.8); g.connect(k.dst); let next = seed * 2;
    return { g, tick: (p, dt) => { if (p.work < 0.05) return; next -= dt; if (next <= 0) { const t = k.t(); next = 2.2 + rnd() * 2; k.puff(0.4, 0.07 * p.work, 2400, 600, 1); k.blip('sine', 52, 0.3, 0.34 * p.work, 30, t + 0.42); k.puff(0.09, 0.12 * p.work, 900, 200, 1.2, t + 0.42); } } };
  } },
  printer: { ir: 'console', couple: 0.3, make: (k, seed) => {
    const g = k.G(0.8), o = k.O('square', 300), og = k.G(0); o.connect(og).connect(g); g.connect(k.dst);
    let next = 0, dir = 1, f = 400 + seed * 300;
    return { g, tick: (p, dt) => { const t = k.t(); og.gain.setTargetAtTime(p.work > 0.05 ? 0.016 : 0, t, 0.1); if (p.work < 0.05) return;
      next -= dt; if (next <= 0) { next = 0.1 + rnd() * 0.5; dir = -dir; f = clamp(f * (1 + dir * 0.4 * rnd()), 180, 1400); o.frequency.setTargetAtTime(f, t, 0.03); if (rnd() < 0.3) k.puff(0.008, 0.03, 4200, 2200, 5); } } };
  } },
  chipfab: { ir: 'duct', couple: 0.2, make: (k, seed) => {
    const g = k.G(0), n = k.N(), hiss = k.F('highpass', 4200, 0.7), hg = k.G(0.1), o = k.O('sine', 7800 + seed * 1400), og = k.G(0.006), pumpn = k.N(), pb = k.F('bandpass', 240, 5), pg = k.G(0.12);
    n.connect(hiss).connect(hg).connect(g); o.connect(og).connect(g); pumpn.connect(pb).connect(pg).connect(g); g.connect(k.dst);
    return { g, tick: p => { const t = k.t(); g.gain.setTargetAtTime(0.04 + p.work * 0.14, t, 0.5); } };
  } },
  chem: { ir: 'pipe', couple: 0.25, make: (k, seed) => {
    const g = k.G(0.7), n = k.N(), bp = k.F('bandpass', 520, 2.2), bg = k.G(0.06); n.connect(bp).connect(bg).connect(g); g.connect(k.dst);
    let next = seed;
    return { g, tick: (p, dt) => { const t = k.t(); bg.gain.setTargetAtTime(0.02 + p.work * 0.08, t, 0.5); next -= dt; if (next <= 0 && p.work > 0.05) { next = 0.12 + rnd() * 0.5; k.blip('sine', 180 + rnd() * 500, 0.06, 0.03 * p.work, 900); } } };
  } },
  separator: { ir: 'pipe', couple: 0.3, make: (k, seed) => {
    const g = k.G(0), o = k.O('sine', 1500 + seed * 400), og = k.G(0.02), n = k.N(), rat = k.F('bandpass', 760, 1.1), rg = k.G(0.1);
    o.connect(og).connect(g); n.connect(rat).connect(rg).connect(g); g.connect(k.dst);
    return { g, tick: p => { const t = k.t(); g.gain.setTargetAtTime(0.03 + p.work * 0.18, t, 0.4); o.frequency.setTargetAtTime((1500 + seed * 400) * (0.85 + p.work * 0.3), t, 0.4); } };
  } },
  belt: { ir: 'duct', couple: 0.3, make: (k, seed) => {
    const g = k.G(0), n = k.N(), lp = k.F('lowpass', 260, 1.1), lg = k.G(0.5); n.connect(lp).connect(lg).connect(g); g.connect(k.dst);
    let next = seed * 0.4;
    return { g, tick: (p, dt) => { const t = k.t(); g.gain.setTargetAtTime(p.work * 0.2, t, 0.4); next -= dt; if (next <= 0 && p.work > 0.05) { next = 0.3 / (0.3 + p.work); k.puff(0.02, 0.035 * p.work, 1100, 500, 2.5); } } };
  } },
  // a hutch of robots: servos and the hum of charging
  hutch: { ir: 'turret', couple: 0.25, make: (k, seed) => {
    const g = k.G(0.8), o = k.O('sine', 100), og = k.G(0.01); o.connect(og).connect(g); g.connect(k.dst);
    let next = seed * 3;
    return { g, tick: (p, dt) => { next -= dt; if (next <= 0) { next = 1 + rnd() * 6; k.blip('square', 900 + rnd() * 1600, 0.06, 0.03, 1500 + rnd() * 900); } void p; } };
  } },
  // a robot driving by: the motor rises with its speed, the servos chirp when it turns
  bot: { ir: 'turret', couple: 0.3, make: (k, seed) => {
    const g = k.G(0), o = k.O('sawtooth', 160), lp = k.F('lowpass', 900, 2.2), n = k.N(), nb = k.F('bandpass', 1600, 0.8), ng = k.G(0.02);
    o.connect(lp).connect(g); n.connect(nb).connect(ng).connect(g); g.connect(k.dst);
    let next = 0;
    return { g, tick: (p, dt) => { const t = k.t(); g.gain.setTargetAtTime(0.02 + p.v * 0.09, t, 0.15); o.frequency.setTargetAtTime(110 + p.v * 420 + seed * 60, t, 0.15); next -= dt;
      if (next <= 0) { next = 0.5 + rnd() * 2.5; if (p.v > 0.2) k.blip('square', 1700 + rnd() * 1200, 0.04, 0.02, 2600); } } };
  } },
  // a galley: a kettle, a pan, cutlery
  galley: { ir: 'console', couple: 0.15, make: (k, seed) => {
    const g = k.G(0.8), n = k.N(), bp = k.F('bandpass', 1300, 1.4), bg = k.G(0.015); n.connect(bp).connect(bg).connect(g); g.connect(k.dst);
    let next = seed * 4;
    return { g, tick: (p, dt) => { next -= dt; if (next <= 0) { next = 1.5 + rnd() * 7; const r = rnd(); if (r < 0.4) k.puff(0.04, 0.05, 2400, 1200, 3); else if (r < 0.7) k.blip('triangle', 2600 + rnd() * 1800, 0.12, 0.022, 2000); else k.blip('sine', 320, 0.14, 0.03, 220); } void p; } };
  } },
  // the garden: water running and the fans over the beds
  garden: { ir: 'duct', couple: 0.1, make: (k, seed) => {
    const g = k.G(0), n = k.N(), bp = k.F('bandpass', 2200, 0.9), bg = k.G(0.05), warb = k.O('sine', 3.4 + seed * 2), wa = k.G(600), n2 = k.N(), air = k.F('bandpass', 600, 0.7), ag = k.G(0.03);
    n.connect(bp).connect(bg).connect(g); warb.connect(wa).connect(bp.frequency); n2.connect(air).connect(ag).connect(g); g.connect(k.dst);
    let next = seed * 3;
    return { g, tick: (p, dt) => { const t = k.t(); g.gain.setTargetAtTime(0.05 + p.load * 0.1, t, 0.6); next -= dt; if (next <= 0) { next = 2 + rnd() * 6; k.puff(0.25, 0.04, 1800, 3400, 2); } } };
  } },
  // the gym: a weight going down, a treadmill
  gym: { ir: 'hull', couple: 0.35, make: k => {
    const g = k.G(0.8); g.connect(k.dst); let next = 1;
    return { g, tick: (p, dt) => { next -= dt; if (next <= 0) { next = 1.6 + rnd() * 3; k.blip('sine', 88, 0.18, 0.1, 50); k.puff(0.05, 0.05, 1200, 400, 1.6); } void p; } };
  } },
  // a gun turret turning and tracking
  turret: { ir: 'turret', couple: 0.4, make: (k, seed) => {
    const g = k.G(0.8), o = k.O('sawtooth', 220), og = k.G(0), lp = k.F('lowpass', 1200, 1.6);
    o.connect(og).connect(lp).connect(g); g.connect(k.dst);
    let next = seed * 2;
    return { g, tick: (p, dt) => { const t = k.t(); og.gain.setTargetAtTime(p.war ? 0.03 : 0.004, t, 0.2); o.frequency.setTargetAtTime(160 + (p.war ? 300 : 40), t, 0.2);
      next -= dt; if (next <= 0) { next = (p.war ? 0.3 : 3) + rnd() * 2; k.puff(0.03, 0.03, 700, 260, 2); } } };
  } },
  // a main drive, felt from inside: the whole ship is the instrument
  drive: { ir: 'hull', couple: 0.55, make: (k, seed) => {
    const g = k.G(0), n = k.N(), lp = k.F('lowpass', 120, 1.1), lg = k.G(0.8), n2 = k.N(), bp = k.F('bandpass', 520, 0.7), bg = k.G(0.1), o = k.O('triangle', 34 + seed * 6), og = k.G(0.3);
    n.connect(lp).connect(lg).connect(g); n2.connect(bp).connect(bg).connect(g); o.connect(og).connect(g); g.connect(k.dst);
    return { g, tick: p => { const t = k.t(); g.gain.setTargetAtTime(p.load * 0.5, t, 0.25); lp.frequency.setTargetAtTime(90 + p.load * 220, t, 0.25); bg.gain.setTargetAtTime(p.load * p.load * 0.2, t, 0.25); } };
  } },
  // fire in the room: a low roar and the crack of what it is eating
  fire: { ir: 'hull', couple: 0.2, make: k => {
    const g = k.G(0), n = k.N(), roar = k.F('lowpass', 330, 0.9), rg = k.G(0.5), n2 = k.N(), cr = k.F('bandpass', 1900, 1.1), cg = k.G(0.1);
    n.connect(roar).connect(rg).connect(g); n2.connect(cr).connect(cg).connect(g); g.connect(k.dst);
    let next = 0;
    return { g, tick: (p, dt) => { const t = k.t(); g.gain.setTargetAtTime(0.08 + p.load * 0.35, t, 0.3); next -= dt; if (next <= 0) { next = 0.05 + rnd() * 0.3 / (0.2 + p.load); k.puff(0.03, 0.04 + p.load * 0.1, 3200, 1100, 3); } } };
  } },
  // the alarm horn of this room
  horn: { ir: 'console', couple: 0.3, make: k => {
    const g = k.G(0.9); g.connect(k.dst); let next = 0;
    return { g, tick: (p, dt) => { if (!p.war) { next = 0; return; } next -= dt; if (next <= 0) { const t = k.t(); next = 1.4; k.blip('sawtooth', 392, 0.34, 0.1); k.blip('sawtooth', 588, 0.3, 0.085, 0, t + 0.38); } } };
  } },
  // the radio: nobody's words, only the shape of them
  radio: { ir: 'speaker', couple: 0.1, make: (k, seed) => {
    const g = k.G(0.8), n = k.N(), band = k.F('bandpass', 1800, 1.2), bg = k.G(0.01); n.connect(band).connect(bg).connect(g); g.connect(k.dst);
    let next = seed * 8, burst = 0;
    return { g, tick: (p, dt) => { next -= dt;
      if (burst > 0) { burst -= dt; if (burst <= 0) bg.gain.setTargetAtTime(0.01, k.t(), 0.05); }
      if (next <= 0) { const t = k.t(); next = 3 + rnd() * 14; burst = 0.4 + rnd() * 1.6; bg.gain.setTargetAtTime(0.05, t, 0.05);
        const n0 = 2 + Math.floor(rnd() * 5);
        for (let i = 0; i < n0; i++) k.blip('square', 170 + rnd() * 260, 0.07 + rnd() * 0.12, 0.016, 150 + rnd() * 300, t + i * 0.15);
      } void p; } };
  } },
  // air going out of a hole: it screams, and the pitch falls as the room empties
  leak: { ir: 'duct', couple: 0.5, make: k => {
    const g = k.G(0), n = k.N(), bp = k.F('bandpass', 3400, 2.6), bg = k.G(0.8), n2 = k.N(), hp = k.F('highpass', 6000, 0.8), hg = k.G(0.2);
    n.connect(bp).connect(bg).connect(g); n2.connect(hp).connect(hg).connect(g); g.connect(k.dst);
    return { g, tick: p => { const t = k.t(); g.gain.setTargetAtTime(clamp(p.load, 0, 1) * 0.4, t, 0.2); bp.frequency.setTargetAtTime(1200 + p.load * 3600, t, 0.3); } };
  } },
  // somebody welding: the arc buzzes at the mains and spits
  weld: { ir: 'turret', couple: 0.4, make: k => {
    const g = k.G(0), n = k.N(), bp = k.F('bandpass', 1400, 1.1), bg = k.G(0.5), o = k.O('sawtooth', 100), og = k.G(0.12), gate = k.G(1), lfo = k.O('square', 7.3), amt = k.G(0.5);
    n.connect(bp).connect(bg).connect(gate); o.connect(og).connect(gate); lfo.connect(amt).connect(gate.gain); gate.connect(g).connect(k.dst);
    let next = 0;
    return { g, tick: (p, dt) => { const t = k.t(); g.gain.setTargetAtTime(p.load * 0.22, t, 0.1); next -= dt; if (next <= 0 && p.load > 0.1) { next = 0.04 + rnd() * 0.12; k.puff(0.015, 0.05, 7000, 3000, 4); } } };
  } },
  // an extinguisher
  exting: { ir: 'duct', couple: 0.2, make: k => {
    const g = k.G(0), n = k.N(), hp = k.F('highpass', 2200, 0.6), hg = k.G(0.4); n.connect(hp).connect(hg).connect(g); g.connect(k.dst);
    return { g, tick: p => g.gain.setTargetAtTime(p.load * 0.2, k.t(), 0.15) };
  } },
  // the hull itself: it groans when the ship is swung hard and when it heats or cools
  hull: { ir: 'hull', couple: 1.4, make: k => {
    const g = k.G(0); g.connect(k.dst); let next = 0;
    return { g, tick: (p, dt) => { next -= dt; if (next > 0) return; next = 0.5 + rnd() * 2.5 / (0.15 + p.load * 3);
      if (p.load < 0.03) return;
      const f = 58 + rnd() * 40, v = 0.08 + p.load * 0.4;
      k.blip('sine', f, 0.6 + rnd() * 0.9, v, f * (0.78 + rnd() * 0.5));
      k.blip('triangle', f * 2.47, 0.4, v * 0.3, f * 2.2);
      if (rnd() < 0.4) k.puff(0.25, v * 0.12, 300, 120, 1.4);
    } };
  } },
};

// ---- the ship as an acoustic graph ------------------------------------------------------------------------
// A doorway is a seam two walkable rooms share that a person could pass, and both sides hold air. Anything
// else between two parts is a wall: some sound comes through it, dark and quiet. Air carries nothing at all
// out of a room with no air, so from there you only get what comes up through the structure.
const door = (b, o, l) => l > 0.7 && !!b.air && !!o.air && DEF[b.t].walk && DEF[o.t].walk && kPa(b) > 20 && kPa(o) > 20 && !(Math.abs(kPa(b) - kPa(o)) > 8 && Math.min(kPa(b), kPa(o)) < 55);
const DOOR = { g: 0.62, lp: 6500 }, WALL = { g: 0.12, lp: 700 }, BONE = { g: 0.30, lp: 320 };

// Dijkstra out from the room the player stands in. Two ways at once: through the air (doorways and walls)
// and through the metal (every seam, dark and without a side). Each part gets how loud, how dark, how many
// doors away, and the first doorway the sound came out of, which is the side you hear it from.
function measure(s, from) {
  const n = s.blocks.length, A = new Float64Array(n), LP = new Float64Array(n), H = new Int16Array(n),
    VX = new Float64Array(n), VY = new Float64Array(n), D = new Float64Array(n), B = new Float64Array(n);
  A.fill(0); B.fill(0); LP.fill(16000); H.fill(99);
  const air = !!from.air && kPa(from) > 20;
  // the air way
  if (air) {
    A[from.ix] = 1; D[from.ix] = 0; H[from.ix] = 0; VX[from.ix] = from.x; VY[from.ix] = from.y;
    const Q = [from];
    while (Q.length) {
      let k = 0; for (let i = 1; i < Q.length; i++) if (A[Q[i].ix] > A[Q[k].ix]) k = i;
      const b = Q[k]; Q[k] = Q[Q.length - 1]; Q.pop();
      for (const [o, l] of b.nb) {
        const w = door(b, o, l) ? DOOR : WALL, a = A[b.ix] * w.g;
        if (a <= 0.012 || a <= A[o.ix] * 1.001) continue;
        A[o.ix] = a; LP[o.ix] = Math.min(LP[b.ix], w.lp);
        H[o.ix] = H[b.ix] + (w === DOOR ? 1 : 2); D[o.ix] = D[b.ix] + Math.hypot(o.x - b.x, o.y - b.y);
        if (b === from) { const q = seamMid(b, o); VX[o.ix] = q[0]; VY[o.ix] = q[1]; } else { VX[o.ix] = VX[b.ix]; VY[o.ix] = VY[b.ix]; }
        Q.push(o);
      }
    }
  }
  // the way through the metal, which is there whether or not there is air to breathe
  B[from.ix] = 1; const Q2 = [from];
  while (Q2.length) {
    let k = 0; for (let i = 1; i < Q2.length; i++) if (B[Q2[i].ix] > B[Q2[k].ix]) k = i;
    const b = Q2[k]; Q2[k] = Q2[Q2.length - 1]; Q2.pop();
    for (const [o, l] of b.nb) {
      const g = B[b.ix] * BONE.g * clamp(0.4 + l * 0.3, 0.4, 1);
      if (g <= 0.01 || g <= B[o.ix] * 1.001) continue;
      B[o.ix] = g; if (!D[o.ix]) D[o.ix] = D[b.ix] + Math.hypot(o.x - b.x, o.y - b.y);
      Q2.push(o);
    }
  }
  return { A, B, LP, H, VX, VY, D, air, from };
}
// where two parts touch, roughly: the middle of the overlap of their boxes
function seamMid(b, o) {
  let bx = 1e9, by = 1e9, bd = 1e9;
  for (let i = 0; i < b.p.length; i += 2) for (let j = 0; j < o.p.length; j += 2) {
    const d = Math.hypot(b.p[i] - o.p[j], b.p[i + 1] - o.p[j + 1]);
    if (d < bd) { bd = d; bx = (b.p[i] + o.p[j]) / 2; by = (b.p[i + 1] + o.p[j + 1]) / 2; }
  }
  return bd < 1e8 ? [bx, by] : [(b.x + o.x) / 2, (b.y + o.y) / 2];
}

// the room the player stands in, as numbers the space can be built from
function roomOf(s, b) {
  const d = DEF[b.t];
  let A = b.A, soft = (d.bunk || 0) + (d.fun || 0) + (d.meal || 0) + (d.grow || 0) + (d.med || 0) + (d.gym ? 0.5 : 0);
  for (const [o, l] of b.nb) if (door(b, o, l)) { A += o.A * 0.5; const e = DEF[o.t]; soft += ((e.bunk || 0) + (e.fun || 0) + (e.grow || 0)) * 0.3; }
  const size = Math.sqrt(Math.max(4, A));                     // metres across, roughly
  const damp = clamp(0.3 + soft * 0.22 + (d.hold ? 0.3 : 0) + (b.q ? 0.2 : 0), 0.25, 0.92);
  const steel = clamp((d.mach || d.gen || d.wpn ? 0.9 : d.g === 'hull' ? 0.95 : 0.6) * (1 - damp * 0.5), 0.1, 0.95);
  // a tight metal box rings short, the big machine halls longest. 1.1 s is as long as a pressurised ship
  // room rings, and every tenth of a second of tail is paid for on every sample.
  const rt60 = clamp(0.26 + size * 0.1 * (0.4 + steel), 0.3, 1.1) * (1 - damp * 0.45);
  return { rt60, steel, damp, lp: clamp(3600 + steel * 7000 - damp * 2600, 1200, 11000), size };
}

// ---- which sources exist right now -------------------------------------------------------------------------
// Walk the parts of the ship and say what each one is making a noise about. Cheap: it runs a few times a second,
// not every frame, and it only reads fields the simulation already keeps.
function sources(s, f) {
  const out = [], war = (s.alert || 0) > 0 || !!s.shut, load = clamp((s.out || 0) / Math.max(1, s.gen), 0, 1);
  const push = (b, kind, p, x, y, w = 1) => { const A = Math.max(f.A[b.ix], f.B[b.ix]); if (A < 0.012) return; out.push({ key: kind + ':' + b.i, b, kind, p, x: x ?? b.x, y: y ?? b.y, bone: f.B[b.ix] > f.A[b.ix], score: A * w * (0.4 + (p.load || p.work || 0.3)) }); };
  for (const b of s.blocks) {
    const d = DEF[b.t], k = b.k;
    if (d.gen) push(b, (d.gen * k > 40 || d.rods) ? 'reactor' : 'genset', { load: clamp((b.out || 0) / Math.max(0.5, d.gen * k), 0, 1) * (b.eff ?? 1) }, b.x, b.y, 1.4);
    if (d.store && d.store * k > 20) push(b, 'battery', { load }, b.x, b.y, 0.6);
    if (d.cool && d.cool > 0.3) push(b, 'pump', { load: clamp((s.T || 320) / 900, 0.1, 1) * (b.eff ?? 1) }, b.x, b.y, 0.8);
    if (d.rad) push(b, 'radiator', { heat: clamp(((b.T || 320) - 320) / 600, 0, 1) }, b.x, b.y, 0.5);
    if (d.scrub || d.o2gen || d.life) push(b, 'fan', { load: 0.5 + load * 0.4 }, b.x, b.y, 0.8);
    // a tube runs along the middle of the ceiling, so it is over you, not off in one corner. The seed makes
    // every tube sound like its own tube, which is where it belongs, not in where it hangs.
    if (d.air && !d.mach) push(b, 'lamp', { load: s.charge > 1 ? 1 : 0 }, b.x, b.y, 0.7);
    if (d.post && (d.aim || d.see || d.fix || d.crew)) push(b, 'console', { load: b.man ?? 1, war }, b.x, b.y, 1);
    if (d.mach) {
      const work = clamp((b.rec ? 1 : b.busy || 0) * (b.eff ?? 1), 0, 1), m = d.mach;
      const kind = m === 'crusher' ? 'crusher' : m === 'furnace' ? 'furnace' : m === 'mill' ? 'mill'
        : m === 'fab' ? (d.id === 'laser_sinter_works' ? 'printer' : 'press') : m === 'chipfab' ? 'chipfab'
        : m === 'foundry' ? 'press' : m === 'chem' || m === 'electrolyser' ? 'chem' : m === 'separator' ? 'separator'
        : m === 'farm' ? 'garden' : 'printer';
      push(b, kind, { work }, b.x, b.y, 1.5);
    }
    if (d.belt && d.belt > 100) push(b, 'belt', { work: clamp((b.cart || 0) > 0 ? 1 : (b.belt > 0 ? 0.3 : 0), 0, 1) }, b.x, b.y, 0.7);
    if (d.bots) push(b, 'hutch', { load: 1 }, b.x, b.y, 0.6);
    if (d.meal) push(b, 'galley', { load: 1 }, b.x, b.y, 0.7);
    if (d.grow) push(b, 'garden', { load: b.man ?? 1 }, b.x, b.y, 0.7);
    if (d.gym) push(b, 'gym', { load: 1 }, b.x, b.y, 0.5);
    if (d.wpn) push(b, 'turret', { war }, b.x, b.y, war ? 1.4 : 0.4);
    if (d.F) push(b, 'drive', { load: clamp(s.top || 0, 0, 1) * (b.eff ?? 1) }, b.x, b.y, 2);
    if (b.fire > 0.02) push(b, 'fire', { load: b.fire }, b.x, b.y, 2.4);
    if (war && (d.fire || d.aim)) push(b, 'horn', { war }, b.x, b.y, 2.2);
    if (d.id === 'thinking_machine' || d.see) push(b, 'radio', { load: 1 }, b.x, b.y, 0.5);
    // air on its way out: the pressure of this room a moment ago against the pressure now
    if (b.air) { const was = S.pres.get(b.i), now = kPa(b); S.pres.set(b.i, now); if (was !== undefined && was - now > 0.25) push(b, 'leak', { load: clamp((was - now) / 6, 0, 1) }, b.x, b.y, 2.6); }
  }
  // the people and the robots: what their hands are doing, and the robots' motors
  let bots = 0;
  for (const p of s.folk || []) {
    if (!p.b || !s.byI || s.byI.get(p.b.i) !== p.b) continue;
    const A = Math.max(f.A[p.b.ix], f.B[p.b.ix]); if (A < 0.05) continue;
    const j = p.job;
    if (j && j.k === 'fix' && p.c && j.b === p.b) out.push({ key: 'weld:' + p.id, b: p.b, kind: 'weld', p: { load: 1 }, x: p.x, y: p.y, bone: false, score: A * 1.6 });
    else if (j && j.k === 'fire') out.push({ key: 'exting:' + p.id, b: p.b, kind: 'exting', p: { load: 1 }, x: p.x, y: p.y, bone: false, score: A * 1.4 });
    else if (p.bot && bots < 3) { bots++; const v = clamp(Math.hypot(p.x - (p.lx ?? p.x), p.y - (p.ly ?? p.y)) * 30, 0, 1); out.push({ key: 'bot:' + p.id, b: p.b, kind: 'bot', p: { v }, x: p.x, y: p.y, bone: false, score: A * 0.8 }); }
  }
  // the hull: one voice for the whole structure, where you stand
  out.push({ key: 'hull:0', b: f.from, kind: 'hull', p: { load: S.hull }, x: f.from.x, y: f.from.y, bone: true, score: 0.9 + S.hull });
  out.sort((a, b) => b.score - a.score);
  // a ship has a tube in every room, so without a cap the lamps would take all sixteen voices and you would
  // never hear the works. Four is enough for a room to feel lit.
  const cap = { lamp: 4, console: 3, radiator: 2, fan: 3 }, seen = {}, keep = [];
  for (const q of out) { const c = cap[q.kind]; if (c && (seen[q.kind] = (seen[q.kind] || 0) + 1) > c) continue; keep.push(q); if (keep.length >= MAXV) break; }
  return keep;
}

// ---- the public way in ----------------------------------------------------------------------------------
function build(ears) {
  const ctx = ears && ears.ctx ? ears.ctx : ears;
  if (!ctx || !ctx.createGain) return false;
  if (S.ctx === ctx && S.space) return true;
  S.ctx = ctx; S.out = (ears && ears.out) || ctx.destination; S.noise = noiseBuf(ctx);
  rr = SEED; S.space = new ShipSpace(ctx, S.out); S.live = new Map(); S.dying = []; S.pres = new Map(); S.fired = new Map(); S.steps = new Map();
  return true;
}

function make(src) {
  const K = KIND[src.kind]; if (!K) return null;
  const v = S.space.voice(K.ir), k = kit(S.ctx, v.in), seed = hash(src.b.i, src.kind.length, 11);
  const synth = K.make(k, seed);
  return { v, k, synth, kind: src.kind, couple: K.couple, born: S.ctx.currentTime };
}

// every frame while the player walks inside. me: the ship. L: { x, y, a } in the ship's own frame.
// ears: the game's Ears, or any AudioContext. Give it the real frame time in dt.
export function inside(me, L, dt, ears) {
  if (!me || !L || !me.blocks || !build(ears)) return;
  S.lastL = L;
  const t0 = (globalThis.performance || Date).now();
  const ctx = S.ctx, now = ctx.currentTime;
  if (!S.on) { S.on = true; S.space.fade(0.9, 0.6); S.at = -9; S.scan = -9; }
  sweep(now);

  // the room you stand in, and how hard the hull is being worked
  const here = L.b && me.byI && me.byI.get(L.b.i) === L.b ? L.b : nearest(me, L.x, L.y);
  if (!here) return;
  const turn = Math.abs(me.w || 0), swing = Math.abs(turn - S.lastW) / Math.max(1e-3, dt); S.lastW = turn;
  S.hull = clamp(S.hull * Math.exp(-dt * 0.7) + (turn * 0.5 + swing * 0.04 + (me.top || 0) * 0.1 + Math.abs(((me.T || 320) - 320)) / 2600) * dt * 2.2, 0, 1.4);

  const R = roomOf(me, here);
  S.space.setRoom(R);
  // no air, no room: in vacuum only what comes up through your boots is left
  const vac = !here.air || kPa(here) < 20;
  S.space.fade(vac ? 0.22 : 0.9, 0.5);

  // the ways through the ship, a few times a second
  if (now - S.at > 0.25 || S.field?.from !== here) { S.field = measure(me, here); S.at = now; }
  const f = S.field;
  // which sources, a couple of times a second
  if (now - S.scan > 0.4) { S.scan = now; S.look = sources(me, f); retune(S.look); }
  const look = S.look || [];

  // place every live voice where its source now is, and let it make its noise
  const ca = Math.cos(L.a || 0), sa = Math.sin(L.a || 0);
  S.dbg = [];
  for (const src of look) {
    const live = S.live.get(src.key); if (!live) continue;
    const dx = src.x - L.x, dy = src.y - L.y, d = Math.max(0.6, Math.hypot(dx, dy));
    const hops = f.H[src.b.ix], viaOwn = hops === 0;
    // through the air you hear it from its place, or from the doorway it comes out of; through the metal
    // it has no place at all, it is simply under you
    let px = viaOwn ? dx : f.VX[src.b.ix] - L.x, py = viaOwn ? dy : f.VY[src.b.ix] - L.y;
    const plen = Math.max(0.6, Math.hypot(px, py));
    // a thing an arm's length away, a tube over your head above all, is in both ears at once: the nearer it
    // is the less of a side it has
    let pan = src.bone ? 0 : (px * sa - py * ca) / plen * clamp(plen / 2.6, 0.3, 1);
    const walk = Math.max(0.0001, f.A[src.b.ix]), bone = Math.max(0.0001, f.B[src.b.ix]);
    const path = viaOwn ? d : Math.max(d, f.D[src.b.ix]);
    const near = 1 / (0.7 + path * 0.14);
    const level = clamp(Math.max(walk, bone * 0.8) * near * (vac ? 0.35 : 1), 0, 1);
    const lp = src.bone ? BONE.lp : Math.min(f.LP[src.b.ix], 16000 / (1 + path / 14));
    live.v.place({ pan, level, lp, couple: live.couple * (src.bone ? 1.5 : 1), spread: clamp(0.18 + hops * 0.12 + (1 - near) * 0.3, 0.15, 0.85), wet: 0.8 });
    live.synth.tick(src.p, dt, now);
    S.dbg.push({ k: src.key, pan: +pan.toFixed(3), lvl: +level.toFixed(3), hops, bone: src.bone, lp: Math.round(lp) });
  }
  // people walking: a step each half stride, on the floor they are on, at the speed they go
  feet(me, L, f, dt, ca, sa);
  guns(me, f, L, ca, sa);
  S.ms += (((globalThis.performance || Date).now() - t0) - S.ms) * 0.08;
}

// keep only the voices of sources that are still worth hearing. A voice that is no longer wanted is faded and
// put on a list; the list is swept by the audio clock, not by a timer, so what you hear does not depend on how
// fast the machine happens to be running the page.
function retune(look) {
  const want = new Set(look.map(q => q.key)), now = S.ctx.currentTime;
  for (const [key, live] of S.live) if (!want.has(key)) { live.v.silence(); S.live.delete(key); S.dying.push([now + 0.5, live]); }
  for (const src of look) if (!S.live.has(src.key)) { const live = make(src); if (live) S.live.set(src.key, live); }
}
function sweep(now) {
  for (let i = S.dying.length - 1; i >= 0; i--) if (S.dying[i][0] <= now) { const v = S.dying[i][1]; S.dying.splice(i, 1); try { v.synth.g.disconnect(); } catch { /* already gone */ } v.k.stop(); v.v.stop(); }
}

function nearest(s, x, y) {
  let b = null, bd = 1e9;
  for (const q of s.blocks) { if (!DEF[q.t].walk) continue; const d = Math.hypot(q.x - x, q.y - y); if (d < bd) { bd = d; b = q; } }
  return b || s.core || s.blocks[0] || null;
}

// ---- footsteps ---------------------------------------------------------------------------------------------
// One sound each half stride. The floor decides the pitch: a plated corridor rings, a soft cabin thuds.
function feet(s, L, f, dt, ca, sa) {
  const ctx = S.ctx, dst = S.space.shot, now = ctx.currentTime;
  for (const p of s.folk || []) {
    if (!p.b || !s.byI || s.byI.get(p.b.i) !== p.b) continue;
    const A = Math.max(f.A[p.b.ix], f.B[p.b.ix]); if (A < 0.04) continue;
    const dx = p.x - (p.lx ?? p.x), dy = p.y - (p.ly ?? p.y), went = Math.hypot(dx, dy);
    let w = S.steps.get(p.id); if (w === undefined) w = 0;
    w += went; S.steps.set(p.id, w % 0.75);
    if (w < 0.75) continue;
    const sx = p.x - L.x, sy = p.y - L.y, d = Math.max(0.6, Math.hypot(sx, sy));
    const pan = clamp((sx * sa - sy * ca) / d, -0.9, 0.9), lvl = A / (0.8 + d * 0.3) * (p.bot ? 0.5 : 1);
    if (lvl < 0.01) continue;
    const dd = DEF[p.b.t], hard = dd.g === 'hull' || dd.mach || dd.gen ? 1 : dd.bunk || dd.fun || dd.grow ? 0.3 : 0.65;
    const fast = clamp(went / Math.max(1e-3, dt) / 3, 0.4, 1.4);
    thump(ctx, dst, now, 92 + hard * 70, 0.016 + (1 - hard) * 0.03, lvl * (0.1 + hard * 0.16) * fast, pan, 1400 + hard * 2600, p.c ? 1.5 : 1);
  }
  void dt;
}
// a short knock: a body note and the grit of the contact
function thump(ctx, dst, t, hz, dur, vol, pan, bright, weight = 1) {
  const o = ctx.createOscillator(), g = ctx.createGain(), n = ctx.createBufferSource(), b = ctx.createBiquadFilter(), ng = ctx.createGain(), p = ctx.createStereoPanner();
  o.type = 'sine'; o.frequency.setValueAtTime(hz * 1.6, t); o.frequency.exponentialRampToValueAtTime(hz, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol * weight), t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + dur * 2.5);
  n.buffer = S.noise; n.loop = true; b.type = 'bandpass'; b.frequency.value = bright; b.Q.value = 1.1;
  ng.gain.setValueAtTime(0.0001, t); ng.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol * 0.5), t + 0.002); ng.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  p.pan.value = pan;
  o.connect(g).connect(p); n.connect(b).connect(ng).connect(p); p.connect(dst);
  o.start(t); o.stop(t + dur * 3); n.start(t, rnd() * 2.5); n.stop(t + dur * 1.2);
}

// ---- your own guns, felt through the structure ---------------------------------------------------------
// Nobody has to tell us: a gun that has just fired has had its cooldown put back up.
function guns(s, f, L, ca, sa) {
  const ctx = S.ctx, now = ctx.currentTime;
  for (const g of s.guns || []) {
    const was = S.fired.get(g.i) || 0; S.fired.set(g.i, g.cd || 0);
    if (!((g.cd || 0) > was + 1e-4)) continue;
    const d = DEF[g.t], sx = g.x - L.x, sy = g.y - L.y, dist = Math.max(0.8, Math.hypot(sx, sy));
    const A = Math.max(f.A[g.ix], f.B[g.ix] * 1.4), lvl = clamp(A * (1.4 / (0.8 + dist * 0.09)), 0, 1.4);
    if (lvl < 0.02) continue;
    const pan = clamp((sx * sa - sy * ca) / dist, -0.8, 0.8) * 0.6;
    const big = d.wpn === 'rail' || d.wpn === 'missile' || (d.shot || 0) > 100;
    boom(ctx, now, big ? 44 : 78, big ? 0.5 : 0.13, lvl * (big ? 0.5 : 0.26), pan, big ? 1 : 0.5);
  }
}
// something heavy through the hull: mostly the metal bus, a little in the room
function boom(ctx, t, hz, dur, vol, pan, deep) {
  const sp = S.space, mk = (dst, v, p) => {
    const o = ctx.createOscillator(), g = ctx.createGain(), q = ctx.createStereoPanner();
    o.type = 'sine'; o.frequency.setValueAtTime(hz * 2.2, t); o.frequency.exponentialRampToValueAtTime(hz, t + dur * 0.6);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, v), t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    q.pan.value = p; o.connect(g).connect(q).connect(dst); o.start(t); o.stop(t + dur + 0.05);
    const n = ctx.createBufferSource(), b = ctx.createBiquadFilter(), ng = ctx.createGain();
    n.buffer = S.noise; n.loop = true; b.type = 'bandpass'; b.frequency.setValueAtTime(2600, t); b.frequency.exponentialRampToValueAtTime(220, t + dur * 0.5); b.Q.value = 0.9;
    ng.gain.setValueAtTime(0.0001, t); ng.gain.exponentialRampToValueAtTime(Math.max(0.0002, v * 0.6), t + 0.003); ng.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.7);
    n.connect(b).connect(ng).connect(q); n.start(t, rnd() * 2.5); n.stop(t + dur + 0.05);
  };
  mk(sp.metalBus, vol * (0.6 + deep), pan * 0.3);
  mk(sp.shot, vol * 0.5, pan);
}

// ---- hooks for belt/game.js --------------------------------------------------------------------------------
// Something struck the hull. x, y are in the ship's own frame (lx, ly in game.js's weld branch, or the world
// point turned back into it). E is the energy of the hit in joules. Heard from the side it came from.
export function hit(me, x, y, E = 1e6) {
  if (!S.on || !S.ctx || !S.field) return;
  const L = S.lastL; if (!L || !Number.isFinite(x + y + E)) return;
  const sx = x - L.x, sy = y - L.y, d = Math.max(0.8, Math.hypot(sx, sy));
  const ca = Math.cos(L.a || 0), sa = Math.sin(L.a || 0), pan = clamp((sx * sa - sy * ca) / d, -0.85, 0.85);
  const v = clamp(Math.cbrt(E / 1e6) * 0.4, 0.06, 1.3) / (0.7 + d * 0.05);
  boom(S.ctx, S.ctx.currentTime, E > 1e7 ? 38 : 120, E > 1e7 ? 0.8 : 0.2, v, pan, E > 1e7 ? 1.2 : 0.4);
  S.hull = Math.min(1.4, S.hull + v * 0.5);
  void me;
}
// a door between two rooms moved: the seal lets go, the leaves run back, the latch takes hold
export function doorway(x, y) {
  if (!S.on || !S.ctx || !S.lastL) return;
  const L = S.lastL, sx = x - L.x, sy = y - L.y, d = Math.max(0.6, Math.hypot(sx, sy));
  const ca = Math.cos(L.a || 0), sa = Math.sin(L.a || 0), t = S.ctx.currentTime;
  const p = S.ctx.createStereoPanner(); p.pan.value = clamp((sx * sa - sy * ca) / d, -0.8, 0.8); p.connect(S.space.shot);
  const k = kit(S.ctx, p), v = 1 / (0.8 + d * 0.2);
  k.puff(0.22, 0.09 * v, 900, 2600, 1.4);
  k.blip('sine', 180, 0.09, 0.05 * v, 120);
  k.puff(0.03, 0.07 * v, 2200, 700, 2.5, t + 0.24);
  setTimeout(() => { k.stop(); p.disconnect(); }, 700);
}
// the player left the ship, or died
export function outside() {
  if (!S.on) return;
  S.on = false; rr = SEED;
  if (S.space) S.space.fade(0, 0.35);
  for (const [key, live] of S.live) { live.v.silence(0.2); const v = live; S.live.delete(key); setTimeout(() => { v.k.stop(); v.v.stop(); }, 500); }
  for (const [, v] of S.dying.splice(0)) setTimeout(() => { try { v.synth.g.disconnect(); } catch { /* already gone */ } v.k.stop(); v.v.stop(); }, 500);
  S.field = null; S.look = null; S.pres.clear(); S.steps.clear();
}
export const cpuMs = () => S.ms;
export const voices = () => S.live.size;
// a way into the space and its live voices, for tools/sound-check.mjs
export const space = () => S.space && { shot: S.space.shot, bus: S.space, voices: [...S.live.values()].map(q => q.v) };
// what the module knows about the room right now, for the debug overlay
export const where = () => S.field ? { room: S.field.from && DEF[S.field.from.t].n, air: S.field.air, voices: S.live.size, ms: +S.ms.toFixed(2), heard: S.dbg || [] } : null;
