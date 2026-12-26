// belt/warm: the thermal camera and the cooling console. Everything here is read from the ship as it is simulated (sim/heat): the metal of
// every part, the air of every room, what flows in each pipe and what the radiators shine away. Nothing is drawn that is not worked out there.
import { THREE } from './gfx.js';
import { FONT } from './panel.js';
import { DEF } from '../sim/data.js';
import { roomT } from '../sim/heat.js';
import { inside } from '../sim/shape.js';
import { clamp } from '../sim/util.js';
const STOPS = [[180, 0.03, 0.03, 0.16], [260, 0.06, 0.14, 0.52], [288, 0.03, 0.46, 0.5], [298, 0.12, 0.62, 0.3], [315, 0.86, 0.68, 0.12], [345, 0.95, 0.34, 0.05], [450, 0.85, 0.06, 0.05], [900, 1, 0.55, 0.3], [2000, 1, 1, 0.95]];
export function colour(T, o = [0, 0, 0]) { let i = 0; while (i < STOPS.length - 2 && T > STOPS[i + 1][0]) i++; const a = STOPS[i], b = STOPS[i + 1], u = clamp((T - a[0]) / (b[0] - a[0]), 0, 1); for (let k = 0; k < 3; k++) o[k] = a[k + 1] + (b[k + 1] - a[k + 1]) * u; return o; }
const css = T => `rgb(${colour(T).map(v => Math.round(v * 255)).join()})`, C = T => (T - 273.15).toFixed(0) + '°';
const txt = (x, s, X, Y, z = 10, c = '#e6dcc6', al = 'left', w = 700) => { x.font = `${w} ${z}px ${FONT}`; x.textAlign = al; x.fillStyle = c; x.fillText(s, X, Y); };
export class Warm {
  constructor(g) {
    this.g = g; this.on = false; this.room = -1; this.air = true; this.t = 0; this.sig = '';
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 23; g.gfx.world.add(this.mesh);
    const d = this.d = g.ui.P.add({ w: 372, h: 566, at: (w, h, a) => [w - a - 18, 18], from: [1, 0], tape: [196, 12.5, 90], vents: [292, 21, 9, 15] }); d.print('HEAT AND COOLING', 30, 14, { size: 11 }); this.S = d.screen({ x: 24, y: 42, w: 324, h: 292, draw: (x, w, h) => this.draw(x, w, h) });
    d.print('COOLANT PUMP', 26, 350, { size: 8.5 }); this.pump = d.slider({ x: 140, y: 348, w: 200, v: 0.5, fn: v => this.send({ pump: v * 2 }) }); d.print('RADIATORS OUT', 26, 384, { size: 8.5 }); this.fins = d.slider({ x: 140, y: 382, w: 200, v: 1, fn: v => this.send({ fins: v }) }); d.print('ROOM WANTED', 26, 418, { size: 8.5 }); this.want = d.slider({ x: 140, y: 416, w: 200, v: 0.55, fn: v => { if (this.room >= 0) this.send({ i: this.room, want: 250 + v * 75 }); else this.g.say('click a room first'); } });
    const k = (i, n, s, fn) => d.key({ x: 24 + i * 110, y: 456, w: 104, h: 42, name: n, sub: s, size: 9.5, fn }); this.kA = k(0, 'ROOM AIR', 'what they breathe', () => { this.air = true; this.t = 0; }); this.kM = k(1, 'METAL', 'the parts', () => { this.air = false; this.t = 0; }); k(2, 'HOTTEST', 'show me', () => this.hottest()); d.key({ x: 24, y: 512, w: 324, h: 34, name: 'CLOSE', sub: 'y', col: 'dark', size: 10, fn: () => this.show(false) }); d.show(false);
  }
  ship() { const s = this.g.yd && this.g.yd.Y ? this.g.yd.Y.ship() : this.g.me(); return s && !s.dead && s.blocks && s.blocks.length ? s : null; }
  own() { return this.ship() === this.g.me(); }
  send(a) { if (!this.own()) return this.g.say('only on the ship you command'); this.g.cmd('heat', a); }
  show(v) { const s = this.ship(); if (v && !s) return this.g.say('no ship to look at'); this.on = v; this.d.show(v); this.mesh.visible = false; this.sig = ''; this.room = -1; if (v) { this.pump.set((s.pump ?? 1) / 2); this.fins.set(s.fins ?? 1); } }
  T(b) { return this.air && b.air ? roomT(b) : b.T; }
  hottest() { const s = this.ship(); if (!s) return; let m = null; for (const b of s.blocks) if ((!this.air || b.air) && (!m || this.T(b) > this.T(m))) m = b; if (m) this.choose(m); }
  choose(b) { this.room = b.i; if (b.air) this.want.set(clamp(((b.want ?? 294) - 250) / 75, 0, 1)); this.S.paint(); }
  // a press on a room of the ship chooses it
  down(btn) { const s = this.on && btn === 0 && this.ship(); if (!s) return false; const p = this.at(s), b = s.blocks.find(q => inside(q.p, p[0], p[1])); if (!b) return false; this.choose(b); return true; }
  at(s) { const [x, y] = this.g.world(this.g.mx, this.g.my), c = Math.cos(s.a), n = Math.sin(s.a), X = x - s.x, Y = y - s.y; return [c * X + n * Y + s.com[0], -n * X + c * Y + s.com[1]]; }
  build(s) {
    const pos = [], own = [], ids = new Map(), at = []; s.blocks.forEach((b, i) => { const V = []; for (let k = 0; k < b.p.length; k += 2) V.push(new THREE.Vector2(b.p[k], b.p[k + 1])); for (const t of THREE.ShapeUtils.triangulateShape(V, [])) for (const j of t) { const key = Math.round(V[j].x * 5) + ',' + Math.round(V[j].y * 5); let q = ids.get(key); if (q === undefined) { q = at.length; ids.set(key, q); at.push([]); } if (!at[q].includes(i)) at[q].push(i); pos.push(V[j].x, V[j].y, 0); own.push(i, q); } });
    const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); G.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.length), 3)); this.mesh.geometry.dispose(); this.mesh.geometry = G; this.own_ = own; this.at_ = at;
  }
  // corners shared by parts take a share of their neighbours' heat, as a thermal camera would blur them
  paint(s) { const A = this.mesh.geometry.attributes.color, o = [0, 0, 0], L = s.blocks, n = this.at_.map(q => { let a = 0; for (const i of q) a += this.T(L[i]); return a / q.length; }); for (let v = 0; v < A.count; v++) { colour(this.T(L[this.own_[v * 2]]) * 0.65 + n[this.own_[v * 2 + 1]] * 0.35, o); A.setXYZ(v, o[0], o[1], o[2]); } A.needsUpdate = true; }
  frame() {
    if (!this.on) return; const s = this.ship(), m = this.mesh; if (!s || this.g.ui.open) return this.show(false); const sig = s.id + '|' + s.ver + '|' + s.blocks.length; if (sig !== this.sig) { this.sig = sig; this.build(s); this.t = 0; } const now = performance.now(); if (now > this.t) { this.t = now + 200; this.paint(s); }
    const x = s.rx ?? s.x, y = s.ry ?? s.y, a = s.ra ?? s.a, c = Math.cos(a), n = Math.sin(a); m.position.set(x - (c * s.com[0] - n * s.com[1]), y - (n * s.com[0] + c * s.com[1]), 6); m.rotation.z = a; m.visible = true;
  }
  tick() { if (this.on) { this.kA.on = this.air; this.kM.on = !this.air; this.S.paint(); } }
  words() { const s = this.on && this.ship(); if (!s) return ''; const p = this.at(s), b = s.blocks.find(q => inside(q.p, p[0], p[1])); return b ? `${DEF[b.t].n}  ${b.air ? 'air ' + C(roomT(b)) + '  ' : ''}metal ${C(b.T)}` : ''; }
  draw(x, w, h) {
    x.fillStyle = '#050709'; x.fillRect(0, 0, w, h); const s = this.ship(); if (!s) return; let y = 18; const row = (a, b, c = '#ffcf96') => { txt(x, a, 10, y, 9.5, '#b9ae97', 'left', 600); txt(x, b, w - 10, y, 10, c, 'right'); y += 16; };
    row('shines into space', (s.radW || 0).toFixed(2) + ' MW'); row('coolant comes back at', s.loop ? C(s.loop) : 'no loop', s.loop > 345 ? '#ff6a50' : '#8cf07a'); let M = 0, M0 = 0, leak = 0, boil = false, ice = false; for (const q of s.nets || []) { M += q.M || 0; M0 += q.M0 || 0; leak += q.leak || 0; boil = boil || q.boil; ice = ice || q.ice; }
    row('coolant in the pipes', M0 ? `${(M / 1e3).toFixed(1)} of ${(M0 / 1e3).toFixed(1)} t` : 'none', M < M0 * 0.8 ? '#ff6a50' : '#ffcf96'); const bad = leak > 0.01 ? `LEAKS ${leak.toFixed(1)} kg/s` : boil ? 'BOILS' : ice ? 'FROZEN' : ''; row('pipes', bad || 'tight', bad ? '#ff4a5e' : '#8cf07a');
    y += 4; txt(x, 'HOTTEST ROOMS', 10, y, 8.5, '#8d8674', 'left', 700); y += 15; const R = s.blocks.filter(b => b.air).sort((a, b) => roomT(b) - roomT(a)).slice(0, 5); for (const b of R) { x.fillStyle = css(roomT(b)); x.fillRect(10, y - 8, 9, 9); txt(x, DEF[b.t].n + (DEF[b.t].comp && b.duty < 0.95 ? `, slowed to ${(b.duty * 100).toFixed(0)} %` : ''), 25, y, 9.5, b.i === this.room ? '#fff' : '#cfc3a8', 'left', 600); txt(x, C(roomT(b)), w - 10, y, 10, roomT(b) > 308 ? '#ff6a50' : '#8cf07a', 'right'); y += 15; }
    const b = this.room >= 0 && s.byI && s.byI.get(this.room); y += 6; if (b) { txt(x, DEF[b.t].n.toUpperCase(), 10, y, 10, '#fff', 'left', 800); y += 15; row(b.air ? `air ${C(roomT(b))}, wanted ${C(b.want ?? 294)}` : 'no air of its own', `metal ${C(b.T)}`); row('coolant through it', b.net >= 0 ? b.cut & 8 ? 'PIPE CUT' : `${(b.flow || 0).toFixed(1)} kg/s, leaves at ${C(b.Tc ?? b.T)}` : 'no pipe', b.cut & 8 ? '#ff4a5e' : '#ffcf96'); } else txt(x, 'click a room to see and set it', 10, y, 9.5, '#8d8674', 'left', 600);
    for (let i = 0; i < w - 20; i++) { x.fillStyle = css(260 + i / (w - 20) * 200); x.fillRect(10 + i, h - 26, 1, 8); } for (const T of [0, 20, 40, 80, 120, 180]) txt(x, T + '°', 10 + (T + 273.15 - 260) / 200 * (w - 20), h - 7, 7.5, '#8d8674', 'center', 600);
  }
}
