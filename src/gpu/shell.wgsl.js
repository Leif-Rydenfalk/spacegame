// UNPROVEN WORK. Nothing in this file has ever been compiled or run. There is no host side for it: no shell.js
// creates these buffers, builds these pipelines or dispatches these entry points, and not one of the numbers it
// would produce has been checked against anything. It was written against the plan for a shell and beam solver
// and then overtaken when the work went back to the particle solver in mpm.js, which is what the frigate
// pictures actually come from. Treat it as a sketch to read, not as code that works. Before trusting any part
// of it, it needs: a host that builds it, a cantilever checked against d = FL^3/(3EI), a first natural frequency
// checked against the beam formula, and a conduction run checked against the analytic bar.
//
// gpu/shell.wgsl: the compute passes for the shell and beam solver. Metal as a connected structure, not a cloud.
//
// WHAT IT IS
// A thin-walled structure is a triangle mesh in 3D. Each triangle is a piece of plate with a real thickness and a
// real alloy. Each interior edge is a hinge. Beams, stringers and pipes are chains of segments welded to the
// plate at joints that have a strength of their own. Everything below is XPBD: positions are moved directly,
// and every constraint carries a compliance, which is the inverse of its physical stiffness.
//
// WHY THE COMPLIANCE IS NOT A TUNING KNOB
// XPBD divides compliance by the square of the time step, so a constraint whose compliance is a real material
// compliance behaves the same at any step count. Every number below comes out of E, Poisson's ratio, the
// thickness and the element's own area. There is no stiffness scale anywhere in this file, and no step-count
// correction. That is the whole point of using XPBD here rather than the explicit elasticity the MPM solver had,
// where steel's 5 km/s wave speed forced a microsecond step.
//
// WHAT THAT COSTS, STATED PLAINLY
// XPBD is implicit, so it is stable at a game step, but a finite number of iterations means the structure is
// softer than the real one, and the error grows with how floppy the mesh is. The checker measures that error
// against the closed-form cantilever deflection and first natural frequency and reports it as a percentage.
// Nothing here hides it.
//
// Matrices are packed as vec4 in ROW-major order: (m00, m01, m10, m11).

export const shellWGSL = () => /* wgsl */`
struct Mat {
  // E, Poisson, density, yield at room temperature
  a: vec4<f32>,
  // hardening modulus, ductile limit (plastic strain to tear), thermal conductivity, specific heat
  b: vec4<f32>,
  // expansion per kelvin, melting point, emissivity, Johnson-Cook thermal exponent
  c: vec4<f32>,
  // weld strength as a fraction of the parent, colour rgb for the drawn metal
  d: vec4<f32>,
};
struct Uni {
  n:    vec4<u32>,     // vertices, triangles, edges, links
  step: vec4<f32>,     // dt of this substep, 1/dt, iteration count, time
  env:  vec4<f32>,     // gravity x, y, z, space temperature
  ctl:  vec4<f32>,     // position fixed point scale, heat fixed point scale, damping per second, pressure Pa
  proj: vec4<f32>,     // projectile x, y, z, radius
  pvel: vec4<f32>,     // projectile vx, vy, vz, mass
  flag: vec4<f32>,     // 1 = plasticity on, 1 = heat on, 1 = tearing on, drag of the vented gas
  mat:  array<Mat, 8>,
};
@group(0) @binding(0)  var<uniform> U: Uni;
@group(0) @binding(1)  var<storage, read_write> pos:   array<vec4<f32>>;  // x, y, z, inverse mass
@group(0) @binding(2)  var<storage, read_write> prev:  array<vec4<f32>>;  // x, y, z at the start of the substep, temperature K
@group(0) @binding(3)  var<storage, read_write> vel:   array<vec4<f32>>;  // vx, vy, vz, vertex area (m2)
@group(0) @binding(4)  var<storage, read>       triI:  array<vec4<u32>>;  // three vertices and the material
@group(0) @binding(5)  var<storage, read_write> triF:  array<vec4<f32>>;  // three per triangle, see below
@group(0) @binding(6)  var<storage, read>       edgeI: array<vec4<u32>>;  // the hinge: shared pair, then the two opposite
@group(0) @binding(7)  var<storage, read_write> edgeF: array<vec4<f32>>;  // two per hinge: see eF0 and eF1
@group(0) @binding(8)  var<storage, read>       linkI: array<vec4<u32>>;  // a, b, c, kind packed with the material
@group(0) @binding(9)  var<storage, read_write> linkF: array<vec4<f32>>;  // rest value, section property, plastic strain, damage
@group(0) @binding(10) var<storage, read_write> dP:    array<atomic<i32>>; // position corrections, 4 slots a vertex
@group(0) @binding(11) var<storage, read_write> dQ:    array<atomic<i32>>; // heat into each vertex, 1 slot
@group(0) @binding(12) var<storage, read_write> out:   array<atomic<i32>>; // what the game reads back

const SIGMA: f32 = 5.670374419e-8;    // Stefan-Boltzmann, W m-2 K-4

// triF layout, three vec4 a triangle:
//   0: the inverse of the rest edge matrix, row major. Turns world edges into material strain.
//   1: thickness m, rest area m2, accumulated plastic strain, damage 0..1
//   2: the plastic strain tensor carried in the rest shape: pxx, pyy, pxy, spare
fn tDm(t: u32)  -> vec4<f32> { return triF[t * 3u + 0u]; }
fn tGeo(t: u32) -> vec4<f32> { return triF[t * 3u + 1u]; }
fn tPl(t: u32)  -> vec4<f32> { return triF[t * 3u + 2u]; }
// edgeF, two vec4 a hinge:
//   0: rest angle, the fold it has taken for good, damage 0..1, the length of the shared edge
//   1: the thinner of the two plates it joins, which alloy, spare, spare
fn eF0(e: u32) -> vec4<f32> { return edgeF[e * 2u + 0u]; }
fn eF1(e: u32) -> vec4<f32> { return edgeF[e * 2u + 1u]; }

fn mmul2(a: vec4<f32>, b: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(a.x * b.x + a.y * b.z, a.x * b.y + a.y * b.w, a.z * b.x + a.w * b.z, a.z * b.y + a.w * b.w);
}

// ---- the alloy at a temperature ----------------------------------------------------------------------------
// Johnson-Cook thermal softening: what is left of the strength at T, between room temperature and melting.
// Both the yield and the modulus fall, which is why a plate heated in the middle gives way there first.
fn softening(m: Mat, T: f32) -> f32 {
  let Tm = m.c.y;
  let th = clamp((T - 293.0) / max(1.0, Tm - 293.0), 0.0, 1.0);
  return max(0.02, 1.0 - pow(th, max(0.2, m.c.w)));
}
// the yield stress now: room-temperature yield, raised by how much it has already been worked, cut by heat
fn yieldNow(m: Mat, epsP: f32, T: f32) -> f32 {
  return (m.a.w + m.b.x * epsP) * softening(m, T);
}

// ---- fixed point scatter ---------------------------------------------------------------------------------
// WGSL has no float atomic, so corrections are accumulated as integers. The scale is set on the host from the
// size of the structure, so the smallest correction that matters still survives the rounding.
fn addP(v: u32, d: vec3<f32>, w: f32) {
  let s = U.ctl.x;
  atomicAdd(&dP[v * 4u + 0u], i32(clamp(round(d.x * s), -2.0e9, 2.0e9)));
  atomicAdd(&dP[v * 4u + 1u], i32(clamp(round(d.y * s), -2.0e9, 2.0e9)));
  atomicAdd(&dP[v * 4u + 2u], i32(clamp(round(d.z * s), -2.0e9, 2.0e9)));
  atomicAdd(&dP[v * 4u + 3u], i32(clamp(round(w * 1024.0), -2.0e9, 2.0e9)));
}
fn addQ(v: u32, q: f32) {
  atomicAdd(&dQ[v], i32(clamp(round(q * U.ctl.y), -2.0e9, 2.0e9)));
}

// ---- predict ---------------------------------------------------------------------------------------------
@compute @workgroup_size(256)
fn predict(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= U.n.x) { return; }
  var P = pos[i];
  var V = vel[i];
  if (P.w > 0.0) {
    V = vec4<f32>(V.xyz + U.env.xyz * U.step.x, V.w);
    P = vec4<f32>(P.xyz + V.xyz * U.step.x, P.w);
  }
  // prev keeps where the vertex started this substep, which is what the velocity is rebuilt from. Its w is the
  // temperature and must survive untouched.
  prev[i] = vec4<f32>(pos[i].xyz, prev[i].w);
  pos[i] = P;
  vel[i] = V;
}

@compute @workgroup_size(256)
fn clearDelta(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= U.n.x) { return; }
  atomicStore(&dP[i * 4u + 0u], 0);
  atomicStore(&dP[i * 4u + 1u], 0);
  atomicStore(&dP[i * 4u + 2u], 0);
  atomicStore(&dP[i * 4u + 3u], 0);
}

@compute @workgroup_size(256)
fn applyDelta(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= U.n.x) { return; }
  let w = f32(atomicLoad(&dP[i * 4u + 3u])) / 1024.0;
  if (w <= 0.0) { return; }
  let s = 1.0 / (U.ctl.x * w);
  let d = vec3<f32>(f32(atomicLoad(&dP[i * 4u + 0u])), f32(atomicLoad(&dP[i * 4u + 1u])), f32(atomicLoad(&dP[i * 4u + 2u]))) * s;
  pos[i] = vec4<f32>(pos[i].xyz + d, pos[i].w);
}

// ---- the plate: in-plane stiffness, plastic flow, ductile damage -------------------------------------------
// The triangle's deformation gradient is built in its own rest frame, so the whole thing is frame indifferent:
// turning or moving a triangle produces no strain at all, which is what corotational means and what keeps a
// spinning piece of debris from exploding.
//
// The Green strain is split into the part that changes area and the part that changes shape. Metal yields on
// the second one only, which is von Mises, so the split is not a convenience: it is the physics.
@compute @workgroup_size(256)
fn solveTri(@builtin(global_invocation_id) gid: vec3<u32>) {
  let t = gid.x;
  if (t >= U.n.y) { return; }
  let geo = tGeo(t);
  if (geo.w >= 1.0) { return; }                 // fully torn: it carries nothing
  let I = triI[t];
  let m = U.mat[I.w];
  let p0 = pos[I.x]; let p1 = pos[I.y]; let p2 = pos[I.z];
  let e1 = p1.xyz - p0.xyz;
  let e2 = p2.xyz - p0.xyz;
  let Dm = tDm(t);
  // F maps material coordinates to world: the two columns are the deformed edges in the rest basis
  let f0 = e1 * Dm.x + e2 * Dm.z;
  let f1 = e1 * Dm.y + e2 * Dm.w;
  // Green strain, 2x2 symmetric
  let pl = tPl(t);
  var exx = 0.5 * (dot(f0, f0) - 1.0) - pl.x;
  var eyy = 0.5 * (dot(f1, f1) - 1.0) - pl.y;
  var exy = 0.5 * dot(f0, f1) - pl.z;

  let T = 0.5 * (prev[I.x].w + prev[I.y].w);
  let soft = softening(m, T);
  let E = m.a.x * soft; let nu = m.a.y;
  let h = geo.x; let A = geo.y;
  let dmg = geo.w;
  // what is left of the section after damage. A torn triangle keeps a sliver so the mesh stays conditioned.
  let keep = max(0.02, 1.0 - dmg);
  // Plane stress: the area modulus and the shear modulus, both straight out of E and nu
  let K2 = E / (2.0 * (1.0 - nu)) * keep;
  let G  = E / (2.0 * (1.0 + nu)) * keep;
  // compliance = 1 / (stiffness). Stiffness of a mode is modulus * thickness * area, in joules per unit strain
  // squared, so these are real compliances in metres per newton and do not depend on the step.
  let dt2 = U.step.x * U.step.x;
  let aV = 1.0 / max(1.0e-12, K2 * h * A) / dt2;
  let aD = 1.0 / max(1.0e-12, G * h * A) / dt2;

  let w0 = p0.w; let w1 = p1.w; let w2 = p2.w;
  if (w0 + w1 + w2 <= 0.0) { return; }

  // --- the three strain modes, each solved as its own XPBD constraint
  // gradients of exx, eyy, exy with respect to the three vertices
  let g1xx = f0 * Dm.x; let g2xx = f0 * Dm.z;
  let g1yy = f1 * Dm.y; let g2yy = f1 * Dm.w;
  let g1xy = (f1 * Dm.x + f0 * Dm.y) * 0.5;
  let g2xy = (f1 * Dm.z + f0 * Dm.w) * 0.5;

  // volumetric (area) mode: C = exx + eyy
  {
    let C = exx + eyy;
    let d1 = g1xx + g1yy; let d2 = g2xx + g2yy; let d0 = -(d1 + d2);
    let den = w0 * dot(d0, d0) + w1 * dot(d1, d1) + w2 * dot(d2, d2) + aV;
    if (den > 1.0e-20) {
      let l = -C / den;
      addP(I.x, d0 * (l * w0), 1.0); addP(I.y, d1 * (l * w1), 1.0); addP(I.z, d2 * (l * w2), 1.0);
    }
  }
  // shape modes: the difference of the two normal strains, and the shear
  {
    let C = exx - eyy;
    let d1 = g1xx - g1yy; let d2 = g2xx - g2yy; let d0 = -(d1 + d2);
    let den = w0 * dot(d0, d0) + w1 * dot(d1, d1) + w2 * dot(d2, d2) + aD;
    if (den > 1.0e-20) {
      let l = -C / den;
      addP(I.x, d0 * (l * w0), 1.0); addP(I.y, d1 * (l * w1), 1.0); addP(I.z, d2 * (l * w2), 1.0);
    }
  }
  {
    let C = 2.0 * exy;
    let d1 = g1xy * 2.0; let d2 = g2xy * 2.0; let d0 = -(d1 + d2);
    let den = w0 * dot(d0, d0) + w1 * dot(d1, d1) + w2 * dot(d2, d2) + aD;
    if (den > 1.0e-20) {
      let l = -C / den;
      addP(I.x, d0 * (l * w0), 1.0); addP(I.y, d1 * (l * w1), 1.0); addP(I.z, d2 * (l * w2), 1.0);
    }
  }
}

// ---- plastic flow and tearing ------------------------------------------------------------------------------
// Run once a substep, after the constraints have settled. The deviatoric stress is read from the elastic strain
// that is left; what is past yield is moved into the rest shape for good, so the metal stays bent when the load
// comes off. The work that does is heat.
@compute @workgroup_size(256)
fn plasticTri(@builtin(global_invocation_id) gid: vec3<u32>) {
  let t = gid.x;
  if (t >= U.n.y || U.flag.x < 0.5) { return; }
  var geo = tGeo(t);
  if (geo.w >= 1.0) { return; }
  let I = triI[t];
  let m = U.mat[I.w];
  let p0 = pos[I.x].xyz; let p1 = pos[I.y].xyz; let p2 = pos[I.z].xyz;
  let Dm = tDm(t);
  let e1 = p1 - p0; let e2 = p2 - p0;
  let f0 = e1 * Dm.x + e2 * Dm.z;
  let f1 = e1 * Dm.y + e2 * Dm.w;
  var pl = tPl(t);
  let exx = 0.5 * (dot(f0, f0) - 1.0) - pl.x;
  let eyy = 0.5 * (dot(f1, f1) - 1.0) - pl.y;
  let exy = 0.5 * dot(f0, f1) - pl.z;

  let T = (prev[I.x].w + prev[I.y].w + prev[I.z].w) / 3.0;
  let soft = softening(m, T);
  let E = m.a.x * soft; let nu = m.a.y;
  let G = E / (2.0 * (1.0 + nu));
  // deviatoric elastic strain and the von Mises equivalent stress it carries, plane stress
  let tr = (exx + eyy) * 0.5;
  let dxx = exx - tr; let dyy = eyy - tr;
  let eq = sqrt(max(0.0, 2.0 * (dxx * dxx + dyy * dyy + 2.0 * exy * exy)));
  let sEq = 2.0 * G * eq * 0.8660254;                 // sqrt(3)/2, the von Mises factor in 2D deviatoric form
  let sY = yieldNow(m, geo.z, T);
  if (sEq <= sY || eq <= 1.0e-12) { return; }

  // radial return: the part of the deviatoric strain past yield becomes permanent
  let over = (sEq - sY) / max(1.0e-9, sEq);
  let dEpsP = eq * over;
  pl = vec4<f32>(pl.x + dxx * over, pl.y + dyy * over, pl.z + exy * over, pl.w);
  geo.z = geo.z + dEpsP;

  // ductile damage: how far through its ability to stretch this piece of metal has gone
  let epsF = max(1.0e-4, m.b.y);
  geo.w = clamp(geo.z / epsF, 0.0, 1.0);

  triF[t * 3u + 1u] = geo;
  triF[t * 3u + 2u] = pl;

  // Taylor-Quinney: nine tenths of the plastic work becomes heat, shared over the three corners
  if (U.flag.y > 0.5) {
    let vol = geo.x * geo.y;
    let q = 0.9 * sY * dEpsP * vol / 3.0;
    addQ(I.x, q); addQ(I.y, q); addQ(I.z, q);
  }
  // the largest strain seen anywhere at the moment of tearing, for the report
  if (geo.w >= 1.0) {
    atomicMax(&out[4], i32(geo.z * 10000.0));
    atomicAdd(&out[5], 1);
  }
}

// ---- the hinge: bending stiffness and the plastic fold -----------------------------------------------------
// Two triangles sharing an edge. The constraint is on the angle between them, and the stiffness is the plate's
// own flexural rigidity D = E h^3 / (12 (1 - nu^2)), which is why a thick plate folds in broad curves and a thin
// one creases sharply. Once the fold is past yield the rest angle itself moves: that is a dent that stays.
@compute @workgroup_size(256)
fn solveBend(@builtin(global_invocation_id) gid: vec3<u32>) {
  let e = gid.x;
  if (e >= U.n.z) { return; }
  let I = edgeI[e];
  if (I.z == 0xffffffffu || I.w == 0xffffffffu) { return; }   // a free edge has nothing to hinge against
  var F = eF0(e);
  if (F.z >= 1.0) { return; }                                  // this seam has parted
  let E1 = eF1(e);
  let m = U.mat[u32(E1.y)];

  let p0 = pos[I.x]; let p1 = pos[I.y]; let p2 = pos[I.z]; let p3 = pos[I.w];
  let q1 = p1.xyz - p0.xyz;
  let q2 = p2.xyz - p0.xyz;
  let q3 = p3.xyz - p0.xyz;
  var n1 = cross(q1, q2);
  var n2 = cross(q1, q3);
  let l1 = length(n1); let l2 = length(n2);
  if (l1 < 1.0e-12 || l2 < 1.0e-12) { return; }
  n1 = n1 / l1; n2 = n2 / l2;
  let d = clamp(dot(n1, n2), -1.0, 1.0);
  let ang = acos(d);
  // which way the fold goes, so a hinge can open and close rather than only ever opening
  let sgn = select(1.0, -1.0, dot(cross(n1, n2), normalize(q1)) < 0.0);
  let theta = ang * sgn;
  let C = theta - (F.x + F.y);
  if (abs(C) < 1.0e-7) { return; }

  let len = max(1.0e-6, F.w);
  let hh = E1.x;
  let T = 0.5 * (prev[I.x].w + prev[I.y].w);
  let E = m.a.x * softening(m, T); let nu = m.a.y;
  let D = E * hh * hh * hh / (12.0 * (1.0 - nu * nu));
  // the discrete shell hinge: energy = D * |e|^2 / (A1 + A2) * (theta - theta0)^2, Grinspun's form
  let area = max(1.0e-9, 0.5 * (l1 + l2));
  let k = D * len * len / area;
  let dt2 = U.step.x * U.step.x;
  let alpha = 1.0 / max(1.0e-14, k) / dt2;

  // gradients of the dihedral angle, the standard discrete shell derivatives
  let e1 = q1;
  let el = length(e1);
  if (el < 1.0e-12) { return; }
  let g2 = n1 * (el / max(1.0e-12, l1));
  let g3 = n2 * (el / max(1.0e-12, l2));
  let d02 = dot(p2.xyz - p0.xyz, e1) / (el * el);
  let d03 = dot(p3.xyz - p0.xyz, e1) / (el * el);
  let g0 = g2 * (d02 - 1.0) + g3 * (d03 - 1.0);
  let g1 = g2 * (-d02) + g3 * (-d03);

  let w0 = p0.w; let w1 = p1.w; let w2 = p2.w; let w3 = p3.w;
  let den = w0 * dot(g0, g0) + w1 * dot(g1, g1) + w2 * dot(g2, g2) + w3 * dot(g3, g3) + alpha;
  if (den < 1.0e-20) { return; }
  let l = -C / den;
  addP(I.x, g0 * (l * w0), 1.0); addP(I.y, g1 * (l * w1), 1.0);
  addP(I.z, g2 * (l * w2), 1.0); addP(I.w, g3 * (l * w3), 1.0);
}

// ---- the plastic fold --------------------------------------------------------------------------------------
@compute @workgroup_size(256)
fn plasticBend(@builtin(global_invocation_id) gid: vec3<u32>) {
  let e = gid.x;
  if (e >= U.n.z || U.flag.x < 0.5) { return; }
  let I = edgeI[e];
  if (I.z == 0xffffffffu || I.w == 0xffffffffu) { return; }
  var F = eF0(e);
  if (F.z >= 1.0) { return; }
  let E1 = eF1(e);
  let m = U.mat[u32(E1.y)];
  let p0 = pos[I.x].xyz; let p1 = pos[I.y].xyz; let p2 = pos[I.z].xyz; let p3 = pos[I.w].xyz;
  let q1 = p1 - p0;
  var n1 = cross(q1, p2 - p0);
  var n2 = cross(q1, p3 - p0);
  let l1 = length(n1); let l2 = length(n2);
  if (l1 < 1.0e-12 || l2 < 1.0e-12) { return; }
  n1 = n1 / l1; n2 = n2 / l2;
  let ang = acos(clamp(dot(n1, n2), -1.0, 1.0));
  let sgn = select(1.0, -1.0, dot(cross(n1, n2), normalize(q1)) < 0.0);
  let theta = ang * sgn;
  let el = theta - (F.x + F.y);
  let hh = E1.x;
  let T = 0.5 * (prev[I.x].w + prev[I.y].w);
  let sY = yieldNow(m, abs(F.y) * 2.0, T);
  let E = m.a.x * softening(m, T);
  // the curvature at which the outer fibre of the plate first yields, in this hinge's own angle units
  let yieldAngle = 2.0 * sY / max(1.0, E) * max(1.0e-6, F.w) / max(1.0e-6, hh);
  if (abs(el) <= yieldAngle) { return; }
  let over = sign(el) * (abs(el) - yieldAngle);
  F.y = F.y + over;
  // a fold that has been worked past the alloy's ductile limit is a crack, and the seam lets go
  let strain = abs(F.y) * hh / max(1.0e-6, F.w) * 0.5;
  if (U.flag.z > 0.5 && strain > m.b.y) {
    F.z = 1.0;
    atomicAdd(&out[6], 1);
  }
  edgeF[e * 2u + 0u] = F;
  if (U.flag.y > 0.5) {
    let q = 0.9 * sY * abs(over) * hh * hh * max(1.0e-6, F.w) / 4.0;
    addQ(I.x, q); addQ(I.y, q);
  }
}

// ---- beams, stringers, pipes and the welds that hold them ---------------------------------------------------
// kind 0: a beam segment, which resists being stretched. kind 1: a weld between a beam vertex and a plate
// vertex, with its own strength, so the weld lets go before the parent metal does and plates peel off the frame
// in layers. kind 2: a beam's bending, as the angle at a middle vertex of three.
@compute @workgroup_size(256)
fn solveLink(@builtin(global_invocation_id) gid: vec3<u32>) {
  let k = gid.x;
  if (k >= U.n.w) { return; }
  let I = linkI[k];
  var F = linkF[k];
  if (F.w >= 1.0) { return; }
  let kind = I.w >> 16u;
  let m = U.mat[I.w & 0xffffu];
  let dt2 = U.step.x * U.step.x;

  if (kind == 2u) {
    // a beam bending: the angle at b between a and c, against the rest angle
    let a = pos[I.x]; let b = pos[I.y]; let c = pos[I.z];
    let u = a.xyz - b.xyz; let v = c.xyz - b.xyz;
    let lu = length(u); let lv = length(v);
    if (lu < 1.0e-9 || lv < 1.0e-9) { return; }
    let cosang = clamp(dot(u, v) / (lu * lv), -1.0, 1.0);
    let ang = acos(cosang);
    let C = ang - F.x;
    if (abs(C) < 1.0e-7) { return; }
    // F.y carries E*I for the section; the hinge stiffness of a beam of length L is 2EI/L
    let L = 0.5 * (lu + lv);
    let kk = 2.0 * F.y * softening(m, prev[I.y].w) / max(1.0e-6, L);
    let alpha = 1.0 / max(1.0e-14, kk) / dt2;
    let s = sqrt(max(1.0e-12, 1.0 - cosang * cosang));
    let gu = (v / (lu * lv) - u * (cosang / (lu * lu))) / s;
    let gv = (u / (lu * lv) - v * (cosang / (lv * lv))) / s;
    let gb = -(gu + gv);
    let den = a.w * dot(gu, gu) + c.w * dot(gv, gv) + b.w * dot(gb, gb) + alpha;
    if (den < 1.0e-20) { return; }
    let l = -C / den;
    addP(I.x, gu * (l * a.w), 1.0); addP(I.z, gv * (l * c.w), 1.0); addP(I.y, gb * (l * b.w), 1.0);
    return;
  }

  // kinds 0 and 1 are both a distance constraint; they differ in stiffness and in what breaks them
  let a = pos[I.x]; let b = pos[I.y];
  let d = b.xyz - a.xyz;
  let L = length(d);
  if (L < 1.0e-9) { return; }
  let n = d / L;
  let C = L - F.x;
  let T = 0.5 * (prev[I.x].w + prev[I.y].w);
  let E = m.a.x * softening(m, T);
  // F.y is the section area for a beam, or the weld's throat area. Axial stiffness is E*A/L either way.
  let area = F.y;
  let kk = E * area / max(1.0e-6, F.x) * max(0.02, 1.0 - F.w);
  let alpha = 1.0 / max(1.0e-14, kk) / dt2;
  let den = a.w + b.w + alpha;
  if (den < 1.0e-20) { return; }
  let l = -C / den;
  addP(I.x, n * (-l * a.w), 1.0);
  addP(I.y, n * (l * b.w), 1.0);
}

@compute @workgroup_size(256)
fn plasticLink(@builtin(global_invocation_id) gid: vec3<u32>) {
  let k = gid.x;
  if (k >= U.n.w || U.flag.x < 0.5) { return; }
  let I = linkI[k];
  var F = linkF[k];
  if (F.w >= 1.0) { return; }
  let kind = I.w >> 16u;
  if (kind == 2u) { return; }
  let m = U.mat[I.w & 0xffffu];
  let a = pos[I.x].xyz; let b = pos[I.y].xyz;
  let L = length(b - a);
  if (L < 1.0e-9) { return; }
  let strain = (L - F.x) / max(1.0e-6, F.x);
  let T = 0.5 * (prev[I.x].w + prev[I.y].w);
  // A weld is deliberately weaker than its parent: m.d.x is what fraction of the alloy's yield it holds.
  let frac = select(1.0, m.d.x, kind == 1u);
  let sY = yieldNow(m, F.z, T) * frac;
  let E = m.a.x * softening(m, T);
  let yStrain = sY / max(1.0, E);
  if (abs(strain) <= yStrain) { return; }
  let over = sign(strain) * (abs(strain) - yStrain);
  F.x = F.x * (1.0 + over);              // the rest length moves: the member has stretched for good
  F.z = F.z + abs(over);
  let limit = m.b.y * select(1.0, 0.45, kind == 1u);   // a weld tears at well under the parent's ductile limit
  if (U.flag.z > 0.5 && F.z > limit) {
    F.w = 1.0;
    atomicAdd(&out[select(7, 8, kind == 1u)], 1);
  }
  linkF[k] = F;
  if (U.flag.y > 0.5) {
    let q = 0.9 * sY * abs(over) * F.y * F.x / 2.0;
    addQ(I.x, q); addQ(I.y, q);
  }
}

// ---- contact with a hard projectile, swept so nothing is missed ---------------------------------------------
// The projectile is a sphere with its own mass and velocity. It is tested against the segment each vertex has
// travelled this substep, not against where the vertex ended up, so a slug at 2.7 km/s cannot step over a plate
// between one frame and the next. What the plate takes, the projectile gives up, so momentum is exchanged.
@compute @workgroup_size(256)
fn contact(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= U.n.x) { return; }
  var P = pos[i];
  if (P.w <= 0.0) { return; }
  let A = prev[i].xyz;
  let B = P.xyz;
  let C0 = U.proj.xyz;
  let C1 = C0 + U.pvel.xyz * U.step.x;
  let R = U.proj.w;
  if (R <= 0.0) { return; }
  // closest approach between the vertex's path and the projectile's, both straight over this substep
  let d0 = A - C0;
  let dv = (B - A) - (C1 - C0);
  let aa = dot(dv, dv);
  var s = 0.0;
  if (aa > 1.0e-16) { s = clamp(-dot(d0, dv) / aa, 0.0, 1.0); }
  let rel = d0 + dv * s;
  let dist = length(rel);
  if (dist >= R) { return; }
  let n = select(vec3<f32>(0.0, 0.0, 1.0), rel / dist, dist > 1.0e-9);
  // push the vertex out to the surface at the moment of closest approach, then forward again
  let push = (R - dist);
  addP(i, n * push, 1.0);
  // the momentum that took, booked so the host can slow the projectile by the same amount
  let mv = push / max(1.0e-9, U.step.x) / max(1.0e-9, P.w);
  atomicAdd(&out[9],  i32(clamp(round(-n.x * mv * 100.0), -2.0e9, 2.0e9)));
  atomicAdd(&out[10], i32(clamp(round(-n.y * mv * 100.0), -2.0e9, 2.0e9)));
  atomicAdd(&out[11], i32(clamp(round(-n.z * mv * 100.0), -2.0e9, 2.0e9)));
}

// ---- pressure on a closed skin ------------------------------------------------------------------------------
// While the hull is whole, the air inside pushes outwards on every triangle. A triangle that has torn stops
// pushing, and the host drops the pressure as the hole vents, so the push dies away as the air leaves.
@compute @workgroup_size(256)
fn pressure(@builtin(global_invocation_id) gid: vec3<u32>) {
  let t = gid.x;
  if (t >= U.n.y || U.ctl.w <= 0.0) { return; }
  let geo = tGeo(t);
  if (geo.w >= 1.0) { return; }
  let I = triI[t];
  let p0 = pos[I.x]; let p1 = pos[I.y]; let p2 = pos[I.z];
  let nrm = cross(p1.xyz - p0.xyz, p2.xyz - p0.xyz);
  let a2 = length(nrm);
  if (a2 < 1.0e-12) { return; }
  // force = pressure times area, shared over the corners, turned into a position move over this substep
  let f = nrm / a2 * (U.ctl.w * a2 * 0.5 / 3.0);
  let dt2 = U.step.x * U.step.x;
  addP(I.x, f * (p0.w * dt2), 1.0);
  addP(I.y, f * (p1.w * dt2), 1.0);
  addP(I.z, f * (p2.w * dt2), 1.0);
}

// ---- finish the substep -------------------------------------------------------------------------------------
@compute @workgroup_size(256)
fn finish(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= U.n.x) { return; }
  let P = pos[i];
  if (P.w <= 0.0) { vel[i] = vec4<f32>(0.0, 0.0, 0.0, vel[i].w); return; }
  var v = (P.xyz - prev[i].xyz) * U.step.y;
  // material damping, as a rate per second so it does not change with the step count
  v = v * max(0.0, 1.0 - U.ctl.z * U.step.x);
  vel[i] = vec4<f32>(v, vel[i].w);
}

// ---- heat: plastic work in, conduction through the metal, radiation out to space -----------------------------
// The shell heat equation, rho c h dT/dt = k h laplacian(T) - 2 eps sigma (T^4 - Tspace^4) + q.
// Conduction is scattered edge by edge with the cotangent weights the triangles give, which is the standard
// discrete Laplace-Beltrami operator and is what makes the analytic bar come out right.
@compute @workgroup_size(256)
fn conduct(@builtin(global_invocation_id) gid: vec3<u32>) {
  let t = gid.x;
  if (t >= U.n.y || U.flag.y < 0.5) { return; }
  let geo = tGeo(t);
  if (geo.w >= 1.0) { return; }
  let I = triI[t];
  let m = U.mat[I.w];
  let p0 = pos[I.x].xyz; let p1 = pos[I.y].xyz; let p2 = pos[I.z].xyz;
  let T0 = prev[I.x].w; let T1 = prev[I.y].w; let T2 = prev[I.z].w;
  let e0 = p1 - p2; let e1 = p2 - p0; let e2 = p0 - p1;
  let ar2 = length(cross(e1, -e2));
  if (ar2 < 1.0e-12) { return; }
  // cot of the angle opposite each edge, written without a trig call
  let c0 = dot(-e1, e2) / ar2;
  let c1 = dot(-e2, e0) / ar2;
  let c2 = dot(-e0, e1) / ar2;
  let kh = m.b.z * geo.x * 0.5 * U.step.x;
  // edge (1,2) is opposite vertex 0, and so on
  let q0 = kh * c0 * (T2 - T1);
  let q1 = kh * c1 * (T0 - T2);
  let q2 = kh * c2 * (T1 - T0);
  addQ(I.y, q0); addQ(I.z, -q0);
  addQ(I.z, q1); addQ(I.x, -q1);
  addQ(I.x, q2); addQ(I.y, -q2);
}

@compute @workgroup_size(256)
fn clearHeat(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= U.n.x) { return; }
  atomicStore(&dQ[i], 0);
}

@compute @workgroup_size(256)
fn applyHeat(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= U.n.x || U.flag.y < 0.5) { return; }
  let m = U.mat[0];
  var T = prev[i].w;
  let area = max(1.0e-9, vel[i].w);            // the vertex's share of the plate, a third from each triangle
  let h = U.flag.w;                            // the nominal thickness used for the vertex's heat capacity
  let mass = m.a.z * area * h;
  let cap = max(1.0, mass * m.b.w);
  let q = f32(atomicLoad(&dQ[i])) / U.ctl.y;
  T = T + q / cap;
  // radiation from both faces of the plate, to the temperature of space
  let Ts = U.env.w;
  let rad = 2.0 * m.c.z * SIGMA * area * (T * T * T * T - Ts * Ts * Ts * Ts) * U.step.x;
  T = T - rad / cap;
  prev[i] = vec4<f32>(prev[i].xyz, clamp(T, 2.7, 6000.0));
  atomicMax(&out[12], i32(T));
}

// ---- thermal expansion ---------------------------------------------------------------------------------------
// A plate hot on one side is longer on that side, so it bows. That is done here by moving the rest strain of
// each triangle, which is the same place plasticity writes, so the two add up as they do in life.
@compute @workgroup_size(256)
fn expand(@builtin(global_invocation_id) gid: vec3<u32>) {
  let t = gid.x;
  if (t >= U.n.y || U.flag.y < 0.5) { return; }
  let I = triI[t];
  let m = U.mat[I.w];
  let T = (prev[I.x].w + prev[I.y].w + prev[I.z].w) / 3.0;
  // the rest shape this triangle would have at this temperature, as a strain offset from the room-temperature one
  let eT = m.c.x * (T - 293.0);
  var pl = tPl(t);
  pl.w = eT;
  triF[t * 3u + 2u] = pl;
}

// ---- what the game reads back ---------------------------------------------------------------------------------
@compute @workgroup_size(256)
fn totals(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= U.n.x) { return; }
  let P = pos[i];
  if (P.w <= 0.0) { return; }
  let v = vel[i].xyz;
  let m = 1.0 / P.w;
  atomicAdd(&out[0], i32(clamp(round(0.5 * m * dot(v, v) * 100.0), -2.0e9, 2.0e9)));
  atomicAdd(&out[1], i32(clamp(round(m * v.x * 100.0), -2.0e9, 2.0e9)));
  atomicAdd(&out[2], i32(clamp(round(m * v.y * 100.0), -2.0e9, 2.0e9)));
  atomicAdd(&out[3], i32(clamp(round(m * v.z * 100.0), -2.0e9, 2.0e9)));
}
`;
