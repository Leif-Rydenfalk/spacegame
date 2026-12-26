// sim/nuke: a nuclear burst in vacuum, done as the physics and not as a picture of one.
//
// WHY IT IS NOTHING LIKE A BOMB IN AIR. On the ground most of a bomb's energy reaches you as a blast wave,
// because the air soaks up the X-rays within a few metres and re-radiates the heat as a shock. In vacuum there
// is no air, so there is no blast wave, no mushroom and no overpressure at all. What arrives instead is:
//   1. a flash of soft X-rays, about three quarters of the yield, at the speed of light;
//   2. the bomb's own vaporised casing, about a sixth of the yield, as a cloud of metal plasma travelling at
//      1000 to 3000 km/s, so it arrives milliseconds later at a hundred metres and a second later at a thousand
//      kilometres;
//   3. prompt neutrons and gamma rays, about one and a half per cent between them, which pass through metal.
// The X-rays stop in about a micron of steel. They cannot push anything by themselves -- a joule of light
// carries only 3.3 nanonewton-seconds. What pushes is the skin they boil off: the vapour leaves at several
// kilometres a second and the ship takes the recoil. That is ablation, and it is the whole of the mechanical
// effect of a bomb in space.
//
// WHAT THAT MEANS FOR A SHIP. The lit face is melted and blown off; the far face feels nothing directly,
// because a micron of hull is a perfect X-ray shield. The far face is wrecked a different way: the recoil on
// the lit face launches a compression wave that runs through the metal, reflects off the far surface as
// tension, and tears a plate off the back. That is spall, and it is why a bomb that does not touch a ship
// still rips it apart. The crew die from the neutrons and gammas, which the hull barely slows.
//
// Everything here is a pure function of numbers and a lattice. It changes nothing: it returns a list of what
// to do, and the caller applies it. src/matter/law.js is the only source of material constants.

import { LAW } from '../matter/law.js';
import { METAL } from './lattice.js';

export const KT = 4.184e12;                 // joules in a kilotonne of TNT
const TAU = Math.PI * 2;

// ---- how a bomb's energy leaves it, in vacuum ------------------------------------------------------------------
// Glasstone and Dolan, The Effects of Nuclear Weapons (3rd edn, 1977), 1.24 and 2.03-2.05: at high altitude,
// where there is no air to absorb them, 70-80 % of the yield emerges as soft X-rays from the bomb's own glowing
// debris (a few million kelvin, so a spectrum peaking near 1 keV), 15-20 % stays as kinetic energy of that
// debris, about 1 % is prompt neutrons and 0.5 % prompt gamma, and the rest is delayed radiation from the
// fission products. The numbers below are the middle of those bands and they add to one, which is checked.
export const SHARE = { xray: 0.77, debris: 0.175, neutron: 0.010, gamma: 0.005, delayed: 0.040 };
export const DEBRIS_V = 2.0e6;              // m/s, middle of the 1000-3000 km/s band for bomb casing plasma

export function split(J) {
  const o = { J, kt: J / KT };
  for (const k in SHARE) o[k] = J * SHARE[k];
  return o;
}

// ---- what it costs to boil a metal, out of law.js --------------------------------------------------------------
// Heat it from room temperature to melting, melt it, heat the liquid to boiling, boil it. law.js carries every
// one of those four numbers, so none of them is invented here.
export function hvap(a) {
  return a.cp * Math.max(0, a.Tm - 293) + a.Lf + a.cp * Math.max(0, a.Tb - a.Tm) + a.Lv;
}

// ---- how much push a joule of X-rays actually gives --------------------------------------------------------
// The plume carries away mass m per square metre and leaves at speed v. If the absorbed energy F all goes into
// boiling and then into the plume's kinetic energy, m = F / hv and the fastest the plume can leave is
// v = sqrt(2 hv), so the impulse per joule is sqrt(2 / hv). For steel that is 5.0e-4 N s/J, and it is an upper
// bound: a real plume is not one-dimensional, part of the energy stays as heat in the plate, and part is
// re-radiated. The measured value is the momentum coupling coefficient Cm.
//
// SOURCE OF THE CONSTANT, stated because the brief asked for it: C. R. Phipps et al., "Impulse coupling to
// targets in vacuum by KrF, HF and CO2 single-pulse lasers", Journal of Applied Physics 64 (1988) 1083, measure
// Cm for metals in vacuum at 1e-5 to 1e-4 N s/J, peaking near 1e-4 and falling as (I lambda sqrt(tau))^-0.3 once
// the plume starts shielding the surface. Glasstone and Dolan 2.146-2.150 give the same order for X-ray
// blow-off against a structure. EFFICIENCY below is the one free number in this file and it is set so that
// steel comes out at Cm = 1.0e-4 N s/J, the middle of Phipps's band. Changing it changes nothing else.
export const EFFICIENCY = 0.199;

export function coupling(a = LAW.steel) {
  const hv = hvap(a), ve = Math.sqrt(2 * hv), Cm = EFFICIENCY * Math.sqrt(2 / hv);
  // below this fluence the skin is warmed and not boiled, so there is no plume and no push at all. Soft X-rays
  // stop in about a micron of metal, so that micron is what has to reach the boiling point.
  const skin = 1.0e-6, Fth = hv * a.rho * skin;
  return { hv, ve, Cm, Fth, skin, source: 'Phipps et al., J. Appl. Phys. 64 (1988) 1083; Glasstone & Dolan 2.146' };
}

// ---- the sky dims with the square of the distance ------------------------------------------------------------
// The +1 keeps it finite at the burst point itself, where a point source is not a model of anything.
export const fluence = (E, d) => E / (2 * TAU * (d * d + 1));

// ---- what is in the way ----------------------------------------------------------------------------------------
// March the lattice from the burst to a node, cell by cell, and add up the metal crossed. Returns the areal mass
// in kg/m2 and whether the straight line is clear. For X-rays `clear` is the whole answer: a micron stops them,
// so a node behind any live cell is in perfect shadow. For neutrons and gammas the areal mass is what matters.
export function shade(L, lx, ly, tx, ty, stopAt = Infinity) {
  const dx = tx - lx, dy = ty - ly, len = Math.hypot(dx, dy);
  if (!(len > 1e-9)) return { clear: true, kgm2: 0, len: 0, cells: 0 };
  const ux = dx / len, uy = dy / len, h = L.h;
  // a plain stepped march at half a cell: the lattice is coarse and a DDA buys nothing at this size
  const step = h * 0.5, n = Math.min(4096, Math.ceil(len / step));
  let kgm2 = 0, cells = 0, clear = true;
  for (let k = 1; k < n; k++) {
    const t = k * step;
    if (t >= len - h * 0.5) break;                       // the node's own cell is not in its own way
    const i = Math.floor((lx + ux * t - L.x0) / h), j = Math.floor((ly + uy * t - L.y0) / h);
    if (i < 0 || j < 0 || i >= L.nx || j >= L.ny) continue;
    const q = L.cell[j * L.nx + i];
    if (q < 0 || !L.on[q]) continue;
    clear = false; cells++;
    kgm2 += L.m[q] / (h * h) * (step / h);
    if (kgm2 > stopAt) break;
  }
  return { clear, kgm2, len, cells };
}

// how much of a hard ray gets through that much metal. rays.js uses 170 kg/m2 as the halving thickness for hard
// gamma and the same file's HALF is the number this matches; prompt fission neutrons are close enough to it.
export const HALF_GAMMA = 170, HALF_NEUTRON = 150;
export const through = (kgm2, half) => Math.pow(0.5, kgm2 / half);

// ---- the whole event against one ship --------------------------------------------------------------------------
// Returns what to do, and does nothing. The caller applies `kicks` over the next ticks, kills `spall` and `gone`,
// and adds `heat`. Nothing in here touches the lattice.
//
//   L        the ship's lattice
//   lx, ly   where the bomb went off, in the ship's own frame
//   J        yield in joules
//
// The returned `kicks` are (tick time, node, dvx, dvy). Their sum, weighted by node mass, is exactly `impulse`:
// that is checked below and it is the reason the weights are normalised per ray rather than per node.
export function nuke(L, lx, ly, J, o = {}) {
  const Y = split(J), mat = o.material || LAW.steel, C = coupling(mat);
  const lit = [], gone = [], glow = [];
  let impulse = 0, px = 0, py = 0, vaporKg = 0, peakF = 0, peakP = 0, peakT = 0, peakDepth = 0;

  // --- 1. who can see the flash ---------------------------------------------------------------------------
  for (let i = 0; i < L.n; i++) {
    if (!L.on[i]) continue;
    const X = L.X[i] + L.ux[i], Y2 = L.Y[i] + L.uy[i];
    const dx = X - lx, dy = Y2 - ly, d = Math.hypot(dx, dy) || 1e-6;
    const sh = shade(L, lx, ly, X, Y2);
    if (!sh.clear) continue;                               // in the shadow of its own ship: no X-rays at all
    const F = fluence(Y.xray, d);
    if (F <= C.Fth) {                                      // warmed, not boiled: heat only, no push
      lit.push({ i, d, ux: dx / d, uy: dy / d, F, abl: 0, I: 0, heat: F * L.h * L.h * 0.35 });
      continue;
    }
    const A = L.h * L.h;                                   // the cell's own face, seen flat on
    const face = Math.max(0.15, Math.abs(dx / d * (dx / d) + dy / d * (dy / d)));   // 1 for a flat-on cell
    const Fa = F * face;
    const I = C.Cm * Fa * A;                               // newton-seconds into this node
    const mkg = Fa / C.hv * A;                             // kilograms boiled off it
    // the pressure while it lasts: the plume leaves over about the X-ray pulse length, tens of nanoseconds for
    // the flash itself, but the blow-off keeps pushing for roughly the time sound crosses the heated skin
    const tau = o.tau || 1e-7, P = I / (A * tau);
    // TWO TEMPERATURES, AND THEY ARE NOT THE SAME QUESTION.
    // The X-rays stop in a micron. That micron reaches the boiling point and leaves; while it is leaving, the
    // surface sits AT the boiling point, because a surface that is boiling cannot get hotter without boiling
    // faster. That is what glows and it is what the picture must show. The rest of the cell -- a metre and a
    // half of hull in this lattice -- only gets the fraction of the heat that conducted inwards before the
    // plume carried the rest away, and it barely warms. Reporting the second number as "how hot the nuke made
    // the ship" would be honest arithmetic and a false picture, so both are returned and named.
    const heat = Fa * A * 0.35;                            // what stayed in the plate
    const Tbulk = 293 + heat / Math.max(1e-9, L.m[i] * mat.cp);
    const Tsurf = mat.Tb;                                  // ablating, so pinned at the boil
    const depth = mkg / A / mat.rho;                       // metres of metal taken off this face
    lit.push({ i, d, ux: dx / d, uy: dy / d, F: Fa, abl: mkg, I, heat, P, T: Tsurf, Tbulk, depth });
    // what dies is what the energy really reached: a node whose own strength-energy is used up is gone.
    // Anything that is ablating at all glows, at the boil, as brightly as it is losing metal.
    if (heat >= L.e[i]) gone.push(i);
    else glow.push({ i, T: Tsurf, Tbulk, depth, f: Math.min(1, depth / (0.25 * L.h)) });
    impulse += I; px += dx / d * I; py += dy / d * I; vaporKg += mkg;
    if (Fa > peakF) peakF = Fa;
    if (P > peakP) peakP = P;
    if (Tbulk > peakT) peakT = Tbulk;
    if (depth > peakDepth) peakDepth = depth;
  }

  // --- 2. the wave that runs through the metal ----------------------------------------------------------------
  // Each lit cell is the head of a ray going straight away from the bomb. The recoil enters there and travels
  // inward at the plate wave speed. Nodes along that ray get their share later, by how long the wave takes to
  // reach them. The weights along a ray add to one, so the momentum the ship ends with is exactly the impulse
  // the plume gave it -- the wave moves it about inside, it does not make or lose any.
  const speed = (o.speed || METAL.steel.c);                // the lattice's own wave speed, so the game agrees
  const trueSpeed = o.trueSpeed || 5050;                   // what steel really does, and what spall is judged by
  // The tension the reflected wave makes is sigma = rho c u / 2, with u the free-surface velocity. It tears
  // when that passes the metal's dynamic spall strength, about twice its static yield for steel. Judged in REAL
  // units with the real wave speed: the strength of steel is not a thing the game is free to scale.
  const sigSpall = o.spallPa || 2 * mat.Y;
  const uTear = 2 * sigSpall / (mat.rho * trueSpeed);
  const kicks = [], spall = []; let bestU = 0, spallKg = 0, spallP = 0;
  const layer = trueSpeed * (o.tau || 1e-7);               // how thick the wave itself is, in metres of metal
  for (const q of lit) {
    if (!(q.I > 0)) continue;
    const ray = [];
    for (let t = 0; t < 400; t++) {
      const X = L.X[q.i] + L.ux[q.i] + q.ux * t * L.h, Y2 = L.Y[q.i] + L.uy[q.i] + q.uy * t * L.h;
      const i = Math.floor((X - L.x0) / L.h), j = Math.floor((Y2 - L.y0) / L.h);
      if (i < 0 || j < 0 || i >= L.nx || j >= L.ny) break;
      const k = L.cell[j * L.nx + i];
      if (k < 0 || !L.on[k]) { if (ray.length) break; else continue; }
      if (!ray.length || ray[ray.length - 1].k !== k) ray.push({ k, depth: t * L.h });
    }
    if (!ray.length) continue;
    // HOW THE WAVE FADES GOING IN. A plane elastic wave in a plate hardly fades at all over a few metres --
    // steel's attenuation length for a megahertz pulse is tens of metres. What does take energy out of it is
    // each joint it crosses, where part reflects. SPREAD below is the depth over which the ray loses half its
    // height, and it is set to twelve cells, which for this lattice is about twenty metres of hull. The ray
    // stops at the first void anyway, so on a compartmented ship it is only ever a few cells long.
    const SPREAD = (o.spread || 12) * L.h;
    let W = 0;
    for (const r of ray) { r.w = Math.pow(0.5, r.depth / SPREAD); W += r.w; }
    for (const r of ray) {
      const I = q.I * r.w / W, m = L.m[r.k] || 1e-9;
      kicks.push({ t: r.depth / speed, i: r.k, vx: q.ux * I / m, vy: q.uy * I / m, I });
    }
    // --- 3. spall at the back -----------------------------------------------------------------------------
    // HOW THICK THE PIECE THAT COMES OFF IS, AND WHY IT IS NOT A LATTICE CELL.
    // The flash lasts tens of nanoseconds, so the compression wave it launches is a slab only c*tau long --
    // half a millimetre of steel. When that slab reaches the back face it reflects as tension and throws off a
    // layer of its own thickness at twice the particle velocity inside it. The velocity is large exactly
    // because the mass is small: the same impulse spread over half a millimetre instead of a metre and a half
    // is three thousand times the speed. So spall is a thin, fast, glowing sheet off the inside of the plating
    // and NOT the loss of a node. Saying a node dies of spall would be three thousand times too much metal.
    const back = ray[ray.length - 1];
    {
      const Iarr = q.I * Math.pow(0.5, back.depth / SPREAD);     // what is left of the pulse at the back face
      const kgLayer = mat.rho * layer * L.h * L.h;
      const u = 2 * Iarr / Math.max(1e-9, kgLayer);
      const tension = mat.rho * trueSpeed * u / 2;
      if (u > bestU) bestU = u;
      if (tension > sigSpall) {
        spall.push({ i: back.k, speed: u, layer, kg: kgLayer, tension, depth: back.depth,
                     t: back.depth / speed, ux: q.ux, uy: q.uy,
                     killsNode: layer > 0.25 * L.h });
        spallKg += kgLayer; spallP += kgLayer * u;
      }
    }
  }
  kicks.sort((a, b) => a.t - b.t);

  // --- 4. the casing arrives later ----------------------------------------------------------------------------
  // A sixth of the yield is the bomb's own metal, and it is slow enough to see: at a hundred metres it lands
  // 50 microseconds after the flash, at a thousand kilometres half a second after.
  const dBurst = Math.hypot(lx - (o.cx || 0), ly - (o.cy || 0));
  const debris = {
    t: dBurst / DEBRIS_V, v: DEBRIS_V, J: Y.debris,
    fluence: fluence(Y.debris, dBurst),
    // the casing is matter, so it carries real momentum, not just energy: p = 2E/v
    impulsePerM2: 2 * fluence(Y.debris, dBurst) / DEBRIS_V,
  };

  // --- 5. the rays that go through ------------------------------------------------------------------------
  const rads = { neutron: Y.neutron, gamma: Y.gamma, delayed: Y.delayed };

  return {
    yield: Y, coupling: C, lit: lit.length, nodes: L.n,
    impulse, px, py, vaporKg, peakF, peakP, peakT, peakDepth, peakTsurf: lit.some(q => q.abl > 0) ? mat.Tb : 0,
    kicks, spall, debris, rads, gone, glow,
    speed, trueSpeed, waveMs: 1000 * (L.h * Math.sqrt(L.n) / speed),
    spallAt: uTear, spallGot: bestU, spallMargin: bestU / uTear, spallPa: sigSpall,
    spallKg, spallV: spallKg > 0 ? spallP / spallKg : 0, spallLayer: layer,
    // the momentum book, so the caller can see it is exact rather than trust it
    book: (() => { let sx = 0, sy = 0; for (const k of kicks) sx += k.vx * (L.m[k.i] || 0), sy += k.vy * (L.m[k.i] || 0);
                   return { kickPx: sx, kickPy: sy, wantPx: px, wantPy: py,
                            err: Math.hypot(sx - px, sy - py) / Math.max(1e-9, Math.hypot(px, py)) }; })(),
  };
}

// ---- what it does to the people --------------------------------------------------------------------------------
// Neutrons and prompt gamma pass through a hull almost unchanged; it is the mass between a person and the bomb
// that counts and nothing else. A gray is a joule absorbed in a kilogram, and tissue at one to two MeV absorbs
// about 0.0031 m2 per kilogram of what passes through it (NIST mass energy-absorption coefficients for soft
// tissue). Neutrons are counted at a weighting of ten, which is the radiation weighting factor ICRP 103 gives
// fission neutrons, so the answer comes out in sieverts.
export const MU_EN = 0.0031, W_NEUTRON = 10;

export function doseAt(J, d, kgm2 = 0) {
  const Y = split(J);
  const g = fluence(Y.gamma + Y.delayed * 0.5, d) * through(kgm2, HALF_GAMMA);
  const n = fluence(Y.neutron, d) * through(kgm2, HALF_NEUTRON);
  const Gy_g = g * MU_EN, Gy_n = n * MU_EN;
  return { gammaGy: Gy_g, neutronGy: Gy_n, sv: Gy_g + Gy_n * W_NEUTRON, shield: kgm2,
           lethal: Gy_g + Gy_n * W_NEUTRON > 4.5 };          // LD50/60 for whole-body gamma is about 4.5 Sv
}

// ---- the electronics ----------------------------------------------------------------------------------------
// There is no high-altitude EMP here: that needs a magnetic field and an atmosphere to make the Compton current
// turn. What there is instead is the prompt gamma passing through the boxes themselves, which upsets logic and,
// hard enough, kills it. The threshold is taken at 10 Gy for an upset lasting seconds and 1000 Gy for gone for
// good, which is the usual band for unhardened commercial silicon.
export function emp(J, d, kgm2 = 0) {
  const gy = doseAt(J, d, kgm2).gammaGy;
  if (gy < 10) return { out: 0, dead: false, gy };
  return { out: Math.min(60, 2 + 6 * Math.log10(gy / 10)), dead: gy > 1000, gy };
}

// ---- checks ----------------------------------------------------------------------------------------------------
// Every one of these is an identity or a published number, not a taste. selfCheck returns the failures.
export function selfCheck() {
  const bad = [];
  const ok = (name, got, want, tol) => {
    if (!(Math.abs(got - want) <= tol)) bad.push(`${name}: ${got.toExponential(3)} wanted ${want.toExponential(3)} +-${tol.toExponential(1)}`);
  };
  let s = 0; for (const k in SHARE) s += SHARE[k];
  ok('the shares of the yield add to one', s, 1, 1e-12);

  const C = coupling(LAW.steel);
  // the point of EFFICIENCY: steel must land in the middle of Phipps's measured band
  ok('momentum coupling of steel, N s/J', C.Cm, 1.0e-4, 1e-5);
  if (!(C.Cm > 1e-5 && C.Cm < 1e-4 * 1.3)) bad.push('Cm outside the published 1e-5..1e-4 band');
  // energy to boil steel, against the handbook: about 8 MJ/kg
  ok('energy to boil steel, J/kg', C.hv, 7.9e6, 1.2e6);

  // inverse square: twice as far is a quarter as much
  const a = fluence(1e12, 100), b = fluence(1e12, 200);
  ok('inverse square', a / b, 4, 0.01);

  // a kilotonne at a hundred metres: the X-ray fluence a ship sees
  const Y = split(KT), F = fluence(Y.xray, 100);
  ok('1 kt at 100 m, X-ray fluence MJ/m2', F / 1e6, 25.6, 1.0);
  // and the push it gives per square metre, which must be the same two ways round
  ok('impulse per m2 two ways', C.Cm * F, EFFICIENCY * Math.sqrt(2 / C.hv) * F, 1e-9);

  // a bare joule of light pushes with E/c and no more: ablation must beat it by thousands, which is the
  // whole reason a bomb in vacuum does anything mechanical at all
  const photon = 1 / 2.998e8;
  if (!(C.Cm / photon > 1e4)) bad.push('ablation is not beating bare photon pressure: something is wrong');

  // dose falls off the same way and shielding halves it at the stated mass
  const d0 = doseAt(KT, 100, 0), d1 = doseAt(KT, 100, HALF_GAMMA);
  ok('170 kg/m2 halves the gamma', d1.gammaGy / d0.gammaGy, 0.5, 1e-9);

  // the casing arrives after the light, never before
  if (!(100 / DEBRIS_V > 100 / 2.998e8)) bad.push('the debris is outrunning the light');
  return bad;
}
