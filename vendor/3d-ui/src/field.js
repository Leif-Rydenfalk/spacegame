// 3d-ui/field: a map that stands up. Posts on a floor, wires between them, and things that travel along the wires.
//   put({ nodes: [{ id, x, y, r, tall, sides, col, off }], links: [[a, b, on]], loads: [{ a, b, t }] })   x, y in pixels from the part's corner
import * as THREE from 'three';
import { Geo, C, TAU } from './geo.js';
import { toGeo } from './metal.js';
import { one } from './geo.js';
import { COL, rgb } from './skin.js';
import { define } from './view.js';
import { Spring } from './motion.js';
const solid = g => toGeo(one(g)), Z = 10.6;
// a post of three discs on a dark foot, one unit high, so that it can grow
export function post(r, sides, col, off) { const g = new Geo(), t = off ? [0.7, 0.71, 0.72] : rgb('white'); g.mat(COL.dark, 0.5, 0.3); g.cyl(0, 0, 0, r * 1.32, 0.09, Math.max(sides, 20)); for (const [a, b, c] of [[0.11, 0.38, t], [0.42, 0.69, t], [0.73, 1, off ? t : rgb(col || 'white')]]) { g.mat(c, 0.36, 0.02); g.cyl(0, 0, a, r, b - a, sides); if (b < 1) { g.mat(COL.dark, 0.6, 0.2); g.cyl(0, 0, b, r * 0.8, 0.05, sides); } } return g; }
export const Field = define('field', { size: p => [p.w, p.h], build: (d, p, x, y) => {
  const G = d.mesh(new Geo().mat(C.steel, 0.4).box(-9e3, 0, 0, 0.1, 0.1, 0.1), d.hand, 0), posts = new Map(), wires = [], balls = []; G.position.set(x, -y, 0); let want = { nodes: [], links: [], loads: [] };
  const W = solid(new Geo().mat([0.2, 0.21, 0.23], 0.5, 0.2).box(0.5, 0, 0, 1, 1, 1)), B = solid(new Geo().mat(C.orange, 0.3, 0, 1).ball(0, 0, 0, 1, 14)), child = g => { const m = new THREE.Mesh(g, d.hand); m.frustumCulled = false; m.castShadow = m.receiveShadow = true; G.add(m); return m; }, nth = (L, i, g) => L[i] || (L[i] = child(g));
  d.trash.push(W, B, { dispose() { for (const q of posts.values()) q.m.geometry.dispose(); } });
  const q = { put(v) { want = { nodes: v.nodes || [], links: v.links || [], loads: v.loads || [] }; const keep = new Set(); for (const n of want.nodes) { keep.add(n.id); const s = [n.r, n.sides, n.col, n.off].join(); let o = posts.get(n.id); if (o && o.s !== s) { G.remove(o.m); o.m.geometry.dispose(); o.m = child(solid(post(n.r, n.sides || 6, n.col, n.off))); o.s = s; } if (!o) posts.set(n.id, o = { s, m: child(solid(post(n.r, n.sides || 6, n.col, n.off))), up: new Spring(0, 160, 0.55) }); o.n = n; o.gone = false; } for (const [id, o] of posts) if (!keep.has(id)) o.gone = true; d.P.wake(3); },
    step(dt) { let live = false; for (const [id, o] of posts) { if (o.up.at(o.gone ? 0 : o.n.tall, dt, 0.05)) live = true; o.m.position.set(o.n.x, -o.n.y, Z); o.m.scale.z = Math.max(0.5, o.up.v); o.m.rotation.z = o.n.turn || 0; if (o.gone && o.up.v < 0.6) { G.remove(o.m); o.m.geometry.dispose(); posts.delete(id); } }
      let i = 0; for (const [a, b, on] of want.links) { const A = posts.get(a), D = posts.get(b); if (!A || !D) continue; const m = nth(wires, i++, W), dx = D.n.x - A.n.x, dy = A.n.y - D.n.y; m.visible = true; m.position.set(A.n.x, -A.n.y, Z); m.scale.set(Math.hypot(dx, dy), on === false ? 0.9 : 2, on === false ? 0.6 : 1.6); m.rotation.z = Math.atan2(dy, dx); } for (; i < wires.length; i++) wires[i].visible = false;
      i = 0; for (const l of want.loads) { const A = posts.get(l.a), D = posts.get(l.b); if (!A || !D) continue; const m = nth(balls, i++, B); m.visible = true; m.position.set(A.n.x + (D.n.x - A.n.x) * l.t, -(A.n.y + (D.n.y - A.n.y) * l.t), Z + 5 + Math.sin(l.t * Math.PI) * 10); m.scale.setScalar(4.6); } for (; i < balls.length; i++) balls[i].visible = false; return live; } };
  d.live.push(q); const host = p.host && p.host(); if (host) { host.put = v => { host.said = v; q.put(v); }; if (host.said) q.put(host.said); } return q; } });
