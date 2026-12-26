// belt/yard-ui: the console of the proving ground. You say what you want in words and the yard makes a ship of it that obeys the laws; you
// choose a weapon and click where it shall hit; the robots put back together what you broke. The tube shows every part of the ship as the
// plan has it: whole ones lit, bent ones amber, torn ones red, missing ones only as a line.
import { FONT } from './panel.js';
import { DEF } from '../sim/data.js';
import { SCENES, ARMS } from '../sim/yard.js';
import { clamp } from '../sim/util.js';
import { Hand, THINGS, under } from './yard-hand.js';
const GR = '#8cffb0', DM = '#2c6b45', AM = '#ffb04a', RD = '#ff4a3a', CR = '#ffe9c8';
const T = (x, s, X, Y, z = 10, c = GR, al = 'left', w = 600) => { x.font = `${w} ${z}px ${FONT}`; x.textAlign = al; x.fillStyle = c; x.fillText(String(s), X, Y); };
const HINTS = ['add another cannon at the front', 'add 2 lasers', 'add 8 armour', 'move the radar back 8 m', 'move this left 6 m', 'remove this', 'weld them together', 'build a freighter for 12 people', 'build a war ship with 3 cannons and armour', 'undo'];
const key = d => d[0] + ':' + d[1].map(v => Math.round(v * 20)).join();
import { PlanUI } from './plan-ui.js';
export class YardUI {
  constructor(g) {
    this.g = g; this.arm = ''; this.typing = false; this.text = ''; this.past = []; this.at = null; this.hint = 0; const P = g.ui.P; this.z = this.size();
    for (const d of [g.ui.U, g.ui.F, g.ui.R.d || g.ui.R]) d.show(false); this.bar(P); this.scenes(P); this.guns(P); this.hand = new Hand(g, this); this.parts(P); this.all = P.devs.slice(-4); this.plan = new PlanUI(this); this.all.push(this.plan.D); g.roof = true; g.pan = [0, 0]; this.sub = -1;
  }
  tell(a) { this.g.cmd('yard', a); }
  bar(P) {
    const d = this.D = P.add({ w: 880, h: 250, scale: this.z, fit: false, at: (w, h, a, b) => [w / 2 - a / 2, h - b - 14], tape: [262, 12.5, 96], vents: [650, 20, 9, 15] }); d.print('PROVING GROUND', 30, 14, { size: 10 }); d.print('YARD', 196, 14, { size: 10, col: '#c8400c' });
    this.map = d.screen({ x: 24, y: 38, w: 288, h: 188, draw: (x, w, h, hit) => this.hull(x, w, h, hit) }); this.ord = d.screen({ x: 332, y: 38, w: 524, h: 52, draw: (x, w, h, hit) => this.line(x, w, h, hit) }); this.logS = d.screen({ x: 332, y: 106, w: 524, h: 68, draw: (x, w, h) => this.log(x, w, h) });
    const K = (i, n, s, f, c) => d.key({ x: 332 + i * 58.3, y: 188, w: 53, h: 38, name: n, sub: s, fn: f, col: c, size: 9 }); this.kM = K(0, 'REPAIR', 'robots', () => this.tell({ mend: !this.Y.mend }), 'or'); K(1, 'PLAN', 'b', () => this.plan.show(true), 'or'); this.kP = [[1, 'x 1'], [10, 'x 10'], [60, 'x 60']].map(([v, n], i) => [v, K(2 + i, n, 'robots', () => this.tell({ pace: v }), 'gun')]); this.kR = K(5, 'ROOF', 'u', () => { this.g.roof = !this.g.roof; }); K(6, 'FLY', 'your game', () => { location.search = ''; }, 'dark'); this.kT = K(7, 'TIME', '1 : 1', () => this.slow(), 'gun'); this.kI = K(8, 'INSIDE', 'tab', () => this.g.board(), 'or');
  }
  // things to build with: choose one and point
  parts(P) { const d = P.add({ w: 1010, h: 84, scale: this.z, fit: false, at: (w, h, a, b) => [w / 2 - a / 2, h - b - 22 - 250 * this.z], from: [0, 1] }); this.kH = THINGS.map(([n, id], i) => [id, d.key({ x: 18 + i * 65.2, y: 20, w: 60, h: 44, name: n, sub: 'point', fn: () => { this.arm = ''; this.hand.pick = this.hand.pick === id ? '' : id; if (!this.hand.pick) this.hand.drop(); }, size: 8.5, col: i < 6 ? 'gun' : i > 10 ? 'or' : undefined })]); }
  scenes(P) {
    const d = P.add({ w: 190, h: 624, scale: this.z, fit: false, at: (w, h, a) => [14, Math.max(14, (h - 356 * this.z) / 2 - 312 * this.z)], from: [-1, 0], tape: [104, 12.5, 60] }); d.print('SCENES', 30, 14, { size: 10 }); this.kS = SCENES.map(([id, n], i) => [id, d.key({ x: 24, y: 42 + i * 46, w: 142, h: 38, name: n, sub: ['siege rail', 'bare or layered', 'any speed', '4000 tonnes', 'mine, smelt, build', 'nitrogen', 'one megaton', 'three into one', 'out of a sentence', 'four against four', 'thirty and thirty'][i], fn: () => { this.tell({ scene: id }); this.sub = -1; }, size: 10, col: id === 'nuke' ? 'red' : undefined })]); [['UNDERGROUND', 'halls and slides', 'deep.html']].forEach(([n, sub, to], i) => d.key({ x: 24, y: 42 + (SCENES.length + i) * 46, w: 142, h: 38, name: n, sub, size: 10, col: 'or', fn: () => { location.href = to; } }));
  }
  guns(P) {
    const d = P.add({ w: 190, h: 494, scale: this.z, fit: false, at: (w, h, a) => [w - a - 14, Math.max(14, (h - 356 * this.z) / 2 - 241 * this.z)], from: [1, 0], tape: [112, 12.5, 54] }); d.print('WEAPONS', 30, 14, { size: 10 }); this.kA = Object.keys(ARMS).map((id, i) => [id, d.key({ x: 24, y: 42 + i * 46, w: 142, h: 38, name: id.toUpperCase(), sub: DEF.find(q => q.id === ARMS[id][0])?.n || '', fn: () => { this.arm = this.arm === id ? '' : id; this.hand.drop(); }, size: 10, col: id === 'nuke' ? 'red' : 'gun' })]); this.tS = d.screen({ x: 24, y: 418, w: 142, h: 54, draw: (x, w, h) => { T(x, this.arm ? this.arm.toUpperCase() + ' READY' : 'SAFE', w / 2, 23, 12, this.arm ? RD : GR, 'center', 800); T(x, this.arm ? 'click where it shall hit' : 'choose a weapon', w / 2, 40, 8.5, this.arm ? AM : DM, 'center'); } });
  }
  get Y() { return this.g.W.yard; }
  // ---- the plan of the ship in light ------------------------------------------------------------------------------------------------
  hull(x, w, h) {
    const Y = this.Y, s = Y && Y.ship(); if (!s || !s.design) { T(x, 'NO SHIP', w / 2, h / 2, 16, RD, 'center', 800); return; } const D = s.design; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const q of D) for (let i = 0; i < q[1].length; i += 2) { x0 = Math.min(x0, q[1][i]); x1 = Math.max(x1, q[1][i]); y0 = Math.min(y0, q[1][i + 1]); y1 = Math.max(y1, q[1][i + 1]); }
    const K = Math.min((w - 24) / (x1 - x0), (h - 48) / (y1 - y0)), ox = w / 2 - (x0 + x1) / 2 * K, oy = h / 2 + 2 + (y0 + y1) / 2 * K, live = new Map(s.blocks.map(b => [b.t + ':' + b.p.map(v => Math.round(v * 20)).join(), b])), flash = (this.g.time * 3 | 0) & 1; let there = 0, hp = 0;
    const path = p => { x.beginPath(); for (let i = 0; i < p.length; i += 2) x[i ? 'lineTo' : 'moveTo'](ox + p[i] * K, oy - p[i + 1] * K); x.closePath(); };
    D.forEach((q, i) => { const b = live.get(key(q)); path(q[1]); if (b) { there++; const f = b.hp / b.mx * (b.f ?? 1); hp += f; x.fillStyle = f > 0.97 ? 'rgba(90,255,150,.13)' : f > 0.5 ? `rgba(255,170,60,${0.5 - f * 0.3})` : 'rgba(255,60,40,.6)'; x.fill(); x.strokeStyle = f > 0.97 ? 'rgba(130,255,175,.62)' : f > 0.5 ? AM : RD; x.setLineDash([]); } else { x.strokeStyle = flash ? 'rgba(255,90,60,.55)' : 'rgba(255,90,60,.25)'; x.setLineDash([2, 3]); } x.lineWidth = 0.9; x.stroke(); if (this.at && this.at.near === i) { x.setLineDash([]); x.lineWidth = 2.2; x.strokeStyle = CR; x.stroke(); } }); x.setLineDash([]);
    T(x, (s.name || 'ship').toUpperCase(), 9, 15, 10, GR, 'left', 800); T(x, `${there} / ${D.length} PARTS`, w - 9, 15, 10, there < D.length ? AM : GR, 'right', 700); T(x, `${(s.m / 1e3).toFixed(0)} t`, 9, h - 8, 9, GR); T(x, `METAL ${(hp / D.length * 100).toFixed(0)} %`, w / 2, h - 8, 9, hp / D.length > 0.95 ? GR : AM, 'center'); const L = this.g.W.ships.filter(o => o.from === s.id && o.m).length; T(x, L ? `${L} LOOSE` : s.stage >= 0 ? `LAYER ${s.stage + 1} OF 5` : s.cuts ? `${s.cuts} LINES CUT` : 'TIGHT', w - 9, h - 8, 9, L || s.cuts ? RD : GR, 'right');
    if (this.at && D[this.at.near]) T(x, 'THIS: ' + DEF[D[this.at.near][0]].n.toUpperCase(), 9, 27, 8.5, CR);
  }
  line(x, w, h, hit) { hit(0, 0, w, h, () => { this.typing = true; this.ord.paint(); }); const on = this.typing, s = this.text; if (!on && !s) { T(x, 'TELL THE YARD', 10, 16, 8, AM, 'left', 800); T(x, HINTS[this.hint % HINTS.length], 10, 38, 12, '#e09040'); T(x, 'ENTER', w - 10, 16, 9, AM, 'right', 800); return; } T(x, 'ORDER', 10, 16, 8, AM, 'left', 800); const q = s.slice(-54); T(x, q, 10, 38, 12, '#ffc879', 'left', 700); if (on && (this.g.time * 2 | 0) & 1) { x.fillStyle = '#ffc879'; x.fillRect(12 + q.length * 7.2, 28, 7, 13); } }
  log(x, w, h) { const R = []; for (const [t, m] of this.Y ? this.Y.log.slice(-4) : []) { let q = ''; const first = R.length; for (const c of m.split(' ')) { if (q && q.length + c.length > 60) { R.push([t, q, R.length === first]); q = c; } else q = q ? q + ' ' + c : c; } R.push([t, q, R.length === first]); } R.slice(-4).forEach(([t, m, head], i, A) => { const o = t === A[A.length - 1][0], bad = /cut|killed|lost|no |not /.test(m); if (head) T(x, t.toFixed(0).padStart(4), 34, 14 + i * 13.4, 9, DM, 'right'); T(x, m, 42, 14 + i * 13.4, 9, bad ? AM : o ? GR : '#7ad8a4', 'left', o ? 700 : 500); }); void w; void h; }
  // ---- keys and pointer -------------------------------------------------------------------------------------------------------------
  key(k, e) {
    if (!this.typing) { if (k === 'enter' || k === '/') { this.typing = true; this.ord.paint(); return true; } if (k === 'b') { this.plan.show(!this.plan.open); return true; } if (k === 'z' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); this.tell({ tell: 'undo' }); return true; } if (k === 'escape' && (this.arm || this.at || this.hand.pick)) { this.arm = ''; this.at = null; this.hand.drop(); return true; } if (k === 'tab' || k === 'escape' && this.g.inside) { e.preventDefault(); if (!e.repeat) this.g.board(); return true; } if (k === ' ') { e.preventDefault(); if (!e.repeat) this.slow(); return true; } return 'bnmvcgtjoxhp'.includes(k); } if (e.metaKey || e.ctrlKey) return true; e.preventDefault();
    if (k === 'escape') { this.typing = false; this.text = ''; } else if (k === 'enter') { const s = this.text.trim(); this.typing = false; this.text = ''; if (s) { this.past.push(s); this.send(s); } } else if (k === 'backspace') this.text = this.text.slice(0, -1); else if (k === 'arrowup') this.text = this.past.at(-1) || ''; else if (e.key.length === 1) this.text = (this.text + e.key).slice(0, 160); this.ord.paint(); return true;
  }
  send(s) { const a = { tell: s }; if (this.at) { if (/\bthis\b|\bthat\b/.test(s) && this.at.near >= 0) a.near = this.at.near; if (/\b(here|there)\b/.test(s) || /\badd\b/.test(s) && !/front|back|left|right|middle/.test(s)) a.at = this.at.p; } this.tell(a); this.g.sound.play('clack', 0.8); }
  // a click: the chosen weapon fires at it; without one the part under it is what you mean by "this"
  down(btn) {
    const g = this.g, [x, y] = g.world(g.mx, g.my), s = this.Y && this.Y.ship(); if (g.inside && !this.arm) return true; if (this.arm && btn === 0) { this.tell({ fire: this.arm, x, y }); return true; } if (!s || !s.design) return false; const c = Math.cos(s.a), n = Math.sin(s.a), X = x - s.x, Y = y - s.y, p = [c * X + n * Y + s.com[0], -n * X + c * Y + s.com[1]];
    const hit = under(s.design, p); this.at = hit < 0 && Math.hypot(X, Y) > s.rad * 1.3 ? null : { near: hit, p }; this.map.paint(); return this.hand.down(btn, hit) || hit >= 0;
  }
  // small windows get smaller panels, never so small that a word cannot be read
  // a battle is watched from above: the middle of what still fights, as near as holds nearly all of it. The wheel or a double click takes over
  over(Y, g) {
    if (Y.now !== this.fight) { this.fight = Y.now; g.watch = null; this.free = false; } if (this.free || Y.now !== 'fleets' && Y.now !== 'war') return; const L = g.W.ships.filter(o => o.m && !o.dead && !o.debris && !o.fixed && o.role !== 'player' && o.role !== 'test' && o.core); if (!L.length) return;
    const mid = k => { const v = L.map(o => o[k]).sort((a, b) => a - b); return [v[Math.floor(v.length * 0.08)], v[Math.min(v.length - 1, Math.floor(v.length * 0.92))]]; }, [x0, x1] = mid('x'), [y0, y1] = mid('y'), W = Math.max(200, innerWidth - 2 * (190 * this.z + 34)), H = Math.max(200, innerHeight - 370 * this.z), z = clamp(Math.max((x1 - x0 + 220) / W, (y1 - y0 + 220) / H), 0.12, 12), x = (x0 + x1) / 2, y = (y0 + y1) / 2, q = g.watch;
    if (!q) { g.watch = { x, y, z }; g.focus = 0; g.pan = [0, 0]; g.zt = z; } else { q.x += (x - q.x) * 0.08; q.y += (y - q.y) * 0.08; q.z += (z - q.z) * 0.08; if (!q.own) { g.zt = q.z; g.pan = [0, -170 * this.z * q.z]; } }
  }
  // time itself: as it is, a tenth, a hundredth
  slow() { const g = this.g; g.rate = g.rate === 1 ? 0.1 : g.rate === 0.1 ? 0.01 : 1; this.kT.relabel('TIME', g.rate === 1 ? '1 : 1' : g.rate === 0.1 ? '1 : 10' : '1 : 100'); this.kT.on = g.rate !== 1; }
  up() { this.hand.up(); }
  frame() { this.hand.frame(); this.plan.look(); }
  size() { return Math.max(0.62, Math.min(1, innerWidth / 1424, innerHeight / 800)); }
  tick() {
    const g = this.g, Y = this.Y, z = this.size(); if (z !== this.z) { this.z = z; for (const d of this.all) { d.scale = z; d.place(); } } if (!Y) return; const s = Y.ship(), t = g.time, len = s && s.design ? s.design.length : 0; if (len !== this.len) { this.len = len; this.at = null; } if (s && Y.sub !== this.sub) { this.sub = Y.sub; this.at = null; let far = s.rad; for (const q of s.design || []) for (let i = 0; i < q[1].length; i += 2) far = Math.max(far, Math.hypot(q[1][i], q[1][i + 1])); g.focus = Y.sub; g.zt = clamp(far * 2.2 / Math.max(200, innerWidth - 2 * (190 * this.z + 34)), 0.03, 2); g.pan = [0, -70 * g.zt]; } this.over(Y, g); if (!s) { if (g.focus) { g.focus = 0; } }
    const IN = !!g.inside; if (IN !== this.in_) { this.in_ = IN; if (this.plan.open) this.plan.show(true); } const under = IN || this.plan.open || !!(g.table && g.table.on), lead = g.sel.size > 0; this.D.show(!under); this.all[1].show(!IN); this.all[2].show(!IN); this.all[3].show(!under && !lead);     // what lies on the desk is decided here and nowhere else
    if (Y.now !== this.was) { this.was = Y.now; if (Y.now === 'chain') { this.plan.tab = 'chain'; this.plan.show(true); } else if (this.plan.open && this.plan.tab === 'chain') { this.plan.tab = 'ship'; } } this.plan.tick(); this.kI.on = IN; this.kM.on = Y.mend; for (const [v, q] of this.kP) q.on = Y.pace === v; this.kR.on = !g.roof; for (const [id, q] of this.kS) q.on = Y.now === id; for (const [id, q] of this.kA) q.on = this.arm === id; for (const [id, q] of this.kH) q.on = this.hand.pick === id; if (t - (this.t1 || 0) > 0.25) { this.t1 = t; this.map.paint(); this.logS.paint(); this.tS.paint(); if (this.typing) this.ord.paint(); } if (t - (this.t2 || 0) > 5) { this.t2 = t; this.hint++; this.ord.paint(); }
  }
}
