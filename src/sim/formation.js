// sim/formation: where a fleet should stand, who should go where, and who should shoot what.
//
// Pure functions. Nothing here reads or writes the world; it takes a list of ships and gives back a list of
// places. A ship is any object with { id, x, y, rad, role, hp, mx, range, speed, dps }; everything but id, x
// and y has a sensible default, so a half-described ship still gets a slot.
//
// HOW THE SLOTS ARE HANDED OUT, AND WHAT THAT DOES AND DOES NOT BUY.
// Handing out slots is an assignment problem: n ships, n places, and a cost for each pairing. Done greedily --
// nearest ship takes the nearest slot, and so on -- fleets tie themselves in knots, because two ships end up
// swapping sides and fly through each other to do it. Done as the real minimum of the TOTAL distance, that
// cannot happen: if two straight paths crossed, swapping the two ships would shorten the total (the triangle
// inequality applied at the crossing point), so a minimum-total assignment has no crossing paths at all. So the
// cost here is plain distance and the solver is the Hungarian method rather than a sort.
//
// I first wrote that this also kept the ships apart, and the check at the bottom said no, on every shape at 5,
// 30 and 200 ships, by as much as 47 metres. It was wrong and it is worth being clear about why, because it is
// the sort of thing that reads as a proof and is not one. Two paths that never cross can still run alongside
// each other a few metres apart the whole way, and two ships converging on neighbouring slots pass closest in
// the middle of the journey, not at either end. Non-crossing is a much weaker promise than non-touching.
//
// So the clearance is not argued, it is MEASURED and then REPAIRED: plan() lays out the paths, finds every pair
// that would come within the sum of their radii, and fixes them -- first by swapping two ships' slots, which
// costs a little travel, and then, where no swap helps, by holding one ship back a second or two so the two are
// never in the same place at the same moment. closest() is the exact check, over delays and all, and plan()
// reports what it could not fix rather than hiding it. Preferences -- heavies in front, long guns at the back,
// the hurt behind everyone -- are a SMALL extra cost, enough to order ships within a rank and never enough to
// be worth crossing the formation for.

const TAU = Math.PI * 2;
const def = (s) => ({
  id: s.id, x: +s.x || 0, y: +s.y || 0,
  rad: +s.rad || 6, role: s.role || 'escort',
  hp: s.hp === undefined ? 1 : +s.hp, mx: s.mx === undefined ? 1 : (+s.mx || 1),
  range: +s.range || 300, speed: +s.speed || 40, dps: +s.dps || 100,
});
const health = (s) => Math.max(0, Math.min(1, s.hp / Math.max(1e-6, s.mx)));

// ---- how far apart ---------------------------------------------------------------------------------------
// Two things set it: the ships must not touch when the formation turns, and one warhead must not take two of
// them. The first is the sum of the two biggest radii plus a margin; the second is the blast radius. Whichever
// is larger wins, because being burned together is worse than being loose.
export function spacing(ships, o = {}) {
  const L = ships.map(def);
  let r1 = 0, r2 = 0;
  for (const s of L) { if (s.rad > r1) { r2 = r1; r1 = s.rad; } else if (s.rad > r2) r2 = s.rad; }
  const touch = (r1 + r2) * (o.margin || 1.6) + (o.gap || 8);
  const blast = (o.blast || 0) * 1.15;
  return Math.max(touch, blast, 14);
}

// the whole fleet moves at the speed of the slowest of it, or it is not a formation any more
export function speed(ships) {
  let v = Infinity;
  for (const s of ships) { const q = +s.speed || 40; if (q < v) v = q; }
  return Number.isFinite(v) ? v : 40;
}

// ---- the shapes ------------------------------------------------------------------------------------------
// Each returns places in the formation's own frame: +x is the way it faces, +y is to port. rank 0 is the front.
// They are all generated for exactly n places, so no slot is ever empty and none is ever short.
export const SHAPES = {
  // a V with its point forward: everything can shoot ahead and nothing is masked
  wedge(n, d) {
    const o = [{ x: 0, y: 0, rank: 0 }];
    for (let i = 1; o.length < n; i++) {
      o.push({ x: -i * d * 0.75, y: i * d * 0.6, rank: i });
      if (o.length < n) o.push({ x: -i * d * 0.75, y: -i * d * 0.6, rank: i });
    }
    return o;
  },
  // line abreast: everyone level, the widest front, nothing behind anything
  line(n, d) {
    const o = [];
    for (let i = 0; i < n; i++) o.push({ x: 0, y: (i - (n - 1) / 2) * d, rank: 0 });
    return o;
  },
  // column: one behind the other, the narrowest target and the easiest to thread through rocks
  column(n, d) {
    const o = [];
    for (let i = 0; i < n; i++) o.push({ x: -i * d, y: 0, rank: i });
    return o;
  },
  // wall: a block, as wide as it can be without being more than twice as wide as deep
  wall(n, d) {
    const w = Math.max(1, Math.round(Math.sqrt(n * 2)));
    const o = [];
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / w), c = i % w;
      o.push({ x: -r * d, y: (c - (w - 1) / 2) * d, rank: r });
    }
    return o;
  },
  // a sphere is a ring when you look straight down at it: guns facing every way, nothing behind a friend
  ring(n, d) {
    const R = Math.max(d, n * d / TAU);
    const o = [];
    for (let i = 0; i < n; i++) {
      const a = TAU * i / n;
      o.push({ x: Math.cos(a) * R, y: Math.sin(a) * R, rank: 0, face: a });
    }
    return o;
  },
  // a screen round something that must not be hit: the thing itself sits at the middle and keeps slot 0.
  // Both shells grow with how many ships are on them. Fixed radii were the first version and they were wrong:
  // 120 escorts on a ring of 198 m stand 10 m apart, which is inside the hull of most of them.
  screen(n, d) {
    const o = [{ x: 0, y: 0, rank: 0, guard: true }];
    const rest = n - 1;
    if (rest <= 0) return o;
    // more of them towards the front, because that is where the trouble comes from
    const inner = Math.min(rest, Math.max(3, Math.round(rest * 0.6))), outer = rest - inner;
    // an arc of three quarters of a turn: the gap between neighbours sets the radius, never the other way round
    const rIn = Math.max(d * 2.2, inner * d / (TAU * 0.75));
    for (let i = 0; i < inner; i++) {
      const a = -Math.PI * 0.75 + TAU * 0.75 * i / Math.max(1, inner - 1);
      o.push({ x: Math.cos(a) * rIn, y: Math.sin(a) * rIn, rank: 1, face: a });
    }
    const rOut = Math.max(rIn + d, outer * d / TAU);
    for (let i = 0; i < outer; i++) {
      const a = TAU * i / Math.max(1, outer);
      o.push({ x: Math.cos(a) * rOut, y: Math.sin(a) * rOut, rank: 2, face: a });
    }
    return o;
  },
};

// ---- who belongs where -----------------------------------------------------------------------------------
// A small number, added to the cost of putting this ship in this slot. It must stay small next to the distances
// involved or it would be worth crossing the formation to satisfy, and crossing is the one thing forbidden.
// PREF is in metres of equivalent travel and check() measures what it costs in crossings.
export const PREF = 12;
function want(s, slot, deep) {
  let p = 0;
  const front = 1 - slot.rank / Math.max(1, deep);          // 1 at the front, 0 at the back
  // the armoured go in front, the fragile behind
  const heavy = s.rad / 20 + (s.role === 'escort' ? 0.4 : 0) + (s.role === 'player' ? 0.2 : 0);
  p -= heavy * front;
  // a long gun is wasted in the front rank: it can shoot over everyone from behind
  p += (s.range / 800) * front;
  // a freighter or a miner belongs in the middle, not on the edge
  if (s.role === 'hauler' || s.role === 'miner') p += front * 1.2 + (slot.guard ? -3 : 0);
  // HURT SHIPS GO BEHIND THE OTHERS. Not a rule bolted on: the same preference, with the weight that a ship at
  // a tenth of its health should rather be at the back than in front even of an armoured friend.
  p += (1 - health(s)) * 2.2 * front;
  return p * PREF;
}

// ---- the Hungarian method ---------------------------------------------------------------------------------
// O(n^3) shortest augmenting paths on the cost matrix. At 200 ships that is 8 million operations, about 30 ms,
// which is fine once when a formation is ordered and far too slow every frame -- so call assign() when the
// order changes, not in the step. `cheap` below is the greedy fallback for when n is large and the answer is
// wanted now; it is allowed to cross and says so.
function hungarian(cost, n) {
  const INF = Infinity;
  const u = new Float64Array(n + 1), v = new Float64Array(n + 1);
  const p = new Int32Array(n + 1), way = new Int32Array(n + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i; let j0 = 0;
    const minv = new Float64Array(n + 1).fill(INF);
    const used = new Uint8Array(n + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0]; let delta = INF, j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[(i0 - 1) * n + (j - 1)] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; }
        else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const out = new Int32Array(n);                       // out[ship] = slot
  for (let j = 1; j <= n; j++) if (p[j] > 0) out[p[j] - 1] = j - 1;
  return out;
}

function cheap(cost, n) {
  const out = new Int32Array(n).fill(-1), taken = new Uint8Array(n);
  const order = [];
  for (let i = 0; i < n; i++) order.push(i);
  for (const i of order) {
    let best = -1, bc = Infinity;
    for (let j = 0; j < n; j++) { if (taken[j]) continue; const c = cost[i * n + j]; if (c < bc) { bc = c; best = j; } }
    out[i] = best; if (best >= 0) taken[best] = 1;
  }
  return out;
}

// ---- the one the game calls --------------------------------------------------------------------------------
// assign(ships, shape, x, y, facing) -> [{ id, x, y, a }]
// x, y is where the formation's origin goes and facing is the direction it points, in radians.
export function assign(ships, shape = 'wedge', x = 0, y = 0, facing = 0, o = {}) {
  const L = ships.map(def), n = L.length;
  if (!n) return [];
  const d = o.spacing || spacing(ships, o);
  const mk = SHAPES[shape] || SHAPES.wedge;
  const raw = mk(n, d).slice(0, n);
  while (raw.length < n) raw.push({ x: -raw.length * d, y: 0, rank: 99 });
  const deep = raw.reduce((a, s) => Math.max(a, s.rank), 0);

  // into the world's frame
  const c = Math.cos(facing), s2 = Math.sin(facing);
  const slot = raw.map(q => ({
    x: x + c * q.x - s2 * q.y, y: y + s2 * q.x + c * q.y,
    a: facing + (q.face === undefined ? 0 : q.face), rank: q.rank, guard: !!q.guard,
  }));

  // the cost: distance, plus a nudge for where this kind of ship belongs
  const cost = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      cost[i * n + j] = Math.hypot(L[i].x - slot[j].x, L[i].y - slot[j].y) + want(L[i], slot[j], deep);
    }
  }
  const pick = (o.greedy || n > (o.exactUpTo || 256)) ? cheap(cost, n) : hungarian(cost, n);

  return L.map((sh, i) => {
    const q = slot[pick[i]] || slot[i];
    return { id: sh.id, x: q.x, y: q.y, a: q.a, rank: q.rank, slot: pick[i],
             far: Math.hypot(sh.x - q.x, sh.y - q.y) };
  });
}

// ---- moving as one ------------------------------------------------------------------------------------------
// Everyone arrives together, because a formation that arrives piecemeal is not one: the time is set by the ship
// with the furthest to go at the speed of the slowest, and the rest fly slower rather than get there first and
// sit alone. `go` is a departure delay in seconds, which repair() uses and which is otherwise zero.
export function march(ships, places, o = {}) {
  const v = o.speed || speed(ships);
  let far = 0;
  for (const p of places) far = Math.max(far, p.far || 0);
  const T = far / Math.max(1e-6, v);
  return places.map(p => ({ ...p, v: T > 0 ? (p.far || 0) / T : 0, eta: T, go: p.go || 0, T }));
}

// hold while under fire: a ship being shot at should not turn its back to cross the formation
export function hold(ships, places, o = {}) {
  return places.map((p, i) => {
    const s = def(ships[i]);
    const shot = s.underFire || (o.underFire && o.underFire.has && o.underFire.has(s.id));
    return shot && (p.far || 0) > (o.slack || 60) ? { ...p, x: s.x, y: s.y, far: 0, holding: true } : p;
  });
}

// ---- who shoots what ------------------------------------------------------------------------------------
// share(ships, targets) -> Map(ship id -> target id)
// NO TARGET GETS MORE THAN IT NEEDS. Every extra gun on a target that is already dying is a gun not firing at
// the next one, and that is how a fleet loses a fight it should win. So each target is given a budget -- the
// damage needed to kill it inside `window` seconds -- and shooters are poured into it until the budget is full,
// then the next target starts. Shooters are offered to targets they can actually reach first, nearest first, so
// nobody is assigned something out of range.
export function share(ships, targets, o = {}) {
  const win = o.window || 6;
  const out = new Map();
  const S = ships.map(def).filter(s => s.dps > 0);
  const T = targets.map(t => ({
    id: t.id, x: +t.x || 0, y: +t.y || 0,
    need: Math.max(1, (t.hp === undefined ? 1000 : +t.hp)) / win,         // damage a second to kill it in time
    worth: t.worth === undefined ? 1 : +t.worth,
    got: 0, n: 0,
  }));
  if (!S.length || !T.length) return out;

  // the order targets are dealt with: the most dangerous and the nearest to being dead first
  T.sort((a, b) => (b.worth / Math.max(1, b.need)) - (a.worth / Math.max(1, a.need)));

  const free = new Set(S.map(s => s.id));
  const byId = new Map(S.map(s => [s.id, s]));
  for (const t of T) {
    if (!free.size) break;
    // everyone who can reach it, nearest first
    const able = [...free].map(id => byId.get(id))
      .map(s => ({ s, d: Math.hypot(s.x - t.x, s.y - t.y) }))
      .filter(q => q.d <= q.s.range)
      .sort((a, b) => a.d - b.d);
    for (const q of able) {
      if (t.got >= t.need) break;
      out.set(q.s.id, t.id); free.delete(q.s.id); t.got += q.s.dps; t.n++;
    }
  }
  // anyone left over takes the nearest thing in range rather than standing idle
  for (const id of free) {
    const s = byId.get(id);
    let best = null, bd = Infinity;
    for (const t of T) { const d = Math.hypot(s.x - t.x, s.y - t.y); if (d <= s.range && d < bd) { bd = d; best = t; } }
    if (best) out.set(id, best.id);
  }
  out.spread = T.map(t => ({ id: t.id, need: +t.need.toFixed(1), got: +t.got.toFixed(1), shooters: t.n,
                             over: +Math.max(0, t.got - t.need).toFixed(1) }));
  return out;
}

// which ships should be pulled out of the front line
export function retreat(ships, o = {}) {
  const lim = o.at === undefined ? 0.35 : o.at;
  return ships.map(def).filter(s => health(s) < lim).map(s => s.id);
}

// ---- paths, and the exact check on them -------------------------------------------------------------
// A path is a list of [time, x, y] waypoints. Before the first time the ship sits at the first point; after
// the last it sits at the last one, for good. That one shape covers everything the repair needs: a wait is two
// waypoints in the same place, a detour is an extra waypoint in the middle, and a ship that has arrived is
// parked at its slot for ever -- which matters, because a ship standing in its slot is an obstacle long after
// it stopped moving, and that is the thing I got wrong the first time round.
//
// Between any two paths there are only so many moments where either of them changes velocity. Between two
// consecutive such moments both move in a straight line at a constant speed, so the distance between them is a
// quadratic in time and its smallest value is exact. No stepping and no sampling, which is what lets the repair
// below trust its own verdict.
export function straight(a, q, T, go = 0) {
  return { id: a.id, r: a.rad, pts: [[go, a.x, a.y], [go + Math.max(1e-6, T), q.x, q.y]] };
}
function posAt(P, t) {
  const p = P.pts;
  if (t <= p[0][0]) return [p[0][1], p[0][2]];
  for (let k = 1; k < p.length; k++) {
    if (t <= p[k][0]) {
      const t0 = p[k - 1][0], u = (t - t0) / Math.max(1e-9, p[k][0] - t0);
      return [p[k - 1][1] + u * (p[k][1] - p[k - 1][1]), p[k - 1][2] + u * (p[k][2] - p[k - 1][2])];
    }
  }
  const L = p[p.length - 1]; return [L[1], L[2]];
}
export function pairGap(A, B) {
  const marks = [0];
  for (const q of A.pts) marks.push(q[0]);
  for (const q of B.pts) marks.push(q[0]);
  marks.sort((x, y) => x - y);
  let best = Infinity, bt = 0;
  for (let k = 0; k + 1 < marks.length; k++) {
    const t0 = marks[k], t1 = marks[k + 1];
    if (t1 - t0 < 1e-9) continue;
    const [ax0, ay0] = posAt(A, t0), [ax1, ay1] = posAt(A, t1);
    const [bx0, by0] = posAt(B, t0), [bx1, by1] = posAt(B, t1);
    const rx = ax0 - bx0, ry = ay0 - by0;
    const vx = (ax1 - ax0) - (bx1 - bx0), vy = (ay1 - ay0) - (by1 - by0);
    const q = vx * vx + vy * vy;
    let u = q > 1e-12 ? -(rx * vx + ry * vy) / q : 0;
    u = Math.max(0, Math.min(1, u));
    const d = Math.hypot(rx + u * vx, ry + u * vy);
    if (d < best) { best = d; bt = t0 + u * (t1 - t0); }
  }
  // and after both have stopped, for ever
  const endA = A.pts[A.pts.length - 1], endB = B.pts[B.pts.length - 1];
  const dEnd = Math.hypot(endA[1] - endB[1], endA[2] - endB[2]);
  if (dEnd < best) { best = dEnd; bt = Math.max(endA[0], endB[0]); }
  return { d: best - (A.r + B.r), t: bt };
}

// how much room each box needs round it, so pairs that can never meet are never tested
function box(P) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of P.pts) { if (q[1] < x0) x0 = q[1]; if (q[1] > x1) x1 = q[1]; if (q[2] < y0) y0 = q[2]; if (q[2] > y1) y1 = q[2]; }
  return [x0, y0, x1, y1];
}
function near(A, B) {
  const a = A.bb, b = B.bb, pad = A.r + B.r;
  return a[2] + pad >= b[0] && b[2] + pad >= a[0] && a[3] + pad >= b[1] && b[3] + pad >= a[1];
}

// the whole fleet, checked pair by pair
export function closest(ships, places) {
  const L = ships.map(def), by = new Map(places.map(p => [p.id, p]));
  const P = [];
  for (const s of L) {
    const q = by.get(s.id); if (!q) continue;
    const path = q.path || straight(s, q, q.T || 1, q.go || 0);
    path.bb = box(path); P.push(path);
  }
  let worst = Infinity, pair = null, bad = 0;
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
    if (!near(P[i], P[j])) continue;
    const g = pairGap(P[i], P[j]);
    if (g.d < 0) bad++;
    if (g.d < worst) { worst = g.d; pair = [P[i].id, P[j].id, +g.t.toFixed(2)]; }
  }
  return { gap: worst === Infinity ? Infinity : worst, pair, bad, n: P.length };
}

// ---- the repair -------------------------------------------------------------------------------------------
// Everyone starts with the straight line to their slot. Then, for as many rounds as it takes, the ship in the
// worst conflict is re-planned against the paths everyone else actually has at that moment -- not against a
// guess, and not only against the ships ahead of it in some order. For each one, three answers are tried in the
// order of what they cost, and the one with the most room to spare wins:
//   1. GO NOW -- which is what most ships in most formations need.
//   2. WAIT -- leave later and let whoever is in the way go through first. Costs seconds.
//   3. GO ROUND -- bend out to one side and back. Costs distance. It is the only answer when the thing in the
//      way is a ship already parked in its slot, because a parked ship never moves again and no amount of
//      waiting will clear it. Missing that was the bug that made this fail at five ships.
// Re-planning one ship at a time against everyone's current paths is prioritised planning with the priorities
// re-chosen each round. Its known weakness is worth stating plainly: there is no guarantee it finds a clear set
// even when one exists, and in a crowd it often does not. Whatever is left over is counted in `unfixed` and
// printed. Nothing is hidden and nothing is quietly allowed to overlap.
export function repair(ships, places, o = {}) {
  const L = ships.map(def), n = L.length;
  const byId = new Map(L.map(s => [s.id, s]));
  const P = places.map(p => ({ ...p }));
  const margin = o.clear === undefined ? 2 : o.clear;
  const rounds = o.rounds || Math.max(60, n * 3);
  // A FLOOR UNDER THE COST. assign() is cheap and bounded; the repair is a search and is not. A 200-ship column
  // is 18 km of line to form out of a blob and it will use every round it is given. This is called when an order
  // changes, not every frame, but an order must still answer in a human amount of time -- so it stops when the
  // budget runs out and reports what was still wrong when it did, rather than running on.
  // Measured, not picked: a 200-ship wedge needs about 1.9 s to come clear and a 200-ship line 0.5 s, so a flat
  // second made both WORSE than no budget at all by stopping them half-repaired. It scales with the fleet.
  const budget = o.budgetMs === undefined ? Math.max(1500, n * 60) : o.budgetMs;
  const clock = (typeof performance !== 'undefined' && performance.now) ? () => performance.now() : () => Date.now();
  const t0 = clock();
  const wide = n > 80;

  const mk = (i, go, side) => {
    const s = byId.get(P[i].id), T = Math.max(1e-6, P[i].T || 1);
    if (!side) { const q = straight(s, P[i], T, go); q.bb = box(q); q.go = go; q.T = T; return q; }
    const dx = P[i].x - s.x, dy = P[i].y - s.y, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const mx = s.x + dx * 0.5 + nx * side, my = s.y + dy * 0.5 + ny * side;
    const d1 = Math.hypot(mx - s.x, my - s.y), d2 = Math.hypot(P[i].x - mx, P[i].y - my), tot = d1 + d2;
    const Tb = T * tot / len;                                   // same speed, so going round takes longer
    const q = { id: s.id, r: s.rad, pts: [[go, s.x, s.y], [go + Tb * d1 / tot, mx, my], [go + Tb, P[i].x, P[i].y]] };
    q.bb = box(q); q.go = go; q.T = Tb; q.side = side; return q;
  };

  let path = P.map((_, i) => mk(i, 0, 0));

  // THE GAP MATRIX. Every pair's clearance, kept rather than recomputed. When one ship is given a new path only
  // its own row changes, so a round costs one row of real geometry and a scan of numbers, instead of all 20 000
  // pairs again. Without this the 200-ship column took 27 seconds to plan; with it, under a second.
  const G = new Float64Array(n * n).fill(Infinity);
  const row = (i) => {
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const d = near(path[i], path[j]) ? pairGap(path[i], path[j]).d : Infinity;
      G[i * n + j] = d; G[j * n + i] = d;
    }
  };
  for (let i = 0; i < n; i++) row(i);
  // the tightest gap between a CANDIDATE path for i and everyone else's current path
  const room = (i, q) => {
    let m = Infinity;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      if (!near(q, path[j])) continue;
      const d = pairGap(q, path[j]).d;
      if (d < m) m = d;
    }
    return m;
  };

  let waits = 0, bends = 0, swaps = 0, used = 0;
  const sides = (i) => {
    const s = byId.get(P[i].id), out = [];
    const mags = wide ? [1.4, 3.0, 6.0] : [1.0, 1.8, 3.0, 4.5, 7.0, 10.0];
    for (const m of mags) for (const sg of [1, -1]) out.push(sg * m * (s.rad + 30 + margin));
    return out;
  };
  // try to find one ship a better path
  const better = (i, floor) => {
    const T = Math.max(1e-6, P[i].T || 1);
    let best = { q: null, r: floor, kind: 'none' };
    for (let k = 0; k <= (wide ? 8 : 16); k++) {
      const q = mk(i, T * k * 0.18, 0), r = room(i, q);
      if (r > best.r) best = { q, r, kind: k ? 'wait' : 'now' };
      if (best.r >= margin) return best;
    }
    for (const side of sides(i)) {
      for (let k = 0; k <= 6; k++) {
        const q = mk(i, T * k * 0.18, side), r = room(i, q);
        if (r > best.r) best = { q, r, kind: 'bend' };
        if (best.r >= margin) return best;
      }
    }
    return best;
  };
  const take = (i, b) => {
    path[i] = b.q; P[i].go = b.q.go; P[i].T = b.q.T; P[i].stuck = false; row(i);
    if (b.kind === 'wait') { waits++; P[i].waited = +b.q.go.toFixed(2); }
    if (b.kind === 'bend') { bends++; P[i].bent = +b.q.side.toFixed(0); P[i].waited = +b.q.go.toFixed(2); }
  };
  // last resort: the two change places. It is the answer when the trouble is that one ship's SLOT sits in the
  // other's way, because a slot cannot be flown round -- it has to stop being that ship's slot.
  const trySwap = (i, j, floor) => {
    const si = byId.get(P[i].id), sj = byId.get(P[j].id);
    const keep = ['x', 'y', 'a', 'rank', 'slot', 'far', 'T', 'go'].map(k => [P[i][k], P[j][k]]);
    const put = (which) => {
      ['x', 'y', 'a', 'rank', 'slot'].forEach((k, z) => { P[i][k] = keep[z][which ? 1 : 0]; P[j][k] = keep[z][which ? 0 : 1]; });
      P[i].far = Math.hypot(si.x - P[i].x, si.y - P[i].y); P[j].far = Math.hypot(sj.x - P[j].x, sj.y - P[j].y);
      P[i].T = keep[6][0]; P[j].T = keep[6][1]; P[i].go = 0; P[j].go = 0;
    };
    put(true);
    const qi = mk(i, 0, 0), qj = mk(j, 0, 0);
    const save = [path[i], path[j]];
    path[i] = qi; path[j] = qj;
    const r = Math.min(room(i, qi), room(j, qj));
    if (r > floor + 1e-6) { row(i); row(j); swaps++; return true; }
    path[i] = save[0]; path[j] = save[1];
    put(false); P[i].go = keep[7][0]; P[j].go = keep[7][1];
    return false;
  };

  let gaveUp = new Set(), moved = 0, ranOut = false;
  for (let round = 0; round < rounds; round++) {
    if (budget > 0 && clock() - t0 > budget) { ranOut = true; break; }
    // THE WORST PAIR, NOT THE WORST SHIP. A ship can be in trouble it cannot get itself out of: its slot and the
    // spot it would wait on both sit in another ship's corridor, so every path it can choose is bad. The fix
    // belongs to the other ship. So both are tried and whichever gains more is the one that moves.
    let bi = -1, bj = -1, worst = margin;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const d = G[i * n + j];
      if (d < worst && !gaveUp.has(i + ',' + j)) { worst = d; bi = i; bj = j; }
    }
    if (bi < 0) {
      // nothing left that has not been given up on. If ships have moved since, the given-up pairs deserve
      // another look: the crowd round them is not the crowd that defeated them.
      if (gaveUp.size && moved) { gaveUp = new Set(); moved = 0; continue; }
      break;
    }
    used++;
    const a1 = better(bi, worst), a2 = better(bj, worst);
    if (a1.r >= margin || a2.r >= margin) { if (a1.r >= a2.r) take(bi, a1); else take(bj, a2); moved++; continue; }
    if (a1.q && a1.r > worst + 1e-6 && a1.r >= a2.r) { take(bi, a1); moved++; continue; }
    if (a2.q && a2.r > worst + 1e-6) { take(bj, a2); moved++; continue; }
    if (trySwap(bi, bj, worst)) { moved++; continue; }
    gaveUp.add(bi + ',' + bj); P[bi].stuck = true; P[bj].stuck = true;
  }

  for (let i = 0; i < n; i++) P[i].path = path[i];
  const unfixed = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (!near(path[i], path[j])) continue;
    const g = pairGap(path[i], path[j]);
    if (g.d < 0) unfixed.push({ a: path[i].id, b: path[j].id, inside: +(-g.d).toFixed(2), at: +g.t.toFixed(2) });
  }
  unfixed.sort((a, b) => b.inside - a.inside);
  return {
    places: P, waits, bends, swaps, replans: used, ranOut, ms: +(clock() - t0).toFixed(1), stuck: P.filter(p => p.stuck).length, unfixed,
    eta: P.reduce((m, p) => Math.max(m, (p.go || 0) + (p.T || 0)), 0),
  };
}

// the whole thing: slots, the march, and paths that are actually clear
export function plan(ships, shape = 'wedge', x = 0, y = 0, facing = 0, o = {}) {
  const places = march(ships, assign(ships, shape, x, y, facing, o), o);
  const r = repair(ships, places, o);
  return { ...r, shape, clear: closest(ships, r.places) };
}

export default { assign, plan, repair, share, spacing, speed, march, hold, retreat, closest, pairGap, SHAPES, PREF };
