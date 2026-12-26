// 3d-ui/motion: how things arrive, give way and glow, and the soft shadow they throw on the wall behind them.
// Everything here is a spring with an end: when it has come to rest nothing is drawn any more.
import * as THREE from 'three';
// a spring: k is how stiff, z is how damped (1 stops without swinging over). at(goal, dt) moves it and says if it still moves
export class Spring {
  constructor(v = 0, k = 200, z = 0.7) { this.v = v; this.s = 0; this.k = k; this.c = 2 * Math.sqrt(k) * z; }
  at(goal, dt, near = 0.001) { let h = dt; while (h > 0) { const e = Math.min(h, 0.006); this.s += ((goal - this.v) * this.k - this.s * this.c) * e; this.v += this.s * e; h -= e; } if (Math.abs(this.s) < near * 8 && Math.abs(goal - this.v) < near) { this.v = goal; this.s = 0; return false; } return true; }
}
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), R = new THREE.Quaternion();
// what one device does besides following your hand: it lands, and it gives way where you press it
export class Poise {
  // air: how high it starts above its place, in pixels. wait: seconds before it comes down
  constructor(air = 0, wait = 0) { this.air = new Spring(air, 95, 0.62); this.wait = wait; this.x = new Spring(0, 520, 0.42); this.y = new Spring(0, 520, 0.42); this.z = new Spring(0, 620, 0.5); }
  // hit: [x, y] from the middle, -1 to 1, or null. w, h: its size, so that an edge never sinks more than a few pixels
  step(dt, hit, w, h) { let live = false; if (this.wait > 0) { this.wait -= dt; live = true; } else if (this.air.v || this.air.s) live = this.air.at(0, dt, 0.05); const g = hit || [0, 0]; for (const [s, goal, near] of [[this.x, g[1] * 9 / Math.max(h, 120), 2e-5], [this.y, g[0] * 9 / Math.max(w, 120), 2e-5], [this.z, hit ? -2.6 : 0, 0.02]]) if (s.at(goal, dt, near)) live = true; return live; }
  get height() { return this.air.v + this.z.v; }
  turn(q) { const a = this.x.v - this.air.v * 0.0016, b = this.y.v; if (a) q.premultiply(R.setFromAxisAngle(X, a)); if (b) q.premultiply(R.setFromAxisAngle(Y, b)); return q; }
}
// lamps are not switches of light: a filament comes up fast and dies slowly
export class Glow {
  constructor() { this.all = new Map(); }
  set(u, v) { if (u.value !== v || this.all.has(u)) this.all.set(u, v); }
  step(dt) { for (const [u, v] of this.all) { u.value += (v - u.value) * (1 - Math.exp(-dt * (v > u.value ? 30 : 9))); if (Math.abs(v - u.value) < 0.01) { u.value = v; this.all.delete(u); } } return this.all.size > 0; }
}
// The shadow of a flat body on the wall. Each point of the wall looks along the light to the body's plane: where it meets it says how dark it
// is, how far that was says how soft. So the edge is sharp where the body is near, wide where it stands high, and it costs one small square.
export class Cast {
  constructor(d, light) {
    this.d = d; this.light = light; const U = this.u = { inv: { value: new THREE.Matrix4() }, l: { value: new THREE.Vector3() }, half_: { value: new THREE.Vector2() }, r: { value: 16 }, dark: { value: 1 } };
    this.mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: U, vertexShader: 'varying vec3 p; void main(){ vec4 w=modelMatrix*vec4(position,1.); p=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }', fragmentShader: `varying vec3 p; uniform mat4 inv; uniform vec3 l; uniform vec2 half_; uniform float r,dark;
      float box(vec2 q){ vec2 a=abs(q)-half_+r; return length(max(a,0.))+min(max(a.x,a.y),0.)-r; }
      float under(vec3 o,vec3 k,float soft,float least){ if(k.z<.05) return 0.; float t=-o.z/k.z; if(t<0.) return 0.; float b=least+t*soft; return 1.-smoothstep(-b,b,box(o.xy+k.xy*t)); }
      void main(){ vec3 o=(inv*vec4(p,1.)).xyz, k=normalize((inv*vec4(l,0.)).xyz); float t=max(0.,-o.z), key=under(o,k,.42,2.5), room=under(o,normalize(k+vec3(0.,0.,2.4)),1.05,5.), touch=under(o,vec3(0.,0.,1.),.34,1.5);
        float a=key*.30/(1.+t*.004)+room*.17/(1.+t*.006)+touch*.16/(1.+t*.05); gl_FragColor=vec4(.035,.04,.06,min(.8,a*dark)); }` });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = -1;
  }
  // z: where the wall is. dark: 1 on a dark wall, less in daylight
  fit(z, dark) { const { d, u } = this, p = d.pose, l = u.l.value.copy(this.light.position).normalize(); p.updateMatrixWorld(true); u.inv.value.copy(p.matrixWorld).invert(); u.half_.value.set(d.w / 2, d.h / 2); u.r.value = Math.min(d.round ?? 16, d.w / 2, d.h / 2); u.dark.value = dark; const t = Math.max(0, p.position.z - z), a = t / l.z, m = 30 + t * 1.4; this.mesh.position.set(p.position.x - l.x * a / 2, p.position.y - l.y * a / 2, z); this.mesh.scale.set(d.w * d.k + Math.abs(l.x) * a + m * 2, d.h * d.k + Math.abs(l.y) * a + m * 2, 1); this.mesh.visible = p.visible; }
  free() { this.mesh.geometry.dispose(); this.mat.dispose(); }
}
