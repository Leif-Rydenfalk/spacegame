// 3d-ui/tubes: displays that behave like glass tubes. You draw lines of light on a small canvas; what is shown went through a simulated tube:
// phosphor that lights up at once and fades slowly, red last; a glow that spreads in the glass; beam lines; a slightly round front; a dark rim;
// and the light of the picture lying on the sloped walls of the window it sits in. All tubes of a page share one clear canvas above the page and
// one small set of programs, are drawn at most 30 times a second, and rest when nothing on them changes.
//   const T = new Tubes(root); const t = T.add(element, (c, w, h, now) => { ...; return moving; }, { slope: 10 }); t.wake();
// kind 'veil' has no picture of its own: it lays beam lines, dark rim and reflection over ordinary words of the page.
const VS = `#version 300 es
in vec2 p; out vec2 v; void main(){ v=p*.5+.5; gl_Position=vec4(p,0.,1.); }`, H = `#version 300 es
precision highp float; in vec2 v; out vec4 o; `;
const FS = {
  // new light at once, old light fades: blue first, red last
  fade: H + 'uniform sampler2D a,b; uniform vec3 k; void main(){ vec3 n=texture(a,vec2(v.x,1.-v.y)).rgb, q=max(texture(b,v).rgb*k-.004,0.); o=vec4(max(n,q),1.); }',
  blur: H + 'uniform sampler2D a; uniform vec2 d; void main(){ vec3 s=texture(a,v).rgb*.2; for(int i=1;i<5;i++){ float f=float(i), w=.4*exp(-f*f*.11)*.52; s+=(texture(a,v+d*f).rgb+texture(a,v-d*f).rgb)*w; } o=vec4(s,1.); }',
  show: H + `uniform sampler2D a,g1,g2; uniform vec2 size,off; uniform float slope,r,cut,veil,t,dpr,power,round_;
  float box(vec2 q,vec2 h){ float z=min(r,min(h.x,h.y)); vec2 e=abs(q)-h+z; float d=length(max(e,0.))+min(max(e.x,e.y),0.)-z; if(cut>0.) d=max(d,(abs(q.x)+abs(q.y)-(h.x+h.y-cut))*.7071); return d; }
  float h21(vec2 q){ return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453); }
  void main(){ vec2 q=vec2(v.x-.5,.5-v.y)*size, hf=size*.5-slope; float outer=box(q,size*.5); if(outer>0.) discard; vec2 k=q-off; float d=box(k,hf);
    if(d>0.){ // the sloped wall: it mirrors the picture next to it, brighter near the glass
      vec2 e=vec2(.6,0.), n=normalize(vec2(box(k+e.xy,hf)-box(k-e.xy,hf),box(k+e.yx,hf)-box(k-e.yx,hf))+1e-5), m=k-n*(d*2.1+1.5); vec2 u=vec2(m.x/(2.*hf.x)+.5,.5-m.y/(2.*hf.y)); float near=1.-clamp(d/slope,0.,1.);
      vec3 c=(texture(a,u).rgb*.16+texture(g1,u).rgb*.7+texture(g2,u).rgb*.9)*(.25+.75*near)*(n.y<0.?1.15:n.y>.5?.7:.9)*(1.-veil); c+=vec3(.9,.42,.12)*veil*.10*near*power; o=vec4(c*power,0.); return; }
    vec2 u=k/hf; vec2 w=u*(1.+round_*vec2(u.y*u.y,u.x*u.x)); vec2 uv=vec2(w.x*.5+.5,.5-w.y*.5); float in_=step(max(abs(w.x),abs(w.y)),1.);
    float line=.5+.5*cos(k.y*6.28318/3.), rim=clamp(-d/26.,0.,1.); rim=rim*(2.-rim); float top=smoothstep(0.,16.,k.y+hf.y), side=length(u*vec2(.8,.9));
    vec2 lamp=(k/size.y)*mat2(.94,-.34,.34,.94); float shine=smoothstep(.0,.5,-lamp.y-.12)*smoothstep(.75,.2,abs(lamp.x+.35))*.020;
    if(veil>.5){ float dark=(1.-line)*.20+(1.-rim)*.45+(1.-top)*.35; o=vec4(vec3(1.,.62,.3)*shine*1.2+vec3(.022,.011,.004)*rim*(.6+.4*line),clamp(dark,0.,.85)); return; }
    float s=.7/(hf.x*2.); vec3 p=vec3(texture(a,uv+vec2(s,0.)).r,texture(a,uv).g,texture(a,uv-vec2(s,0.)).b)*in_; float lum=max(p.r,max(p.g,p.b)); vec3 c=p*mix(.62+.38*line,1.,lum*lum*.45)*1.12; c+=pow(lum,4.)*vec3(.16,.15,.10);
    c+=texture(g1,uv).rgb*.42*in_+texture(g2,uv).rgb*.55; c+=vec3(.020,.017,.014)*(1.1-side)*(.8+.2*line); c*=(.35+.65*rim)*(.55+.45*top)*power; c+=(h21(gl_FragCoord.xy+fract(t)*91.)-.5)*.010; c+=vec3(1.,.95,.88)*shine;
    o=vec4(max(c,0.),1.); }`,
};
export class Tubes {
  constructor(root = document.body, { calm = false, z = 3, shift = null, max = 2 } = {}) {
    const cv = this.cv = document.createElement('canvas'); cv.setAttribute('aria-hidden', 'true'); cv.dataset.tubes = ''; cv.style.cssText = `position:fixed;left:0;top:0;width:100vw;height:100vh;height:100lvh;pointer-events:none;z-index:${z}`;
    const g = this.g = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, preserveDrawingBuffer: true, powerPreference: 'low-power' }); if (!g) throw Error('no WebGL 2'); Object.assign(this, { calm, shift, max, all: new Set(), busy: false, last: 0, off: false }); root.append(cv);
    const sh = (k, s) => { const q = g.createShader(k); g.shaderSource(q, s); g.compileShader(q); if (!g.getShaderParameter(q, g.COMPILE_STATUS)) throw Error('tubes: ' + g.getShaderInfoLog(q)); return q; }, vs = sh(g.VERTEX_SHADER, VS); this.P = {};
    for (const n in FS) { const p = g.createProgram(); g.attachShader(p, vs); g.attachShader(p, sh(g.FRAGMENT_SHADER, FS[n])); g.bindAttribLocation(p, 0, 'p'); g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw Error('tubes: ' + g.getProgramInfoLog(p)); const u = {}; for (let i = 0; i < g.getProgramParameter(p, g.ACTIVE_UNIFORMS); i++) { const k = g.getActiveUniform(p, i).name; u[k] = g.getUniformLocation(p, k); } this.P[n] = { p, u }; }
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    this.on = [[window, 'resize', () => this.wake()], [window, 'scroll', () => this.wake(), { passive: true, capture: true }], [document, 'visibilitychange', () => document.hidden || this.wake()]]; for (const [t, k, f, o] of this.on) t.addEventListener(k, f, o); cv.addEventListener('webglcontextlost', () => { this.free(); });
  }
  tex(w, h) { const g = this.g, t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, w, h, 0, g.RGBA, g.UNSIGNED_BYTE, null); for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v); const f = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, f); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, t, 0); return { t, f, w, h }; }
  // draw(c, w, h, now) paints on black in page pixels and returns true while it wants to move on. tau: how long the light stays, in seconds
  add(e, draw, o = {}) { const q = { e, draw, slope: 10, r: 8, cut: 0, deep: 20, round: 0.022, tau: 0.16, power: 1, kind: draw ? 'tube' : 'veil', dirty: true, hot: 0, W: 0, H: 0, ...o, wake: () => { q.dirty = true; this.wake(); }, remove: () => { this.drop(q); this.all.delete(q); this.wake(); } }; if (draw) { q.cv = document.createElement('canvas'); q.c = q.cv.getContext('2d'); } this.all.add(q); this.wake(); return q; }
  drop(q) { const g = this.g; for (const k of ['src', 'A', 'B', 'g1', 'g1b', 'g2', 'g2b']) if (q[k]) { g.deleteTexture(q[k].t); g.deleteFramebuffer(q[k].f); q[k] = null; } }
  fit(q, w, h, d) { if (q.W === w && q.H === h && q.d === d) return; this.drop(q); Object.assign(q, { W: w, H: h, d, dirty: true }); const iw = Math.max(8, Math.round((w - q.slope * 2) * d)), ih = Math.max(8, Math.round((h - q.slope * 2) * d)); q.cv.width = iw; q.cv.height = ih; q.src = this.tex(iw, ih); q.A = this.tex(iw, ih); q.B = this.tex(iw, ih); const a = Math.max(4, iw / d / 2 | 0), b = Math.max(4, ih / d / 2 | 0); q.g1 = this.tex(a, b); q.g1b = this.tex(a, b); const c = Math.max(4, a / 5 | 0), e = Math.max(4, b / 5 | 0); q.g2 = this.tex(c, e); q.g2b = this.tex(c, e); }
  use(n, L, to) { const g = this.g, { p, u } = this.P[n]; g.useProgram(p); L.forEach(([k, t], i) => { g.activeTexture(g.TEXTURE0 + i); g.bindTexture(g.TEXTURE_2D, t.t); g.uniform1i(u[k], i); }); if (to) { g.bindFramebuffer(g.FRAMEBUFFER, to.f); g.viewport(0, 0, to.w, to.h); } return u; }
  tri() { this.g.drawArrays(this.g.TRIANGLES, 0, 3); }
  wake() { if (!this.busy && !this.off && !document.hidden) { this.busy = true; requestAnimationFrame(t => this.frame(t)); } }
  frame(now) {
    if (this.off || document.hidden) { this.busy = false; return; } if (now - this.last < 30) { requestAnimationFrame(t => this.frame(t)); return; } const dt = Math.min(0.1, (now - this.last) / 1000), g = this.g, d = Math.min(this.max, devicePixelRatio || 1), vw = innerWidth, vh = this.cv.clientHeight || innerHeight, W = Math.round(vw * d), HH = Math.round(vh * d); this.last = now; if (this.cv.width !== W || this.cv.height !== HH) { this.cv.width = W; this.cv.height = HH; } let more = false; const L = [];
    for (const q of [...this.all]) { if (!q.e.isConnected) { q.remove(); continue; } const b = q.e.getBoundingClientRect(); if (b.width < 24 || b.height < 24 || b.bottom < 0 || b.top > vh || b.right < 0 || b.left > vw) continue; L.push([q, b]); if (!q.draw) continue; this.fit(q, Math.round(b.width), Math.round(b.height), d); g.disable(g.BLEND);
      if (q.dirty || q.moving) { const c = q.c; c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.setLineDash([]); c.fillStyle = '#000'; c.fillRect(0, 0, q.cv.width, q.cv.height); c.setTransform(d, 0, 0, d, 0, 0); q.dirty = false; try { q.moving = !!q.draw(c, q.cv.width / d, q.cv.height / d, now) && !this.calm; } catch (e) { q.moving = false; console.error(e); } g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, q.src.t); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, q.cv); q.hot = 40; }
      if (q.hot > 0) { const cool = s => this.calm ? 0 : Math.exp(-dt / (q.tau * s)); g.uniform3f(this.use('fade', [['a', q.src], ['b', q.A]], q.B).k, cool(1.5), cool(1), cool(0.6)); this.tri(); [q.A, q.B] = [q.B, q.A]; const blur = (from, to, x, y) => { g.uniform2f(this.use('blur', [['a', from]], to).d, x / to.w, y / to.h); this.tri(); }; blur(q.A, q.g1b, 1.2, 0); blur(q.g1b, q.g1, 0, 1.2); blur(q.g1, q.g2b, 1.3, 0); blur(q.g2b, q.g2, 0, 1.3); q.hot = this.calm ? 0 : q.hot - 1; }
      if (q.moving || q.hot > 0) more = true; }
    g.bindFramebuffer(g.FRAMEBUFFER, null); g.viewport(0, 0, W, HH); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT); g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
    for (const [q, b] of L) { const z = q.none || (q.none = { t: null }), u = this.use('show', [['a', q.A || z], ['g1', q.g1 || z], ['g2', q.g2 || z]]), s = this.shift ? this.shift(11 - q.deep, b.left + b.width / 2, b.top + b.height / 2) : [0, 0]; g.viewport(Math.round(b.left * d), Math.round(HH - b.bottom * d), Math.round(b.width * d), Math.round(b.height * d)); g.uniform2f(u.size, b.width, b.height); g.uniform2f(u.off, s[0], s[1]); for (const [k, v] of [['slope', q.slope], ['r', q.r === 'round' ? 9999 : Math.max(1, q.r - q.slope * 0.6)], ['cut', q.cut ? Math.max(1, q.cut - q.slope * 0.586) : 0], ['veil', q.draw ? 0 : 1], ['t', this.calm ? 0 : now / 1000], ['dpr', d], ['power', q.power], ['round_', q.draw ? q.round : 0]]) if (u[k]) g.uniform1f(u[k], v); this.tri(); }
    if (more) requestAnimationFrame(t => this.frame(t)); else this.busy = false;
  }
  free() { if (this.off) return; this.off = true; for (const [t, k, f, o] of this.on) t.removeEventListener(k, f, o); this.cv.remove(); }
}
