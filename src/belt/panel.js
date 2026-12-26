// belt/panel: the game's console is the 3d-ui library; this only tells it what the game's own parts look like and which sounds to make.
import { Panel as Console } from '3d-ui';
import { Tubes } from '3d-ui/tubes.js';
import { shipGeo } from './model.js';
import { join } from '../sim/shape.js';
export { FONT, rrect } from '3d-ui';
const modelOf = parts => { const L = parts.map(b => ({ ...b })); join(L); return shipGeo(L, { kind: 'near', guns: true }); };
// the camera on the console is orthographic and never leans after the pointer. How far the depth slants is the player's choice
const LOOKS = ['corner', 'desk', 'deep', 'front'];
export class Panel extends Console {
  static kept() { let v = ''; try { v = localStorage.getItem('belt:view'); } catch {} return LOOKS.includes(v) ? v : 'corner'; }
  turn() { const v = LOOKS[(LOOKS.indexOf(Panel.kept()) + 1) % LOOKS.length]; try { localStorage.setItem('belt:view', v); } catch {} this.look(v); this.wake(4); return v; }
  // every screen on a console is a glass tube: the picture is drawn as light, the phosphor holds it for a while, it glows into the glass and
  // onto the walls of its window. A radar is painted only where the arm points; what you see behind the arm is the light that is still fading
  // and no console turns after the pointer: it stands still, like a thing that is screwed to a desk
  add(o) { const d = super.add({ ...o, look: 0, lean: false, tip: false }); if (d.loose || this.noTubes) return d; const make = d.screen.bind(d); d.screen = s => this.tube(d, s, make); return d; }
  tube(d, s, make) {
    if (!this.tubes) { try { this.tubes = new Tubes(document.body, { z: 2, max: 1.5 }); } catch { this.noTubes = true; return make(s); } } const P = this, nil = { width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0 }, q = make({ ...s, draw: () => { } }), pad = 3;
    const rect = () => { const a = P.spot(d, s.x, s.y, 11), b = P.spot(d, s.x + s.w, s.y + s.h, 11), z = pad * (d.k || 1); return { left: a[0] - z, top: a[1] - z, right: b[0] + z, bottom: b[1] + z, width: b[0] - a[0] + z * 2, height: b[1] - a[1] + z * 2 }; };
    const el = { get isConnected() { return P.devs.includes(d); }, getBoundingClientRect() { if (!d.pose.visible || d.slide > 0.98) return nil; const r = rect(); for (let i = P.devs.indexOf(d) + 1; i < P.devs.length; i++) { const e = P.devs[i]; if (!e.shown || !e.pose.visible) continue; const a = P.spot(e, 0, 0, 11), b = P.spot(e, e.w, e.h, 11); if (a[0] < r.right && b[0] > r.left && a[1] < r.bottom && b[1] > r.top) return nil; } return r; } };
    const t = this.tubes.add(el, (c, w, h, now) => { const S = s.sweep; q.hits.length = 0; c.save(); c.scale(w / s.w, h / s.h); if (S) { const a = now / 1000 * 1.9 % 6.2832, R = s.w; c.beginPath(); c.moveTo(s.w / 2, s.h / 2); c.arc(s.w / 2, s.h / 2, R, a - 0.16, a); c.closePath(); c.clip(); }
      s.draw(c, s.w, s.h, (x, y, a, b, f) => { q.hits.push([x, y, a, b, f]); return q.m && q.m[0] >= x && q.m[1] >= y && q.m[0] <= x + a && q.m[1] <= y + b; }, q); if (S) { c.fillStyle = 'rgba(120,255,160,.22)'; c.fillRect(0, 0, s.w, s.h); } c.restore(); return !!S || !!s.live; }, { slope: pad, r: s.round ? 'round' : (s.r || 5) + 3, tau: s.tau || (s.sweep ? 1.5 : 0.18), power: s.power || 1, round: s.round ? 0 : 0.012 });
    q.paint = () => t.wake(); q.tube = t; return q;
  }
  // the same sun lights the console as the ships: its shadows fall the way theirs do. The lamp swings slowly, and only when the sun really moved
  sun(x, y) { const t = performance.now(), a = Math.atan2(y, x); if (t - (this.sunT || 0) < 120) return; let d = a - (this.sunA ?? (this.sunA = Math.atan2(0.72, -0.52))); d = Math.atan2(Math.sin(d), Math.cos(d)); if (Math.abs(d) < 0.05) return; this.sunT = t; this.sunA += Math.sign(d) * Math.min(Math.abs(d), 0.12); this.shine([Math.cos(this.sunA) * 0.89, Math.sin(this.sunA) * 0.89, 0.66]); }
  drop(d) { super.drop(d); if (this.tubes) this.tubes.wake(); }
  constructor(gfx, sound) { super({ env: gfx.env, time: gfx.u.uTime, sound, model: modelOf, view: Panel.kept() }); this.g = gfx; gfx.panel = this; } }
