// belt/robots3d: the robots as real solid models, built the same way sim/rounds.js parts are in rounds3d.js.
// One unit-sized model per kind of part, and a robot is drawn part by part out of its own parts list, so a
// nozzle that has been shot away is simply not drawn and an arm that is gone leaves a stump. Nothing here knows
// about damage as a flag; it draws what the simulation says is still on the robot.
//
// Everything is instanced. One mesh per part kind, one matrix per copy, so sixty-four robots with twenty parts
// each are about twenty draw calls and not thirteen hundred.
import { Geo, one } from '3d-ui';
import { armPoints } from '../sim/robots.js';

const TAU = Math.PI * 2;
const W = [0.78, 0.76, 0.70], K = [0.05, 0.052, 0.058], S = [0.56, 0.57, 0.60], O = [0.80, 0.17, 0.03];
const GOLD = [0.76, 0.6, 0.18], BLUE = [0.16, 0.38, 0.62], HOSE = [0.13, 0.13, 0.15];

// ---- one model for each part, a metre in its longest direction -------------------------------------------------
export const PIECE = {
  // the body: a box frame with corner posts and a skin, so it reads as built rather than moulded
  // an open truss you can look into: four longerons, ribs, a skinned nose with the computer behind it, a battery slab, plates with stripes, hoses
  frame: g => {
    const y = 0.27, z = 0.17; g.mat(S, 0.42, 0.75); for (const a of [-y, y]) for (const b of [-z, z]) g.rod([-0.5, a, b], [0.42, a, b], 0.022, 0.022, 8, 0);
    for (let i = 0; i <= 5; i++) { const x = -0.5 + i * 0.184; for (const b of [-z, z]) g.rod([x, -y, b], [x, y, b], 0.014, 0.014, 6, 0); for (const a of [-y, y]) { g.rod([x, a, -z], [x, a, z], 0.014, 0.014, 6, 0); if (i < 5) g.rod([x, a, i % 2 ? z : -z], [x + 0.184, a, i % 2 ? -z : z], 0.011, 0.011, 6, 0); } if (i < 5 && i !== 2) g.rod([x, i % 2 ? y : -y, z], [x + 0.184, i % 2 ? -y : y, z], 0.011, 0.011, 6, 0); }
    g.mat(W, 0.5, 0.25); g.box(0.4, 0, 0.0, 0.2, 0.62, 0.4); g.box(0.27, 0, 0.175, 0.1, 0.46, 0.05); g.mat(O, 0.5, 0.2); g.box(0.4, 0, 0.206, 0.05, 0.6, 0.012); g.mat(K, 0.5, 0.4); for (const a of [-0.2, 0.2]) g.box(0.43, a, 0.206, 0.09, 0.1, 0.014);
    for (const a of [-1, 1]) { g.mat(W, 0.5, 0.25); g.box(-0.05, a * 0.305, 0, 0.36, 0.03, 0.26); g.mat(K, 0.6, 0.2); for (let i = 0; i < 4; i++) g.box(-0.17 + i * 0.08, a * 0.322, 0, 0.03, 0.006, 0.24); g.mat(O, 0.5, 0.2); g.box(-0.38, a * 0.3, 0.08, 0.2, 0.05, 0.12); }
    g.mat(HOSE, 0.8, 0.05); for (const a of [-0.12, -0.05, 0.1]) { g.rod([-0.42, a, z + 0.03], [0.0, a * 1.3, z + 0.045], 0.014, 0.014, 6); g.rod([0.0, a * 1.3, z + 0.045], [0.25, a * 0.6, z + 0.05], 0.014, 0.014, 6); }
    g.mat(GOLD, 0.35, 0.7); g.box(-0.3, 0.1, z + 0.02, 0.16, 0.14, 0.05); g.mat(S, 0.3, 0.85); g.rod([-0.5, 0, 0], [-0.56, 0, 0], 0.13, 0.16, 18, 0); g.mat([1, 0.75, 0.3], 0.2, 0, 3); for (const a of [-0.24, 0.24]) g.box(0.502, a, 0.06, 0.008, 0.07, 0.05); g.mat([1, 0.1, 0.05], 0.2, 0, 4); g.ball(-0.46, 0.27, 0.2, 0.018, 8);
  },
  tank: g => { g.mat([0.86, 0.86, 0.88], 0.25, 0.5); g.rod([-0.42, 0, 0], [0.42, 0, 0], 0.26, 0.26, 18);
    g.ball(-0.42, 0, 0, 0.26, 14); g.ball(0.42, 0, 0, 0.26, 14);
    g.mat(K, 0.5, 0.6); for (const x of [-0.2, 0.2]) g.rod([x, 0, 0], [x, 0, 0.001], 0.268, 0.268, 18, 0); },
  power: g => { g.mat(BLUE, 0.4, 0.3); g.box(0, 0, 0, 0.8, 0.5, 0.34);
    g.mat(GOLD, 0.35, 0.6); for (let i = 0; i < 4; i++) g.rod([-0.3 + i * 0.2, -0.25, 0.1], [-0.3 + i * 0.2, 0.25, 0.1], 0.04, 0.04, 8); },
  brain: g => { g.mat(W, 0.4, 0.25); g.box(0, 0, 0, 0.6, 0.5, 0.26);
    g.mat([0.1, 0.33, 0.2], 0.5, 0.2); g.box(0, 0, 0.14, 0.42, 0.36, 0.03);
    g.mat(K, 0.4, 0.5); for (let i = 0; i < 6; i++) g.box(-0.14 + (i % 3) * 0.14, i < 3 ? -0.12 : 0.12, 0.17, 0.08, 0.16, 0.06); },
  eye: g => { g.mat(K, 0.35, 0.45); g.rod([0, 0, 0], [0.26, 0, 0], 0.17, 0.14, 16);
    g.mat([0.2, 0.7, 0.9], 0.06, 0.15, 0.35); g.ball(0.27, 0, 0, 0.11, 12);
    g.mat(S, 0.4, 0.7); g.rod([-0.1, 0, 0], [0, 0, 0], 0.19, 0.19, 16, 0); },
  // a nozzle points along +x; the bell and the little valve block behind it
  nozzle: g => { g.mat(S, 0.35, 0.8); g.rod([0, 0, 0], [0.22, 0, 0], 0.055, 0.12, 14, 0);
    g.mat(K, 0.45, 0.6); g.box(-0.08, 0, 0, 0.16, 0.13, 0.13);
    g.mat(HOSE, 0.75, 0.1); g.rod([-0.16, 0, 0], [-0.08, 0, 0], 0.03, 0.03, 8, 0); },
  // arm pieces, a unit long along +x, drawn scaled to each joint's length
  link: g => { g.mat(W, 0.42, 0.35); g.rod([0.08, 0, 0], [0.92, 0, 0], 0.075, 0.062, 14, 0); g.mat(O, 0.5, 0.25); g.rod([0.42, 0, 0], [0.5, 0, 0], 0.079, 0.077, 14, 0); g.mat(K, 0.5, 0.5); for (const x of [0.1, 0.88]) g.rod([x - 0.02, 0, 0], [x + 0.02, 0, 0], 0.088, 0.088, 14, 0);
    g.mat(S, 0.2, 0.95); g.rod([0.16, -0.085, 0.04], [0.6, -0.085, 0.04], 0.02, 0.02, 8, 0); g.mat(K, 0.45, 0.6); g.rod([0.14, -0.085, 0.04], [0.36, -0.085, 0.04], 0.03, 0.03, 8, 0); g.mat(HOSE, 0.8, 0.05); g.rod([0.1, 0.08, 0.05], [0.9, 0.08, 0.05], 0.016, 0.016, 6, 0); g.rod([0.1, 0.05, 0.075], [0.9, 0.05, 0.075], 0.012, 0.012, 6, 0); },
  joint: g => { g.mat(W, 0.42, 0.35); g.rod([0, -0.085, 0], [0, 0.085, 0], 0.115, 0.115, 18); g.mat(K, 0.45, 0.6); for (const a of [-1, 1]) g.rod([0, a * 0.085, 0], [0, a * 0.115, 0], 0.085, 0.075, 16);
    g.mat(S, 0.25, 0.9); for (const a of [-1, 1]) for (let i = 0; i < 6; i++) { const q = i / 6 * TAU; g.ball(Math.cos(q) * 0.055, a * 0.116, Math.sin(q) * 0.055, 0.011, 6); } },
  gripper: g => { g.mat(S, 0.35, 0.8); g.box(0.05, 0, 0, 0.1, 0.13, 0.13);
    g.mat(W, 0.4, 0.5); for (const sy of [-1, 1]) { g.rod([0.1, sy * 0.05, 0], [0.22, sy * 0.085, 0], 0.022, 0.018, 6, 0);
      g.rod([0.22, sy * 0.085, 0], [0.3, sy * 0.045, 0], 0.018, 0.015, 6, 0); } },
  welder: g => { g.mat(K, 0.5, 0.5); g.rod([0, 0, 0], [0.16, 0, 0], 0.045, 0.028, 10, 0);
    g.mat([0.7, 0.55, 0.2], 0.4, 0.7); g.rod([0.16, 0, 0], [0.2, 0, 0], 0.016, 0.009, 8, 0);
    g.mat(HOSE, 0.8, 0.05); g.rod([-0.1, 0, 0.03], [0, 0, 0.02], 0.018, 0.018, 6, 0); },
  cutter: g => { g.mat(S, 0.3, 0.85); g.rod([0, 0, 0], [0.18, 0, 0], 0.05, 0.022, 12, 0);
    g.mat([0.9, 0.3, 0.1], 0.3, 0.2, 0.6); g.ball(0.19, 0, 0, 0.012, 8); },
  lamp: g => { g.mat(K, 0.5, 0.5); g.rod([0, 0, 0], [0.05, 0, 0], 0.05, 0.06, 10, 0);
    g.mat([1, 0.96, 0.85], 0.1, 0, 4); g.ball(0.06, 0, 0, 0.045, 10); },
};
const TOOLGEO = { gripper: 'gripper', welder: 'welder', cutter: 'cutter', camera: 'eye' };

// ---- the drawer ------------------------------------------------------------------------------------------------
export class Robots3D {
  constructor(THREE, gfx, max = 64) {
    this.T = THREE; this.gfx = gfx; this.max = max;
    this.group = new THREE.Group();
    this.kinds = {};
    // How many copies of each part one robot can call for. The eye model is used twice over, once as the
    // camera on the body and again as the inspector kind of tool, so it needs room for both; sized for one, the
    // inspectors tools were quietly dropped by the capacity guard and simply did not appear.
    const counts = { frame: 1, tank: 1, power: 1, brain: 1, eye: 2, nozzle: 12, link: 12, joint: 12,
                     gripper: 2, welder: 2, cutter: 2, lamp: 2 };
    for (const k of Object.keys(PIECE)) {
      const g = new Geo();
      PIECE[k](g);
      const geo = this.toGeometry(g);
      const mat = Robots3D.patch(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.6, roughness: 0.45 }));
      const m = new THREE.InstancedMesh(geo, mat, max * (counts[k] || 2));
      m.frustumCulled = false; m.castShadow = m.receiveShadow = true;
      m.count = 0;
      this.kinds[k] = m; this.group.add(m);
    }
    // the things that glow: jet puffs, the arc at a welder's tip, sparks, blinking lights. Additive, no shadow.
    this.glowGeo = new THREE.PlaneGeometry(1, 1);
    this.glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending,
                                                 depthWrite: false, vertexColors: true });
    this.glow = new THREE.InstancedMesh(this.glowGeo, this.glowMat, max * 24);
    this.glow.frustumCulled = false; this.glow.count = 0;
    this.glow.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 24 * 3), 3);
    this.group.add(this.glow);
    this.sparks = [];
    this.dropped = 0; this.short = {};     // instances that would not fit, so a shortage is never silent
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion();
    this._v = new THREE.Vector3(); this._s = new THREE.Vector3();
    this._e = new THREE.Euler();
  }
  // one() from 3d-ui packs a Geo into flat arrays: positions as floats, normals as signed bytes over 127,
  // colours gamma encoded over 255, and mtl carrying roughness, metalness and how brightly the surface glows.
  toGeometry(g) {
    const T = this.T, p = one(g), n3 = p.n;
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(p.pos, 3));
    const nor = new Float32Array(n3 * 3), col = new Float32Array(n3 * 3), emi = new Float32Array(n3);
    for (let i = 0; i < n3; i++) {
      nor[i * 3] = p.nor[i * 4] / 127; nor[i * 3 + 1] = p.nor[i * 4 + 1] / 127; nor[i * 3 + 2] = p.nor[i * 4 + 2] / 127;
      // the colours were stored gamma encoded, so square them to get linear light back
      col[i * 3] = (p.col[i * 4] / 255) ** 2; col[i * 3 + 1] = (p.col[i * 4 + 1] / 255) ** 2; col[i * 3 + 2] = (p.col[i * 4 + 2] / 255) ** 2;
      emi[i] = p.mtl[i * 4 + 2] / 51;                 // pack() stored it as emissive times 51
    }
    geo.setAttribute('normal', new T.BufferAttribute(nor, 3));
    geo.setAttribute('color', new T.BufferAttribute(col, 3));
    geo.setAttribute('aEmis', new T.BufferAttribute(emi, 1));
    return geo;
  }
  // The lamps, indicator lights and the hot tip of a cutter are marked as glowing in the model itself. Standard
  // materials have one emissive colour for the whole mesh, so the per-vertex value is patched in: without this
  // every light on the robot is just paint.
  static patch(mat) {
    mat.onBeforeCompile = sh => {
      sh.vertexShader = 'attribute float aEmis;\nvarying float vEmis;\n' + sh.vertexShader
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vEmis = aEmis;');
      sh.fragmentShader = 'varying float vEmis;\n' + sh.fragmentShader
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vEmis * diffuseColor.rgb;');
    };
    return mat;
  }
  put(kind, pos, rot, scale) {
    const m = this.kinds[kind];
    // A full bucket used to return quietly, which is how the inspectors tools went missing with nothing said.
    if (!m) { this.dropped++; return; }
    if (m.count >= m.instanceMatrix.count) { this.dropped++; this.short[kind] = (this.short[kind] || 0) + 1; return; }
    this._e.set(rot[0], rot[1], rot[2]);
    this._q.setFromEuler(this._e);
    this._v.set(pos[0], pos[1], pos[2]);
    this._s.set(scale[0], scale[1], scale[2]);
    this._m.compose(this._v, this._q, this._s);
    m.setMatrixAt(m.count++, this._m);
  }
  putGlow(pos, size, col, roll = 0) {
    const g = this.glow; if (g.count >= g.instanceMatrix.count) { this.dropped++; this.short.glow = (this.short.glow || 0) + 1; return; }
    this._e.set(0, 0, roll);
    this._q.setFromEuler(this._e);
    this._v.set(pos[0], pos[1], pos[2]);
    this._s.set(size, size, size);
    this._m.compose(this._v, this._q, this._s);
    g.setMatrixAt(g.count, this._m);
    g.instanceColor.setXYZ(g.count, col[0], col[1], col[2]);
    g.count++;
  }

  // list: the robots from sim/robots.js. t: seconds, for blinking and flicker. dt: the step, for the sparks.
  draw(list, t = 0, dt = 1 / 60) {
    for (const k of Object.keys(this.kinds)) this.kinds[k].count = 0;
    this.glow.count = 0;
    this.dropped = 0; this.short = {};
    for (const u of list) {
      if (!u || u.dead) continue;
      // A yard arm from makeYardArm has an arm but no body and no nozzles, so it is not drawn here yet. Skip it
      // rather than fall over on its missing parts list; drawing the rail and its carriage is still to do.
      if (!u.parts || !u.arms) { this.dropped++; this.short.yardarm = (this.short.yardarm || 0) + 1; continue; }
      const ca = Math.cos(u.a), sa = Math.sin(u.a);
      // a point on the robot, in the world
      const at = (x, y, z) => [u.x + x * ca - y * sa, u.y + x * sa + y * ca, (z || 0) + (u.z || 0)];
      for (const p of u.parts) {
        if (p.dead) continue;                       // shot away, so simply not drawn
        const px = p.x || 0, py = p.y || 0, pz = p.z || 0;
        if (p.job === 'frame') this.put('frame', at(px, py, pz), [0, 0, u.a], [u.L, u.W, u.h]);
        else if (p.job === 'tank') this.put('tank', at(px, py, pz), [0, 0, u.a], [u.L * 0.5, u.L * 0.5, u.L * 0.5]);
        else if (p.job === 'power') this.put('power', at(px, py, pz), [0, 0, u.a], [u.L * 0.4, u.L * 0.4, u.L * 0.4]);
        else if (p.job === 'brain') this.put('brain', at(px, py, pz), [0, 0, u.a], [u.L * 0.35, u.L * 0.35, u.L * 0.35]);
        else if (p.job === 'eye') this.put('eye', at(px, py, pz), [0, 0, u.a], [u.L * 0.3, u.L * 0.3, u.L * 0.3]);
        else if (p.job === 'lamp') {
          const s = u.L * 0.25;
          this.put('lamp', at(px, py, pz), [0, 0, u.a], [s, s, s]);
          // a beacon that blinks, each robot out of step with the next
          const blink = (Math.sin(t * 3.1 + u.seed * 1.7) > 0.86) ? 1 : 0;
          if (blink) this.putGlow(at(px + 0.06 * u.L, py, pz), u.L * 0.35, [1, 0.5, 0.35]);
        } else if (p.job === 'nozzle') {
          const ang = Math.atan2(p.dy, p.dx) + u.a;
          const s = u.L * 0.45;
          this.put('nozzle', at(px, py, pz), [0, 0, ang], [s, s, s]);
          // the puff: only when that jet is actually open, and as big as its throttle
          const f = p.fire || 0;
          if (f > 0.01) {
            const flick = 0.8 + 0.2 * Math.sin(t * 60 + p.i * 2.3);
            const d = s * 0.25;
            this.putGlow(at(px + p.dx * d, py + p.dy * d, pz), s * (0.3 + f * 0.5) * flick, [0.55, 0.78, 1]);
          }
        }
      }
      // the arms, joint by joint, with a visible pivot at every one
      u.arms.forEach((arm, ai) => {
        if (arm.dead) return;
        const pts = armPoints(arm);
        for (let i = 0; i < arm.joints.length; i++) {
          const a = pts[i], b = pts[i + 1];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
          const jw = at(a[0], a[1], a[2]);
          this.put('joint', jw, [0, 0, u.a], [1, 1, 1].map(v => v * Math.max(0.5, u.L * 0.5)));
          if (len > 1e-4) {
            // the link is drawn along +x and turned to lie between the two joints. The chain is in the robot's
            // own frame, so the yaw of the robot is added on top.
            const yaw = Math.atan2(b[1] - a[1], b[0] - a[0]) + u.a;
            const pitch = -Math.asin(Math.max(-1, Math.min(1, (b[2] - a[2]) / len)));
            this.put('link', jw, [0, pitch, yaw], [len, 1, 1]);
          }
        }
        const tip = pts.at(-1);
        const tw = at(tip[0], tip[1], tip[2]);
        const tool = u.parts.find(p => p.job === 'tool' && p.arm === ai && !p.dead);
        if (tool) {
          const s = Math.max(0.4, u.L * 0.6);
          this.put(TOOLGEO[u.tool] || 'gripper', tw, [0, 0, u.a], [s, s, s]);
          // the arc at a welder's tip, and the sparks it throws
          if (u.tool === 'welder' && u.welding) {
            const flick = 0.6 + 0.4 * Math.abs(Math.sin(t * 90 + ai));
            this.putGlow(tw, s * 0.7 * flick, [1, 0.93, 0.75]);
            this.putGlow(tw, s * 1.8 * flick, [0.35, 0.5, 1]);
            if (this.sparks.length < 400) for (let k = 0; k < 2; k++) {
              const th = Math.random() * TAU, ph = Math.random() * 1.2;
              const sp = 1.2 + Math.random() * 2.4;
              this.sparks.push({ x: tw[0], y: tw[1], z: tw[2],
                vx: Math.cos(th) * Math.cos(ph) * sp, vy: Math.sin(th) * Math.cos(ph) * sp, vz: Math.sin(ph) * sp,
                life: 0.25 + Math.random() * 0.5 });
            }
          }
          if (u.tool === 'cutter' && u.cutting) this.putGlow(tw, Math.max(0.4, u.L) * 0.5, [1, 0.45, 0.15]);
        }
      });
    }
    // the sparks fly on and cool as they go
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life -= dt;
      if (s.life <= 0) { this.sparks.splice(i, 1); continue; }
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      s.vx *= 0.97; s.vy *= 0.97; s.vz *= 0.97;
      const f = Math.max(0, s.life / 0.5);
      this.putGlow([s.x, s.y, s.z], 0.035 * (0.4 + f), [1, 0.55 + 0.35 * f, 0.18 * f]);
    }
    for (const k of Object.keys(this.kinds)) {
      const m = this.kinds[k];
      m.instanceMatrix.needsUpdate = true;
      m.visible = m.count > 0;
    }
    this.glow.instanceMatrix.needsUpdate = true;
    if (this.glow.instanceColor) this.glow.instanceColor.needsUpdate = true;
    this.glow.visible = this.glow.count > 0;
    let inst = 0; for (const k of Object.keys(this.kinds)) inst += this.kinds[k].count;
    return { meshes: Object.keys(this.kinds).length + 1, instances: inst, glow: this.glow.count,
             sparks: this.sparks.length, dropped: this.dropped, short: this.short };
  }
  dispose() {
    for (const k of Object.keys(this.kinds)) { this.kinds[k].geometry.dispose(); this.kinds[k].material.dispose(); }
    this.glowGeo.dispose(); this.glowMat.dispose();
  }
}
