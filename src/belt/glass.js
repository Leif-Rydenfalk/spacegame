// belt/glass: the marks that float over the world (brackets, bearings, name plates, aim). They are solid too: bars and letters with
// thickness, lit, standing a hand's width in front of the picture. Drawn into the same light as the world, so they glow and bleed like it.
// Two kinds: `pen` is redrawn every frame (it follows moving things), a plate is built once per text and only moved.
import { THREE, metal } from './gfx.js';
import { Relief, FONT, advance } from '3d-ui';
const D = 1500, HOLD = 240;
export class Glass {
  constructor(gfx) {
    this.g = gfx; gfx.glass = this; const s = this.scene = new THREE.Scene(); this.eye = new THREE.PerspectiveCamera(30, 1, 200, 2200); s.environment = gfx.env; s.environmentIntensity = 0.35;
    const l = new THREE.DirectionalLight(0xfff0d8, 2.2); l.position.set(-0.6, 0.9, 0.9); s.add(l, new THREE.HemisphereLight(0xb8b0e8, 0x40301c, 0.7)); this.mat = metal({ uTime: gfx.u.uTime, uK: { value: 0 }, uSeam: { value: 0 } }, { envMapIntensity: 0.4 });
    this.plates = new Map(); this.tick = 0; this.pen = null; this.on = false;
  }
  resize(w, h) { if (this.w === w && this.h === h) return; this.w = w; this.h = h; const e = this.eye; e.fov = 2 * Math.atan(h / 2 / D) * 180 / Math.PI; e.aspect = w / h; e.position.set(0, 0, D); e.updateProjectionMatrix(); e.updateMatrixWorld(); if (this.pen) { this.scene.remove(this.mesh); this.pen.dispose(); } this.pen = new Relief(w, h, { glow: 1.5, fat: 2.2 }); this.mesh = new THREE.Mesh(this.pen.geo, this.mat); this.mesh.frustumCulled = false; this.mesh.position.set(-w / 2, h / 2, 0); this.scene.add(this.mesh); }
  begin() { this.tick++; this.pen.reset(); this.on = true; return this.pen; }
  // a plate: anything drawn once and carried round. key says what is on it; draw(pen, w, h) runs only for a new key
  plate(key, w, h, x, y, draw, o = {}) {
    let q = this.plates.get(key); if (!q) { const R = new Relief(w, h, { glow: 1.3, fat: 1.6, ...o }); R.reset(); draw(R, w, h); R.done(); const m = new THREE.Mesh(R.geo, this.mat); m.frustumCulled = false; this.scene.add(m); q = { R, m }; this.plates.set(key, q); }
    q.t = this.tick; q.m.visible = true; q.m.position.set(x - this.w / 2, this.h / 2 - y, 4); q.m.scale.setScalar(o.k || 1); return q;
  }
  // a name plate: raised letters on a thin dark bar
  tag(s, x, y, col = '#ece2ce', size = 10, al = 'left', bare = false) {
    s = String(s); if (!s) return; let W = 0; for (const c of s) W += advance(c, 600, FONT); W = W * size + 10; const H = size * 1.7, X = al === 'center' ? x - W / 2 : al === 'right' ? x - W + 5 : x - 5;
    this.plate(`${s}|${col}|${size}|${bare}`, W, H, X, y - size * 1.18, c => { if (!bare) { c.fillStyle = '#17131f'; c.beginPath(); c.roundRect(0, 0, W, H, 3); c.fill(); } c.font = `600 ${size}px ${FONT}`; c.fillStyle = col; c.fillText(s, 5, size * 1.18); });
  }
  end() { this.pen.done(); for (const [k, q] of this.plates) if (q.t !== this.tick) { q.m.visible = false; if (this.tick - q.t > HOLD) { this.scene.remove(q.m); q.R.dispose(); this.plates.delete(k); } } }
  render(r) { if (!this.on) return; r.clear(false, true, false); r.render(this.scene, this.eye); }
}
