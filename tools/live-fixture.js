// A test fixture for src/gpu/live.js. Not a game page and not a demo: it exists so the headless checker can
// drive the solver with the game's own geometry, draw the result with the game's own renderer (three.js WebGL2,
// the same lights and materials the belt uses), and photograph it.
//
// The point it proves is the one the design turns on: the solver returns small per shard placements, and an
// ordinary WebGL2 mesh follows them. Nothing solid is drawn as particles.

import * as THREE from 'three';
import { create as createLive, available } from '../src/gpu/live.js';
// The ship side of the fixture is loaded on demand. src/sim and src/belt are being rewritten by someone else
// while this runs, and a half-finished edit there throws at import time; a static import would take the rock
// scene down with it for a fault that has nothing to do with the solver.
const gameBits = async () => {
  const [data, ship, shape, model] = await Promise.all([
    import('../src/sim/data.js'), import('../src/sim/ship.js'),
    import('../src/sim/shape.js'), import('../src/belt/model.js')]);
  return { DESIGNS: data.DESIGNS, block: ship.block, join: shape.join, shipGeo: model.shipGeo };
};

const hud = document.getElementById('hud');
// the checker can ask for a coarser run through the address, so a confirmation shot does not cost a full one
const QUAL = (() => { const v = new URLSearchParams(location.search).get('q'); return v === null ? null : +v; })();
const say = t => { hud.textContent = t; };

// ---- the renderer: plain three.js WebGL2, as the game has it ----------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05070c);
const camera = new THREE.OrthographicCamera(-30, 30, 20, -20, -500, 500);
camera.position.set(0, 0, 100);
camera.lookAt(0, 0, 0);

const key = new THREE.DirectionalLight(0xfff0dc, 2.6);
key.position.set(30, 40, 60);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
scene.add(key);
scene.add(new THREE.DirectionalLight(0x5878b4, 0.55).translateX(-40).translateY(-20));
scene.add(new THREE.AmbientLight(0x2b3650, 0.9));
scene.add(new THREE.HemisphereLight(0x8fa8d0, 0x101418, 0.5));

// ---- turning a packed game mesh into a three.js BufferGeometry ---------------------------------------------------
// belt/model pack() hands back flat typed arrays and one index per vertex. The shard index goes in alongside, and
// a small shader patch moves each vertex by its own shard's placement. Everything else about the material is the
// game's: it is a MeshStandardMesh with real normals, shadows and tone mapping.
// the real extent of what was built, so the camera is set by the ship and not by a number typed in once
function bounds(p) {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (let i = 0; i < p.length / 3; i++) {
    const x = p[i * 3], y = p[i * 3 + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return { x0, x1, y0, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}
// pieces fly outward, so the view is the body with room around it, kept to the window's own shape
function frame(bb, room = 1.45) {
  const asp = Math.max(0.2, innerWidth / innerHeight);
  let hw = Math.max(bb.w, 1) * room / 2, hh = Math.max(bb.h, 1) * room / 2;
  if (hw / hh < asp) hw = hh * asp; else hh = hw / asp;
  camera.left = bb.cx - hw; camera.right = bb.cx + hw;
  camera.top = bb.cy + hh; camera.bottom = bb.cy - hh;
  camera.updateProjectionMatrix();
}

function toMesh(packed, shardIdx, shardCount) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(packed.pos, 3));
  const nor = new Float32Array(packed.nor.length / 4 * 3);
  for (let i = 0; i < nor.length / 3; i++) { nor[i * 3] = packed.nor[i * 4] / 127; nor[i * 3 + 1] = packed.nor[i * 4 + 1] / 127; nor[i * 3 + 2] = packed.nor[i * 4 + 2] / 127; }
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  const col = new Float32Array(packed.col.length / 4 * 3);
  for (let i = 0; i < col.length / 3; i++) { col[i * 3] = (packed.col[i * 4] / 255) ** 2; col[i * 3 + 1] = (packed.col[i * 4 + 1] / 255) ** 2; col[i * 3 + 2] = (packed.col[i * 4 + 2] / 255) ** 2; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('shard', new THREE.BufferAttribute(shardIdx, 1));
  g.computeBoundingSphere();
  g.boundingSphere.radius *= 40;         // the shards move, so the built-in culling must not trust the rest pose

  // the placement texture: one texel per shard, rgba = (cx, cy, and the two columns of R*S packed over two rows)
  const W = Math.max(1, shardCount);
  const data = new Float32Array(W * 2 * 4);
  for (let i = 0; i < W; i++) { data[i * 4 + 2] = 1; data[W * 4 + i * 4 + 1] = 1; }
  const tex = new THREE.DataTexture(data, W, 2, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;
  tex.minFilter = tex.magFilter = THREE.NearestFilter;

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.45, flatShading: false });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uShard = { value: tex };
    sh.uniforms.uW = { value: W };
    sh.uniforms.uHeat = { value: 1 };
    // The normal has to be turned BEFORE three.js builds transformedNormal, and the position after, so the two
    // halves go into different include hooks. beginnormal_vertex runs first, so the matrix is fetched there and
    // the locals are still in scope by the time begin_vertex runs.
    sh.vertexShader = `
      attribute float shard;
      uniform sampler2D uShard;
      uniform float uW;
      varying float vHeat;
      varying float vDmg;
    ` + sh.vertexShader
      .replace('#include <beginnormal_vertex>', `
      #include <beginnormal_vertex>
      float sU = (shard + 0.5) / uW;
      vec4 sA = texture2D(uShard, vec2(sU, 0.25));   // centre x, centre y, m00, m01
      vec4 sB = texture2D(uShard, vec2(sU, 0.75));   // m10, m11, heat, damage
      // the shard turns, so its normals turn with it. Left alone, a piece that has spun away still catches the
      // light as though it had never moved, which is the single thing that makes broken pieces look like decals.
      // The whole vector is turned and then made unit, z included. Normalising the flat part alone divides by
      // nothing on every face that points straight at the camera, which is most of a hull seen from above, and
      // the arbitrary values that came back drew a hairline along every shard edge on plates that were not hurt.
      objectNormal = normalize(vec3(sA.z * objectNormal.x + sA.w * objectNormal.y,
                                    sB.x * objectNormal.x + sB.y * objectNormal.y,
                                    objectNormal.z));
      `)
      .replace('#include <begin_vertex>', `
      #include <begin_vertex>
      // positions arrive already measured from the shard's own rest centre, so this is just centre + R*S*rel.
      // z is the plate thickness and is left alone: the solver is in the plane.
      {
        vec2 rel = transformed.xy;
        transformed.x = sA.x + sA.z * rel.x + sA.w * rel.y;
        transformed.y = sA.y + sB.x * rel.x + sB.y * rel.y;
      }
      vHeat = sB.z; vDmg = sB.w;
      `);
    // the newline matters: three.js hands over a shader whose first line is a #define, and without it the
    // declarations and that directive end up on one line, where the # is not a preprocessor mark but a stray character
    sh.fragmentShader = `varying float vHeat;\nvarying float vDmg;\n` + sh.fragmentShader
      .replace('#include <dithering_fragment>', `
        #include <dithering_fragment>
        // a cracked face goes dark and loses its polish
        gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * 0.33, clamp(vDmg, 0.0, 1.0) * 0.8);
        // Hot metal glows, and the colour is not chosen: it is what a body at that temperature radiates. vHeat is
        // a real temperature in kelvin, carried as heat per particle and turned into one by the same law the rest
        // of the game uses, so the dull red near 800 K, the orange of melting steel near 1800 K and the white of
        // the vapour above 4000 K all come out on their own. Planck's law, worked at three wavelengths and scaled
        // by T^4 the way the total radiated power goes.
        if (vHeat > 700.0) {
          float T = min(vHeat, 12000.0);
          // spectral radiance at 620, 540 and 460 nm, the constant hc/k being 0.01439 m K
          vec3 lam = vec3(620.0e-9, 540.0e-9, 460.0e-9);
          vec3 p = 1.0 / (pow(lam, vec3(5.0)) * (exp(0.01439 / (lam * T)) - 1.0));
          p /= max(p.r, max(p.g, p.b));                 // hue only; the strength comes from the law below
          float power = pow(T / 1800.0, 4.0);           // Stefan and Boltzmann, with melting steel as the unit
          gl_FragColor.rgb += p * clamp(power, 0.0, 14.0) * smoothstep(700.0, 1000.0, vHeat);
        }
      `);
    mat.userData.sh = sh;
  };
  const mesh = new THREE.Mesh(g, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return { mesh, tex, data, W };
}

// ---- the bodies ---------------------------------------------------------------------------------------------
const outlineOf = blocks => {
  // the convex-ish outer ring of all the blocks, which is what gets filled with particles
  const pts = [];
  for (const b of blocks) for (let i = 0; i < b.p.length; i += 2) pts.push([b.p[i], b.p[i + 1]]);
  pts.sort((a, c) => a[0] - c[0] || a[1] - c[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  lo.pop(); up.pop();
  return lo.concat(up).flat();
};

function rockOutline(cx, cy, r, n, seed) {
  const h = i => { let x = Math.sin(seed * 374.1 + i * 91.7) * 43758.5453; return x - Math.floor(x); };
  const p = [];
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2;
    const k = r * (0.74 + 0.36 * h(i) + 0.1 * Math.sin(a * 3 + seed));
    p.push(cx + Math.cos(a) * k, cy + Math.sin(a) * k);
  }
  return p;
}

// a simple lit rock mesh: a disc fan extruded, so it has real thickness and takes the same lights
function rockGeo(outline, z = 2.4) {
  const pos = [], nor = [], col = [];
  const n = outline.length / 2;
  let cx = 0, cy = 0;
  for (let i = 0; i < n; i++) { cx += outline[i * 2] / n; cy += outline[i * 2 + 1] / n; }
  const push = (x, y, zz, nx, ny, nz, c) => { pos.push(x, y, zz); nor.push(nx, ny, nz); col.push(c, c * 0.92, c * 0.84); };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = outline[i * 2], ay = outline[i * 2 + 1], bx = outline[j * 2], by = outline[j * 2 + 1];
    push(cx, cy, z, 0, 0, 1, 0.30); push(ax, ay, z, 0, 0, 1, 0.26); push(bx, by, z, 0, 0, 1, 0.26);
    const ex = bx - ax, ey = by - ay, l = Math.hypot(ex, ey) || 1;
    const nx = ey / l, ny = -ex / l;
    push(ax, ay, z, nx, ny, 0, 0.22); push(ax, ay, -z, nx, ny, 0, 0.16); push(bx, by, z, nx, ny, 0, 0.22);
    push(bx, by, z, nx, ny, 0, 0.22); push(ax, ay, -z, nx, ny, 0, 0.16); push(bx, by, -z, nx, ny, 0, 0.16);
  }
  const N = pos.length / 3;
  const packed = { pos: new Float32Array(pos), nor: new Int8Array(N * 4), col: new Uint8Array(N * 4), n: N };
  for (let i = 0; i < N; i++) {
    packed.nor[i * 4] = nor[i * 3] * 127; packed.nor[i * 4 + 1] = nor[i * 3 + 1] * 127; packed.nor[i * 4 + 2] = nor[i * 3 + 2] * 127;
    packed.col[i * 4] = Math.sqrt(col[i * 3]) * 255; packed.col[i * 4 + 1] = Math.sqrt(col[i * 3 + 1]) * 255; packed.col[i * 4 + 2] = Math.sqrt(col[i * 3 + 2]) * 255;
  }
  return packed;
}

// ---- scenes ---------------------------------------------------------------------------------------------------
const state = { live: null, view: null, drawn: [], t: 0, err: null, name: '' };

async function buildShip() {
  const { DESIGNS, block, join, shipGeo } = await gameBits();
  const L = DESIGNS.frigate.blocks.map(b => block(b));
  join(L);
  const packed = shipGeo(L, { kind: 'far' });
  const outline = outlineOf(L);
  const live = await createLive({
    bodies: [{ outline, material: 'steel', geo: packed, shardsAcross: 26, planes: 0,
               // the ship is filled as its real plates, not as one slab, so it tears where a ship tears
               parts: L.map(b => ({ poly: b.p, material: b.m === 1 ? 'titanium' : b.m === 2 ? 'composite' : 'steel' })),
               focus: [{ x: 0, y: 0, r: 14, k: 2.2 }] }],
    thickness: 2.4, quality: QUAL === null ? 3 : QUAL, budgetMs: 8, max: 1 << 19, room: 0.9, maxSub: 48,
  });
  if (!live) throw new Error('no webgpu');
  const r = live.range(0);
  const view = toMesh(packed, Float32Array.from(r.shard), live.shardCount);
  // the shader is handed positions relative to each shard's rest centre, so do that once here
  const cen = r.centre;
  const p = packed.pos;
  const bb = bounds(p);
  for (let i = 0; i < p.length / 3; i++) { const s = r.base + r.shard[i]; p[i * 3] -= cen[s * 2]; p[i * 3 + 1] -= cen[s * 2 + 1]; }
  view.mesh.geometry.attributes.position.needsUpdate = true;
  scene.add(view.mesh);
  frame(bb, 1.45);
  return { live, view, base: r.base };
}

async function buildRock() {
  const outline = rockOutline(0, 0, 16, 26, 7);
  const packed = rockGeo(outline, 3);
  const live = await createLive({
    bodies: [{ outline, material: 'basalt', geo: packed, shardsAcross: 22, planes: 7, planeS: 0.3,
               focus: [{ x: -11, y: 2, r: 9, k: 2.6 }] }],
    thickness: 6, quality: QUAL === null ? 3 : QUAL, budgetMs: 8, max: 1 << 19, room: 1.4, maxSub: 48,
    selfGravity: true, gravBoost: 4e6, gravCells: 40,
  });
  if (!live) throw new Error('no webgpu');
  const r = live.range(0);
  const view = toMesh(packed, Float32Array.from(r.shard), live.shardCount);
  const cen = r.centre;
  const p = packed.pos;
  for (let i = 0; i < p.length / 3; i++) { const s = r.base + r.shard[i]; p[i * 3] -= cen[s * 2]; p[i * 3 + 1] -= cen[s * 2 + 1]; }
  view.mesh.geometry.attributes.position.needsUpdate = true;
  scene.add(view.mesh);
  camera.left = -34; camera.right = 34; camera.top = 21; camera.bottom = -21; camera.updateProjectionMatrix();
  return { live, view, base: r.base };
}

async function load(name) {
  for (const d of state.drawn) { scene.remove(d.mesh); d.mesh.geometry.dispose(); }
  state.drawn = [];
  if (state.live) state.live.dispose();
  state.name = name; state.t = 0;
  const built = name === 'ship' ? await buildShip() : await buildRock();
  state.live = built.live; state.view = built.view; state.drawn = [built.view];
  // At rest every shard sits on its own centre, unturned and unstretched. That is known exactly on the CPU, so the
  // frame before anything happens is seeded from it rather than from a reduction of buffers no step has used yet.
  seedPlacements(built.view, built.live.range(0));
}

function seedPlacements(v, r) {
  const cen = r.centre;
  for (let i = 0; i < v.W; i++) {
    v.data[i * 4 + 0] = cen[i * 2] || 0; v.data[i * 4 + 1] = cen[i * 2 + 1] || 0;
    v.data[i * 4 + 2] = 1; v.data[i * 4 + 3] = 0;
    v.data[v.W * 4 + i * 4 + 0] = 0; v.data[v.W * 4 + i * 4 + 1] = 1;
    v.data[v.W * 4 + i * 4 + 2] = 293; v.data[v.W * 4 + i * 4 + 3] = 0;
  }
  v.tex.needsUpdate = true;
}

// one readback a frame, straight into the placement texture
let lastR = null;
async function pushPlacements() {
  const r = await state.live.result();
  if (!r) return;
  lastR = r;
  const v = state.view;
  for (let i = 0; i < v.W; i++) {
    v.data[i * 4 + 0] = r.x[i]; v.data[i * 4 + 1] = r.y[i];
    v.data[i * 4 + 2] = r.m[i * 4 + 0]; v.data[i * 4 + 3] = r.m[i * 4 + 1];
    v.data[v.W * 4 + i * 4 + 0] = r.m[i * 4 + 2]; v.data[v.W * 4 + i * 4 + 1] = r.m[i * 4 + 3];
    v.data[v.W * 4 + i * 4 + 2] = r.heat[i]; v.data[v.W * 4 + i * 4 + 3] = r.dmg[i];
  }
  v.tex.needsUpdate = true;
}

function draw() { renderer.render(scene, camera); }

// ---- the control surface the checker drives --------------------------------------------------------------------
let lastStep = null;
window.LIVE = {
  load,
  hit: (x, y, vx, vy, mass, r, mat) => state.live.hit([x, y], [vx, vy], mass, r, mat),
  async advance(seconds, budget = 8) {
    const dt = 1 / 120;
    let left = seconds;
    while (left > 1e-9) {
      const d = Math.min(dt, left);
      lastStep = state.live.step(d, budget);
      left -= d;
      state.t += d;
    }
    await pushPlacements();
    draw();
    return lastStep;
  },
  async shoot() { await pushPlacements(); draw(); },
  stats() {
    const r = state.live;
    return { name: state.name, t: state.t, particles: r.particles, shards: r.shardCount,
             quality: r.quality, gpuMs: r.gpuMs, step: lastStep, gravity: r.gravityNote() };
  },
  pieces: () => state.live.pieces().map(p => ({ n: p.shards.length, mass: p.mass, x: p.x, y: p.y })),
  lastResult: () => lastR,
  // what the first frame is actually built from, so a wrong picture can be read off numbers instead of guessed at
  probe: () => {
    const v = state.view, r = state.live.range(0), g = v.mesh.geometry;
    const p = g.attributes.position.array, sh = g.attributes.shard.array;
    const bb = bounds(p);
    let smin = 1e9, smax = -1e9, cminx = 1e9, cmaxx = -1e9, cminy = 1e9, cmaxy = -1e9, nz = 0;
    for (let i = 0; i < sh.length; i++) { if (sh[i] < smin) smin = sh[i]; if (sh[i] > smax) smax = sh[i]; }
    for (let i = 0; i < v.W; i++) {
      const x = v.data[i * 4], y = v.data[i * 4 + 1];
      if (x || y) nz++;
      if (x < cminx) cminx = x; if (x > cmaxx) cmaxx = x;
      if (y < cminy) cminy = y; if (y > cmaxy) cmaxy = y;
    }
    return { verts: p.length / 3, relBox: [bb.x0, bb.x1, bb.y0, bb.y1], W: v.W, base: r.base,
             shardAttr: [smin, smax], seededNonZero: nz, seedBox: [cminx, cmaxx, cminy, cmaxy],
             cam: [camera.left, camera.right, camera.bottom, camera.top] };
  },
  async readback() { return state.live.readback(); },
  say,
};

(async () => {
  try {
    if (!available()) throw new Error('navigator.gpu missing');
    await load('rock');
    draw();
    window.LIVE_READY = true;
  } catch (e) {
    state.err = String(e && e.stack || e);
    window.LIVE_ERROR = state.err;
    say('ERROR ' + state.err);
  }
})();
