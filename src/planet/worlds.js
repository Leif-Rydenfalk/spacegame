// planet/worlds: how to build a world out of the one material solver, and what a world is supposed to weigh.
//
// THE PLANE. The game is a slice. src/gpu/mpm.wgsl.js already decided the honest thing about gravity in a slice:
// it uses the 3D law, G*M/r^2, between lumps of matter lying in the plane, because the plane is a cut through a
// real body and we want the pull the real body would have. A planet here is therefore a DISC of matter of some
// slab thickness t, pulled by the 3D law. A disc is not a sphere and never will be, so the recipe below does the
// only honest thing available: it picks t so that the disc's own surface gravity is the real planet's surface
// gravity, and then reports every other number (mass, central pressure, escape speed) as what the disc actually
// has, next to what the real planet has. Nothing is quietly fudged.
//
// WHY THE STRUCTURE IS SOLVED ON THE CPU FIRST. A planet dropped in at its uncompressed density falls in on
// itself at several km/s and the first thing you see is a bounce, not a world. So the radial structure is solved
// here, in the same gravity law and the same equation of state the GPU kernel uses, and the body is built at the
// radii that relax to the wanted ones. What is left is a short damped settle, not a collapse.
//
// WHAT IS WRONG WITH IT TODAY, SAID OUT LOUD. The kernel's volumetric law is the Hencky elastic one,
// P = -(lambda+mu) ln(J) / J in plane strain. That is a straight line through the origin in log strain and it is
// far too soft at planet-centre pressures: Earth's centre is 364 GPa at J about 0.60, and this law with rock's
// own moduli gives 41 GPa there. `stiff` is therefore raised per world so that the compression at the central
// pressure comes out near the real one, and the price (a crust several times too stiff) is printed. The real fix
// is src/matter/law.js pressure(), which is the Murnaghan cold curve plus Grueneisen heat and lands within 10 %
// of PREM; that change has been asked of the kernel's owner.

import { MATERIALS, G_SI } from '../gpu/mpm.js';
import { LAW } from '../matter/law.js';

export const RE = 6.371e6;              // Earth's radius, m
export const ME = 5.972e24;             // Earth's mass, kg
export const GE = 9.820;                // Earth's mean surface gravity, m/s2
export const PC_EARTH = 364e9;          // Earth's central pressure, PREM, Pa

// ---- the kernel's equation of state, mirrored exactly ------------------------------------------------------------
// mpm.wgsl.js stress(): eps = log(principal stretches), tau = 2 mu eps + lambda tr(eps), Cauchy = tau / J.
// Under pure compression in the plane both stretches are sqrt(J), so the in-plane pressure is
//   P = -(mu + lambda) ln(J) / J
// and the density is rho0 / J. `stiff` multiplies Young's modulus, so it multiplies mu and lambda together.
export function moduli(name, stiff = 1) {
  const m = MATERIALS[name];
  const E = m.E * stiff, nu = m.nu;
  const mu = E / (2 * (1 + nu)), lam = E * nu / ((1 + nu) * (1 - 2 * nu));
  return { mu, lam, k2: mu + lam, rho0: m.rho, c: Math.sqrt((lam + 2 * mu) / m.rho) };
}
export const pressureOfJ = (k2, J) => -k2 * Math.log(J) / J;
// THE WALL. d/dJ of -k2 ln(J)/J is -k2 (1 + ln J)/J^2, which is zero at J = 1/e. So this law has a HIGHEST
// pressure it can ever hold up, P_max = e * (lambda + mu), reached at a compression of 2.718. Squeeze harder and
// the pressure it returns goes DOWN, which is unconditional collapse. For the kernel's rock, lambda + mu is
// 48.0 GPa, so P_max = 130 GPa. Earth's centre is 364 GPa. A planet cannot stand up in this law at its own size
// unless `stiff` is raised to at least 364/(e*48) = 2.79, and in practice more, because the margin also has to
// beat the runaway: the weight a layer must carry grows like rho^2, i.e. like 1/J^2, and that is steeper than
// -ln(J)/J everywhere past J = 1/e.
export const pMaxOf = k2 => Math.E * k2;
// invert P -> J on the stable branch, J in [1/e, 1]. Returns null above the wall.
export function jOfPressure(k2, P) {
  if (P <= 0) return 1;
  if (P >= pMaxOf(k2)) return null;
  let lo = 1 / Math.E, hi = 1;
  for (let i = 0; i < 60; i++) { const m = 0.5 * (lo + hi); if (pressureOfJ(k2, m) > P) lo = m; else hi = m; }
  return 0.5 * (lo + hi);
}

// What `stiff` has to be for a material to sit at compression Jwant when it carries pressure P.
export const stiffFor = (name, P, Jwant) => P * Jwant / (-Math.log(Jwant) * moduli(name, 1).k2);

// ---- the gravity of a disc, in the law the kernel actually uses ---------------------------------------------------
// The radial field in the plane of an axisymmetric disc of surface density sigma(r) = rho(r) * t, from the 3D
// kernel G m / r^2 with the softening length the solver uses:
//   g(r) = G t int_0^R int_0^2pi rho(s) (s cos th - r) s dth ds / (r^2 + s^2 - 2 r s cos th + eps^2)^(3/2)
// Positive g points inward (towards the centre); the sign is handled by the caller.
// IT IS SCALE FREE, which is what makes this cheap enough to run on the page. Put every length in units of the
// disc's radius: g = G * t * rho * (a pure number). So the double integral is done ONCE, as a matrix, and every
// world of every size and every slab thickness afterwards is one matrix times the density profile.
//   g_i = G t sum_j K[i][j] rho_j
const KCACHE = new Map();
export function discKernel(uAt, nr, nth, epsFrac) {
  const key = `${uAt.length}|${uAt[0]}|${uAt[uAt.length - 1]}|${nr}|${nth}|${epsFrac}`;
  const hit = KCACHE.get(key);
  if (hit) return hit;
  const n = uAt.length, K = new Float64Array(n * nr);
  const dth = 2 * Math.PI / nth, du = 1 / nr, e2 = epsFrac * epsFrac;
  const cos = new Float64Array(nth);
  for (let k = 0; k < nth; k++) cos[k] = Math.cos((k + 0.5) * dth);
  for (let i = 0; i < n; i++) {
    const ui = uAt[i];
    for (let j = 0; j < nr; j++) {
      const uj = (j + 0.5) * du;
      let s = 0;
      for (let k = 0; k < nth; k++) {
        const c = cos[k];
        const d2 = ui * ui + uj * uj - 2 * ui * uj * c + e2;
        s += (uj * c - ui) / (d2 * Math.sqrt(d2));
      }
      K[i * nr + j] = -s * uj * du * dth;         // inward-positive, per unit of G*t*rho
    }
  }
  KCACHE.set(key, K);
  return K;
}
// g at the points the kernel was built for, for a density profile on the nr normalised shells
export function applyKernel(K, nr, rho, t) {
  const n = K.length / nr, g = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const b = i * nr;
    for (let j = 0; j < nr; j++) s += K[b + j] * rho[j];
    g[i] = G_SI * t * s;
  }
  return g;
}

// ---- the radial structure -----------------------------------------------------------------------------------------
// Layers are given by the radius they are wanted at AFTER settling, inner first:
//   [{ mat:'ironrock', r: 3.48e6 }, { mat:'rock', r: 6.0e6 }, { mat:'basalt', r: 6.371e6 }]
// Solved on a fixed radial grid: rho -> g -> P (integrated in from zero at the surface) -> rho, under-relaxed.
// Returns the compressed profile plus the UNCOMPRESSED radii to build at, which is what `add` needs.
export function structure(layers, opts = {}) {
  const nr = opts.nr || 180;
  const stiff = opts.stiff || 1;
  const R = layers[layers.length - 1].r;
  const t = opts.thickness;
  const eps = opts.soft === undefined ? R * 0.02 : opts.soft;
  const r = new Float64Array(nr), rho = new Float64Array(nr), P = new Float64Array(nr), J = new Float64Array(nr);
  const lay = new Int32Array(nr);
  const k2 = layers.map(l => moduli(l.mat, stiff).k2);
  const rho0 = layers.map(l => MATERIALS[l.mat].rho);
  for (let i = 0; i < nr; i++) {
    r[i] = R * (i + 0.5) / nr;
    let L = 0; while (L < layers.length - 1 && r[i] > layers[L].r) L++;
    lay[i] = L; rho[i] = rho0[L]; J[i] = 1;
  }
  const nth = opts.nth || 128, epsFrac = eps / R;
  const uIn = new Float64Array(nr); for (let i = 0; i < nr; i++) uIn[i] = (i + 0.5) / nr;
  const Kin = discKernel(uIn, nr, nth, epsFrac);
  let g = null, over = false;
  for (let it = 0; it < (opts.iters || 24); it++) {
    over = false;
    g = applyKernel(Kin, nr, rho, t);
    // integrate the weight inward from the surface, where the pressure is zero
    P[nr - 1] = rho[nr - 1] * g[nr - 1] * (R - r[nr - 1]);
    for (let i = nr - 2; i >= 0; i--) {
      const dr = r[i + 1] - r[i];
      P[i] = P[i + 1] + 0.5 * (rho[i] * g[i] + rho[i + 1] * g[i + 1]) * dr;
    }
    let move = 0;
    for (let i = 0; i < nr; i++) {
      let Ji = jOfPressure(k2[lay[i]], Math.max(0, P[i]));
      if (Ji === null) { over = true; Ji = 1 / Math.E; }    // past the wall: nothing holds it up
      const want = rho0[lay[i]] / Ji;
      move = Math.max(move, Math.abs(want - rho[i]) / want);
      rho[i] += 0.5 * (want - rho[i]);                      // under-relaxed, or it rings
      J[i] = rho0[lay[i]] / rho[i];
    }
    if (move < 1e-5) break;
  }
  // masses, surface gravity, escape speed
  let M = 0; const mLay = new Float64Array(layers.length);
  for (let i = 0; i < nr; i++) {
    const r0 = i === 0 ? 0 : 0.5 * (r[i] + r[i - 1]);
    const r1 = i === nr - 1 ? R : 0.5 * (r[i] + r[i + 1]);
    const dm = Math.PI * (r1 * r1 - r0 * r0) * rho[i] * t;
    M += dm; mLay[lay[i]] += dm;
  }
  // Escape speed from the rim: twice the work done climbing out. The disc integral is used out to 4 R, where it
  // has already fallen onto the monopole to better than a per cent, and G M / r^2 past that.
  let esc = 0;
  {
    const nOut = 48, near = 4;                             // out to 4 radii, where the monopole is good to a per cent
    const uo = new Float64Array(nOut);
    for (let i = 0; i < nOut; i++) uo[i] = Math.pow(near, i / (nOut - 1));
    const go = applyKernel(discKernel(uo, nr, 96, epsFrac), nr, rho, t);
    let w = 0;
    for (let i = 0; i < nOut - 1; i++) w += 0.5 * (go[i] + go[i + 1]) * (uo[i + 1] - uo[i]) * R;
    w += G_SI * M / (near * R);                            // the rest of the way, from 4 R to infinity
    esc = Math.sqrt(2 * Math.max(0, w));
  }
  const gs = g[nr - 1];
  // uncompressed radii: the same mass at the reference density
  const r0s = []; let acc = 0;
  for (let L = 0; L < layers.length; L++) { acc += mLay[L] / (Math.PI * rho0[L] * t); r0s.push(Math.sqrt(acc)); }
  return { r, rho, P, J, g, lay, R, t, stiff, mass: M, massLayer: Array.from(mLay), gSurface: gs, escape: esc,
           Pc: P[0], rhoC: rho[0], build: r0s, layers, collapsed: over,
           pMax: layers.map((l, i) => pMaxOf(k2[i])) };
}
// Pick the slab thickness that gives a wanted surface gravity. One unknown, one target, and g is very nearly
// linear in t (it is exactly linear before compression feeds back), so three secant steps are plenty.
export function fitThickness(layers, wantG, opts = {}) {
  // g rises with t, so bisect. A secant walks straight off the wall above, because past it g is a step.
  let lo = 1e3, hi = 1e9, best = null;
  for (let i = 0; i < 34; i++) {
    const t = Math.sqrt(lo * hi);
    const s = structure(layers, { ...opts, thickness: t });
    if (s.gSurface < wantG) lo = t; else hi = t;
    best = s;
    if (Math.abs(s.gSurface - wantG) < 1e-3 * wantG && !s.collapsed) break;
  }
  const s = structure(layers, { ...opts, thickness: Math.sqrt(lo * hi) });
  return s.collapsed ? Object.assign(s, { warn: 'past the pressure wall of the kernel law: raise stiff' }) : s;
}

// ---- turning a profile into matter ----------------------------------------------------------------------------
// An annulus as one simple polygon: out along the outer rim, back along the inner one, with a hairline seam.
// The even-odd test in mpm.js `add` fills exactly the ring.
export function ring(cx, cy, rIn, rOut, n = 128) {
  const p = [];
  for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2; p.push(cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut); }
  if (rIn > 0) for (let i = n; i >= 0; i--) { const a = i / n * Math.PI * 2; p.push(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn); }
  return p;
}

// Temperature down a world: a plain two-point profile between the surface and the centre. The kernel carries
// temperature but does not yet let it soften anything, so this is for the drawing and the readouts.
export const tempAt = (x, Tc, Ts) => Ts + (Tc - Ts) * (1 - x) * (1 + 0.6 * (1 - x));

// Build one world into a solver. Returns what was built, for the books.
//   S         the mpm solver
//   s         a structure() result
//   at        [x, y] centre
//   vel       [vx, vy]
//   part      part id, so readback() reports this world on its own
//   rings     how many annuli to cut it into (each gets its own temperature)
export function build(S, s, { at = [0, 0], vel = [0, 0], spin = 0, part = 0, rings = 26, Tc = 5200, Ts = 290 } = {}) {
  const R0 = s.build[s.build.length - 1];
  let made = 0;
  const out = [];
  for (let L = 0; L < s.layers.length; L++) {
    const a = L === 0 ? 0 : s.build[L - 1], b = s.build[L];
    const k = Math.max(1, Math.round(rings * (b - a) / R0));
    for (let i = 0; i < k; i++) {
      const r0 = a + (b - a) * i / k, r1 = a + (b - a) * (i + 1) / k;
      const T = tempAt(0.5 * (r0 + r1) / R0, Tc, Ts);
      const n = Math.max(48, Math.min(256, Math.round(r1 / R0 * 220)));
      made += S.add(ring(at[0], at[1], r0, r1, n), s.layers[L].mat, part, vel, { spin, temperature: T, jitter: 0.35 });
      out.push({ mat: s.layers[L].mat, r0, r1, T });
    }
  }
  return { made, rings: out, R0, centre: at.slice(), vel: vel.slice(), part };
}

// One solver has ONE slab thickness, so a second world in the same scene cannot have its own. Pick its radius
// instead, so that its mass is the share of the first world's that the real pair has. In a slice mass goes as
// R^2, not R^3, so a body of a given mass is smaller here than its real counterpart, and that is said out loud
// wherever a scene is set up.
export function fitRadius(mkLayers, wantMass, t, opts = {}) {
  let lo = 1e4, hi = 3e7, s = null;
  for (let i = 0; i < 28; i++) {
    const R = Math.sqrt(lo * hi);
    s = structure(mkLayers(R), { ...opts, thickness: t });
    if (s.mass < wantMass) lo = R; else hi = R;
  }
  return structure(mkLayers(Math.sqrt(lo * hi)), { ...opts, thickness: t });
}

// ---- recipes ------------------------------------------------------------------------------------------------------
// Earth and Theia at the canonical sizes. Core fraction 0.546 of the radius is Earth's own (3480 of 6371 km).
export function earth(opts = {}) {
  const R = opts.R || RE, f = opts.coreFrac || 0.546;
  const layers = [{ mat: 'core', r: R * f }, { mat: 'mantle', r: R * 0.985 }, { mat: 'basalt', r: R }];
  return fitThickness(layers, opts.g || GE, opts);
}
// Theia: Mars-sized, 0.53 Earth radii, surface gravity 3.7 m/s2
export function theia(opts = {}) {
  const R = opts.R || RE * 0.53, f = opts.coreFrac || 0.50;
  const layers = [{ mat: 'core', r: R * f }, { mat: 'mantle', r: R * 0.98 }, { mat: 'basalt', r: R }];
  return fitThickness(layers, opts.g || 3.72, opts);
}
export function moonWorld(opts = {}) {
  const R = opts.R || 1.737e6;
  const layers = [{ mat: 'core', r: R * 0.2 }, { mat: 'mantle', r: R * 0.97 }, { mat: 'basalt', r: R }];
  return fitThickness(layers, opts.g || 1.62, opts);
}

// ---- two bodies on a collision course --------------------------------------------------------------------------
// Given what the pair is to do AT CONTACT -- the speed and the angle between the line of centres and the relative
// velocity -- back the pair off to a starting separation and give each body its share of the relative motion about
// the common centre of mass. Energy and angular momentum of the two-body problem do the work:
//   v(d)^2 = vc^2 + 2 G M (1/d - 1/dc),    L = dc vc sin(theta) = d v sin(phi)
// The masses are the DISC masses, which is what the solver will actually feel.
export function approach(m1, m2, R1, R2, vContact, angleDeg, sep = 1.6) {
  const M = m1 + m2, dc = R1 + R2, d = sep * dc, th = angleDeg * Math.PI / 180;
  const v2 = vContact * vContact + 2 * G_SI * M * (1 / d - 1 / dc);
  if (!(v2 > 0)) throw new Error('that contact speed cannot be reached from ' + sep + ' contact radii: the pair is bound and turns around first');
  const v = Math.sqrt(v2);
  const L = dc * vContact * Math.sin(th);
  const sinPhi = Math.min(1, L / (d * v));
  const vt = v * sinPhi, vr = -v * Math.sqrt(Math.max(0, 1 - sinPhi * sinPhi));
  // body 1 sits left of the centre of mass, body 2 right of it, closing along x with the transverse part on y
  const f1 = m2 / M, f2 = m1 / M;
  return {
    d, v, angle: angleDeg, vContact,
    a: { at: [-d * f1, 0], vel: [-vr * f1, -vt * f1] },
    b: { at: [+d * f2, 0], vel: [+vr * f2, +vt * f2] },
    L, note: `${(v / 1000).toFixed(2)} km/s at ${(d / 1e6).toFixed(2)} Mm, closing to ${(vContact / 1000).toFixed(2)} km/s at contact`,
  };
}

// ---- the honest comparison table -----------------------------------------------------------------------------
export function report(s, name = 'world') {
  const Jc = s.J[0];
  const real = name === 'earth' ? { M: ME, Pc: PC_EARTH, g: GE, esc: 11186, rhoC: 13090 } : null;
  const o = {
    name, R_km: s.R / 1000, slab_km: s.t / 1000, mass: s.mass, gSurface: s.gSurface, escape: s.escape,
    Pc: s.Pc, rhoCentre: s.rhoC, Jcentre: Jc, stiff: s.stiff,
    massLayer: s.massLayer, coreFrac: s.massLayer[0] / s.mass,
  };
  if (real) {
    o.vsEarth = {
      massRatio: s.mass / real.M, PcRatio: s.Pc / real.Pc, gErr: s.gSurface / real.g - 1,
      escErr: s.escape / real.esc - 1, rhoCentreRatio: s.rhoC / real.rhoC,
    };
  }
  return o;
}
