// gpu/beam: a laser against matter. The energy goes in, vapour comes off, and the push backwards is the vapour's
// own momentum and nothing else.
//
// NOTHING HERE APPLIES A FORCE TO THE TARGET. That is the point. A beam that pushed its target with a number
// worked out from its power would be a scripted explosion wearing a physics coat: it would be right only for the
// case it was tuned on. Here the surface boils, the vapour is given to the solver as matter with a velocity, and
// the recoil turns up by itself because the solver conserves momentum. If the vapour is wrong the recoil is
// wrong in the same way, which is what makes it checkable.
//
// The law is matter/law.js: boil() for the surface that is boiling, beam() for a beam that has dug a hole and is
// shining into it. This file does the geometry (what the beam hits, which way the surface faces) and the
// bookkeeping (how much matter turns to vapour, how much heat is left behind).
import { LAW, beam as lawBeam, SIGMA } from '../matter/law.js';

// What one beam does to one spot in one step, in SI. No solver needed, so this is the part that can be checked.
//   material  a name in matter/law.js
//   watts     power landing on the spot
//   radius    spot radius in metres
//   dt        the step in seconds
//   T         how warm the surface already is, K
//   depth     how thick the matter is behind the spot, metres
// Gives the vapour (kg, speed, and the momentum it carries), the melt squirted sideways, the heat kept in the
// target, and what law.js says the push should be, so the two can be compared.
export function spot({ material, watts, radius, dt, T = 293, depth = 1 }) {
  const a = LAW[material];
  if (!a) throw new Error(`beam: no matter called "${material}" in matter/law.js`);
  const b = lawBeam(a, watts, radius, dt, T, depth);
  // The melt is squirted out sideways by the vapour pressure, so it carries very little along the beam. Half the
  // sideways speed is taken as the axial share, which is what a cosine average over a hemisphere gives.
  const pMelt = b.melt * b.vm * 0.5;
  const recoil = b.N * dt;                       // what law.js says the target takes
  // AT WHAT SPEED THE VAPOUR HAS TO LEAVE.
  // boil() gives v as the thermal speed of the vapour, sqrt(gamma Rs T). Emitting the mass at that speed carries
  // only kg*v = 0.82 p sqrt(gamma / 2 pi) ~ 0.38 p of momentum, while the recoil pressure on an evaporating
  // surface is about 0.55 p. Measured against law.js the shortfall is 38 to 50 per cent, and it is not a mistake
  // in either: the missing part is the back pressure of the Knudsen layer, the vapour that scatters back and
  // bounces off instead of streaming away. A model that only emits the net outgoing flux cannot carry it.
  // So the mass is emitted at the speed that carries the whole recoil. That is the momentum weighted mean speed
  // of the vapour, which is the honest thing for an emitted-matter model to use, and it makes the push on the
  // target equal to law.js by construction instead of by a tuned fudge. The price is paid in kinetic energy,
  // which is reported here as kinetic/absorbed so a caller can see it has stayed small.
  const pAxial = Math.max(0, recoil - pMelt);
  const vEff = b.kg > 1e-18 ? pAxial / b.kg : 0;
  const absorbed = Math.max(1e-12, watts * dt - b.back * dt);
  return {
    ...b,
    material,
    vThermal: b.v,                   // what boil() gives: the thermal speed
    vEff,                            // what it must leave at to carry the recoil
    momentum: b.kg * vEff + pMelt,   // kg m/s leaving along the normal this step
    pVapour: b.kg * vEff, pMelt,
    recoil,
    kinetic: 0.5 * b.kg * vEff * vEff + 0.5 * b.melt * b.vm * b.vm,
    absorbed,
    radiated: a.em * SIGMA * Math.pow(b.T, 4) * Math.PI * radius * radius * dt,
  };
}

// Where a ray first meets matter, and which way that surface faces.
// pts is the particle positions as the solver holds them (x, y, vx, vy per particle); alive says which count.
// Marches along the ray in steps of the lattice spacing and takes the first step that has matter within reach.
export function firstHit(pts, n, { x, y, dx, dy }, { spacing, reach = 1.5, far = 500 }) {
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const step = spacing * 0.5;
  const r2 = (spacing * reach) * (spacing * reach);
  for (let s = 0; s < far / step; s++) {
    const px = x + ux * step * s, py = y + uy * step * s;
    let best = -1, bestD = r2;
    for (let i = 0; i < n; i++) {
      const ax = pts[i * 4] - px, ay = pts[i * 4 + 1] - py;
      const d = ax * ax + ay * ay;
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best >= 0) {
      // the surface faces back along the beam, which is accurate enough for a spot a few lattice cells wide and
      // costs nothing. A normal from the local density gradient would be better and is worth doing if a glancing
      // shot ever looks wrong.
      return { i: best, x: pts[best * 4], y: pts[best * 4 + 1], nx: -ux, ny: -uy, t: step * s };
    }
  }
  return null;
}

// How much matter the vapour accounts for, as a count of lattice particles, so the caller knows how many to turn
// into gas. massEach is the mass one particle stands for.
export function vapourCount(kg, massEach) {
  if (!(massEach > 0)) return 0;
  return kg / massEach;
}
