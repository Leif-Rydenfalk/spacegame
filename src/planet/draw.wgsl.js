// planet/draw.wgsl: drawing matter in the plane as a solid world seen from straight above.
//
// THE PROBLEM. The solver holds a few hundred thousand particles. Drawn as points, or as little round blobs,
// a planet looks like sand. What has to come out instead is a surface: one continuous skin with a rim that
// curves away, a sun terminator across it, cast shadows, oceans of glowing rock where it is hot and dark broken
// basalt where it is cold.
//
// HOW. Six passes.
//   1 SPLAT     every particle is thrown down as a soft round blob into two accumulation targets. One carries
//               coverage and coverage-weighted temperature, damage and melt; the other coverage-weighted colour.
//               The blob is never smaller than about two pixels, so the field is smooth even when a particle is
//               worth less than one pixel. Nothing after this point knows that particles existed.
//   2 PYRAMID   coverage is halved down a chain of mip levels.
//   3 HEIGHT    the mips are summed with weights that rise with the scale. A big round body gets a big dome, a
//               stone gets a small one, a sheet of ejecta gets a thin ridge. This is the third dimension: the
//               plane is a slice through a real body, so the body is given back the bulge it would have.
//   4 SHADE     normals from the slope of that height, one sun, a real cast shadow marched through the same
//               height field, blackbody light from the temperature, dark basalt where it has frozen, water where
//               there is water, and thin glowing vapour where the matter is too thin to be a surface.
//   5 BLOOM     the hot parts bleed, which is what makes molten rock read as molten.
//   6 TONE      filmic, onto the canvas, over stars.
//
// COLOUR OF HOT MATTER is not invented: it is the Planck curve at that temperature integrated against the CIE
// colour matching functions (the single-lobe Gaussian fits of Wyman, Sloan and Shirley, JCGT 2013) and converted
// to linear sRGB. 1200 K comes out dull red, 2000 K orange, 3000 K straw, 6000 K white, 12000 K blue-white.

const UNI = /* wgsl */`
struct Ru {
  cam:  vec4<f32>,                 // centre x, centre y, pixels per metre, blob radius in pixels
  res:  vec4<f32>,                 // width, height, 1/width, 1/height
  sun:  vec4<f32>,                 // sun direction xyz (unit), brightness
  tune: vec4<f32>,                 // exposure, bloom, the body's apparent radius in pixels, mode (0 face, 1 heat, 2 damage)
  cut:  vec4<f32>,                 // cut on, cut line y in metres, time, particle count
  mip:  vec4<f32>,                 // mip levels, scale of the distance field, rim step 0..1, the temperature exposure is set for
  mat:  array<vec4<f32>, 32>,      // albedo rgb, melting point            -- 32, the same as MAT_SLOTS in gpu/mpm.js
  mat2: array<vec4<f32>, 32>,      // kind, roughness, how solid it draws, boiling point
};
@group(0) @binding(0) var<uniform> R: Ru;
`;

// ---- 1 splat --------------------------------------------------------------------------------------------------
export const splatWGSL = () => /* wgsl */`
${UNI}
@group(0) @binding(1) var<storage, read> pv: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> aux: array<vec4<f32>>;

struct VO {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) col: vec4<f32>,          // albedo rgb, how solid it draws
  @location(2) dat: vec4<f32>,          // temperature, damage, melt share, speed
};

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  let P = pv[ii];
  let A = aux[ii];
  let k = min(u32(A.w) >> 16u, 31u);          // the table is 32 long; never index past it
  var o: VO;
  var c = array<vec2<f32>, 6>(vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),
                              vec2<f32>(-1.0, 1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0));
  let q = c[vi];
  // the cut-open view throws away everything on one side of a line so the inside can be seen
  var rPx = R.cam.w;
  if (R.cut.x > 0.5 && P.y > R.cut.y) { rPx = 0.0; }
  let px = (P.xy - R.cam.xy) * R.cam.z + q * rPx;
  o.pos = vec4<f32>(px.x * 2.0 * R.res.z, px.y * 2.0 * R.res.w, 0.0, 1.0);
  o.uv = q;
  o.col = vec4<f32>(R.mat[k].rgb, R.mat2[k].z);
  let Tm = R.mat[k].w; let Tb = R.mat2[k].w;
  let melt = clamp((A.z - Tm) / max(1.0, Tb - Tm), 0.0, 1.0);
  o.dat = vec4<f32>(A.z, A.y, melt, length(P.zw));
  return o;
}

struct FO { @location(0) a: vec4<f32>, @location(1) b: vec4<f32> };

@fragment
fn fs(i: VO) -> FO {
  let r2 = dot(i.uv, i.uv);
  if (r2 > 1.0) { discard; }
  let t = 1.0 - r2;
  let w = t * t * i.col.w;                       // a smooth blob, zero at the rim, thinner for a gas
  var o: FO;
  o.a = vec4<f32>(w, w * i.dat.x, w * i.dat.y, w * i.dat.z);
  o.b = vec4<f32>(i.col.rgb * w, w * i.dat.w);
  return o;
}
`;

// ---- a full screen triangle, shared ----------------------------------------------------------------------------
const FULL = /* wgsl */`
@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -3.0), vec2<f32>(-1.0, 1.0), vec2<f32>(3.0, 1.0));
  return vec4<f32>(p[i], 0.0, 1.0);
}
`;

// ---- 2 pyramid: halve the coverage, one level a pass -----------------------------------------------------------
export const downWGSL = () => /* wgsl */`
${FULL}
@group(0) @binding(0) var src: texture_2d<f32>;
@fragment
fn fs(@builtin(position) c: vec4<f32>) -> @location(0) vec4<f32> {
  let p = vec2<i32>(c.xy) * 2;
  let n = vec2<i32>(textureDimensions(src)) - vec2<i32>(1);
  var s = 0.0;
  for (var dy = 0; dy < 2; dy = dy + 1) {
    for (var dx = 0; dx < 2; dx = dx + 1) {
      s = s + textureLoad(src, clamp(p + vec2<i32>(dx, dy), vec2<i32>(0), n), 0).x;
    }
  }
  return vec4<f32>(s * 0.25, 0.0, 0.0, 1.0);
}
`;

// first level of the chain takes coverage out of the accumulation target
export const down0WGSL = () => /* wgsl */`
${FULL}
@group(0) @binding(0) var src: texture_2d<f32>;
@fragment
fn fs(@builtin(position) c: vec4<f32>) -> @location(0) vec4<f32> {
  let p = vec2<i32>(c.xy) * 2;
  let n = vec2<i32>(textureDimensions(src)) - vec2<i32>(1);
  var s = 0.0;
  for (var dy = 0; dy < 2; dy = dy + 1) {
    for (var dx = 0; dx < 2; dx = dx + 1) {
      s = s + clamp(textureLoad(src, clamp(p + vec2<i32>(dx, dy), vec2<i32>(0), n), 0).x, 0.0, 1.0);
    }
  }
  return vec4<f32>(s * 0.25, 0.0, 0.0, 1.0);
}
`;

// ---- 3 height -----------------------------------------------------------------------------------------------
// The dome. Coverage blurred at scale s tells how much matter lies within s of this pixel, so summing the levels
// with weights that double with the level is a cheap stand-in for "how far am I from the edge of this body",
// which for a round body is the sphere it is a slice of. Squaring the root at the end is what makes a rim fall
// away steeply instead of tapering, which is the difference between a ball and a pancake.
export const heightWGSL = (LEVELS) => /* wgsl */`
${UNI}
${FULL}
@group(0) @binding(1) var acc0: texture_2d<f32>;
${Array.from({ length: LEVELS }, (_, i) => `@group(0) @binding(${2 + i}) var m${i}: texture_2d<f32>;`).join('\n')}
// m0..m7 are the coverage pyramid. The height pass used to read them and the square steps it left behind are
// in the first pictures of this work; the ring march below replaced it. They are still bound because the bloom
// chain and the bind group layout are shared, and because a coarse read of coverage is worth having here again.
fn covAt(q: vec2<i32>) -> f32 {
  let n = vec2<i32>(textureDimensions(acc0)) - vec2<i32>(1);
  return clamp(textureLoad(acc0, clamp(q, vec2<i32>(0), n), 0).x, 0.0, 1.0);
}
// is every direction at this distance still inside the matter?
fn ringIn(c: vec2<f32>, r: f32) -> bool {
  for (var j = 0; j < 10; j = j + 1) {
    let a = 6.2831853 * f32(j) / 10.0;
    if (covAt(vec2<i32>(c + vec2<f32>(cos(a), sin(a)) * r)) < 0.35) { return false; }
  }
  return true;
}
@fragment
fn fs(@builtin(position) c: vec4<f32>) -> @location(0) vec4<f32> {
  let p = vec2<i32>(c.xy);
  let cov = covAt(p);
  if (cov < 0.35) { return vec4<f32>(0.0, 0.0, 0.0, 1.0); }

  // HOW FAR IS THIS PIXEL FROM THE EDGE OF THE MATTER IT IS IN.
  // Asked straight: grow a ring around the pixel until some direction leaves the matter. Ten directions, then
  // twelve halvings of the interval, so the answer is good to the body's radius over four thousand -- smooth,
  // with none of the square steps a mip pyramid leaves behind. It costs 130 texture reads a pixel and that is
  // the honest price of a clean limb; the pyramid was cheaper and it showed.
  let Rpx = max(4.0, R.tune.z);
  var lo = 0.0;
  var hi = Rpx;
  if (ringIn(c.xy, Rpx)) { lo = Rpx; } else {
    for (var it = 0; it < 12; it = it + 1) {
      let mid = 0.5 * (lo + hi);
      if (ringIn(c.xy, mid)) { lo = mid; } else { hi = mid; }
    }
  }
  let D = lo * R.mip.y;
  // the dome: the cap of a sphere of apparent radius Rpx, and something rounded for anything smaller
  let H = min(sqrt(max(0.0, D * (2.0 * Rpx - D))), 2.2 * D);
  return vec4<f32>(H, D, 0.0, 1.0);
}
`;

// ---- 4 shade ---------------------------------------------------------------------------------------------------
export const shadeWGSL = () => /* wgsl */`
${UNI}
${FULL}
@group(0) @binding(1) var acc0: texture_2d<f32>;
@group(0) @binding(2) var acc1: texture_2d<f32>;
@group(0) @binding(3) var hgt: texture_2d<f32>;

// Planck's law, with its constants kept so the shape is right; the brightness is put back from sigma T^4 after.
fn planck(lamNm: f32, T: f32) -> f32 {
  let l = lamNm * 1.0e-9;
  let c1 = 3.7418e-16;                 // 2 pi h c^2
  let c2 = 1.4388e-2;                  // h c / k
  let l5 = l * l * l * l * l;
  return c1 / (l5 * (exp(min(80.0, c2 / (l * max(1.0, T)))) - 1.0));
}
// CIE 1931 colour matching, the single-lobe Gaussian fits of Wyman, Sloan and Shirley (JCGT 2 (2) 2013)
fn gauss(x: f32, a: f32, m: f32, s1: f32, s2: f32) -> f32 {
  var inv = 1.0 / s1;
  if (x >= m) { inv = 1.0 / s2; }
  let t = (x - m) * inv;
  return a * exp(-0.5 * t * t);
}
fn cie(l: f32) -> vec3<f32> {
  let x = gauss(l, 1.056, 599.8, 37.9, 31.0) + gauss(l, 0.362, 442.0, 16.0, 26.7) + gauss(l, -0.065, 501.1, 20.4, 26.2);
  let y = gauss(l, 0.821, 568.8, 46.9, 40.5) + gauss(l, 0.286, 530.9, 16.3, 31.1);
  let z = gauss(l, 1.217, 437.0, 11.8, 36.0) + gauss(l, 0.681, 459.0, 26.0, 13.8);
  return vec3<f32>(x, y, z);
}
fn blackbody(T: f32) -> vec3<f32> {
  var X = vec3<f32>(0.0);
  for (var i = 0; i < 20; i = i + 1) {
    let l = 380.0 + (740.0 - 380.0) * (f32(i) + 0.5) / 20.0;
    X = X + cie(l) * planck(l, T);
  }
  let rgb = vec3<f32>( 3.2406 * X.x - 1.5372 * X.y - 0.4986 * X.z,
                      -0.9689 * X.x + 1.8758 * X.y + 0.0415 * X.z,
                       0.0557 * X.x - 0.2040 * X.y + 1.0570 * X.z);
  let m = max(rgb.x, max(rgb.y, rgb.z));
  if (!(m > 0.0)) { return vec3<f32>(0.0); }
  return max(vec3<f32>(0.0), rgb / m);           // hue only; the brightness comes from sigma T^4
}

fn hAt(p: vec2<i32>) -> f32 {
  let n = vec2<i32>(textureDimensions(hgt)) - vec2<i32>(1);
  return textureLoad(hgt, clamp(p, vec2<i32>(0), n), 0).x;
}
fn dAt(p: vec2<i32>) -> f32 {
  let n = vec2<i32>(textureDimensions(hgt)) - vec2<i32>(1);
  return textureLoad(hgt, clamp(p, vec2<i32>(0), n), 0).y;
}
fn a0(p: vec2<i32>) -> vec4<f32> {
  let n = vec2<i32>(textureDimensions(acc0)) - vec2<i32>(1);
  return textureLoad(acc0, clamp(p, vec2<i32>(0), n), 0);
}
fn a1(p: vec2<i32>) -> vec4<f32> {
  let n = vec2<i32>(textureDimensions(acc1)) - vec2<i32>(1);
  return textureLoad(acc1, clamp(p, vec2<i32>(0), n), 0);
}
fn stars(uv: vec2<f32>) -> vec3<f32> {
  let q = floor(uv * 420.0);
  let h = fract(sin(dot(q, vec2<f32>(127.1, 311.7))) * 43758.5453);
  let s = smoothstep(0.9975, 1.0, h);
  return vec3<f32>(s) * (0.5 + 0.5 * fract(h * 97.0)) * vec3<f32>(0.85, 0.9, 1.0);
}

@fragment
fn fs(@builtin(position) c: vec4<f32>) -> @location(0) vec4<f32> {
  let p = vec2<i32>(c.xy);
  let uv = c.xy * R.res.zw;
  var out = stars(uv) * 0.5;
  let A = a0(p);
  if (A.x < 1.0e-5) { return vec4<f32>(out, 1.0); }

  let H0 = hAt(p);
  let D0 = dAt(p);

  // WHICH MATTER IS ON THE FACE OF THE WORLD.
  // The simulation is a slice through the body, so the middle of the disc holds the core. Seen from above, what
  // belongs there is not the core but the skin of the sphere over it. There is no skin in the slice, so the
  // convention is this, and it is stated rather than hidden: step out from the pixel, the way the distance to the
  // edge falls, by that distance. That lands on the body's own rim, which IS its skin, and carries the crust, the
  // ocean and the surface temperature. Press x and the step is dropped and the true slice is shown, core and all.
  let gxD = dAt(p + vec2<i32>(3, 0)) - dAt(p - vec2<i32>(3, 0));
  let gyD = dAt(p + vec2<i32>(0, 3)) - dAt(p - vec2<i32>(0, 3));
  var dir = vec2<f32>(-gxD, -gyD);
  let dl = length(dir);
  if (dl > 1.0e-4) { dir = dir / dl; } else { dir = vec2<f32>(1.0, 0.0); }
  // How far out to step is a CHOICE, and it is off by default. Stepping to the rim shows the skin of a sphere,
  // which is what a world seen from above would really show -- but it also hides everything inside the disc, and
  // a trench cut across the middle of the slice is exactly such a thing. A flat world drawn to look round has
  // its matter at the place it is, so the face is read where the pixel is, and the crust below damps the glow of
  // what is under it (the leak term further down). Press v to step to the rim instead and see the sphere reading.
  var q = p;
  if (R.mip.z > 0.01 && R.tune.w < 0.5 && R.cut.x < 0.5) { q = vec2<i32>(c.xy + dir * D0 * 0.94 * R.mip.z); }
  var SA = a0(q);
  var SB = a1(q);
  if (SA.x < 1.0e-4) { SA = A; SB = a1(p); }

  let inv = 1.0 / SA.x;
  let T = SA.y * inv;
  let dmg = clamp(SA.z * inv, 0.0, 1.0);
  let melt = clamp(SA.w * inv, 0.0, 1.0);
  var alb = SB.rgb * inv;

  // --- the shape of the world -----------------------------------------------------------------------------------
  let gx = hAt(p + vec2<i32>(1, 0)) - hAt(p - vec2<i32>(1, 0));
  let gy = hAt(p + vec2<i32>(0, 1)) - hAt(p - vec2<i32>(0, 1));
  // the plane's y runs up the screen and the render target's y runs down it: one sign flip, here and nowhere else
  let N = normalize(vec3<f32>(-gx * 0.5, gy * 0.5, 1.0));
  let L = normalize(R.sun.xyz);
  let V = vec3<f32>(0.0, 0.0, 1.0);

  // --- a real cast shadow, marched through the same height field --------------------------------------------------
  var sh = 1.0;
  {
    let d = normalize(vec2<f32>(L.x, -L.y));
    let slope = L.z / max(0.08, length(L.xy));
    var step = 2.0;
    for (var i = 0; i < 48; i = i + 1) {
      let hq = hAt(vec2<i32>(c.xy + d * step));
      if (hq > H0 + step * slope + 1.0) { sh = 0.0; break; }
      step = step * 1.11 + 1.5;
      if (step > 1400.0) { break; }
    }
  }

  // --- what that matter looks like --------------------------------------------------------------------------------
  let frozen = smoothstep(0.0, 0.35, 1.0 - melt);
  alb = mix(alb, alb * 0.38, frozen * (0.5 + 0.5 * dmg));
  let rough = mix(0.10, 0.92, frozen);
  let ndl = max(0.0, dot(N, L));
  let amb = 0.030 + 0.022 * N.z;
  var lit = alb * (ndl * sh * R.sun.w + amb);
  let Hv = normalize(L + V);
  let a2 = max(1.0e-3, rough * rough);
  let nh = max(0.0, dot(N, Hv));
  let dterm = a2 / (3.14159 * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
  lit = lit + vec3<f32>(dterm * ndl * sh * R.sun.w * 0.35 * (1.0 - frozen * 0.75));

  // --- the light the matter makes itself ----------------------------------------------------------------------
  // sigma T^4, against the temperature the exposure is set for. A frozen crust hides what is under it; where the
  // temperature changes quickly across that crust it is thin, and that is where the light gets out: cracks.
  let em = pow(max(0.0, T) / max(300.0, R.mip.w), 4.0);
  let t1 = a0(q + vec2<i32>(3, 0)); let t2 = a0(q - vec2<i32>(3, 0));
  let t3 = a0(q + vec2<i32>(0, 3)); let t4 = a0(q - vec2<i32>(0, 3));
  let dTv = abs(t1.y / max(1.0e-6, t1.x) - t2.y / max(1.0e-6, t2.x))
          + abs(t3.y / max(1.0e-6, t3.x) - t4.y / max(1.0e-6, t4.x));
  let crack = clamp(dTv / 1200.0, 0.0, 1.0);
  let leak = mix(1.0, 0.05 + 0.75 * crack, frozen);
  var col = lit + blackbody(T) * em * leak;

  // --- matter too thin to be a surface is vapour, and it glows through ------------------------------------------
  let thin = 1.0 - smoothstep(0.05, 0.45, A.x);
  if (thin > 0.0) {
    let Tv = A.y / max(1.0e-6, A.x);
    let ev = pow(max(0.0, Tv) / max(300.0, R.mip.w), 4.0);
    let vap = blackbody(max(Tv, 800.0)) * ev * 0.5 + vec3<f32>(0.03, 0.035, 0.045) * A.x;
    col = mix(col, vap, thin);
  }

  // --- the inside, when it is asked for -----------------------------------------------------------------------
  if (R.tune.w > 0.5) {
    let iT = A.y / max(1.0e-6, A.x);
    let ie = pow(max(0.0, iT) / max(300.0, R.mip.w), 4.0);
    col = blackbody(max(iT, 600.0)) * (0.04 + ie) + a1(p).rgb / max(1.0e-6, A.x) * 0.10;
    if (R.tune.w > 1.5) { col = col + vec3<f32>(0.0, 0.3, 0.6) * clamp(A.z / max(1.0e-6, A.x), 0.0, 1.0); }
  }

  out = mix(out, col, clamp(A.x * 2.4, 0.0, 1.0));
  return vec4<f32>(out, 1.0);
}
`;

// ---- 5 bloom ---------------------------------------------------------------------------------------------------
export const brightWGSL = () => /* wgsl */`
${UNI}
${FULL}
@group(0) @binding(1) var src: texture_2d<f32>;
@fragment
fn fs(@builtin(position) c: vec4<f32>) -> @location(0) vec4<f32> {
  let n = vec2<i32>(textureDimensions(src)) - vec2<i32>(1);
  var s = vec3<f32>(0.0);
  let p = vec2<i32>(c.xy) * 2;
  for (var dy = 0; dy < 2; dy = dy + 1) {
    for (var dx = 0; dx < 2; dx = dx + 1) { s = s + textureLoad(src, clamp(p + vec2<i32>(dx, dy), vec2<i32>(0), n), 0).rgb; }
  }
  s = s * 0.25;
  let l = max(s.x, max(s.y, s.z));
  return vec4<f32>(s * clamp((l - 0.7) / max(0.001, l), 0.0, 1.0), 1.0);
}
`;
export const blurWGSL = () => /* wgsl */`
${UNI}
${FULL}
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var<uniform> dir: vec4<f32>;
@fragment
fn fs(@builtin(position) c: vec4<f32>) -> @location(0) vec4<f32> {
  let n = vec2<i32>(textureDimensions(src)) - vec2<i32>(1);
  let d = vec2<i32>(dir.xy);
  var s = vec3<f32>(0.0);
  let w = array<f32, 5>(0.2270, 0.1945, 0.1216, 0.0540, 0.0162);
  s = textureLoad(src, clamp(vec2<i32>(c.xy), vec2<i32>(0), n), 0).rgb * w[0];
  for (var i = 1; i < 5; i = i + 1) {
    s = s + textureLoad(src, clamp(vec2<i32>(c.xy) + d * i, vec2<i32>(0), n), 0).rgb * w[i];
    s = s + textureLoad(src, clamp(vec2<i32>(c.xy) - d * i, vec2<i32>(0), n), 0).rgb * w[i];
  }
  return vec4<f32>(s, 1.0);
}
`;

// ---- 6 tone ----------------------------------------------------------------------------------------------------
export const toneWGSL = () => /* wgsl */`
${UNI}
${FULL}
@group(0) @binding(1) var hdr: texture_2d<f32>;
@group(0) @binding(2) var bl: texture_2d<f32>;
@group(0) @binding(3) var sm: sampler;
@fragment
fn fs(@builtin(position) c: vec4<f32>) -> @location(0) vec4<f32> {
  let p = vec2<i32>(c.xy);
  var x = textureLoad(hdr, p, 0).rgb;
  x = x + textureSampleLevel(bl, sm, c.xy * R.res.zw, 0.0).rgb * R.tune.y;
  x = x * R.tune.x;
  // the ACES fit everyone uses (Narkowicz 2015)
  let a = 2.51; let b = 0.03; let cc = 2.43; let d = 0.59; let e = 0.14;
  x = clamp((x * (a * x + b)) / (x * (cc * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
  return vec4<f32>(pow(x, vec3<f32>(1.0 / 2.2)), 1.0);
}
`;
