// belt/nuke3d: what a nuclear burst in vacuum actually looks like, built out of the same numbers as sim/nuke.js.
//
// WHAT IS NOT HERE, AND WHY. No mushroom: a mushroom is hot air rising through cold air and there is no air.
// No shock ring, no dust wave, no orange billowing ball: all of those are air. No flat sprite anywhere, because
// the camera looks straight down and a sprite facing the camera would be the one thing that gives it away.
//
// WHAT IS HERE, IN THE ORDER IT HAPPENS.
//   1. THE FLASH. Three quarters of the yield leaves as soft X-rays at the speed of light. You never see the
//      X-rays -- they are invisible and they are gone -- but you see everything they light, for as long as the
//      bomb's own debris stays hot enough to shine. So the flash is a real point light with real shadows, and
//      its colour runs from blue-white down the blackbody curve. The hard shadows it throws across the hulls
//      are the main thing the eye reads, and they come from the true direction, never from the camera.
//   2. THE SHELL. The bomb's own casing leaves at about 2000 km/s. At the scale of a battle that means it has
//      crossed the whole screen before the next frame is drawn: it is not a thing you can watch. What you CAN
//      watch is the vapour boiled off the ships and rocks that were lit, which leaves at the plume speed out of
//      law.js, a few kilometres a second. So the expanding shell drawn here is the ablation vapour, and it is
//      labelled as such rather than pretended to be the fireball.
//   3. THE JETS. Every lit face is boiling off metal, and that metal leaves along the surface normal away from
//      the bomb. That is the shape the eye should read as "it is being flayed on one side".
//   4. THE DROPLETS. Melted metal thrown off, cooling by radiating: dT/dt = -3 sigma e T^4 / (rho a cp), which
//      is Stefan-Boltzmann for a sphere of radius a. They go from white through orange to dark, and the time
//      that takes is set by their size and not by a taste.
//
// new Nuke3D(THREE, gfx) . fire(x, y, J, t) . frame(t, dt, cam) . dispose()

import { split, coupling, DEBRIS_V, KT } from '../sim/nuke.js';
import { LAW } from '../matter/law.js';

const SIGMA = 5.670374419e-8;
const MAXB = 6, MAXD = 420, MAXJ = 48;

// Planck against the CIE curves, as the single-lobe fits of Wyman, Sloan and Shirley (JCGT 2 (2) 2013).
// Hue only: how bright it is comes from sigma T^4 outside, so the two are never confused.
const BB = /* glsl */`
vec3 bbHue(float T) {
  float t = clamp(T, 900.0, 40000.0);
  // Planck sampled at eight wavelengths is enough for a hue and costs nothing
  vec3 X = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float l = 390.0 + 44.0 * (float(i) + 0.5);
    float lm = l * 1e-9;
    float r = 3.7418e-16 / (pow(lm, 5.0) * (exp(min(80.0, 1.4388e-2 / (lm * t))) - 1.0));
    float x = 1.056 * exp(-0.5 * pow((l - 599.8) / (l < 599.8 ? 37.9 : 31.0), 2.0))
            + 0.362 * exp(-0.5 * pow((l - 442.0) / (l < 442.0 ? 16.0 : 26.7), 2.0));
    float y = 0.821 * exp(-0.5 * pow((l - 568.8) / (l < 568.8 ? 46.9 : 40.5), 2.0))
            + 0.286 * exp(-0.5 * pow((l - 530.9) / (l < 530.9 ? 16.3 : 31.1), 2.0));
    float z = 1.217 * exp(-0.5 * pow((l - 437.0) / (l < 437.0 ? 11.8 : 36.0), 2.0))
            + 0.681 * exp(-0.5 * pow((l - 459.0) / (l < 459.0 ? 26.0 : 13.8), 2.0));
    X += vec3(x, y, z) * r;
  }
  vec3 c = vec3( 3.2406 * X.x - 1.5372 * X.y - 0.4986 * X.z,
                -0.9689 * X.x + 1.8758 * X.y + 0.0415 * X.z,
                 0.0557 * X.x - 0.2040 * X.y + 1.0570 * X.z);
  return max(vec3(0.0), c / max(1e-6, max(c.r, max(c.g, c.b))));
}`;

// the shell: a sphere drawn from the inside out, bright only where the line of sight runs along the thin skin,
// which is what makes a hollow expanding shell read as hollow and not as a ball
const SHELL_V = /* glsl */`
varying vec3 vN; varying vec3 vV;
void main() {
  vN = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const SHELL_F = /* glsl */`
precision highp float;
uniform float uT, uE, uFade;
varying vec3 vN; varying vec3 vV;
${BB}
void main() {
  float d = abs(dot(normalize(vN), normalize(vV)));
  // a thin shell seen edge on has the most matter along the ray: that is the limb, and it is where it glows
  float rim = pow(1.0 - d, 2.4);
  float b = uE * rim * uFade;
  if (b < 0.0025) discard;
  gl_FragColor = vec4(bbHue(uT) * b, 1.0);
}`;

export class Nuke3D {
  constructor(THREE, gfx) {
    this.T = THREE; this.gfx = gfx; this.bursts = [];
    this.g = new THREE.Group(); this.g.renderOrder = 28; (gfx.world || gfx.scene).add(this.g);
    const C = coupling(LAW.steel);
    this.plume = C.ve;                                   // metres a second, straight out of law.js
    this.hv = C.hv;

    // --- the shell ------------------------------------------------------------------------------------------
    this.shellGeo = new THREE.SphereGeometry(1, 40, 24);
    this.shells = Array.from({ length: MAXB }, () => {
      const m = new THREE.ShaderMaterial({
        uniforms: { uT: { value: 9000 }, uE: { value: 1 }, uFade: { value: 1 } },
        vertexShader: SHELL_V, fragmentShader: SHELL_F,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide,
      });
      const q = new THREE.Mesh(this.shellGeo, m); q.frustumCulled = false; q.visible = false;
      this.g.add(q); return q;
    });

    // --- the light that throws the shadows -------------------------------------------------------------------
    this.lights = Array.from({ length: MAXB }, () => {
      const l = new THREE.PointLight(0xdfe8ff, 0, 4000, 2);   // decay 2 is the inverse square, which is the truth
      l.castShadow = true; l.shadow.mapSize.set(1024, 1024); l.shadow.bias = -0.0015;
      l.visible = false; (gfx.world || gfx.scene).add(l); return l;
    });

    // --- the droplets ---------------------------------------------------------------------------------------
    this.dropGeo = new THREE.SphereGeometry(1, 6, 4);
    this.dropMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    this.drops = new THREE.InstancedMesh(this.dropGeo, this.dropMat, MAXD);
    this.drops.frustumCulled = false; this.drops.count = 0;
    this.drops.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.drops.setColorAt(0, new THREE.Color(1, 1, 1));
    this.g.add(this.drops);
    this.D = { n: 0, x: new Float32Array(MAXD), y: new Float32Array(MAXD), vx: new Float32Array(MAXD),
               vy: new Float32Array(MAXD), T: new Float32Array(MAXD), a: new Float32Array(MAXD),
               life: new Float32Array(MAXD) };

    // --- the jets -------------------------------------------------------------------------------------------
    // a cone pointing away from the bomb, standing on the lit face. Cones, not sprites: seen from straight
    // above a cone is still a cone, and it keeps its shape when the camera moves.
    this.jetGeo = new THREE.ConeGeometry(1, 1, 10, 1, true);
    this.jetGeo.translate(0, 0.5, 0);
    this.jets = Array.from({ length: MAXJ }, () => {
      const m = new THREE.MeshBasicMaterial({ color: 0xffd0a0, transparent: true, opacity: 0,
                                              blending: THREE.AdditiveBlending, depthWrite: false,
                                              side: THREE.DoubleSide, toneMapped: false });
      const q = new THREE.Mesh(this.jetGeo, m); q.frustumCulled = false; q.visible = false;
      this.g.add(q); return q;
    });
    this.tmpC = new THREE.Color();
  }

  // x, y where it went off; J its yield in joules; t the world time now.
  // `hits` is optional: [{x, y, r}] of the things near enough to be flayed. Without it the jets are skipped,
  // because this file is not allowed to guess which ships exist.
  fire(x, y, J, t, hits = null) {
    const Y = split(J);
    // the flash is bright for as long as the bomb's own debris is hot. The debris is a few kilograms at tens of
    // millions of kelvin and it thins out as it flies, so the light falls off as its surface cools: a few
    // hundredths of a second at the scale a battle is watched.
    const kt = J / KT, flash = 0.05 + 0.09 * Math.cbrt(Math.max(0.01, kt));
    const b = { x, y, t0: t, J, Y, flash,
                // the shell drawn is the ablation vapour, not the casing: the casing is at 2000 km/s and gone
                v: this.plume, vCasing: DEBRIS_V,
                T0: 2.6e4, r0: Math.max(2, 1.2 * Math.cbrt(Math.max(0.01, kt))),
                life: 2.4 + 1.6 * Math.cbrt(Math.max(0.01, kt)), hits };
    this.bursts.push(b);
    if (this.bursts.length > MAXB) this.bursts.shift();

    // throw droplets: melted metal off the lit faces, at a spread of sizes so they cool at a spread of rates
    const n = Math.min(MAXD - this.D.n, 60 + Math.round(40 * Math.cbrt(Math.max(0.01, kt))));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = this.plume * (0.02 + 0.10 * Math.random());
      const k = this.D.n++;
      this.D.x[k] = x; this.D.y[k] = y;
      this.D.vx[k] = Math.cos(a) * sp; this.D.vy[k] = Math.sin(a) * sp;
      this.D.T[k] = LAW.steel.Tb * (0.9 + 0.8 * Math.random());
      // HOW BIG A DROPLET IS, AND WHY IT MATTERS MORE THAN IT SOUNDS.
      // In vacuum a droplet loses heat only by radiating, and the time that takes is dT/dt = -3 sigma e T^4 /
      // (rho a cp), so it is proportional to the radius. Measured against law.js's steel:
      //     0.04 mm across   white-hot to 1500 K in 0.17 s, dark in 1.4 s
      //        4 mm across   white-hot to 1500 K in 6.6 s,  dark in 56 s
      //       24 mm across   white-hot to 1500 K in 40 s,   dark in 339 s
      // So a centimetre blob of steel thrown off a hull glows for five minutes, and that is not a mistake --
      // there is no air to carry the heat off. Ablation droplets condense out of vapour and are small, tens of
      // microns to a couple of millimetres, which is the range used here: the small ones wink out at once and
      // the few big ones hang there glowing, and that spread is the whole of the look.
      const u = Math.random();
      this.D.a[k] = 2e-5 + 1.4e-3 * u * u * u;
      this.D.life[k] = 0;
    }
    return b;
  }

  frame(t, dt, cam) {
    const T = this.T, h = Math.min(0.05, Math.max(1e-4, dt));
    const mpp = (cam && cam.mpp) || (this.gfx.cam && this.gfx.cam.mpp) || 1;

    // --- the bursts -------------------------------------------------------------------------------------
    for (let b = 0; b < MAXB; b++) {
      const q = this.bursts[b], sh = this.shells[b], li = this.lights[b];
      if (!q) { sh.visible = false; li.visible = false; continue; }
      const age = t - q.t0;
      if (age > q.life) { sh.visible = false; li.visible = false; continue; }

      // the shell: radius from the plume speed, temperature falling as it expands. A gas doing work on nothing
      // and radiating cools as T ~ 1/r^2 for an expanding thin shell of fixed mass, which is what is used.
      const r = q.r0 + q.v * age * 1e-3 * 60;             // the plume in metres a second, shown at game pace
      const Tn = Math.max(900, q.T0 * Math.pow(q.r0 / Math.max(q.r0, r), 2));
      const fade = Math.max(0, 1 - age / q.life);
      sh.visible = true; sh.position.set(q.x, q.y, 0); sh.scale.setScalar(r);
      sh.material.uniforms.uT.value = Tn;
      // how bright: sigma T^4 against the reference the rest of the game is exposed for, and thinner as it grows
      sh.material.uniforms.uE.value = Math.min(6, Math.pow(Tn / 3000, 4) * Math.pow(q.r0 / Math.max(q.r0, r), 1.5));
      sh.material.uniforms.uFade.value = fade * fade;

      // the flash: a real point light, so every hull is lit from the true direction and throws a hard shadow
      const f = Math.exp(-age / q.flash);
      li.visible = f > 0.004;
      if (li.visible) {
        li.position.set(q.x, q.y, 0);
        // the light's reach is where it still beats the sun: sqrt of the ratio of the powers
        li.distance = Math.min(6000, 60 * Math.sqrt(q.J / 1e9));
        li.intensity = f * Math.min(4e4, q.J * 2.5e-9);
        // blue-white at first, then down the curve as the debris cools
        const K = 2.4e4 * Math.pow(Math.max(0.05, f), 0.35);
        li.color.setRGB(1, Math.min(1, 0.72 + K / 9e4), Math.min(1, 0.55 + K / 4.5e4));
      }

      // the jets, if the caller said what is near enough to be flayed
      this.jetsFor(q, age, f);
    }

    // --- the droplets -------------------------------------------------------------------------------------
    // Stefan-Boltzmann on a sphere: dT/dt = -3 sigma e T^4 / (rho a cp). A big drop keeps its heat, a small one
    // goes dark at once, and that spread is the whole look.
    const D = this.D, a = LAW.steel;
    let w = 0;
    for (let i = 0; i < D.n; i++) {
      D.life[i] += h;
      D.x[i] += D.vx[i] * h; D.y[i] += D.vy[i] * h;
      const k = 3 * SIGMA * a.em / (a.rho * D.a[i] * a.cp);
      // the exact step of dT/dt = -k T^4, so a long frame cannot make it go negative
      D.T[i] = D.T[i] / Math.pow(1 + 3 * k * Math.pow(D.T[i], 3) * h, 1 / 3);
      if (D.T[i] < 760 || D.life[i] > 40) {              // below visible red: 760 K is where the eye loses it
        const j = --D.n;
        for (const kk of ['x', 'y', 'vx', 'vy', 'T', 'a', 'life']) D[kk][i] = D[kk][j];
        i--; continue;
      }
      const e = this.drops.instanceMatrix.array, o = w * 16;
      // never smaller than a pixel, or it flickers instead of glowing
      const s = Math.max(D.a[i], mpp * 0.8);
      e[o] = s; e[o + 1] = 0; e[o + 2] = 0; e[o + 3] = 0;
      e[o + 4] = 0; e[o + 5] = s; e[o + 6] = 0; e[o + 7] = 0;
      e[o + 8] = 0; e[o + 9] = 0; e[o + 10] = s; e[o + 11] = 0;
      e[o + 12] = D.x[i]; e[o + 13] = D.y[i]; e[o + 14] = 0.6; e[o + 15] = 1;
      hue(this.tmpC, D.T[i]);
      const b4 = Math.min(5, Math.pow(D.T[i] / 2400, 4));
      this.drops.setColorAt(w, this.tmpC.multiplyScalar(b4));
      w++;
      if (w >= MAXD) break;
    }
    this.drops.count = w;
    if (w) {
      this.drops.instanceMatrix.needsUpdate = true;
      if (this.drops.instanceColor) this.drops.instanceColor.needsUpdate = true;
    }

    while (this.bursts.length && t - this.bursts[0].t0 > this.bursts[0].life + 1) this.bursts.shift();
  }

  // a jet off every lit face: a cone standing on the surface, pointing straight away from the bomb
  jetsFor(q, age, f) {
    let k = this.jetUsed || 0;
    if (age === 0) k = 0;
    if (!q.hits || !q.hits.length) return;
    const C = coupling(LAW.steel);
    for (const o of q.hits) {
      if (k >= MAXJ) break;
      const dx = o.x - q.x, dy = o.y - q.y, d = Math.hypot(dx, dy) || 1;
      const F = q.Y.xray / (12.566 * (d * d + 1));
      if (F <= C.Fth) continue;                          // not boiling: no jet, and that is the point
      const ux = dx / d, uy = dy / d;
      const j = this.jets[k++];
      // it stands on the side of the thing that faces the bomb and points back at it
      const rr = o.r || 4, sx = o.x - ux * rr, sy = o.y - uy * rr;
      const len = Math.min(140, rr * (0.8 + 3.4 * Math.log10(1 + F / C.Fth))) * Math.max(0, 1 - age / 0.7);
      if (len < 0.4) { j.visible = false; continue; }
      j.visible = true;
      j.position.set(sx, sy, 0.4);
      j.scale.set(rr * 0.55, len, rr * 0.55);
      // the cone's own axis is +y, so turn it to face the bomb
      j.quaternion.setFromUnitVectors(new this.T.Vector3(0, 1, 0), new this.T.Vector3(-ux, -uy, 0));
      j.material.opacity = Math.min(0.9, 0.22 + 0.5 * f);
      hue(j.material.color, Math.max(1800, LAW.steel.Tb * (0.7 + 1.6 * f)));
    }
    for (let i = k; i < MAXJ; i++) this.jets[i].visible = false;
    this.jetUsed = k;
  }

  dispose() {
    this.shellGeo.dispose(); this.dropGeo.dispose(); this.jetGeo.dispose(); this.dropMat.dispose();
    for (const s of this.shells) { s.material.dispose(); s.removeFromParent(); }
    for (const j of this.jets) { j.material.dispose(); j.removeFromParent(); }
    for (const l of this.lights) l.removeFromParent();
    this.drops.dispose(); this.drops.removeFromParent();
    this.g.removeFromParent(); this.bursts.length = 0; this.D.n = 0;
  }
}

// the same blackbody hue as the shader, on the CPU, for the droplets and the jets
function hue(c, T) {
  const t = Math.min(40000, Math.max(900, T)) / 100;
  // Tanner Helland's fit to the Planckian locus, which is the usual one and good to a few per cent in sRGB
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.7 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); b = 255; }
  c.setRGB(Math.min(1, Math.max(0, r / 255)), Math.min(1, Math.max(0, g / 255)), Math.min(1, Math.max(0, b / 255)));
  return c;
}
