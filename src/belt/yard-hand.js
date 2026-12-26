// belt/yard-hand: building by hand, the easy way. Choose a thing, point at the ship, and it is already there in light with the mount, the
// cooling and the tanks it needs, worked out by the same rules the worded orders obey. A click makes it so and the robots go to work.
// A part is moved by dragging it, taken off with the right button. Nothing can be put where it would not hold, so nothing can go wrong.
import { THREE, metal, toGeo } from './gfx.js';
import { shipGeo, ROOF } from './model.js';
import { DEF } from '../sim/data.js';
import { block } from '../sim/ship.js';
import { join } from '../sim/shape.js';
import { obey } from '../sim/orders.js';
export const THINGS = [['CANNON', 'cannon'], ['ARTILLERY', 'artillery'], ['RAILGUN', 'railgun'], ['LASER', 'laser'], ['MISSILES', 'missile launcher'], ['FLAK', 'point defence gun'], ['ENGINE', 'engine'], ['REACTOR', 'reactor'], ['RADIATOR', 'radiator'], ['FUEL', 'fuel tank'], ['ARMOUR', 'armour'], ['CABIN', 'cabin'], ['HALL', 'great room'], ['GARDEN', 'garden'], ['RADAR', 'radar']];
const sg = q => q[0] + ':' + q[1].map(v => Math.round(v * 20)).join();
export class Hand {
  constructor(g, yd) { this.g = g; this.yd = yd; this.pick = ''; this.drag = null; this.plan = null; this.t = 0; this.sig = ''; this.k = 0; const u = this.mat = metal({ uTime: g.gfx.u.uTime }); this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), u); this.mesh.frustumCulled = false; this.mesh.visible = false; g.gfx.world.add(this.mesh); }
  // the pointer in the ship's own measure
  at(s) { const g = this.g, [x, y] = g.world(g.mx, g.my), c = Math.cos(s.a), n = Math.sin(s.a), X = x - s.x, Y = y - s.y; return [c * X + n * Y + s.com[0], -n * X + c * Y + s.com[1]]; }
  drop() { this.pick = ''; this.drag = null; this.plan = null; this.sig = ''; this.mesh.visible = false; }
  order(s, p) { if (this.drag) { const by = [p[0] - this.drag.p[0], p[1] - this.drag.p[1]]; return Math.hypot(...by) < 0.8 ? null : { tell: 'move this there', near: this.drag.i, to: by }; } if (!this.pick) return null; return { tell: 'add a ' + this.pick, at: p }; }
  // work out what it would be: not more often than this machine can afford
  think(s) {
    const p = this.at(s), far = Math.hypot(p[0] - s.com[0], p[1] - s.com[1]) > s.rad * 1.7 + 12, o = far ? null : this.order(s, p); if (!o) { this.plan = null; this.sig = ''; this.mesh.visible = false; return; }
    const sig = o.tell + (o.at || o.to).map(v => Math.round(v * 2)).join() + s.design.length; if (sig === this.sig) return; const t0 = performance.now(); if (t0 < this.t) return; this.sig = sig; let r; try { r = obey(o.tell, s.design, { seed: 3, near: o.near, at: o.at, to: o.to }); } catch { r = { err: 'not there' }; }
    this.plan = { o, err: r.err, said: r.said || [], n: 0 }; if (!r.err) { const have = new Set(s.design.map(sg)), L = r.blocks.filter(q => !have.has(sg(q))); this.plan.n = L.length; this.plan.L = L; if (L.length) { const J = join(L.map(q => block(q))); this.mesh.geometry.dispose(); this.mesh.geometry = toGeo(shipGeo(J, { kind: 'near' })); } } this.mat.userData.u.uGhost.value.set(r.err ? 1 : 0.12, r.err ? 0.08 : 0.85, r.err ? 0.04 : 0.45, 1); this.t = performance.now() + (performance.now() - t0) * 2;
  }
  frame() {
    const Y = this.yd.Y, s = Y && Y.ship(); if (!s || !s.design || this.g.over || !(this.pick || this.drag)) { this.mesh.visible = false; if (!this.pick && !this.drag) this.plan = null; return; } this.think(s); const m = this.mesh, P = this.plan; m.visible = !!(P && P.n); if (!m.visible) return;
    const x = s.rx ?? s.x, y = s.ry ?? s.y, a = s.ra ?? s.a, c = Math.cos(a), n = Math.sin(a); m.position.set(x - (c * s.com[0] - n * s.com[1]), y - (n * s.com[0] + c * s.com[1]), 0.05); m.rotation.z = a;
  }
  // true when the press was for us
  down(btn, hit) {
    const Y = this.yd.Y, s = Y && Y.ship(); if (!s || !s.design) return false; if (btn === 2) { if (this.pick) { this.drop(); return true; } if (hit >= 0) { this.yd.tell({ tell: 'remove this', near: hit }); this.g.sound.play('clack', 0.7); } return true; }
    if (btn === 0 && this.pick) { this.sig = ''; this.t = 0; this.think(s); if (this.plan && !this.plan.err) { this.yd.tell(this.plan.o); this.g.sound.play('clack', 1); this.sig = ''; } return true; } if (btn === 0 && hit >= 0) this.drag = { i: hit, p: this.at(s) }; return false;
  }
  up() { const d = this.drag; if (!d) return; const Y = this.yd.Y, s = Y && Y.ship(); if (s && s.design) { this.sig = ''; this.t = 0; this.think(s); const P = this.plan; if (P && !P.err) { this.yd.tell(P.o); this.g.sound.play('clack', 1); } } this.drag = null; this.plan = null; this.sig = ''; this.mesh.visible = false; }
  // what the pointer says
  words() { const P = this.plan; if (!P) return this.pick ? 'point at the ship' : ''; if (P.err) return P.err; const N = new Map(); for (const q of P.L || []) { const n = DEF[q[0]].n; N.set(n, (N.get(n) || 0) + 1); } return [...N].map(([n, k]) => (k > 1 ? k + ' x ' : '') + n).join(' + '); }
}
// which part of the plan is under this place, the topmost first
export function under(D, p) { let hit = -1; D.forEach((q, i) => { const P = q[1]; let o = false; for (let a = 0, b = P.length - 2; a < P.length; b = a, a += 2) if (P[a + 1] > p[1] !== P[b + 1] > p[1] && p[0] < (P[b] - P[a]) * (p[1] - P[a + 1]) / (P[b + 1] - P[a + 1]) + P[a]) o = !o; if (o) hit = i; }); return hit; }
// the same way of building in the real game, on the ship you fly. The plan changes at once; the robots of the station do the work when you are there
export class Quick {
  constructor(g) {
    this.g = g; this.on = false; this.past = []; this.Y = { ship: () => { const s = g.me(); return s && !s.dead ? s : null; } }; this.hand = new Hand(g, this); const P = g.ui.P;
    const d = this.d = P.add({ w: 1140, h: 84, fit: false, scale: this.size(), at: (w, h, a, b) => [w / 2 - a / 2, h - b - 262 * this.size()], from: [0, 1] }); this.K = THINGS.map(([n, id], i) => [id, d.key({ x: 18 + i * 65.2, y: 20, w: 60, h: 44, name: n, sub: 'point', size: 8.5, col: i < 6 ? 'gun' : i > 10 ? 'or' : undefined, fn: () => { const o = this.hand.pick === id; this.hand.drop(); this.hand.pick = o ? '' : id; } })]);
    d.key({ x: 1000, y: 20, w: 56, h: 44, name: 'UNDO', sub: 'plan', size: 8.5, fn: () => this.undo() }); d.key({ x: 1062, y: 20, w: 58, h: 44, name: 'DRAW', sub: 'by hand', size: 8.5, fn: () => { this.show(false); g.ui.show('build'); } }); d.show(false);
  }
  size() { return Math.max(0.6, Math.min(1, innerWidth / 1200)); }
  show(v) { const g = this.g; if (v && (!this.Y.ship() || g.inside)) return g.say(g.inside ? 'go to the helm first' : 'you have no ship'); this.on = v; this.d.show(v); this.hand.drop(); if (v) { const s = this.Y.ship(); g.focus = 0; g.pan = [0, 0]; g.zt = Math.max(0.05, s.rad * 2.5 / Math.max(300, Math.min(innerWidth, innerHeight - 360))); g.say('choose a thing and point at your ship. Drag a part to move it, right click to take it off'); } }
  // the order is worked out here and sent as a finished plan; the world checks it once more
  tell(o) { const g = this.g, s = this.Y.ship(); if (!s) return; let r; try { r = obey(o.tell, s.design, { seed: 3, near: o.near, at: o.at, to: o.to }); } catch { r = { err: 'that does not fit there' }; } if (r.err) return g.say(r.err); this.past.push(s.design); if (this.past.length > 30) this.past.shift(); g.cmd('design', { ship: s.id, blocks: r.blocks }); g.say((r.said || []).join('. ') + (s.dock ? '. The robots are on it' : '. Fly to a station and hold still: its robots build it')); }
  undo() { const s = this.Y.ship(), D = this.past.pop(); if (!s || !D) return this.g.say('nothing to undo'); this.g.cmd('design', { ship: s.id, blocks: D }); this.g.say('back to the plan before'); }
  key(k, e) { if (!this.on) return false; if (k === 'z' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); this.undo(); return true; } if (k === 'escape') { if (this.hand.pick) this.hand.drop(); else this.show(false); return true; } return false; }
  down(btn) { if (!this.on) return false; const s = this.Y.ship(); if (!s || !s.design) return false; const h = under(s.design, this.hand.at(s)); return this.hand.down(btn, h) || h >= 0; }
  up() { this.hand.up(); }
  frame() { if (this.on && (!this.Y.ship() || this.g.inside || this.g.ui.open)) this.show(false); this.hand.frame(); }
  tick() { for (const [id, q] of this.K) q.on = this.hand.pick === id; }
}
void ROOF;
