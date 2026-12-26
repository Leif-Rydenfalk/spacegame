// belt/watch: where the frame time goes, and a report with a picture when it goes badly.
//
// The shape is an old one (ring of frames, segment laps, a spike tracker that names
// causes and keeps the worst), cut down to what this game needs and wired to the report box this game already
// has. Nothing here is new machinery for its own sake: a perf report is written into the SAME IndexedDB store
// ('belt-reports', object store 'out') that src/belt/consoles.js Report uses, with the same { id, meta, blob }
// shape, so Report.flush() picks it up and sends it with everything else.
//
// WHERE THE REPORTS ACTUALLY GO, SAID PLAINLY. Report.flush() POSTs to the relative path 'report'. There is
// nothing in this repository that serves that path. So today a report is written to IndexedDB in the browser
// on this machine and stays there until something answers 'report'. That is the honest state: this file does
// not invent an outside address and sends nothing off the machine. `Watch.pending()` says how many are waiting.
//
// COST. begin/end are a lookup in a plain object and one performance.now(). The whole per-frame cost is
// measured and reported as `overheadMs` in the table, so the claim that it is under a tenth of a millisecond
// is a number you can read and not a promise.

const SIM = ['metal', 'contacts', 'shots', 'systems', 'ai', 'signals'];
const DRAW = ['dress', 'lattex', 'instances', 'console', 'tubes'];
export const SECTIONS = [...SIM, ...DRAW];
const NS = SECTIONS.length;
const RING = 600, KEEP = 60;

const IX = {};
SECTIONS.forEach((n, i) => { IX[n] = i; });

// a report is only worth making when the frame is both far worse than usual and bad in absolute terms
const SPIKE_MS = 33, SPIKE_MUL = 3, QUIET_MS = 60000, WARMUP_MS = 5000;

const nowFn = (typeof performance !== 'undefined' && performance.now) ? () => performance.now() : () => Date.now();

// ---- the store, shared with consoles.js ------------------------------------------------------------------
const db = () => new Promise((ok, no) => {
  const r = indexedDB.open('belt-reports', 1);
  r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('out')) r.result.createObjectStore('out', { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function put(rec) {
  const D = await db();
  return new Promise((ok, no) => {
    const t = D.transaction('out', 'readwrite'); t.objectStore('out').put(rec);
    t.oncomplete = () => ok(true); t.onerror = () => no(t.error);
  });
}
async function count() {
  try { const D = await db(); return new Promise(ok => { const q = D.transaction('out', 'readonly').objectStore('out').count(); q.onsuccess = () => ok(q.result); q.onerror = () => ok(0); }); }
  catch { return 0; }
}

let LAST = null;            // the newest Watch, so the static table() has something to read

export class Watch {
  constructor(game) {
    this.g = game; LAST = this;
    this.t0 = nowFn();
    // the ring: one row a frame, sections then the frame's own total and its unexplained gap
    this.sec = new Float32Array(RING * NS);
    this.ms = new Float32Array(RING);
    this.gap = new Float32Array(RING);
    this.at = new Float64Array(RING);
    this.cnt = { ships: 0, awake: 0, chunks: 0, shots: 0, calls: 0, tris: 0, programs: 0 };
    this.counts = new Int32Array(RING * 7);
    this.i = 0; this.n = 0;
    this.open = new Float64Array(NS).fill(-1);
    this.cur = new Float32Array(NS);
    // a histogram of frame times, half a millisecond a bucket: the median without sorting anything
    this.hist = new Int32Array(160); this.histN = 0;
    this.overhead = 0; this.calls_ = 0;
    this.lastReport = -1e9; this.seen = new Map();     // cause -> how many times it has happened
    this.heap = 0; this.programs = 0;
    this.spikes = 0; this.reports = 0; this.pend = 0;
    this.on = true;
    count().then(n => { this.pend = n; });
  }

  // ---- the laps ------------------------------------------------------------------------------------------
  // begin and end are the hot path and are kept to a lookup and a clock read. An end without a begin, or a
  // name that is not a section, is ignored rather than thrown: telemetry must never be able to stop the game.
  begin(name) {
    if (!this.on) return;
    const i = IX[name]; if (i === undefined) return;
    this.open[i] = nowFn(); this.calls_++;
  }
  end(name) {
    if (!this.on) return;
    const i = IX[name]; if (i === undefined) return;
    const s = this.open[i]; if (s < 0) return;
    this.cur[i] += nowFn() - s; this.open[i] = -1; this.calls_++;
  }

  // called once a frame with the interval since the last one, in seconds
  frame(dt) {
    if (!this.on) return;
    const t = nowFn(), o0 = t;
    const frameMs = Math.max(0, dt * 1000);
    const r = this.i;

    let sum = 0;
    for (let k = 0; k < NS; k++) { const v = this.cur[k]; this.sec[r * NS + k] = v; sum += v; this.cur[k] = 0; this.open[k] = -1; }
    // WHAT IS LEFT OVER. Time in the frame that no section claims is the garbage collector, a shader being
    // compiled, or the browser doing something of its own. It is the most useful number in the file, because
    // it is exactly the time nothing in the game can be blamed for.
    const gap = Math.max(0, frameMs - sum);
    // a window behind others, or a machine that was asleep, draws once a second and does almost nothing in it.
    // That is not the game being slow, so it is neither counted nor reported
    if (frameMs > 240 && sum < frameMs * 0.3 || typeof document !== 'undefined' && document.hidden) { this.slept = (this.slept || 0) + 1; return; }
    this.ms[r] = frameMs; this.gap[r] = gap; this.at[r] = t;

    const c = this.counts, b = r * 7, g = this.g;
    c[b] = this.cnt.ships; c[b + 1] = this.cnt.awake; c[b + 2] = this.cnt.chunks;
    c[b + 3] = this.cnt.shots; c[b + 4] = this.cnt.calls; c[b + 5] = this.cnt.tris; c[b + 6] = this.cnt.programs;

    const bk = Math.min(159, frameMs * 2 | 0);
    this.hist[bk]++; this.histN++;
    this.i = (r + 1) % RING; if (this.n < RING) this.n++;

    // --- is this a spike ------------------------------------------------------------------------------
    // the cheap test first, so a good frame costs nothing but the two comparisons
    if (frameMs > SPIKE_MS && this.n > 30) {
      const med = this.median();
      if (frameMs > med * SPIKE_MUL) this.spike(r, frameMs, sum, gap, med, t);
    }

    this.overhead += nowFn() - o0;
    this.frames_ = (this.frames_ || 0) + 1;
  }

  // the median from the histogram: 160 buckets scanned, no allocation, no sort
  median() {
    const half = this.histN >> 1; let c = 0;
    for (let i = 0; i < 160; i++) { c += this.hist[i]; if (c >= half) return (i + 0.5) * 0.5; }
    return 16.7;
  }

  // ---- a spike ---------------------------------------------------------------------------------------
  spike(r, frameMs, sum, gap, med, t) {
    this.spikes++;
    // name the cause: the biggest section, or the gap when nothing in the game accounts for the time
    let worst = 'gap', worstMs = gap;
    for (let k = 0; k < NS; k++) { const v = this.sec[r * NS + k]; if (v > worstMs) { worstMs = v; worst = SECTIONS[k]; } }
    // what KIND of gap: a shader being compiled shows as new programs, a collection as the heap dropping
    if (worst === 'gap') {
      const mem = (typeof performance !== 'undefined' && performance.memory) ? performance.memory.usedJSHeapSize / 1048576 : 0;
      const prog = this.cnt.programs;
      if (prog > this.programs) worst = 'shader-compile';
      else if (this.heap && mem && this.heap - mem > 8) worst = 'gc';
      this.programs = Math.max(this.programs, prog);
      if (mem) this.heap = mem;
    }
    const share = worstMs / Math.max(0.001, frameMs);
    const cause = worst;

    // SAME CAUSE COUNTED, NOT REPEATED. A ship that always makes `ai` slow would otherwise fill the store
    // with the same report. The first one is kept; after that only the tally grows, and it rides along on
    // the next report that has something new to say.
    const had = this.seen.get(cause) || 0;
    this.seen.set(cause, had + 1);
    if (had) return;
    if (t - this.t0 < WARMUP_MS) return;                                  // the first seconds are compiles
    if (t - this.lastReport < QUIET_MS) return;                           // one report a minute, no more
    if (typeof document !== 'undefined' && document.hidden) return;       // a hidden tab is not slow, it is asleep
    this.lastReport = t;
    this.make(cause, share, worstMs, frameMs, med, r);
  }

  // the 60 frames before the spike, so what led up to it can be read
  before(r) {
    const out = [];
    for (let k = KEEP; k >= 0; k--) {
      const j = (r - k + RING) % RING;
      if (this.n < RING && j > r) continue;
      const row = { ms: +this.ms[j].toFixed(2), gap: +this.gap[j].toFixed(2) };
      for (let s = 0; s < NS; s++) { const v = this.sec[j * NS + s]; if (v > 0.05) row[SECTIONS[s]] = +v.toFixed(2); }
      out.push(row);
    }
    return out;
  }

  // ---- the report ---------------------------------------------------------------------------------------
  // The picture is taken through the hook the game already has for the report camera (game.shoot), so the
  // canvas is read in the same breath as it is drawn and never a frame late.
  make(cause, share, worstMs, frameMs, med, r) {
    const g = this.g;
    const meta = () => ({
      kind: 'perf', at: new Date().toISOString(), game: 'spacegame',
      version: (typeof __VERSION__ !== 'undefined' ? __VERSION__ : 'dev'),
      text: `frame ${frameMs.toFixed(0)} ms against a median of ${med.toFixed(1)}; ${cause} took ` +
            `${worstMs.toFixed(1)} ms, ${(share * 100).toFixed(0)} per cent of it`,
      cause, share: +share.toFixed(3), frameMs: +frameMs.toFixed(1), medianMs: +med.toFixed(2),
      counts: { ...this.cnt },
      sections: this.table().rows,
      seen: Object.fromEntries(this.seen),
      before: this.before(r),
      ua: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 160) : '',
      cores: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 0,
      dpr: typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1,
      overheadMs: this.overheadMs(),
      note: 'written by belt/watch.js; it goes wherever consoles.js Report.flush() posts, which today is the relative path "report"',
    });
    const store = async blob => {
      try {
        if ((this.pend || 0) >= 25) return;     // nobody fetches them here: enough is kept
        const id = 'perf-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        await put({ id, meta: { id, ...meta() }, blob: blob || new Blob([]) });
        this.reports++; this.pend = await count();
        if (g && g.say) g.say('a slow frame was recorded: ' + cause);
      } catch (e) { /* telemetry never gets to break the game */ }
    };
    if (g && !g.shoot && typeof document !== 'undefined') {
      g.shoot = cv => {
        try {
          const c = document.createElement('canvas'), k = Math.min(1, 1280 / cv.width);
          c.width = Math.round(cv.width * k); c.height = Math.round(cv.height * k);
          c.getContext('2d').drawImage(cv, 0, 0, c.width, c.height);
          c.toBlob(b => store(b), 'image/jpeg', 0.8);
        } catch { store(null); }
      };
    } else store(null);
  }

  // ---- what to show in the debug console -----------------------------------------------------------------
  overheadMs() { return +(this.overhead / Math.max(1, this.frames_ || 1)).toFixed(4); }

  table() {
    const n = this.n, rows = [];
    if (!n) return { rows, p50: 0, p95: 0, worst: 0, overheadMs: this.overheadMs() };
    const col = new Float32Array(n);
    const pick = (fill) => { fill(col); const s = Array.prototype.slice.call(col).sort((a, b) => a - b); return s; };
    const fr = pick(a => { for (let k = 0; k < n; k++) a[k] = this.ms[(this.i - 1 - k + RING) % RING]; });
    const p = q => +fr[Math.min(n - 1, Math.floor(n * q))].toFixed(2);
    let tot = 0; for (let k = 0; k < n; k++) tot += fr[k];
    for (let s = 0; s < NS; s++) {
      const a = pick(c => { for (let k = 0; k < n; k++) c[k] = this.sec[((this.i - 1 - k + RING) % RING) * NS + s]; });
      let sum = 0; for (let k = 0; k < n; k++) sum += a[k];
      if (sum < 0.01 * n) continue;
      rows.push({ name: SECTIONS[s], kind: SIM.includes(SECTIONS[s]) ? 'sim' : 'draw',
                  p50: +a[n >> 1].toFixed(2), p95: +a[Math.floor(n * 0.95)].toFixed(2),
                  share: +(100 * sum / Math.max(0.001, tot)).toFixed(1) });
    }
    const gaps = pick(c => { for (let k = 0; k < n; k++) c[k] = this.gap[(this.i - 1 - k + RING) % RING]; });
    let gs = 0; for (let k = 0; k < n; k++) gs += gaps[k];
    rows.push({ name: 'gap (gc, shader compiles, the browser)', kind: 'other',
                p50: +gaps[n >> 1].toFixed(2), p95: +gaps[Math.floor(n * 0.95)].toFixed(2),
                share: +(100 * gs / Math.max(0.001, tot)).toFixed(1) });
    rows.sort((a, b) => b.share - a.share);
    return { rows, frames: n, p50: p(0.5), p95: p(0.95), worst: +fr[n - 1].toFixed(2),
             counts: { ...this.cnt }, spikes: this.spikes, reports: this.reports, waiting: this.pend,
             causes: Object.fromEntries(this.seen), overheadMs: this.overheadMs() };
  }

  // one line for a heads-up display
  line() {
    const t = this.table();
    const top = t.rows[0];
    return `${t.p50} ms p50, ${t.p95} p95, worst ${t.worst} | ${top ? top.name + ' ' + top.share + '%' : '-'} | ` +
           `${this.spikes} spikes, ${this.reports} reports, ${this.pend} waiting | watch costs ${t.overheadMs} ms`;
  }

  dispose() { this.on = false; if (LAST === this) LAST = null; }

  static table() { return LAST ? LAST.table() : { rows: [], note: 'no Watch running' }; }
  static line() { return LAST ? LAST.line() : 'no Watch running'; }
  static pending() { return LAST ? LAST.pend : 0; }
  static get current() { return LAST; }
}

export default Watch;
