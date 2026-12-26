// 3d-ui/studio: the light of a photo studio. While something moves, one lamp and a guessed darkness are quick and good enough. As soon as all is
// still, the same scene is drawn again and again, each time with the lamp at another place of a large soft box or of the sky, a fraction of a
// pixel aside, and all of it is added up. What comes out is what a camera sees: shadows that are sharp where things touch and melt away with
// height, corners that really are dark, metal with the shape of the lamp in it, and edges without steps. Then nothing is drawn any more.
import * as THREE from 'three';
import { ROOM } from './metal.js';
export const N1 = 0.7548776662, N2 = 0.5698402910;                      // steps that never cluster (the plastic number)
// the direction of picture i: even ones come from the soft box, odd ones from the sky. base: where the box hangs; wide: how large it is
export function ray(i, base, wide = 0.22) {
  const j = i >> 1, u = (0.5 + j * N1) % 1, v = (0.5 + j * N2) % 1, a = v * Math.PI * 2;
  if (i & 1) { const r = Math.sqrt(u) * 0.985; return [Math.cos(a) * r, Math.sin(a) * r, Math.sqrt(1 - r * r)]; }       // more from above than from the side, as a flat face receives it
  const [x, y, z] = base, h = Math.hypot(x, y) || 1, R = h > 1e-4 ? [-y / h, x / h, 0] : [1, 0, 0], U = [-z * R[1], z * R[0], x * R[1] - y * R[0]], s = (u * 2 - 1) * wide * 1.5, t = (v * 2 - 1) * wide, d = [0, 1, 2].map(k => base[k] + R[k] * s + U[k] * t); d[2] = Math.max(d[2], 0.12); const l = Math.hypot(...d); return d.map(k => k / l);
}
const quad = (frag, uniforms, o = {}) => { const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, blending: THREE.NoBlending, uniforms, vertexShader: 'out vec2 v; void main(){ v=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: 'precision highp float; in vec2 v; out vec4 o_; ' + frag, ...o }), S = new THREE.Scene(), c = new THREE.Camera(), f = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m); f.frustumCulled = false; S.add(f); return { m, draw: (r, to) => { r.setRenderTarget(to); r.render(S, c); } }; };
export class Studio {
  // count: how many pictures are added up. sky: how bright the sky is against the lamp
  constructor(P, count, { sky = 0.4, wide = 0.22 } = {}) {
    Object.assign(this, { P, count, sky, wide, n: 0 }); const t = () => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }); this.quick = t(); this.sum = t();
    this.add = quad('uniform sampler2D t; void main(){ o_=min(texture(t,v),vec4(24.)); }', { t: { value: P.rt.texture } }, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ConstantAlphaFactor, blendDst: THREE.OneMinusConstantAlphaFactor, blendSrcAlpha: THREE.ConstantAlphaFactor, blendDstAlpha: THREE.OneMinusConstantAlphaFactor, transparent: true });
    this.mix = quad('uniform sampler2D a,b; uniform float k; void main(){ o_=mix(texture(a,v),texture(b,v),k); }', { a: { value: this.quick.texture }, b: { value: this.sum.texture }, k: { value: 0 } });
  }
  size(w, h) { this.quick.setSize(w, h); this.sum.setSize(w, h); this.n = 0; }
  get done() { return this.n >= this.count; }
  show(r, k) { this.mix.m.uniforms.k.value = k; this.mix.draw(r, this.P.out); }
  // a moving picture: the quick one, as it is
  moving(r) { this.n = 0; this.show(r, 0); }
  // one more picture of the same moment
  step(r) {
    const P = this.P, L = P.lamp, I = L.intensity, C = this.keep || (this.keep = { col: new THREE.Color(), at: new THREE.Vector3() }), i = this.n++, d = ray(i, P.light, this.wide), sky = i & 1, others = [], m = P.eye.projectionMatrix.elements, eye = P.view.kind === 'eye', x = eye ? 8 : 12, jx = (((i * N1) % 1) - 0.5) * 2 / P.rt.width, jy = (((i * N2) % 1) - 0.5) * 2 / P.rt.height;
    C.col.copy(L.color); C.at.copy(L.position); const flat = I * P.light[2]; L.position.set(...d).multiplyScalar(1650); L.intensity = 2 * flat * (sky ? this.sky : 1) / Math.max(sky ? 0.16 : 0.12, d[2]); if (sky) L.color.setRGB(0.94, 0.97, 1.05);
    P.scene.traverse(q => { if (q.isLight && q !== L && q.intensity) { others.push([q, q.intensity]); q.intensity = 0; } }); const casts = P.devs.filter(q => q.cast).map(q => [q.cast.mesh, q.cast.mesh.visible]); const under = P.under.visible, exact = casts.some(q => q[1]); if (!exact) { for (const [q] of casts) q.visible = false; P.under.visible = true; } // the soft shadow on the wall is exact already; adding up hard ones there shows their edges
     ROOM.uSky.value = 0; ROOM.uSeed.value = i + 1; m[x] += jx; m[x + 1] += jy;
    const soft = L.shadow.radius; L.shadow.radius = 1; const a = r.getClearAlpha(), c = P.cc || (P.cc = new THREE.Color()); r.getClearColor(c); r.setRenderTarget(P.rt); r.setClearColor(0, 0); r.clear(true, true, false); r.render(P.scene, P.eye); r.setClearColor(c, a);
    L.shadow.radius = soft; m[x] -= jx; m[x + 1] -= jy; ROOM.uSky.value = 1; ROOM.uSeed.value = 0; P.under.visible = under; for (const [q, v] of casts) q.visible = v; for (const [q, v] of others) q.intensity = v; L.intensity = I; L.color.copy(C.col); L.position.copy(C.at);
    const auto = r.autoClear; r.autoClear = false; this.add.m.blendAlpha = 1 / (i + 1); this.add.draw(r, this.sum); r.autoClear = auto; const f = Math.min(1, Math.max(0, (this.n - 6) / Math.min(20, this.count - 6))); this.show(r, f * f * (3 - 2 * f));
  }
}
