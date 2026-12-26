// belt/command: whose engines answer to your keys, which ships listen to you, and how they stand.
// One console at the top of the picture. It always says which ship you steer; choose others and the keys for them light up below it
const OR = '#ff6a2a', AM = '#ffb04a', GR = '#8dffbd', DM = '#5f8a74', CR = '#f1e6cc', RD = '#ff5a48', FONT = 'ui-monospace, "JetBrains Mono", Menlo, monospace', T = (x, s, X, Y, z, c, al = 'left', w = 600) => { x.font = `${w} ${z}px ${FONT}`; x.textAlign = al; x.fillStyle = c; x.fillText(String(s), X, Y); };
const FORMS = [['wedge', 'V ahead'], ['line', 'abreast'], ['column', 'in a row'], ['wall', 'stacked'], ['ring', 'all round'], ['screen', 'shield']];
export class Command {
  constructor(g) {
    this.g = g; this.form = 'wedge'; this.groups = [[], [], [], []]; this.on = null; const z = () => Math.max(0.62, Math.min(1, innerWidth / 1424, innerHeight / 800)); this.z = z(); this.size = z; const P = g.ui.P;
    const d = this.D = P.add({ w: 544, h: 74, scale: this.z, fit: false, at: (w, h, a) => [w / 2 - a / 2, 12], from: [0, -1] }); this.S = d.screen({ x: 16, y: 14, w: 324, h: 46, draw: (x, w, h) => this.helm(x, w, h) });
    this.kH = d.key({ x: 352, y: 18, w: 84, h: 38, name: 'HELM', sub: g.yd ? 'take over' : 'enter', fn: () => this.take(), col: 'or', size: 10 }); this.kB = d.key({ x: 444, y: 18, w: 84, h: 38, name: 'BATTLE', sub: g.yd ? 'table, v' : 'table, shift v', fn: () => g.table.show(!g.table.on), size: 10 });
    const e = this.E = P.add({ w: 748, h: 138, scale: this.z, fit: false, at: (w, h, a) => [w / 2 - a / 2, 12 + 80 * this.z], from: [0, -1] }); this.L = e.screen({ x: 16, y: 16, w: 214, h: 106, draw: (x, w, h, hit) => this.list(x, w, h, hit) });
    const K = (i, j, n, s, f, c) => e.key({ x: 244 + i * 61, y: 18 + j * 53, w: 56, h: 46, name: n, sub: s, fn: f, col: c, size: 9 }); this.kF = FORMS.map(([id, s], i) => [id, K(i, 0, id.toUpperCase(), s, () => this.stand(id), 'gun')]);
    K(0, 1, 'WITH ME', 'follow', () => this.follow(), 'or'); K(1, 1, 'HOLD', 'here', () => this.say_('order', { k: 'hold' })); K(2, 1, 'ENGAGE', 'share out', () => this.engage(), 'red'); K(3, 1, 'FREE', 'own mind', () => this.say_('order', { k: 'auto' }));
    this.kG = [0, 1, 2, 3].map(i => e.key({ x: 244 + 4 * 61 + (i % 4) * 61, y: 71, w: 56, h: 46, name: 'ABCD'[i], sub: 'empty', fn: () => this.group(i), size: 13 })); e.show(false);
  }
  // ships that would listen
  ids() { const W = this.g.W, me = this.g.me(); for (const i of [...this.g.sel]) { const s = W.byId.get(i); if (!s || !s.m || s.dead || s === me) this.g.sel.delete(i); } return [...this.g.sel]; }
  say_(k, a) { const ids = this.ids(); if (!ids.length) return this.g.say('choose ships first: click one, or draw a box round them'); this.g.cmd(k, { ids, ...a }); this.g.sound.play('order', 0.7); }
  middle(ids) { let x = 0, y = 0, m = 0; for (const i of ids) { const s = this.g.W.byId.get(i); x += s.x * s.m; y += s.y * s.m; m += s.m; } return [x / m, y / m]; }
  // a formation where they are, facing the way most of them face
  stand(id) { this.form = id; const ids = this.ids(); if (!ids.length) return; const [x, y] = this.middle(ids); let c = 0, n = 0; for (const i of ids) { const s = this.g.W.byId.get(i); c += Math.cos(s.a); n += Math.sin(s.a); } this.say_('order', { k: 'form', shape: id, x, y, a: Math.atan2(n, c) }); }
  // to a point: they face the way they go, or the way you pulled the pointer
  move(x, y, a = null) { const ids = this.ids(); if (!ids.length) return false; const [X, Y] = this.middle(ids); this.say_('order', { k: 'form', shape: this.form, x, y, a: a === null ? Math.atan2(y - Y, x - X) : a }); return true; }
  follow() { const me = this.g.me(); if (!me) return; this.say_('order', { k: 'form', shape: this.form, t: me.id }); }
  engage() { this.g.sel.size ? this.g.cmd('order', { ids: this.ids(), k: 'share' }) : this.g.say('choose ships first'); this.g.sound.play('order', 0.8); }
  group(i) { const G = this.groups; if (this.g.keys.has('ShiftLeft') || this.g.keys.has('ShiftRight') || !G[i].length) { G[i] = this.ids(); } else { this.g.sel.clear(); for (const q of G[i]) if (this.g.W.byId.get(q)) this.g.sel.add(q); } const n = G[i].length; this.kG[i].relabel('ABCD'[i], n ? n + (n > 1 ? ' ships' : ' ship') : 'empty'); }
  take() { this.g.helm(); }
  helm(x, w, h) {
    const g = this.g, me = g.me(), t = g.time, IN = g.inside; if (!me || !me.m || me.dead) { T(x, 'YOU STEER NOTHING', w / 2, 20, 13, RD, 'center', 800); T(x, 'choose a ship and press HELM', w / 2, 36, 9, AM, 'center'); return; }
    T(x, IN ? 'YOU WALK ABOARD' : 'YOU STEER', 9, 14, 8, AM, 'left', 800); T(x, (q => q.name === 'you' || q.name === 'me' ? 'YOUR OWN SHIP' : q.name.toUpperCase().slice(0, 24))(IN ? g.host() : me), 9, 34, 14, CR, 'left', 800); const K = g.keys, k = c => K.has(c) && !IN, on = k('KeyW') || k('KeyS') || k('KeyQ') || k('KeyE') || k('KeyA') || k('KeyD'); [['W', 0, 1], ['A', -1, 0], ['S', 0, 0], ['D', 1, 0], ['Q', -1, 1], ['E', 1, 1]].forEach(([c, i, j]) => { const X = w - 34 + i * 15, Y = 27 - j * 15, q = k('Key' + c); x.fillStyle = q ? OR : 'rgba(141,255,189,.12)'; x.fillRect(X - 6, Y - 6, 13, 13); T(x, c, X + 0.5, Y + 4, 9, q ? '#fff' : DM, 'center', 800); });
    T(x, me.nav ? 'AUTOPILOT' : on ? 'ENGINES ANSWER YOU' : me.dock ? 'DOCKED' : 'READY', w - 62, 14, 8, on ? OR : DM, 'right', 800); T(x, `${g.calc(me).v.toFixed(0)} m/s`, w - 62, 34, 11, GR, 'right', 700); void t; void h;
  }
  list(x, w, h, hit) {
    const g = this.g, L = this.ids().map(i => g.W.byId.get(i)); T(x, `${L.length} ${L.length > 1 ? 'SHIPS LISTEN' : 'SHIP LISTENS'}`, 8, 14, 9, OR, 'left', 800); const me = g.me(), rows = 6; L.slice(0, rows).forEach((s, i) => { const y = 28 + i * 13, o = hit(4, y - 10, w - 8, 13, () => { if (g.keys.has('ShiftLeft')) g.sel.delete(s.id); else { g.sel.clear(); g.sel.add(s.id); } }), f = s.blocks.reduce((v, b) => v + b.hp, 0) / Math.max(1, s.blocks.reduce((v, b) => v + b.mx, 0)), q = s.order; if (o) { x.fillStyle = 'rgba(141,255,189,.12)'; x.fillRect(4, y - 10, w - 8, 13); }
      const deaf = me && s.net !== undefined && me.net !== undefined && s.net !== me.net, does = deaf ? 'no radio' : s.nav ? 'flies' : q && q.form ? (q.k === 'follow' ? 'with you' : Math.hypot(q.x - s.x, q.y - s.y) > 60 ? 'to its place' : 'in place') : q ? { guard: 'guards', follow: 'with you', move: 'on its way', attack: 'attacks', hold: 'holds' }[q.k] || '' : s.role === 'miner' ? 'mines' : s.role === 'hauler' ? 'hauls' : 'waits'; T(x, s.name.slice(0, 15), 8, y, 9, CR); T(x, does, w - 38, y, 8, deaf ? RD : DM, 'right'); T(x, (f * 100).toFixed(0) + '%', w - 7, y, 9, f < 0.6 ? RD : f < 0.95 ? AM : GR, 'right'); }); if (L.length > rows) T(x, `and ${L.length - rows} more`, w - 7, 14, 8, DM, 'right'); void h;
  }
  tick() {
    const g = this.g, z = this.size(); if (z !== this.z) { this.z = z; for (const d of [this.D, this.E]) { d.scale = z; d.place(); } } const busy = g.ui.open || g.ui.b.on || g.ui.men, n = busy ? 0 : this.ids().length, a = !busy; if (a !== this.a_) { this.a_ = a; this.D.show(a); } if (!!n !== this.n_) { this.n_ = !!n; this.E.show(!!n); } this.kH.on = n === 1; this.kB.on = !!(g.table && g.table.on); for (const [id, k] of this.kF) k.on = n > 1 && this.form === id; if (g.time - (this.t || 0) > 0.12) { this.t = g.time; if (a) this.S.paint(); if (n) this.L.paint(); }
  }
}
