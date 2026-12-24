// touch: phones and tablets. Two floating thumb sticks, a context set of buttons, pinch to zoom, tap to aim.
// Nothing here knows any game logic: it writes into the same `input` object the keyboard and the mouse write into
// (keys, pressed, mx, my, down, clicked, wheel), so every act and every system works unchanged. The acts publish a
// small context (TOUCH.ctx) that says what the buttons are and where on the screen the body is, so the aim stick can
// point out from it.
//
// Desktop is untouched: the overlay comes up only on a touch device (coarse pointer, no hover), on the first real
// touch, or when the url says ?touch=1. ?touch=0 keeps it off for good.
import { G, input, events, clamp } from './core.js';

const q = new URLSearchParams(location.search), forced = q.get('touch');
const coarse = forced === '1' ? true : forced === '0' ? false
  : (matchMedia('(pointer: coarse)').matches && matchMedia('(hover: none)').matches)
  || (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) <= 860);

export const TOUCH = {
  on: coarse,                      // the overlay is up and the sticks feed the input
  coarse,                          // a touch device: the renderer caps the pixel ratio on these
  ctx: null,                       // { act, primary, second, jump, use, buttons, more, blocked } from the act
  anchor: null,                    // () => [x, y]: where on the screen the thing we aim from is
  reachPx: 180,                    // how far from it the aim can be pushed
  aim: { x: 150, y: -30 },         // the aim as an offset from the anchor; it stays where it is put
  blocked: false,                  // a window or the title screen is up: the sticks step aside
};
// a hint written for the keyboard, said in touch words instead ("f  open chest" -> "use  open chest")
const NAMES = { f: 'use', x: 'more>reactor', g: 'more>legs', r: 'fix', k: 'more>kerf', 'shift+f': 'hold use', 's or f': 'use', 'w or f': 'use', e: 'pack', i: 'pack', j: 'ai', tab: 'plan', v: 'grab', h: 'scan', c: 'fists', z: 'drop', q: 'pick', t: 'clear', y: 'yes', n: 'guard', m: 'map', l: 'lamp', b: 'hangar', p: 'auto', lmb: 'fire', rmb: '2nd' };
export function sayKey(s) {
  if (!TOUCH.on || !s) return s;
  return String(s).replace(/(^|[\s(])(shift\+f|s or f|w or f|lmb|rmb|tab|[a-z])(?=(\s\s|\s*$|\)))/g, (m, p, k) => p + (NAMES[k] || k));
}

// ---- keys this module holds -----------------------------------------------------------------------------------
const held = new Set(), sticky = new Set();
function applyKeys(want) {
  for (const k of want) if (!held.has(k)) { if (!input.keys.has(k)) input.pressed.add(k); input.keys.add(k); held.add(k); }
  for (const k of [...held]) if (!want.has(k)) { input.keys.delete(k); held.delete(k); }
}

// ---- state ------------------------------------------------------------------------------------------------------
const pts = new Map();             // live touches: sticks, buttons, free fingers
let root = null, probe = null, moreOpen = false, sig = '', msig = '', pinch = null, pinchDir = 0;
const els = {}, sa = { t: 0, r: 0, b: 0, l: 0 };
let R = 74;                        // the stick's radius, a little smaller on a short screen
const btns = [];                   // the context buttons, each { id, label, key, mouse, el, down, min }
const fixed = {};                  // the four big ones: pri, sec, jet, use
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };

const CSS = `
#touch{position:fixed;inset:0;pointer-events:none;z-index:4;font:11px/1.15 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.05em;text-transform:uppercase;color:rgba(200,214,222,.92);-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
#touch.hid{display:none}
#touch .ring{position:absolute;border:1px solid rgba(159,179,191,.2);border-radius:50%;background:rgba(2,3,5,.25);box-sizing:border-box}
#touch .nub{position:absolute;border:1px solid rgba(255,179,71,.55);border-radius:50%;background:rgba(255,179,71,.13);width:54px;height:54px;margin:-27px 0 0 -27px;box-sizing:border-box}
#touch .tb{position:absolute;pointer-events:auto;box-sizing:border-box;display:flex;align-items:center;justify-content:center;text-align:center;padding:2px;border:1px solid rgba(159,179,191,.42);background:rgba(2,3,5,.66);border-radius:9px;word-break:break-word}
#touch .tb.rnd{border-radius:50%}
#touch .tb.dn{border-color:rgba(255,179,71,.95);background:rgba(255,179,71,.22);color:#ffe3bb}
#touch .tb.pri{font-size:12px;border-color:rgba(255,179,71,.6)}
#touch .ret{position:absolute;width:40px;height:40px;margin:-20px 0 0 -20px;border:1px solid rgba(255,179,71,.45);border-radius:50%;box-sizing:border-box}
#touch .ret:after{content:'';position:absolute;left:18px;top:18px;width:3px;height:3px;background:rgba(255,179,71,.95)}
#touch .more{position:absolute;pointer-events:auto;box-sizing:border-box;display:none;grid-template-columns:repeat(auto-fill,minmax(86px,1fr));gap:6px;padding:10px;background:rgba(2,3,5,.94);border:1px solid rgba(159,179,191,.35);overflow:auto;-webkit-overflow-scrolling:touch}
#touch .more.open{display:grid}
#touch .more .tb{position:relative;left:auto;top:auto;width:auto;height:46px;border-radius:4px}
#tprobe{position:fixed;left:0;top:0;width:0;height:0;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);pointer-events:none;visibility:hidden}
`;

function readInsets() { const s = getComputedStyle(probe); sa.t = parseFloat(s.paddingTop) || 0; sa.r = parseFloat(s.paddingRight) || 0; sa.b = parseFloat(s.paddingBottom) || 0; sa.l = parseFloat(s.paddingLeft) || 0; }
const zoneTop = () => innerHeight - Math.min(300, innerHeight * 0.54);
const home = s => s === 'm' ? [sa.l + 14 + R, innerHeight - sa.b - 16 - R] : [innerWidth - sa.r - 14 - R, innerHeight - sa.b - 16 - R];
const put = (e, cx, cy, d) => { e.style.width = e.style.height = d + 'px'; e.style.left = (cx - d / 2) + 'px'; e.style.top = (cy - d / 2) + 'px'; };

function layout() {
  if (!root) return;
  readInsets();
  const w = innerWidth, h = innerHeight, tall = h >= 600;
  R = Math.max(54, Math.min(74, Math.round(h * 0.185)));
  for (const k of ['mring', 'aring']) { els[k].style.width = els[k].style.height = (R * 2) + 'px'; }
  const cy = h - sa.b - 16 - R, ringTop = cy - R;
  // the two big buttons: over the sticks where the screen is tall, beside them where it is not
  if (tall) { put(fixed.pri.el, w - sa.r - 58, ringTop - 48, 82); put(fixed.sec.el, w - sa.r - 150, ringTop - 112, 58); put(fixed.jet.el, sa.l + 58, ringTop - 48, 76); put(fixed.use.el, sa.l + 146, ringTop - 112, 58); }
  else { put(fixed.pri.el, w - sa.r - 14 - 2 * R - 52, cy - 36, 76); put(fixed.sec.el, w - sa.r - 14 - 2 * R - 130, cy + 14, 52); put(fixed.jet.el, sa.l + 14 + 2 * R + 52, cy - 36, 76); put(fixed.use.el, sa.l + 14 + 2 * R + 130, cy + 14, 52); }
  const ce = fixed.cls.el; ce.style.width = '86px'; ce.style.height = '46px'; ce.style.left = (w - sa.r - 96) + 'px'; ce.style.top = (h - sa.b - 56) + 'px';
  // the rest: a grid against the right edge, top down, wrapping left, never into a thumb zone
  // a host page that can take a problem report puts a small button in the top right corner: leave it room
  const top = sa.t + 8 + (typeof window.ceReport === 'function' ? 42 : 0), bot = Math.min(ringTop, parseFloat(fixed.pri.el.style.top) || ringTop) - 10, per = Math.max(1, Math.floor((bot - top) / 58));
  btns.forEach((b, i) => { const col = Math.floor(i / per), row = i % per; b.el.style.width = b.el.style.height = '52px'; b.el.style.left = (w - sa.r - 8 - 52 - col * 58) + 'px'; b.el.style.top = (top + row * 58) + 'px'; });
  const mw = Math.min(w - 20, 430), mh = Math.min(h - 20, 430);
  els.more.style.left = ((w - mw) / 2) + 'px'; els.more.style.top = ((h - mh) / 2) + 'px'; els.more.style.width = mw + 'px'; els.more.style.maxHeight = mh + 'px';
}

function buildButtons(list) {
  const s = list.map(b => b.id + '|' + b.label).join(',');
  if (s === sig) return; sig = s;
  for (const b of btns) b.el.remove();
  btns.length = 0;
  for (const d of list) { const e = el('div', 'tb', d.label); e.dataset.t = 'b'; e.dataset.i = d.id; root.appendChild(e); btns.push({ ...d, el: e, down: false, min: 0 }); }
  layout();
}
function buildMore(list0) {
  // the host page can offer a way to report a problem: it belongs in here, not over the game
  const list = typeof window.ceReport === 'function' ? list0.concat([{ id: '__report', label: 'report a<br>problem' }]) : list0;
  const s = list.map(b => b.id + '|' + b.label).join(',');
  if (s === msig) return; msig = s;
  els.more.__list = list;
  els.more.innerHTML = list.map(b => `<div class="tb${b.sticky && sticky.has(b.key) ? ' dn' : ''}" data-t="m" data-i="${b.id}">${b.label}</div>`).join('') + '<div class="tb" data-t="m" data-i="__close">close</div>';
}

export function initTouch() {
  if (forced === '0') return;
  const st = el('style'); st.textContent = CSS; document.head.appendChild(st);
  probe = el('div'); probe.id = 'tprobe'; document.body.appendChild(probe);
  root = el('div'); root.id = 'touch'; document.body.appendChild(root);
  els.mring = el('div', 'ring'); els.aring = el('div', 'ring'); els.mnub = el('div', 'nub'); els.anub = el('div', 'nub'); els.ret = el('div', 'ret');
  for (const [k, cls, label, d] of [['pri', 'tb rnd pri', 'fire', { mouse: 0 }], ['sec', 'tb rnd', '2nd', { mouse: 2 }], ['jet', 'tb rnd', 'jump', { key: ' ' }], ['use', 'tb rnd', 'use', { key: 'f' }], ['cls', 'tb', 'close', { key: 'Escape' }]]) {
    const e = el('div', cls, label); e.dataset.t = k; fixed[k] = { ...d, el: e, down: false, min: 0 };
  }
  els.more = el('div', 'more'); els.more.dataset.t = 'mp';
  root.append(els.mring, els.aring, els.mnub, els.anub, els.ret, fixed.pri.el, fixed.sec.el, fixed.jet.el, fixed.use.el, fixed.cls.el, els.more);
  root.classList.toggle('hid', !TOUCH.on);
  document.body.classList.toggle('touch', TOUCH.on);
  if (TOUCH.on) G.hudK = 1.2;
  layout(); addEventListener('resize', layout); addEventListener('orientationchange', () => setTimeout(layout, 300));
  addEventListener('touchstart', onDown, { passive: false });
  addEventListener('touchmove', onMove, { passive: false });
  addEventListener('touchend', onUp, { passive: true });
  addEventListener('touchcancel', onUp, { passive: true });
  addEventListener('blur', release);
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') release(); });
  addEventListener('dblclick', e => { if (TOUCH.on && e.cancelable) e.preventDefault(); }, { passive: false });
}
function release() { for (const b of btns.concat(Object.values(fixed), loose)) { b.down = false; b.min = 0; b.el.classList.remove('dn'); } loose.length = 0; pts.clear(); pinch = null; pinchDir = 0; }

const inUI = t => { const e = t.target; return e && e.closest && e.closest('#ui,#dev'); };
const btnAt = t => { const e = t.target; const n = e && e.closest && e.closest('[data-t]'); return n || null; };

function onDown(ev) {
  if (!TOUCH.on) { TOUCH.on = true; if (root) root.classList.remove('hid'); document.body.classList.add('touch'); G.hudK = 1.2; layout(); }
  events.emit('gesture');
  let swallow = false;
  for (const t of ev.changedTouches) {
    if (inUI(t)) continue;                                 // the dom interface handles its own taps (pointer events)
    swallow = true;
    const n = btnAt(t);
    if (n) { pressNode(n, t.identifier); continue; }
    if (TOUCH.blocked) continue;
    const x = t.clientX, y = t.clientY, zt = zoneTop();
    const free = ![...pts.values()].some(p => p.kind === 'm');
    const freeA = ![...pts.values()].some(p => p.kind === 'a');
    if (y > zt && x < innerWidth * 0.46 && free) pts.set(t.identifier, { kind: 'm', x, y, ox: x, oy: y });
    else if (y > zt && x > innerWidth * 0.54 && freeA) pts.set(t.identifier, { kind: 'a', x, y, ox: x, oy: y });
    else pts.set(t.identifier, { kind: 'f', x, y, ox: x, oy: y, t0: performance.now() });
  }
  if (swallow && ev.cancelable) ev.preventDefault();
  checkPinch();
}
function pressNode(n, id) {
  const kind = n.dataset.t;
  let b = fixed[kind] || null;
  if (kind === 'b') b = btns.find(q2 => q2.el === n);
  else if (kind === 'm') {
    const i = n.dataset.i;
    if (i === '__close' || i === '__report') { moreOpen = false; els.more.classList.remove('open'); if (i === '__report') try { window.ceReport('spacegame', 'Spacegame'); } catch (_) {} return; }
    const d = (els.more.__list || []).find(q2 => q2.id === i); if (!d) return;
    if (d.sticky) { if (sticky.has(d.key)) sticky.delete(d.key); else sticky.add(d.key); n.classList.toggle('dn', sticky.has(d.key)); return; }
    b = { ...d, el: n, down: true, min: 2 }; loose.push(b); pts.set(id, { kind: 'btn', btn: b });
    n.classList.add('dn'); return;
  }
  if (!b || kind === 'mp') return;
  if (b.panel) { moreOpen = !moreOpen; els.more.classList.toggle('open', moreOpen); return; }
  if (b.sticky) { if (sticky.has(b.key)) sticky.delete(b.key); else sticky.add(b.key); b.el.classList.toggle('dn', sticky.has(b.key)); return; }
  b.down = true; b.min = 2; b.el.classList.add('dn');
  pts.set(id, { kind: 'btn', btn: b });
}
function onMove(ev) {
  let swallow = false;
  for (const t of ev.changedTouches) {
    const p = pts.get(t.identifier); if (!p) continue;
    swallow = true; p.x = t.clientX; p.y = t.clientY;
  }
  if (swallow && ev.cancelable) ev.preventDefault();
  checkPinch();
}
function onUp(ev) {
  for (const t of ev.changedTouches) {
    const p = pts.get(t.identifier); if (!p) continue;
    pts.delete(t.identifier);
    if (p.kind === 'btn' && p.btn) { p.btn.down = false; p.btn.el.classList.remove('dn'); }
    // a short tap out in the world aims there: the exact shot, with no finger over the target
    if (p.kind === 'f' && performance.now() - p.t0 < 350 && Math.abs(p.x - p.ox) + Math.abs(p.y - p.oy) < 14 && !TOUCH.blocked && pts.size === 0) {
      const a = anchorPt(); TOUCH.aim.x = p.x - a[0]; TOUCH.aim.y = p.y - a[1];
    }
  }
  checkPinch();
}
const loose = [];                  // buttons from the more panel, kept alive for their minimum frames
function checkPinch() {
  const free = [...pts.values()].filter(p => p.kind === 'f');
  if (free.length >= 2) { const d = Math.hypot(free[0].x - free[1].x, free[0].y - free[1].y); if (!pinch) pinch = { d }; else { pinchDir += d - pinch.d; pinch.d = d; } }
  else { pinch = null; }
}
const anchorPt = () => { const a = TOUCH.anchor && TOUCH.anchor(); return a && isFinite(a[0]) && isFinite(a[1]) ? a : [innerWidth / 2, innerHeight / 2]; };
const find = k => { for (const p of pts.values()) if (p.kind === k) return p; return null; };

// ---- one frame ---------------------------------------------------------------------------------------------------
// called at the top of the frame, before the act steps: what the thumbs are doing becomes keys, mouse buttons and a
// mouse position, and nothing is ever left held.
export function stepTouch() {
  if (!root) return;
  if (!TOUCH.on) { if (held.size) applyKeys(new Set()); return; }
  const c = TOUCH.ctx || {}, space = c.act === 'space';
  // a window, the title screen or the dev menu is up: the thumbs stand down and the dom interface has the screen
  if (!els.win) { els.win = document.getElementById('win'); els.title = document.getElementById('title'); els.dev = document.getElementById('dev'); }
  const up = e => e && e.style.display && e.style.display !== 'none';
  TOUCH.blocked = !!c.blocked || up(els.win) || up(els.title) || up(els.dev);
  const hide = TOUCH.blocked;
  for (const k of ['mring', 'aring', 'mnub', 'anub', 'ret']) els[k].style.display = hide ? 'none' : '';
  for (const k of ['pri', 'sec', 'jet', 'use']) fixed[k].el.style.display = hide ? 'none' : '';
  fixed.cls.el.style.display = up(els.win) ? '' : 'none';       // a window is open: one way out of it, always in the same place
  if (hide && moreOpen) { moreOpen = false; els.more.classList.remove('open'); }
  buildButtons(c.buttons || []); buildMore(c.more || []);
  fixed.jet.key = c.jumpKey || ' '; fixed.use.key = c.useKey || 'f';       // the same two buttons jump and use on the surface, burn and dock in space
  for (const b of btns) b.el.style.display = hide ? 'none' : '';

  const want = new Set(sticky);
  // left thumb: walk and jump, or turn the ship and burn
  let mdx = 0, mdy = 0; const mp = find('m');
  if (mp) { let dx = (mp.x - mp.ox) / R, dy = (mp.oy - mp.y) / R; const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; } mdx = dx; mdy = dy; }
  if (!hide) {
    if (Math.abs(mdx) > 0.22) want.add(mdx > 0 ? 'd' : 'a');
    if (mdy > 0.5) want.add('w');
    if (mdy < -0.5) want.add('s');
  }
  // right thumb: where the hands point. The aim stays where it was put, so the thumb can leave it and press fire.
  let adx = 0, ady = 0; const ap = find('a');
  if (ap && !hide) {
    const dx = (ap.x - ap.ox) / R, dy = (ap.y - ap.oy) / R, l = Math.hypot(dx, dy);
    if (l > 0.08) { const m = Math.min(1, l), reach = TOUCH.reachPx * (0.16 + 0.84 * m); adx = dx / l * m; ady = dy / l * m; TOUCH.aim.x = dx / l * reach; TOUCH.aim.y = dy / l * reach; }
  }
  const a = anchorPt();
  input.mx = clamp(a[0] + TOUCH.aim.x, 2, innerWidth - 2); input.my = clamp(a[1] + TOUCH.aim.y, 2, innerHeight - 2);
  els.ret.style.left = input.mx + 'px'; els.ret.style.top = input.my + 'px';
  const [mhx, mhy] = home('m'), [ahx, ahy] = home('a');
  els.mnub.style.left = (mp ? mp.ox + mdx * R : mhx) + 'px'; els.mnub.style.top = (mp ? mp.oy - mdy * R : mhy) + 'px';
  els.anub.style.left = (ap ? ap.ox + adx * R : ahx) + 'px'; els.anub.style.top = (ap ? ap.oy + ady * R : ahy) + 'px';
  els.mring.style.left = ((mp ? mp.ox : mhx) - R) + 'px'; els.mring.style.top = ((mp ? mp.oy : mhy) - R) + 'px';
  els.aring.style.left = ((ap ? ap.ox : ahx) - R) + 'px'; els.aring.style.top = ((ap ? ap.oy : ahy) - R) + 'px';
  // buttons: a tap always lasts at least two frames, so a hit() is never missed
  let m0 = false, m2 = false;
  if (hide) for (const b of btns.concat([fixed.pri, fixed.sec, fixed.jet, fixed.use], loose)) { b.down = false; b.min = 0; b.el.classList.remove('dn'); }
  const fire = b => { if (b.key) want.add(b.key); if (b.mouse === 0) m0 = true; if (b.mouse === 2) m2 = true; };
  for (const b of btns.concat(Object.values(fixed), loose)) { if (b.down || b.min > 0) fire(b); if (b.min > 0 && !b.down) b.min--; }
  for (let i = loose.length - 1; i >= 0; i--) if (!loose[i].down && loose[i].min <= 0) loose.splice(i, 1);
  // pinch: out and in. The surface zooms on its own keys, space on the wheel.
  if (Math.abs(pinchDir) > 0.5) {
    if (space) input.wheel -= pinchDir * 7; else want.add(pinchDir > 0 ? '=' : '-');
    pinchDir *= 0.4;
  } else pinchDir = 0;
  if (hide) { m0 = false; m2 = false; }
  applyKeys(want);
  for (const i of [0, 2]) { const v = i === 0 ? m0 : m2; if (v && !input.down[i]) input.clicked[i] = true; input.down[i] = v; }
  // the two big buttons say what they do right now
  for (const [k, v] of [['pri', c.primary], ['sec', c.second], ['jet', c.jump], ['use', c.use]]) if (v !== undefined && fixed[k].el.innerHTML !== v) fixed[k].el.innerHTML = v;
}
