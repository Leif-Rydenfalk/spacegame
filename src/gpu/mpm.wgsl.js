// gpu/mpm.wgsl: the compute shaders for the MLS-MPM material solver. One module, several entry points.
// Everything is SI: metres, seconds, kilograms, pascals, kelvin. The plane is the game's plane (x ahead, y to port)
// and the third dimension is a fixed thickness (sim.y), so this is plane strain: a slab of material of that thickness.
// Ships are about 2.4 m tall, so a 2.4 m slab is the whole ship; a 30 mm shell is run with a 30 mm slab instead.
//
// Method: MLS-MPM (Hu et al. 2018) with quadratic B-spline weights and APIC affine velocity. The grid scatter uses
// fixed-point integer atomics because WGSL has no float atomic; the scales are computed on the host from the total
// mass and the top speed, so they never overflow and keep about nine significant digits.
//
// Matrices are vec4 in ROW-major order: (m00, m01, m10, m11). That avoids every column/row mix-up with mat2x2.

export const computeWGSL = () => /* wgsl */`
struct Uni {
  grid: vec4<u32>,      // gx, gy, nActive, flags (bit0 = walls on the window border)
  org:  vec4<f32>,      // ox, oy, dx, 1/dx
  sim:  vec4<f32>,      // dt, thickness, mScale (grid mass), qScale (grid momentum)
  sim2: vec4<f32>,      // vmax, grid damping per step, coarse factor, nParts
  sc:   vec4<f32>,      // stats scales: mass, momentum, energy, mass*temperature
  g:    vec4<f32>,      // gravity x, gravity y, spare, spare
  cgr:  vec4<f32>,      // coarse grid: nx, ny, cell size in metres, G times the gravity boost
  csc:  vec4<f32>,      // coarse scales: mass, mass-weighted position, softening length, 1 = self gravity on
  ssc:  vec4<f32>,      // shard scales: mass-weighted position, m*(x outer rest), mass*T, mass*damage
  mat:  array<vec4<f32>, 160>,  // 32 materials, 5 vec4 each
};
@group(0) @binding(0) var<uniform> U: Uni;
@group(0) @binding(1) var<storage, read_write> pv:  array<vec4<f32>>;   // x, y, vx, vy
@group(0) @binding(2) var<storage, read_write> Cs:  array<vec4<f32>>;   // affine velocity C (row major)
@group(0) @binding(3) var<storage, read_write> Fs:  array<vec4<f32>>;   // deformation gradient F (row major)
@group(0) @binding(4) var<storage, read_write> aux: array<vec4<f32>>;   // plastic strain, damage, temperature K, packed tag
@group(0) @binding(5) var<storage, read>       idx: array<u32>;         // indices of the awake particles
@group(0) @binding(6) var<storage, read_write> gA:  array<atomic<i32>>; // grid scatter: 4 slots a cell (m, px, py, spare)
@group(0) @binding(7) var<storage, read_write> gV:  array<vec2<f32>>;   // grid velocity after the solve
@group(0) @binding(8) var<storage, read_write> st:  array<atomic<i32>>; // statistics and the coarse occupancy map
// rest.xy is the particle's place in its OWN SHARD's rest frame, measured from that shard's rest centroid, so
// sum(m * rest) over a shard is zero by construction. That is what lets the shape match below need no centroid.
// rest.z is the particle's Weibull strength draw, rest.w its seeded weak-plane softening (1 = sound, <1 = flaw).
@group(0) @binding(9)  var<storage, read>       rest: array<vec4<f32>>;
// per shard, 8 fixed-point slots: sum m*x, sum m*y, the four of sum m*(x outer rest), sum m*T, sum m*damage
@group(0) @binding(10) var<storage, read_write> sh:  array<atomic<i32>>;
// self gravity on a coarse grid: cm holds mass and mass-weighted position, gg the acceleration per coarse cell
@group(0) @binding(11) var<storage, read_write> cm:  array<atomic<i32>>;
@group(0) @binding(12) var<storage, read_write> gg:  array<vec2<f32>>;

// ---- small 2x2 helpers, row major ---------------------------------------------------------------------------------
fn mmul(a: vec4<f32>, b: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(a.x * b.x + a.y * b.z, a.x * b.y + a.y * b.w, a.z * b.x + a.w * b.z, a.z * b.y + a.w * b.w);
}
fn mtr(a: vec4<f32>) -> vec4<f32> { return vec4<f32>(a.x, a.z, a.y, a.w); }
fn mdet(a: vec4<f32>) -> f32 { return a.x * a.w - a.y * a.z; }
fn mvec(a: vec4<f32>, v: vec2<f32>) -> vec2<f32> { return vec2<f32>(a.x * v.x + a.y * v.y, a.z * v.x + a.w * v.y); }
fn rot(c: f32, s: f32) -> vec4<f32> { return vec4<f32>(c, -s, s, c); }

// Signed 2x2 SVD in closed form: A = U diag(sig) V^T, with |sig.x| >= |sig.y| and sig.y possibly negative.
struct Svd { u: vec4<f32>, sig: vec2<f32>, v: vec4<f32> };
fn svd2(A: vec4<f32>) -> Svd {
  let e = (A.x + A.w) * 0.5;
  let f = (A.x - A.w) * 0.5;
  let g = (A.z + A.y) * 0.5;
  let h = (A.z - A.y) * 0.5;
  let q = sqrt(e * e + h * h);
  let r = sqrt(f * f + g * g);
  let a1 = atan2(g, f);
  let a2 = atan2(h, e);
  let th = (a2 - a1) * 0.5;
  let ph = (a2 + a1) * 0.5;
  var o: Svd;
  o.u = rot(cos(ph), sin(ph));
  o.sig = vec2<f32>(q + r, q - r);
  o.v = rot(cos(th), sin(th));
  return o;
}

// ---- grid addressing -----------------------------------------------------------------------------------------------
fn cellOf(ix: i32, iy: i32) -> u32 { return u32(iy) * U.grid.x + u32(ix); }
fn addI(slot: u32, v: f32) { atomicAdd(&gA[slot], i32(clamp(round(v), -1.0e9, 1.0e9))); }

// ---- material access -----------------------------------------------------------------------------------------------
// m0 = (density, shear modulus mu, first Lame lambda, yield stress)
// m1 = (strain to failure, specific heat, kind, viscosity)      kind: 0 ductile, 1 brittle, 2 liquid, 3 gas
// m2 = (tensile strength, friction once broken, gamma, reference pressure)
// m3 = (conduction, melting point, heat of melting, boiling point)
// m4 = (heat of boiling, gas constant of the vapour, emissivity, share of light taken up)
fn m0(k: u32) -> vec4<f32> { return U.mat[k * 5u + 0u]; }
fn m1(k: u32) -> vec4<f32> { return U.mat[k * 5u + 1u]; }
fn m2(k: u32) -> vec4<f32> { return U.mat[k * 5u + 2u]; }
fn m3(k: u32) -> vec4<f32> { return U.mat[k * 5u + 3u]; }
fn m4(k: u32) -> vec4<f32> { return U.mat[k * 5u + 4u]; }

// How warm so much heat makes it, and what state it is in. This is state() from matter/law.js, the same law the
// rest of the game asks, written for the card. e is heat content in J/kg counted from 0 K. Melting and boiling
// take in heat without the temperature moving at all, which is the whole reason heat is carried instead of a
// temperature: ignoring the heat of boiling (rock 11 MJ/kg against cp*Tm of 1.26 MJ/kg) overstates the heat of
// vapour by thousands of degrees. Gives (temperature K, share melted, share turned to vapour).
fn matState(k: u32, e: f32) -> vec3<f32> {
  let a1 = m1(k); let a3 = m3(k); let a4 = m4(k);
  let cp = max(1.0, a1.y); let kind = u32(a1.z);
  if (kind == 3u) { return vec3<f32>(e / cp, 1.0, 1.0); }
  let Tm = a3.y; let Lf = a3.z; let Tb = a3.w; let Lv = a4.x; let Rs = max(1.0, a4.y);
  let e1 = cp * Tm; let e2 = e1 + Lf; let e3 = e2 + cp * max(1.0, Tb - Tm); let e4 = e3 + Lv;
  if (e < e1) { return vec3<f32>(e / cp, 0.0, 0.0); }
  if (e < e2) { return vec3<f32>(Tm, (e - e1) / max(1.0, Lf), 0.0); }
  if (e < e3) { return vec3<f32>(Tm + (e - e2) / cp, 1.0, 0.0); }
  if (e < e4) { return vec3<f32>(Tb, 1.0, (e - e3) / max(1.0, Lv)); }
  // past boiling it is a gas, and the leftover heat goes into its temperature the way a gas takes it
  return vec3<f32>(Tb + (e - e4) * 0.4 / Rs, 1.0, 1.0);
}
// What is left of a material's strength once it is hot. It goes at the melting point and is gone above it, which
// is what lets a beam cut: the metal does not have to boil away, it only has to stop holding.
fn softening(k: u32, st: vec3<f32>) -> f32 {
  let Tm = m3(k).y;
  if (st.y >= 1.0) { return 0.0; }
  let h = clamp((st.x - 293.0) / max(1.0, Tm - 293.0), 0.0, 1.0);
  return max(0.0, (1.0 - pow(h, 1.03)) * (1.0 - st.y));
}

fn matOf(a: vec4<f32>) -> u32 { return u32(a.w) >> 16u; }
fn partOf(a: vec4<f32>) -> u32 { return u32(a.w) & 0xffffu; }

// particle reference volume: a 2x2 block of particles a cell, times the slab thickness
fn vol0() -> f32 { let s = U.org.z * 0.5; return s * s * U.sim.y; }

// ---- clear the grid --------------------------------------------------------------------------------------------
@compute @workgroup_size(256)
fn clearGrid(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = U.grid.x * U.grid.y;
  if (gid.x >= n) { return; }
  atomicStore(&gA[gid.x * 4u + 0u], 0);
  atomicStore(&gA[gid.x * 4u + 1u], 0);
  atomicStore(&gA[gid.x * 4u + 2u], 0);
  atomicStore(&gA[gid.x * 4u + 3u], 0);
  gV[gid.x] = vec2<f32>(0.0, 0.0);
}

// ---- the constitutive law: Cauchy stress in Pa from the deformation gradient -----------------------------------
// Solids use Hencky (logarithmic) elasticity, which is the one that pairs cleanly with a von Mises return mapping
// at large strain. Liquids and gases carry pressure only, from their own equation of state.
struct Stress { s: vec4<f32>, F: vec4<f32>, ep: f32, dmg: f32, dE: f32, T: f32, melt: f32, vap: f32 };
fn constitutive(Fin: vec4<f32>, k: u32, epIn: f32, dmgIn: f32, str: f32, e: f32) -> Stress {
  var o: Stress;
  o.F = Fin; o.ep = epIn; o.dmg = dmgIn; o.dE = 0.0;
  // how hot it is and whether it has begun to melt or boil decides how much strength is left to it
  let st = matState(k, e);
  o.T = st.x; o.melt = st.y; o.vap = st.z;
  let soft = softening(k, st);
  let p0 = m0(k); let p1 = m1(k); let p2 = m2(k);
  let kind = u32(p1.z);

  if (kind >= 2u) {
    // liquid or gas: only the volume ratio matters, so collapse F to an isotropic stretch and never remember shear
    var J = mdet(Fin);
    J = clamp(J, 0.1, 40.0);
    let s = sqrt(J);
    o.F = vec4<f32>(s, 0.0, 0.0, s);
    var p: f32;
    if (kind == 2u) {
      // Tait: p = K/gamma * ((1/J)^gamma - 1). lambda carries the bulk modulus K.
      p = p0.z / p2.z * (pow(1.0 / J, p2.z) - 1.0);
      p = max(p, -0.1 * p0.z);           // a liquid pulls only a little before it cavitates
    } else {
      // ideal gas run adiabatically: p = p0 (rho/rho0)^gamma = p0 (1/J)^gamma, and T follows
      p = p2.w * pow(1.0 / J, p2.z);
    }
    o.s = vec4<f32>(-p, 0.0, 0.0, -p);
    return o;
  }

  // solids
  let S = svd2(Fin);
  let sg = clamp(abs(S.sig), vec2<f32>(1.0e-3), vec2<f32>(1.0e3));
  var eps = log(sg);                       // principal Hencky strain
  let mu0 = p0.y; let lam = p0.z;
  // damage softens the material; a broken particle keeps almost no shear and no pull at all
  let dmg = clamp(dmgIn, 0.0, 1.0);
  // hot metal is soft and molten metal holds nothing, so the shear it can carry fades with the heat it holds
  let mu = mu0 * max(0.03, 1.0 - dmg) * max(0.001, soft);
  let tr0 = eps.x + eps.y;

  // von Mises return mapping for the ductile metals (kind 0). Plane strain is simplified to the two in-plane
  // principal values: the out-of-plane deviatoric part is dropped, which is the usual 2D MPM shortcut.
  if (kind == 0u && p0.w > 0.0) {
    let dev = eps - vec2<f32>(tr0 * 0.5);
    let dn = length(dev);
    let sigY = p0.w * soft;                                  // what it still yields at, at this heat
    let yieldN = 0.8164966 * sigY / max(1.0e-9, 2.0 * mu);   // sqrt(2/3)*sigma_y, as a strain
    if (dn > yieldN && dn > 1.0e-9) {
      let dGam = dn - yieldN;
      eps = dev * (yieldN / dn) + vec2<f32>(tr0 * 0.5);
      let dEp = 0.8164966 * dGam;                              // equivalent plastic strain increment
      o.ep = epIn + dEp;
      o.dmg = clamp(o.ep / max(1.0e-4, p1.x), 0.0, 1.0);
      // Taylor-Quinney: nine tenths of the plastic work turns into heat. Stress over density is J/kg already,
      // so this is heat content and not a temperature, and melting takes it in without getting any warmer.
      o.dE = 0.9 * sigY * dEp / max(1.0, p0.x);
      let ns = exp(eps);
      o.F = mmul(mmul(S.u, vec4<f32>(ns.x, 0.0, 0.0, ns.y)), mtr(S.v));
    }
  }

  var sgOut = sg;
  let tr = eps.x + eps.y;
  // Kirchhoff principal stress, with the pull cut off as damage grows
  var tau = 2.0 * mu * eps + vec2<f32>(lam * tr);
  if (tr > 0.0) { tau = tau * (1.0 - dmg); }
  // brittle materials (kind 1) crack when the largest pull passes this particle's own tensile strength.
  // str is the particle's Weibull flaw draw: without it every particle in the rock reaches the same stress
  // at the same instant, the whole body turns to dust at once, and nothing separates into chunks.
  if (kind == 1u) {
    let J0 = max(1.0e-4, sg.x * sg.y);
    let smax = max(tau.x, tau.y) / J0;
    // hot rock gives way sooner, and once it has started to melt there is nothing left to crack
    if (smax > p2.x * str * soft) { o.dmg = clamp(dmgIn + 0.5, 0.0, 1.0); }
    // Once broken it is rubble: friction, no cohesion, and NO MEMORY OF BEING STRETCHED.
    // Clamping the principal stretches at 1 throws the tensile elastic strain away every step. Without that
    // clamp F grows without bound along the pull, the particle keeps a huge elastic reference volume, and
    // broken rock draws out into long threads instead of letting go. This is the sand/snow projection.
    if (o.dmg > 0.6) {
      let sgc = min(sg, vec2<f32>(1.0));
      let ec = log(sgc);
      let trc = ec.x + ec.y;
      // compressive pressure only: rubble carries load by being squeezed, never by being pulled
      let pr = min(0.0, (2.0 * mu0 * 0.5 * (ec.x + ec.y) + lam * trc));
      var dv = (2.0 * mu0 * (ec - vec2<f32>(trc * 0.5))) * 0.25;
      let cap = p2.y * (-pr);           // Coulomb: shear it can hold is friction times the squeeze
      let dl = length(dv);
      if (dl > cap && dl > 1.0e-9) { dv = dv * (cap / dl); }
      tau = vec2<f32>(pr) + dv;
      sgOut = sgc;
      o.F = mmul(mmul(S.u, vec4<f32>(sgc.x, 0.0, 0.0, sgc.y)), mtr(S.v));
    }
  }
  let J = max(1.0e-4, sgOut.x * sgOut.y);
  // Cauchy = U diag(tau) U^T / J
  let d = vec4<f32>(tau.x / J, 0.0, 0.0, tau.y / J);
  o.s = mmul(mmul(S.u, d), mtr(S.u));
  return o;
}

// ---- self gravity on the coarse grid ---------------------------------------------------------------------------
// Three passes. First every particle drops its mass and its mass-weighted place into a coarse cell. Then every
// coarse cell sums the pull of every other coarse cell, monopole only, with a softening length so a cell never
// pulls infinitely hard on its neighbour. Then g2p reads the acceleration back with bilinear weights.
//
// The kernel is the 3D one, G*M/r^2, not the 2D log potential. The game's plane is a slice through a real body,
// and what we want is the gravity the real body would have, so the 3D law is the honest one to use here. It is
// stated in mpm.js alongside the boost, because real asteroid gravity is far too weak to watch.
@compute @workgroup_size(256)
fn clearCoarse(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = u32(U.cgr.x) * u32(U.cgr.y);
  if (gid.x >= n) { return; }
  atomicStore(&cm[gid.x * 4u + 0u], 0);
  atomicStore(&cm[gid.x * 4u + 1u], 0);
  atomicStore(&cm[gid.x * 4u + 2u], 0);
  atomicStore(&cm[gid.x * 4u + 3u], 0);
  gg[gid.x] = vec2<f32>(0.0, 0.0);
}

fn coarseAt(x: vec2<f32>) -> vec2<f32> { return (x - U.org.xy) / U.cgr.z; }

@compute @workgroup_size(256)
fn coarseMass(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= U.grid.z) { return; }
  let p = idx[gid.x];
  let P = pv[p];
  let A = aux[p];
  let mp = m0(matOf(A)).x * vol0();
  let c = coarseAt(P.xy);
  let ix = i32(floor(c.x)); let iy = i32(floor(c.y));
  if (ix < 0 || iy < 0 || ix >= i32(U.cgr.x) || iy >= i32(U.cgr.y)) { return; }
  let s = (u32(iy) * u32(U.cgr.x) + u32(ix)) * 4u;
  atomicAdd(&cm[s + 0u], i32(clamp(round(mp * U.csc.x), -1.0e9, 1.0e9)));
  atomicAdd(&cm[s + 1u], i32(clamp(round(mp * P.x * U.csc.y), -1.0e9, 1.0e9)));
  atomicAdd(&cm[s + 2u], i32(clamp(round(mp * P.y * U.csc.y), -1.0e9, 1.0e9)));
}

@compute @workgroup_size(64)
fn coarseGrav(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = u32(U.cgr.x) * u32(U.cgr.y);
  if (gid.x >= n) { return; }
  let mi = f32(atomicLoad(&cm[gid.x * 4u + 0u])) / U.csc.x;
  // an empty cell still needs an acceleration for the particles passing through it, so use the cell centre
  var xi: vec2<f32>;
  if (mi > 1.0e-9) {
    xi = vec2<f32>(f32(atomicLoad(&cm[gid.x * 4u + 1u])), f32(atomicLoad(&cm[gid.x * 4u + 2u]))) / (U.csc.y * mi);
  } else {
    let cx = f32(gid.x % u32(U.cgr.x)) + 0.5;
    let cy = f32(gid.x / u32(U.cgr.x)) + 0.5;
    xi = U.org.xy + vec2<f32>(cx, cy) * U.cgr.z;
  }
  let eps2 = U.csc.z * U.csc.z;
  var a = vec2<f32>(0.0, 0.0);
  for (var j: u32 = 0u; j < n; j = j + 1u) {
    if (j == gid.x) { continue; }
    let mj = f32(atomicLoad(&cm[j * 4u + 0u])) / U.csc.x;
    if (mj <= 1.0e-9) { continue; }
    let xj = vec2<f32>(f32(atomicLoad(&cm[j * 4u + 1u])), f32(atomicLoad(&cm[j * 4u + 2u]))) / (U.csc.y * mj);
    let d = xj - xi;
    let r2 = d.x * d.x + d.y * d.y + eps2;
    a = a + d * (U.cgr.w * mj / (r2 * sqrt(r2)));
  }
  gg[gid.x] = a;
}

fn gravAt(x: vec2<f32>) -> vec2<f32> {
  if (U.csc.w < 0.5) { return vec2<f32>(0.0, 0.0); }
  let c = coarseAt(x) - vec2<f32>(0.5);
  let i0 = vec2<i32>(floor(c));
  let f = c - vec2<f32>(i0);
  let nx = i32(U.cgr.x); let ny = i32(U.cgr.y);
  var a = vec2<f32>(0.0, 0.0);
  for (var dy: i32 = 0; dy < 2; dy = dy + 1) {
    for (var dx: i32 = 0; dx < 2; dx = dx + 1) {
      let ix = clamp(i0.x + dx, 0, nx - 1);
      let iy = clamp(i0.y + dy, 0, ny - 1);
      let w = (select(1.0 - f.x, f.x, dx == 1)) * (select(1.0 - f.y, f.y, dy == 1));
      a = a + gg[u32(iy) * u32(nx) + u32(ix)] * w;
    }
  }
  return a;
}

// ---- per shard shape match -------------------------------------------------------------------------------------
// This is what the game draws. Each shard gets its mass-weighted centre and the 2x2 matrix sum m*(x outer rest).
// Because rest is measured from the shard's own rest centroid, sum(m*rest) is zero, so that matrix IS Apq and the
// host can polar-decompose it into a rotation and a stretch with no second pass over the particles.
@compute @workgroup_size(256)
fn clearShards(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u32(U.ssc.w)) { return; }
  for (var k: u32 = 0u; k < 8u; k = k + 1u) { atomicStore(&sh[gid.x * 8u + k], 0); }
}

@compute @workgroup_size(256)
fn shardReduce(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= U.grid.z) { return; }
  let p = idx[gid.x];
  let P = pv[p];
  let A = aux[p];
  let s = partOf(A);
  if (s >= u32(U.ssc.w)) { return; }
  let mp = m0(matOf(A)).x * vol0();
  let r = rest[p].xy;
  let b = s * 8u;
  atomicAdd(&sh[b + 0u], i32(clamp(round(mp * P.x * U.ssc.x), -2.0e9, 2.0e9)));
  atomicAdd(&sh[b + 1u], i32(clamp(round(mp * P.y * U.ssc.x), -2.0e9, 2.0e9)));
  atomicAdd(&sh[b + 2u], i32(clamp(round(mp * P.x * r.x * U.ssc.y), -2.0e9, 2.0e9)));
  atomicAdd(&sh[b + 3u], i32(clamp(round(mp * P.x * r.y * U.ssc.y), -2.0e9, 2.0e9)));
  atomicAdd(&sh[b + 4u], i32(clamp(round(mp * P.y * r.x * U.ssc.y), -2.0e9, 2.0e9)));
  atomicAdd(&sh[b + 5u], i32(clamp(round(mp * P.y * r.y * U.ssc.y), -2.0e9, 2.0e9)));
  // aux.z is heat content now, so the shard is given the temperature that heat amounts to for its own material
  atomicAdd(&sh[b + 6u], i32(clamp(round(mp * matState(matOf(A), A.z).x * U.ssc.z), -2.0e9, 2.0e9)));
  atomicAdd(&sh[b + 7u], i32(clamp(round(mp * A.y * U.ssc.z), -2.0e9, 2.0e9)));
}

// ---- particles to grid ---------------------------------------------------------------------------------------
@compute @workgroup_size(256)
fn p2g(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= U.grid.z) { return; }
  let p = idx[gid.x];
  let P = pv[p];
  let A = aux[p];
  let k = matOf(A);
  let dx = U.org.z; let invdx = U.org.w;

  let xp = (P.xy - U.org.xy) * invdx;
  let base = vec2<i32>(floor(xp - vec2<f32>(0.5)));
  if (base.x < 0 || base.y < 0 || base.x > i32(U.grid.x) - 3 || base.y > i32(U.grid.y) - 3) { return; }
  let fx = xp - vec2<f32>(base);
  var w: array<vec2<f32>, 3>;
  w[0] = 0.5 * (vec2<f32>(1.5) - fx) * (vec2<f32>(1.5) - fx);
  w[1] = vec2<f32>(0.75) - (fx - vec2<f32>(1.0)) * (fx - vec2<f32>(1.0));
  w[2] = 0.5 * (fx - vec2<f32>(0.5)) * (fx - vec2<f32>(0.5));

  let V0 = vol0();
  let mp = m0(k).x * V0;
  let R0 = rest[p];
  let res = constitutive(Fs[p], k, A.x, A.y, R0.z * R0.w, A.z);
  Fs[p] = res.F;
  aux[p] = vec4<f32>(res.ep, max(A.y, res.dmg), A.z + res.dE, A.w);

  let Jc = max(1.0e-3, mdet(res.F));
  // MLS-MPM: the internal force is folded into the affine term. Q has units of kg/s, Q*dpos gives kg m/s.
  let f = -U.sim.x * (V0 * Jc) * (4.0 * invdx * invdx);
  let Q = res.s * f + Cs[p] * mp;

  for (var i = 0u; i < 3u; i = i + 1u) {
    for (var j = 0u; j < 3u; j = j + 1u) {
      let wt = w[i].x * w[j].y;
      let dpos = (vec2<f32>(f32(i), f32(j)) - fx) * dx;
      let c = cellOf(base.x + i32(i), base.y + i32(j)) * 4u;
      let mom = (P.zw * mp + mvec(Q, dpos)) * wt;
      addI(c + 0u, wt * mp * U.sim.z);
      addI(c + 1u, mom.x * U.sim.w);
      addI(c + 2u, mom.y * U.sim.w);
      // the held mass in this cell, so the grid can be pinned too. Holding only the particles of part 0 leaves
      // the shared nodes free to move, and the "built-in" end then behaves as a spring, not as a clamp.
      if ((U.grid.w & 2u) != 0u && partOf(A) == 0u) { addI(c + 3u, wt * mp * U.sim.z); }
    }
  }
}

// ---- grid solve ----------------------------------------------------------------------------------------------
@compute @workgroup_size(256)
fn gridStep(@builtin(global_invocation_id) gid: vec3<u32>) {
  let n = U.grid.x * U.grid.y;
  if (gid.x >= n) { return; }
  let m = f32(atomicLoad(&gA[gid.x * 4u + 0u])) / U.sim.z;
  if (m <= 0.0) { gV[gid.x] = vec2<f32>(0.0, 0.0); return; }
  var v = vec2<f32>(f32(atomicLoad(&gA[gid.x * 4u + 1u])), f32(atomicLoad(&gA[gid.x * 4u + 2u]))) / (U.sim.w * m);
  let gx = f32(gid.x % U.grid.x) + 0.5;
  let gy = f32(gid.x / U.grid.x) + 0.5;
  let cellPos = U.org.xy + vec2<f32>(gx, gy) * U.org.z;
  v = v + (U.g.xy + gravAt(cellPos)) * U.sim.x;
  v = v * max(0.0, 1.0 - U.sim2.y * U.sim.x);      // damping is per second, not per substep
  let v0 = v;
  let sp = length(v);
  if (sp > U.sim2.x) { v = v * (U.sim2.x / sp); }   // the speed cap takes momentum too, so it is counted below
  // The window border is a wall: material cannot leave. Whatever it stops, it takes momentum from, so the
  // momentum the walls, the floor and the clamp have absorbed is kept as a running total in st[12..13]. Add it
  // back and the books balance exactly, which is what lets a scenario throw debris off the edge of the window
  // and still be checked. readback does not clear those two words.
  let ix = i32(gid.x % U.grid.x);
  let iy = i32(gid.x / U.grid.x);
  let b = 2;
  if (ix < b && v.x < 0.0) { v.x = 0.0; }
  if (iy < b && v.y < 0.0) { v.y = 0.0; }
  if (ix >= i32(U.grid.x) - b && v.x > 0.0) { v.x = 0.0; }
  if (iy >= i32(U.grid.y) - b && v.y > 0.0) { v.y = 0.0; }
  if ((U.grid.w & 1u) != 0u && iy < b + 1) { v = vec2<f32>(0.0, 0.0); }   // a floor, for the tank and rock tests
  if ((U.grid.w & 2u) != 0u) {
    let hm = f32(atomicLoad(&gA[gid.x * 4u + 3u])) / U.sim.z;
    if (hm > 0.12 * m) { v = vec2<f32>(0.0, 0.0); }                       // a node the clamp has a grip on
  }
  // One node gives up a little momentum at a time, far less than one unit of the scale the totals use, and i32()
  // truncates towards zero, so counting it at that scale came out as nothing at all. Sixteen times finer, and
  // rounded rather than truncated, so the error is noise about zero instead of a one sided loss.
  let taken = (v0 - v) * m * (16.0 * U.sc.y);
  if (taken.x != 0.0) { atomicAdd(&st[12], i32(round(clamp(taken.x, -2.0e9, 2.0e9)))); }
  if (taken.y != 0.0) { atomicAdd(&st[13], i32(round(clamp(taken.y, -2.0e9, 2.0e9)))); }
  gV[gid.x] = v;
}

// ---- grid to particles ---------------------------------------------------------------------------------------
@compute @workgroup_size(256)
fn g2p(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= U.grid.z) { return; }
  let p = idx[gid.x];
  var P = pv[p];
  let dx = U.org.z; let invdx = U.org.w;
  let xp = (P.xy - U.org.xy) * invdx;
  let base = vec2<i32>(floor(xp - vec2<f32>(0.5)));
  if (base.x < 0 || base.y < 0 || base.x > i32(U.grid.x) - 3 || base.y > i32(U.grid.y) - 3) {
    // Out of the window: it stops where it is. That is the same wall the grid border is, so book the momentum
    // it gave up. Only the step it leaves on pays: after this its velocity is zero and the sum adds nothing.
    let mp = m0(matOf(aux[p])).x * vol0();
    let lost = P.zw * mp * (16.0 * U.sc.y);
    if (lost.x != 0.0) { atomicAdd(&st[12], i32(round(clamp(lost.x, -2.0e9, 2.0e9)))); }
    if (lost.y != 0.0) { atomicAdd(&st[13], i32(round(clamp(lost.y, -2.0e9, 2.0e9)))); }
    pv[p] = vec4<f32>(P.xy, 0.0, 0.0);
    return;
  }
  let fx = xp - vec2<f32>(base);
  var w: array<vec2<f32>, 3>;
  w[0] = 0.5 * (vec2<f32>(1.5) - fx) * (vec2<f32>(1.5) - fx);
  w[1] = vec2<f32>(0.75) - (fx - vec2<f32>(1.0)) * (fx - vec2<f32>(1.0));
  w[2] = 0.5 * (fx - vec2<f32>(0.5)) * (fx - vec2<f32>(0.5));

  var nv = vec2<f32>(0.0, 0.0);
  var nC = vec4<f32>(0.0, 0.0, 0.0, 0.0);
  for (var i = 0u; i < 3u; i = i + 1u) {
    for (var j = 0u; j < 3u; j = j + 1u) {
      let wt = w[i].x * w[j].y;
      let dpos = vec2<f32>(f32(i), f32(j)) - fx;
      let gv = gV[cellOf(base.x + i32(i), base.y + i32(j))];
      nv = nv + wt * gv;
      nC = nC + 4.0 * invdx * wt * vec4<f32>(gv.x * dpos.x, gv.x * dpos.y, gv.y * dpos.x, gv.y * dpos.y);
    }
  }
  // flag bit 1 clamps part 0: those particles never move, which makes a built-in end for a cantilever
  if ((U.grid.w & 2u) != 0u && partOf(aux[p]) == 0u) {
    pv[p] = vec4<f32>(P.xy, 0.0, 0.0);
    Cs[p] = vec4<f32>(0.0, 0.0, 0.0, 0.0);
    return;
  }
  pv[p] = vec4<f32>(P.xy + nv * U.sim.x, nv);
  Cs[p] = nC;
  // F <- (I + dt C) F
  let G = vec4<f32>(1.0 + U.sim.x * nC.x, U.sim.x * nC.y, U.sim.x * nC.z, 1.0 + U.sim.x * nC.w);
  Fs[p] = mmul(G, Fs[p]);
}

// ---- statistics and the coarse map ----------------------------------------------------------------------------
// st layout: 0..3 bounding box (x1000), 4 mass, 5 px, 6 py, 7 kinetic energy, 8 count, 9 mass*temperature,
// 10 damaged mass, 12 and 13 the running total of momentum the walls, the speed cap, the floor and the clamp
// have taken (readback leaves those two alone), 14 and 15 the fraction words of 5 and 6,
// 16 + part*8 + {0 mass, 1 px, 2 py, 3 mass*T, 4 count, 5 damaged mass, 6 and 7 the fraction words of 1 and 2},
// then the occupancy map.
fn addFine(hi: u32, lo: u32, v: f32) {
  let c = clamp(v, -1.0e9, 1.0e9);
  let t = trunc(c);
  atomicAdd(&st[hi], i32(t));
  atomicAdd(&st[lo], i32(round((c - t) * 256.0)));
}

@compute @workgroup_size(256)
fn stats(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= U.grid.z) { return; }
  let p = idx[gid.x];
  let P = pv[p];
  let A = aux[p];
  let k = matOf(A);
  let part = partOf(A);
  let mp = m0(k).x * vol0();
  let v2 = dot(P.zw, P.zw);

  atomicMin(&st[0], i32(P.x * 1000.0));
  atomicMin(&st[1], i32(P.y * 1000.0));
  atomicMax(&st[2], i32(P.x * 1000.0));
  atomicMax(&st[3], i32(P.y * 1000.0));
  atomicAdd(&st[4], i32(clamp(mp * U.sc.x, -1.0e9, 1.0e9)));
  addFine(5u, 14u, mp * P.z * U.sc.y);
  addFine(6u, 15u, mp * P.w * U.sc.y);
  atomicAdd(&st[7], i32(clamp(0.5 * mp * v2 * U.sc.z, -1.0e9, 1.0e9)));
  atomicAdd(&st[8], 1);
  atomicAdd(&st[9], i32(clamp(mp * matState(matOf(A), A.z).x * U.sc.w, -1.0e9, 1.0e9)));
  atomicAdd(&st[10], i32(clamp(mp * A.y * U.sc.x, -1.0e9, 1.0e9)));

  let nP = u32(U.sim2.w);
  if (part < nP) {
    let b = 16u + part * 8u;
    atomicAdd(&st[b + 0u], i32(clamp(mp * U.sc.x, -1.0e9, 1.0e9)));
    addFine(b + 1u, b + 6u, mp * P.z * U.sc.y);
    addFine(b + 2u, b + 7u, mp * P.w * U.sc.y);
    atomicAdd(&st[b + 3u], i32(clamp(mp * matState(matOf(A), A.z).x * U.sc.w, -1.0e9, 1.0e9)));
    atomicAdd(&st[b + 4u], 1);
    atomicAdd(&st[b + 5u], i32(clamp(mp * A.y * U.sc.x, -1.0e9, 1.0e9)));
  }

  // Coarse occupancy, for counting the pieces a part has broken into. Two maps: which part owns the square and
  // how many particles are in it. The count matters, because a thin spray of dust across the gap between two
  // halves of a broken bar would otherwise read as the two halves still being joined.
  let cf = U.sim2.z;
  let cgx = (U.grid.x + u32(cf) - 1u) / u32(cf);
  let cgy = (U.grid.y + u32(cf) - 1u) / u32(cf);
  let cx = i32(floor((P.x - U.org.x) * U.org.w / cf));
  let cy = i32(floor((P.y - U.org.y) * U.org.w / cf));
  if (cx >= 0 && cy >= 0 && cx < i32(cgx) && cy < i32(cgy)) {
    let o = 16u + nP * 8u + u32(cy) * cgx + u32(cx);
    atomicMax(&st[o], i32(part) + 1);
    atomicAdd(&st[o + cgx * cgy], 1);
  }
}
`;
