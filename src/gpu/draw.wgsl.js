// gpu/draw.wgsl: drawing the particles as lit solid material rather than as coloured dots.
//
// Four steps. First every particle is splatted as a soft round blob into two floating point buffers that
// accumulate a density field and, weighted by the same density, the colour, temperature, damage and speed.
// Second a full screen pass turns the density field into a surface: the gradient of the coverage gives a normal,
// which is lit by a warm key light and a cool fill, with a specular highlight whose tightness comes from the
// material's roughness, a rim light and a glow that follows the temperature. Third a small bloom. Fourth a
// tone map onto the canvas. The background is dark space with stars that move with the camera.

export const splatWGSL = () => /* wgsl */`
struct Ru {
  cam:  vec4<f32>,          // centre x, centre y, pixels per metre, particle radius in metres
  res:  vec4<f32>,          // width, height, 1/width, 1/height
  misc: vec4<f32>,          // reference density, time, exposure, bloom strength
  mis2: vec4<f32>,          // mode, heat floor, heat ceiling, particle spacing in metres
  mat:  array<vec4<f32>, 16>,   // material colour rgb and roughness
  matB: array<vec4<f32>, 16>,   // x: how solid it draws, 1 for metal and about a tenth for gas
};
@group(0) @binding(0) var<uniform> R: Ru;
@group(0) @binding(1) var<storage, read> pv: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> aux: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> idx: array<u32>;

struct VO {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) col: vec4<f32>,      // rgb albedo, roughness
  @location(2) dat: vec3<f32>,      // temperature, damage, how solid it draws
};

@vertex
fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  let p = idx[ii];
  let P = pv[p];
  let A = aux[p];
  let m = u32(A.w) >> 16u;
  var o: VO;
  // two triangles making a square around the particle
  var c = array<vec2<f32>, 6>(vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),
                              vec2<f32>(-1.0, 1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0));
  let q = c[vi];
  let w = P.xy + q * R.cam.w;
  let px = (w - R.cam.xy) * R.cam.z;
  o.pos = vec4<f32>(px.x * 2.0 * R.res.z, px.y * 2.0 * R.res.w, 0.0, 1.0);
  o.uv = q;
  o.col = R.mat[m];
  o.dat = vec3<f32>(A.z, A.y, R.matB[m].x);
  return o;
}

struct FO { @location(0) a: vec4<f32>, @location(1) b: vec4<f32> };

@fragment
fn fs(i: VO) -> FO {
  let r2 = dot(i.uv, i.uv);
  if (r2 > 1.0) { discard; }
  let t = 1.0 - r2;
  let w = t * t;                                    // a smooth blob, zero at the rim
  var o: FO;
  o.a = vec4<f32>(w, w * i.dat.x, w * i.dat.y, w * i.dat.z);   // coverage, heat, damage, solidity
  o.b = vec4<f32>(i.col.rgb * w, i.col.a * w);
  return o;
}
`;

export const resolveWGSL = () => /* wgsl */`
struct Ru {
  cam: vec4<f32>, res: vec4<f32>, misc: vec4<f32>, mis2: vec4<f32>,
  mat: array<vec4<f32>, 16>, matB: array<vec4<f32>, 16>,
};
@group(0) @binding(0) var<uniform> R: Ru;
@group(0) @binding(1) var sm: sampler;
@group(0) @binding(2) var t0: texture_2d<f32>;
@group(0) @binding(3) var t1: texture_2d<f32>;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -3.0), vec2<f32>(-1.0, 1.0), vec2<f32>(3.0, 1.0));
  return vec4<f32>(p[i], 0.0, 1.0);
}

fn hash21(p: vec2<f32>) -> f32 {
  var q = fract(p * vec2<f32>(123.34, 456.21));
  q = q + dot(q, q + 45.32);
  return fract(q.x * q.y);
}

// Stars sit in the frame rather than in the world, because the scenarios are anywhere from 0.8 m to 120 m
// across and a star field fixed in metres would be either invisible or the size of the screen. They drift
// slowly with the camera so panning still feels like moving.
fn sky(world: vec2<f32>, uv: vec2<f32>) -> vec3<f32> {
  var c = vec3<f32>(0.0045, 0.0062, 0.0105);
  let r = length((uv - vec2<f32>(0.5)) * vec2<f32>(R.res.x / R.res.y, 1.0));
  c = c + vec3<f32>(0.009, 0.013, 0.028) * max(0.0, 1.0 - r * 1.3);
  var s = uv * vec2<f32>(R.res.x / R.res.y, 1.0) * 26.0 + R.cam.xy * 0.05;
  for (var k = 0; k < 2; k = k + 1) {
    let g = floor(s);
    let f = fract(s);
    let h = hash21(g);
    if (h > 0.935) {
      let cp = vec2<f32>(hash21(g + 11.3), hash21(g + 27.7));
      let d = length(f - cp);
      let b = (h - 0.935) * 15.0;
      let tw = 0.6 + 0.4 * sin(R.misc.y * 1.6 + h * 40.0);
      c = c + vec3<f32>(0.78, 0.83, 1.0) * b * tw * exp(-d * d * 5200.0) * 0.5;
    }
    s = s * 3.17 + 23.0;
  }
  return c;
}

fn vnoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2<f32>(1.0, 0.0));
  let c = hash21(i + vec2<f32>(0.0, 1.0));
  let d = hash21(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// a cheap studio environment, so a smooth metal has something to reflect
fn env(n: vec3<f32>) -> vec3<f32> {
  let up = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
  return mix(vec3<f32>(0.010, 0.013, 0.020), vec3<f32>(0.10, 0.14, 0.22), up * up);
}

fn glow(T: f32) -> vec3<f32> {
  let x = clamp((T - R.mis2.y) / max(1.0, R.mis2.z - R.mis2.y), 0.0, 1.6);
  let x2 = x * x;
  return vec3<f32>(x2 * 1.9, x2 * x * 0.85, x2 * x2 * 0.35);
}

fn cov(uv: vec2<f32>) -> f32 {
  let d = textureSampleLevel(t0, sm, uv, 0.0).r;
  return smoothstep(0.08, 0.95, d / R.misc.x);
}

@fragment
fn fs(@builtin(position) fc: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = fc.xy * R.res.zw;
  let g0 = textureSampleLevel(t0, sm, uv, 0.0);
  let g1 = textureSampleLevel(t1, sm, uv, 0.0);
  let world = (fc.xy - R.res.xy * 0.5) * vec2<f32>(1.0, -1.0) / R.cam.z + R.cam.xy;
  let bg = sky(world, uv);

  let d = g0.r;
  let cov0 = smoothstep(0.08, 0.95, d / R.misc.x);
  if (cov0 <= 0.002) { return vec4<f32>(bg, 1.0); }

  let inv = 1.0 / max(d, 1.0e-6);
  var albedo = g1.rgb * inv;
  let rough = clamp(g1.a * inv, 0.03, 1.0);
  let temp = g0.g * inv;
  let dmg = clamp(g0.b * inv, 0.0, 1.0);
  let solid = clamp(g0.a * inv, 0.0, 1.0);
  // what finally reaches the screen: the shape comes from the coverage, the weight from the solidity
  let c = cov0 * solid;

  // The coverage is a height field: flat in the middle of a plate, rolling off at every edge, which is what the
  // rim of a slab seen face on actually does. On top of that goes a little world grain, so the metal has a
  // surface instead of being a poster of a colour.
  let st = 1.7;
  let ex = vec2<f32>(R.res.z, 0.0) * st;
  let ey = vec2<f32>(0.0, R.res.w) * st;
  let h = sqrt(c);
  let hx = sqrt(cov(uv + ex)) - sqrt(cov(uv - ex));
  let hy = sqrt(cov(uv + ey)) - sqrt(cov(uv - ey));
  let bump = 3.4;
  var n = normalize(vec3<f32>(-hx * bump, hy * bump, 0.30));
  // Grain is held at a fixed size on screen rather than in metres. Keyed to the particle size it disappears the
  // moment the view pulls back to a whole ship, and the middle of a plate then has no gradient at all and lights
  // up as one flat tone. Two octaves: a fine tooth, and a slow swell that reads as plate work.
  let mpp = 1.0 / max(R.cam.z, 1.0e-6);                 // metres to a pixel
  let f1 = 1.0 / (mpp * 7.0);
  let f2 = 1.0 / (mpp * 54.0);
  let d1 = 0.55 / f1;
  let d2 = 0.55 / f2;
  let ax1 = vnoise((world + vec2<f32>(d1, 0.0)) * f1) - vnoise((world - vec2<f32>(d1, 0.0)) * f1);
  let ay1 = vnoise((world + vec2<f32>(0.0, d1)) * f1) - vnoise((world - vec2<f32>(0.0, d1)) * f1);
  let ax2 = vnoise((world + vec2<f32>(d2, 0.0)) * f2) - vnoise((world - vec2<f32>(d2, 0.0)) * f2);
  let ay2 = vnoise((world + vec2<f32>(0.0, d2)) * f2) - vnoise((world - vec2<f32>(0.0, d2)) * f2);
  let amt = (0.30 + 0.75 * rough + 0.9 * dmg) * mix(0.15, 1.0, solid);
  n = normalize(n + vec3<f32>(-ax1, -ay1, 0.0) * amt + vec3<f32>(-ax2, -ay2, 0.0) * 0.40);

  let mode = i32(R.mis2.x);
  if (mode == 1) { return vec4<f32>(mix(bg, albedo, c), 1.0); }
  if (mode == 2) { return vec4<f32>(mix(bg, vec3<f32>(dmg, 1.0 - dmg, 0.15), c), 1.0); }
  if (mode == 3) { return vec4<f32>(mix(bg, vec3<f32>(0.05) + glow(temp), c), 1.0); }
  if (mode == 4) { return vec4<f32>(mix(bg, vec3<f32>(1.0 - solid, solid, 0.25), c), 1.0); }
  if (mode == 5) { return vec4<f32>(mix(bg, n * 0.5 + vec3<f32>(0.5), c), 1.0); }

  // damage dulls and darkens the material and opens dark cracks
  albedo = mix(albedo, albedo * vec3<f32>(0.26, 0.24, 0.22), dmg) * 0.82;
  let rg = clamp(mix(rough, 0.95, dmg * 0.8), 0.04, 1.0);

  let V = vec3<f32>(0.0, 0.0, 1.0);
  let L1 = normalize(vec3<f32>(-0.46, 0.60, 0.65));     // warm key, upper left
  let L2 = normalize(vec3<f32>(0.55, -0.40, 0.55));     // cool fill, lower right
  let keyC = vec3<f32>(1.00, 0.86, 0.68) * 1.15;
  let filC = vec3<f32>(0.24, 0.37, 0.64) * 0.62;
  let amb = vec3<f32>(0.030, 0.040, 0.062);

  let k1 = max(dot(n, L1), 0.0);
  let k2 = max(dot(n, L2), 0.0);
  let H1 = normalize(L1 + V);
  let H2 = normalize(L2 + V);
  // two lobes: a tight one for the polish and a broad one for the body of the sheen
  let pw = mix(260.0, 6.0, rg);
  let ks = mix(0.9, 0.06, rg) * (1.0 - dmg * 0.75);
  let sp = pow(max(dot(n, H1), 0.0), pw) * ks
         + pow(max(dot(n, H1), 0.0), mix(26.0, 2.5, rg)) * ks * 0.30
         + pow(max(dot(n, H2), 0.0), mix(60.0, 3.0, rg)) * ks * 0.16;
  let fres = pow(1.0 - clamp(n.z, 0.0, 1.0), 4.0);

  var col = albedo * (keyC * k1 + filC * k2 + amb);
  // a metal reflects its own colour, so the highlight is tinted by the albedo. Left white it did not matter
  // what the material was: any face turned towards the key light went to paper white.
  col = col + keyC * sp * mix(vec3<f32>(0.25, 0.25, 0.25), albedo * 2.2, 0.75);
  // the studio gradient used to be strong enough on its own to push a flat plate to white
  col = col + env(n) * (1.0 - rg) * 0.45 * (0.25 + 0.75 * albedo);
  // the cold rim belongs at the edge of the material. Left free of the (1 - h) it followed the surface grain
  // instead and washed the whole hull blue.
  col = col + vec3<f32>(0.34, 0.52, 0.86) * fres * 0.60 * (1.0 - h * 0.75) * (1.0 - dmg * 0.6);
  // hot metal glows, and anything moving very fast throws a spark
  col = col + glow(temp) * (0.30 + 0.70 * h);
  // the rim of the material darkens, which reads as the thickness of the slab, and a crack goes nearly black
  col = col * mix(1.0, (0.30 + 0.70 * h) * (1.0 - 0.55 * dmg * (1.0 - h)), solid);

  return vec4<f32>(mix(bg, col, c), 1.0);
}
`;

// a bright pass and a separable blur, then the tone map
export const postWGSL = () => /* wgsl */`
struct Ru {
  cam: vec4<f32>, res: vec4<f32>, misc: vec4<f32>, mis2: vec4<f32>,
  mat: array<vec4<f32>, 16>, matB: array<vec4<f32>, 16>,
};
@group(0) @binding(0) var<uniform> R: Ru;
@group(0) @binding(1) var sm: sampler;
@group(0) @binding(2) var src: texture_2d<f32>;
@group(0) @binding(3) var src2: texture_2d<f32>;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -3.0), vec2<f32>(-1.0, 1.0), vec2<f32>(3.0, 1.0));
  return vec4<f32>(p[i], 0.0, 1.0);
}

@fragment
fn bright(@builtin(position) fc: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = fc.xy / (R.res.xy * 0.25);
  var s = vec3<f32>(0.0);
  for (var i = -1; i <= 1; i = i + 1) {
    for (var j = -1; j <= 1; j = j + 1) {
      let o = vec2<f32>(f32(i), f32(j)) * R.res.zw * 2.0;
      s = s + textureSampleLevel(src, sm, uv + o, 0.0).rgb;
    }
  }
  s = s / 9.0;
  let l = dot(s, vec3<f32>(0.2126, 0.7152, 0.0722));
  return vec4<f32>(s * smoothstep(1.05, 2.4, l), 1.0);
}

@fragment
fn blurH(@builtin(position) fc: vec4<f32>) -> @location(0) vec4<f32> {
  let res = R.res.xy * 0.25;
  let uv = fc.xy / res;
  var s = vec3<f32>(0.0);
  var tot = 0.0;
  for (var i = -6; i <= 6; i = i + 1) {
    let w = exp(-f32(i * i) / 18.0);
    s = s + textureSampleLevel(src, sm, uv + vec2<f32>(f32(i) / res.x, 0.0), 0.0).rgb * w;
    tot = tot + w;
  }
  return vec4<f32>(s / tot, 1.0);
}

@fragment
fn blurV(@builtin(position) fc: vec4<f32>) -> @location(0) vec4<f32> {
  let res = R.res.xy * 0.25;
  let uv = fc.xy / res;
  var s = vec3<f32>(0.0);
  var tot = 0.0;
  for (var i = -6; i <= 6; i = i + 1) {
    let w = exp(-f32(i * i) / 18.0);
    s = s + textureSampleLevel(src, sm, uv + vec2<f32>(0.0, f32(i) / res.y), 0.0).rgb * w;
    tot = tot + w;
  }
  return vec4<f32>(s / tot, 1.0);
}

fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51; let b = 0.03; let c = 2.43; let d = 0.59; let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn present(@builtin(position) fc: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = fc.xy * R.res.zw;
  var c = textureSampleLevel(src, sm, uv, 0.0).rgb;
  c = c + textureSampleLevel(src2, sm, uv, 0.0).rgb * R.misc.w;
  c = c * R.misc.z;
  c = aces(c);
  let v = uv - vec2<f32>(0.5);
  c = c * (1.0 - dot(v, v) * 0.45);
  c = pow(c, vec3<f32>(1.0 / 2.2));
  // a touch of dither so the dark background does not band
  let n = fract(sin(dot(fc.xy, vec2<f32>(12.9898, 78.233))) * 43758.5453) - 0.5;
  return vec4<f32>(c + n / 255.0, 1.0);
}
`;
