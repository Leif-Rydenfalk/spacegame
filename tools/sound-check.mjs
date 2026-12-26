// tools/sound-check: listen to the inside of a real ship without a pair of ears.
// It serves the repo, opens headless Chrome, renders ten seconds of belt/aboard-sound.js into an
// OfflineAudioContext while the real simulation runs beside it, and checks what came out:
//   no NaN, nothing clipping, a source to port is louder on the left, a wall is quieter than a doorway,
//   and a room with no air is all but silent.
// It writes the WAV files and a picture of the spectrum so the sound can also be listened to and looked at.
//
//   node tools/sound-check.mjs [--out DIR] [--chrome PATH] [--port 5251] [--secs 10] [--keep]
//
// Never run this on the Mac: it opens a browser. On a Linux machine with Chrome: node tools/sound-check.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const has = k => process.argv.includes('--' + k);
const OUT = path.resolve(arg('out', path.join(os.tmpdir(), 'sound-check')));
const PORT = +arg('port', 5251);
const SECS = +arg('secs', 10);
const CHROME = arg('chrome', process.env.CHROME || '/usr/bin/google-chrome');

// puppeteer-core may live beside the repo rather than inside it
function loadPuppeteer() {
  for (const base of [ROOT, path.join(ROOT, '..')]) {
    try { return createRequire(path.join(base, 'x.js'))('puppeteer-core'); } catch { /* try the next one */ }
  }
  throw new Error('puppeteer-core not found. Looked beside the repo');
}

const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.css': 'text/css', '.wasm': 'application/wasm' };

// ---- the page that does the listening --------------------------------------------------------------------
const PAGE = secs => `<!doctype html><meta charset=utf8><title>sound check</title><body><canvas id=sg width=960 height=260></canvas>
<script type="module">
import { DESIGNS, DEF, T } from '/src/sim/data.js';
import { makeShip, systems } from '/src/sim/ship.js';
import * as abs from '/src/belt/aboard-sound.js';

// 1536 samples a frame: a whole number of Web Audio render blocks, which is what suspend() can stop on
const SECS = ${secs}, RATE = 48000, STEP = 1536 / 48000;
const sq = (t, i, j = 0) => [T[t], [i * 4, j * 4, i * 4 + 4, j * 4, i * 4 + 4, j * 4 + 4, i * 4, j * 4 + 4], 0, 0];

// Render one scene. build() gives back { ship, at: {x,y,a}, each(s, t) }.
// The ship is stepped by the real sim, and aboard-sound is asked for a frame, at every suspend point.
async function render(build, secs = SECS) {
  const ctx = new OfflineAudioContext(2, Math.ceil(RATE * secs), RATE);
  // the same master the game has: Ears' gain then its limiter
  const out = ctx.createGain(); out.gain.value = 0.5;
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -12; lim.ratio.value = 6;
  out.connect(lim); lim.connect(ctx.destination);
  const made = build(ctx);
  const s = made.ship, L = made.at;
  abs.outside();
  let acc = 0, t = 0;
  const frames = Math.floor(secs / STEP);
  for (let i = 1; i < frames; i++) {
    ctx.suspend(i * STEP).then(() => {
      t = i * STEP; acc += STEP;
      while (acc >= 0.1) { acc -= 0.1; systems(s, 0.1, []); }
      if (made.each) made.each(s, t, L);
      abs.inside(s, L, STEP, { ctx, out });
      ctx.resume();
    });
  }
  const t0 = performance.now();
  const buf = await ctx.startRendering();
  const ms = performance.now() - t0;
  const was = abs.where(), js = abs.cpuMs(), voices = abs.voices();
  abs.outside();
  return { buf, ms, js, voices, heard: (was && was.heard) || [] };
}

// ---- the scenes ------------------------------------------------------------------------------------------
// A ship out of the game's own designs, at work: machines running, a fire alight, the guns going.
function life(ctx) {
  void ctx;
  const s = makeShip(1, DESIGNS.station.blocks, { crew: 24, team: 1 });
  s.cmd.fire = 7; s.alert = 4; s.w = 0.05; s.top = 0.3;
  for (let i = 0; i < 60; i++) systems(s, 0.1, []);
  const room = s.rooms.find(b => DEF[b.t].walk) || s.blocks[0];
  const burn = s.rooms[Math.min(3, s.rooms.length - 1)];
  const L = { x: room.x, y: room.y, a: 0, b: room };
  let walk = 0;
  return { ship: s, at: L, each: (q, t) => {
    // exactly one room burns, every run. Fire spreads by chance in the simulation, and a scene that lights a
    // different number of rooms each time cannot be measured against the last one.
    for (const b of q.blocks) b.fire = b === burn ? 0.5 : 0;
    // the player walks a slow circle in the room, so the whole ship turns round the head
    walk += STEP; L.a = walk * 0.5;
    L.x = room.x + Math.cos(walk * 0.7) * Math.min(1.4, room.ri * 0.4);
    L.y = room.y + Math.sin(walk * 0.7) * Math.min(1.4, room.ri * 0.4);
    q.w = 0.05 + Math.sin(t) * 0.04; q.top = 0.3 + Math.sin(t * 0.6) * 0.3;
    if (Math.abs(t - 2.0) < STEP / 2) abs.hit(q, room.x + 6, room.y - 4, 4e7);
    if (Math.abs(t - 5.5) < STEP / 2) abs.doorway(room.x + 2, room.y + 2);
  } };
}

// Three parts in a row, with a fire burning in the far one. The middle is either a corridor, which gives two
// doorways to come through, or a slab of frame, which gives no way through the air at all. With the lights out
// the fire is the only thing making a noise, so what is measured is the way it took and nothing else.
// A reactor would not do here: it holds no air, so even next door it is only ever heard through the metal.
function line(kind) {
  return () => {
    const mid = kind === 'wall' ? sq('hull', 1) : sq('corridor', 1);
    const s = makeShip(2, [sq('corridor', 0), mid, sq('corridor', 2)], { crew: 0 });
    for (let i = 0; i < 80; i++) systems(s, 0.1, []);
    const room = s.blocks[0], far = s.blocks[2];
    return { ship: s, at: { x: room.x, y: room.y, a: 0, b: room }, each: q => {
      for (const b of q.blocks) b.fire = b === far ? 1 : 0;
      q.folk = []; q.charge = 0;
    } };
  };
}

// Two corridors beside the room you stand in, and a fire in exactly one of them. The frame is x ahead and
// y to port, so with the player facing +x a fire at +y must come out of the left ear.
// A fire is used because its loudness is one number the test sets itself, so nothing else can outweigh it.
function side(sign) {
  return () => {
    // no reactor: its deep centred hum carries more energy than the fire and would drown the sides out
    const s = makeShip(3, [sq('corridor', 0), sq('corridor', 0, sign), sq('corridor', 0, -sign)], { crew: 0 });
    for (let i = 0; i < 80; i++) systems(s, 0.1, []);
    const room = s.blocks[0], lit = s.blocks[1];
    return { ship: s, at: { x: room.x, y: room.y, a: 0, b: room }, each: q => {
      lit.fire = 1; for (const b of q.blocks) if (b !== lit) b.fire = 0;     // only that room burns
      q.folk = [];                                                          // nobody runs in to put it out
      q.charge = 0;                                                         // and the lights are out, so the
    } };                                                                    // fire is the only thing with a side
  };
}

// The very same row with the very same fire, but every room has lost its air.
function vacuum() {
  const made = line('door')();
  const inner = made.each;
  return { ...made, each: q => {
    inner(q);
    for (const b of q.blocks) if (b.air) { b.air.n2 = 1e-6; b.air.o2 = 1e-7; b.air.co2 = 0; }
  } };
}

// What the sound alone costs. The stepped render above pays for 125 stops and starts a scene, which is the
// test's own cost, not the game's. Here the graph is set up once and then simply left to run, so the number
// is the signal work and nothing else. Three goes, best of three, because the machine may be busy.
async function dsp(build, secs, tries = 5) {
  const run = async quiet => {
    const ctx = new OfflineAudioContext(2, Math.ceil(RATE * secs), RATE);
    const out = ctx.createGain(); out.gain.value = 0.5;
    const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -12; lim.ratio.value = 6;
    out.connect(lim); lim.connect(ctx.destination);
    const made = build(ctx), s = made.ship, L = made.at;
    abs.outside();
    // two frames so every voice exists and is placed, then let it play
    abs.inside(s, L, STEP, { ctx, out }); abs.inside(s, L, STEP, { ctx, out });
    const n = abs.voices();
    if (quiet) for (const v of abs.space().voices) v.silence(0.001);        // the shared room, with nothing in it
    const t0 = performance.now();
    await ctx.startRendering();
    const ms = performance.now() - t0;
    abs.outside();
    return { ms, n };
  };
  // one plain one second mono reverb, rendered the same way. This machine may be busy, which slows the
  // measurement and the reference alike, so the two together say what the sound costs wherever it is run.
  const ref = async () => {
    const ctx = new OfflineAudioContext(1, Math.ceil(RATE * secs), RATE);
    const ir = ctx.createBuffer(1, RATE, RATE), d = ir.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / RATE * 7);
    const c = ctx.createConvolver(); c.buffer = ir;
    const n = ctx.createBufferSource(), b = ctx.createBuffer(1, RATE, RATE), e = b.getChannelData(0);
    for (let i = 0; i < e.length; i++) e[i] = Math.random() * 0.2 - 0.1;
    n.buffer = b; n.loop = true; n.connect(c).connect(ctx.destination); n.start();
    const t0 = performance.now(); await ctx.startRendering(); return performance.now() - t0;
  };
  let full = 1e9, room = 1e9, one = 1e9, voices = 0;
  for (let i = 0; i < tries; i++) {
    const a = await run(false); full = Math.min(full, a.ms); voices = a.n;
    const b = await run(true); room = Math.min(room, b.ms);
    one = Math.min(one, await ref());
  }
  return { ms: full, room, one, voices, secs };
}

// A plain centred noise into the room with nothing else going on. A room is symmetric, so what comes out
// must be too: this catches a lean in the reverb itself, which would tilt everything else with it.
async function balance(secs = 4) {
  const ctx = new OfflineAudioContext(2, Math.ceil(RATE * secs), RATE);
  const out = ctx.createGain(); out.gain.value = 0.5; out.connect(ctx.destination);
  const s = makeShip(9, [sq('corridor', 0), sq('corridor', 1)], { crew: 0 });
  for (let i = 0; i < 40; i++) systems(s, 0.1, []);
  const room = s.blocks[0];
  abs.outside();
  abs.inside(s, { x: room.x, y: room.y, a: 0, b: room }, STEP, { ctx, out });
  const sp = abs.space();
  for (const v of sp.voices) v.silence(0.001);                 // only the test's own sound is left
  // the same noise every run, four seconds of it, so two runs of this test can be compared at all
  const n = ctx.createBufferSource(), g = ctx.createGain(), b = ctx.createBuffer(1, RATE * 4, RATE);
  const d = b.getChannelData(0); let r = 0x5eed;
  for (let i = 0; i < d.length; i++) { r ^= r << 13; r ^= r >>> 17; r ^= r << 5; r >>>= 0; d[i] = r / 2147483648 - 1; }
  n.buffer = b; n.loop = true; g.gain.value = 0.2; n.connect(g).connect(sp.shot); n.start();
  abs.inside(s, { x: room.x, y: room.y, a: 0, b: room }, STEP, { ctx, out });
  const buf = await ctx.startRendering();
  abs.outside();
  return stats(buf);
}

// ---- measuring -------------------------------------------------------------------------------------------
function stats(buf) {
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  let nan = 0, clip = 0, peak = 0, sl = 0, sr = 0;
  for (let i = 0; i < L.length; i++) {
    const a = L[i], b = R[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) { nan++; continue; }
    if (Math.abs(a) >= 0.999 || Math.abs(b) >= 0.999) clip++;
    peak = Math.max(peak, Math.abs(a), Math.abs(b));
    sl += a * a; sr += b * b;
  }
  const n = L.length;
  // the tilt of the sound: how far the band under 250 Hz stands above the band over 1 kHz, in dB. Any real
  // sound has more bass than treble, but if the gap is enormous the hull is eating the lamps, the consoles
  // and the machines and you would hear nothing but a drone.
  const one = f => 1 - Math.exp(-2 * Math.PI * f / buf.sampleRate), a = one(250), c = one(1000);
  let y1 = 0, y2 = 0, z1 = 0, z2 = 0, lo = 0, hi = 0;
  for (let i = 0; i < n; i++) {
    const x = (Number.isFinite(L[i]) ? L[i] : 0) + (Number.isFinite(R[i]) ? R[i] : 0);
    y1 += a * (x - y1); y2 += a * (y1 - y2); lo += y2 * y2;
    z1 += c * (x - z1); z2 += c * (z1 - z2); const h = x - z2; hi += h * h;
  }
  return { nan, clip, peak: +peak.toFixed(4), rmsL: +Math.sqrt(sl / n).toFixed(6), rmsR: +Math.sqrt(sr / n).toFixed(6), rms: +Math.sqrt((sl + sr) / (2 * n)).toFixed(6), tilt: +(10 * Math.log10((lo + 1e-15) / (hi + 1e-15))).toFixed(1), secs: +(n / buf.sampleRate).toFixed(2) };
}

function wav(buf) {
  const L = buf.getChannelData(0), R = buf.getChannelData(1), n = L.length;
  const ab = new ArrayBuffer(44 + n * 4), v = new DataView(ab);
  const put = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  put(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); put(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * 4, true);
  v.setUint16(32, 4, true); v.setUint16(34, 16, true); put(36, 'data'); v.setUint32(40, n * 4, true);
  const q = x => Math.max(-32768, Math.min(32767, Math.round((Number.isFinite(x) ? x : 0) * 32767)));
  for (let i = 0; i < n; i++) { v.setInt16(44 + i * 4, q(L[i]), true); v.setInt16(46 + i * 4, q(R[i]), true); }
  const u = new Uint8Array(ab); let s = '';
  for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
  return btoa(s);
}

// a small radix-2 FFT, only so the spectrum can be drawn
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k], j2 = i + k + len / 2;
        const vr = re[j2] * cr - im[j2] * ci, vi = re[j2] * ci + im[j2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi; re[j2] = ur - vr; im[j2] = ui - vi;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}
function spectrogram(buf) {
  const N = 512, hop = Math.max(1, Math.floor(buf.length / 940)), d = buf.getChannelData(0);
  const cols = Math.floor((buf.length - N) / hop), c = document.getElementById('sg');
  c.width = Math.min(960, cols); c.height = 256;
  const g = c.getContext('2d'), img = g.createImageData(c.width, c.height);
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  for (let x = 0; x < c.width; x++) {
    const o = Math.floor(x * cols / c.width) * hop;
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) { const s = d[o + i]; re[i] = (Number.isFinite(s) ? s : 0) * win[i]; }
    fft(re, im);
    for (let y = 0; y < c.height; y++) {
      // a log scale up the picture, so the 50 Hz buzz and the 8 kHz hiss are both visible
      const f = Math.pow(N / 2, 1 - y / c.height), k = Math.max(1, Math.min(N / 2 - 1, Math.round(f)));
      const m = Math.hypot(re[k], im[k]) / (N / 4);
      const db = 20 * Math.log10(m + 1e-9), v = Math.max(0, Math.min(1, (db + 90) / 90));
      const p = (y * c.width + x) * 4;
      img.data[p] = Math.min(255, v * 340); img.data[p + 1] = Math.min(255, Math.max(0, v * 300 - 60)); img.data[p + 2] = Math.min(255, Math.max(0, v * 420 - 170)); img.data[p + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL('image/png').split(',')[1];
}

// ---- run them --------------------------------------------------------------------------------------------
(async () => {
  try {
    const R = {};
    R.life = await render(life);
    R.door = await render(line('door'));
    R.wall = await render(line('wall'));
    R.port = await render(side(1), 4);
    R.star = await render(side(-1), 4);
    R.vac = await render(vacuum, 4);
    R.air = await render(line('door'), 4);
    const st = {}, wavs = {};
    for (const k in R) { st[k] = { ...stats(R[k].buf), renderMs: Math.round(R[k].ms), jsMs: +R[k].js.toFixed(3), voices: R[k].voices }; }
    for (const k of ['life', 'door', 'wall', 'vac']) wavs[k] = wav(R[k].buf);
    const cost = await dsp(life, 4);
    st.balance = await balance();
    window.__result = { st, wavs, cost, png: spectrogram(R.life.buf), heard: { port: R.port.heard, star: R.star.heard, life: R.life.heard, door: R.door.heard, wall: R.wall.heard } };
    window.__done = 1;
  } catch (e) {
    window.__result = { error: String(e && e.stack || e) };
    window.__done = 1;
  }
})();
</script>`;

// ---- node side -------------------------------------------------------------------------------------------
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/__check.html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(PAGE(SECS)); }
  const file = path.join(ROOT, url);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('no'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

const ok = [], bad = [];
const check = (name, pass, note = '') => { (pass ? ok : bad).push(name + (note ? '  ' + note : '')); console.log((pass ? 'ok   ' : 'FAIL ') + name + (note ? '  ' + note : '')); };

(async () => {
  const puppeteer = loadPuppeteer();
  fs.mkdirSync(OUT, { recursive: true });
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    userDataDir: path.join(os.tmpdir(), 'sound-check-chrome'),
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  });
  let out = null;
  try {
    const page = await browser.newPage();
    page.on('console', m => { const t = m.text(); if (!/favicon/.test(t)) console.log('   page:', t); });
    page.on('pageerror', e => console.log('   page error:', e.message));
    await page.goto(`http://127.0.0.1:${PORT}/__check.html`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction('window.__done === 1', { timeout: 600000, polling: 500 });
    out = await page.evaluate(() => window.__result);
  } finally {
    if (!has('keep')) await browser.close();
    server.close();
  }

  if (!out || out.error) { console.error('the page gave up:\n' + (out && out.error)); process.exit(1); }
  const S = out.st;
  console.log('\n' + JSON.stringify(S, null, 1) + '\n');
  if (out.heard) for (const k in out.heard) console.log('heard in ' + k + ': ' + JSON.stringify(out.heard[k]));

  for (const k in S) {
    check(`${k}: no NaN`, S[k].nan === 0, S[k].nan + ' bad samples');
    check(`${k}: nothing clipping`, S[k].clip === 0 && S[k].peak < 0.999, 'peak ' + S[k].peak);
  }
  check('something is heard at all', S.life.rms > 0.002, 'rms ' + S.life.rms);
  check('the hull does not eat the rest of the sound', S.life.tilt < 26, `under 250 Hz stands ${S.life.tilt} dB over above 1 kHz`);
  check('there is still weight under the sound', S.life.tilt > 6, `${S.life.tilt} dB of bass over treble`);
  const B = S.balance, tilt = 20 * Math.log10(B.rmsR / Math.max(1e-9, B.rmsL));
  check('the room itself does not lean to one side', Math.abs(tilt) < 0.4, `${tilt.toFixed(2)} dB to the right`);
  const fire = h => (h || []).find(q => /^fire:/.test(q.k));
  check('the fire to port is placed on the left', (fire(out.heard.port) || {}).pan < -0.2, JSON.stringify(fire(out.heard.port)));
  check('the fire to starboard is placed on the right', (fire(out.heard.star) || {}).pan > 0.2, JSON.stringify(fire(out.heard.star)));
  const dbP = 20 * Math.log10(S.port.rmsL / Math.max(1e-9, S.port.rmsR)), dbS = 20 * Math.log10(S.star.rmsL / Math.max(1e-9, S.star.rmsR));
  check('a source to port is louder on the left', S.port.rmsL > S.port.rmsR * 1.08, `L ${S.port.rmsL} R ${S.port.rmsR} (${dbP.toFixed(1)} dB)`);
  check('a source to starboard is louder on the right', S.star.rmsR > S.star.rmsL * 1.08, `L ${S.star.rmsL} R ${S.star.rmsR} (${(-dbS).toFixed(1)} dB)`);
  // moving the fire from one side to the other must move the sound with it, whatever else is in the room
  check('moving the source across moves the sound across', dbP - dbS > 2, `${dbP.toFixed(1)} dB to port, ${dbS.toFixed(1)} dB to starboard`);
  // the same fire two rooms away, once past two doorways and once past a slab of frame
  const react = h => (h || []).find(q => /^fire:/.test(q.k)) || {};
  const rd = react(out.heard.door), rw = react(out.heard.wall);
  check('the way past a wall is worked out as quieter and darker than the way past a doorway',
    rw.lvl < rd.lvl * 0.6 && rw.lp < rd.lp, `doorway ${rd.lvl} at ${rd.lp} Hz, wall ${rw.lvl} at ${rw.lp} Hz`);
  check('a closed wall is quieter than an open doorway', S.wall.rms < S.door.rms * 0.75,
    `wall ${S.wall.rms} vs door ${S.door.rms} (${(20 * Math.log10(S.wall.rms / Math.max(1e-9, S.door.rms))).toFixed(1)} dB)`);
  check('a room with no air is all but silent', S.vac.rms < S.air.rms * 0.25,
    `vacuum ${S.vac.rms} vs air ${S.air.rms} (${(20 * Math.log10(S.vac.rms / Math.max(1e-9, S.air.rms))).toFixed(1)} dB)`);

  // what it costs: the offline render against the sound it made, and the JavaScript of one frame
  const C = out.cost, ms = C.secs * 1000, times = ms / C.ms, stepped = S.life.renderMs / (S.life.secs * 1000);
  console.log(`\nwork (best of several, ${C.secs} s of sound each):`);
  console.log(`      everything          ${C.ms.toFixed(0)} ms = ${times.toFixed(1)} times faster than real time, ${(C.ms / ms * 100).toFixed(1)} % of one core, ${C.voices} voices`);
  console.log(`      the room alone      ${C.room.toFixed(0)} ms (the two reverbs, the booth and the hull, with every voice muted)`);
  console.log(`      the sixteen voices  ${C.ms > C.room ? (C.ms - C.room).toFixed(0) + ' ms' : 'lost in the noise: the room is nearly all of it, and this machine is too busy to split the rest'}`);
  console.log(`      one plain reverb    ${C.one.toFixed(0)} ms, so the whole thing costs ${(C.ms / C.one).toFixed(1)} of those`);
  console.log(`      JavaScript          ${S.life.jsMs} ms a frame; the stepped render, which also pays for ` +
    `stopping and starting ${Math.round(S.life.secs / (1536 / 48000))} times, was ${(stepped * 100).toFixed(0)} %`);
  console.log(`      this machine: ${os.cpus().length} cores, load ${os.loadavg().map(v => v.toFixed(1)).join(' ')} ` +
    `(a busy machine makes every number here bigger, the reference one included)`);
  // the machine's own speed cancels out between the two, so this number means the same anywhere
  check('costs no more than a handful of reverbs', C.ms / C.one < 70, (C.ms / C.one).toFixed(1) + ' plain reverbs');
  check('keeps ahead of real time even on a busy machine', times > 1.5, times.toFixed(1) + ' times faster than real time');

  for (const k in out.wavs) { const f = path.join(OUT, k + '.wav'); fs.writeFileSync(f, Buffer.from(out.wavs[k], 'base64')); console.log('wrote ' + f); }
  if (out.png) { const f = path.join(OUT, 'life-spectrum.png'); fs.writeFileSync(f, Buffer.from(out.png, 'base64')); console.log('wrote ' + f); }
  fs.writeFileSync(path.join(OUT, 'stats.json'), JSON.stringify(S, null, 1));

  console.log(`\n${ok.length} passed, ${bad.length} failed`);
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error(e); server.close(); process.exit(1); });
