// sim/data: what things are made of and what they do. Material, shape and function are three separate axes
// (docs/SPACE.md 1): a block is a shape, in a material, with a function. Every recipe balances to the kilogram
// (tools/sim-test.mjs checks it), so no step of a chain creates or destroys matter.
import { shipOf } from './plans.js';
import { ribs, rings, snapTo, edge, mirror, area, round3, overlap, LIB } from './shape.js';
import { PARTS, LATER } from './parts.js';
export const B = 2;            // m, one rock cell
export const CLOCK = 40;       // machines and bodies run on the game's 40-to-1 clock (as on the surface, docs/ROUND7.md); motion and weapons are real time

// what a rock cell can be. e = joules to break one kilogram loose (between blasting, about 700 J/kg, and drilling, about 100 kJ/kg)
export const KINDS = [
  { id: 'silicate', rho: 2700, e: 15e3, col: [0.23, 0.2, 0.175] },
  { id: 'nickeliron', rho: 7400, e: 34e3, col: [0.36, 0.3, 0.27] },
  { id: 'ice', rho: 930, e: 6e3, col: [0.42, 0.56, 0.68] },
  { id: 'carbon', rho: 1400, e: 8e3, col: [0.07, 0.066, 0.07] },
  { id: 'sulfide', rho: 4200, e: 18e3, col: [0.36, 0.26, 0.08] },
  { id: 'ilmenite', rho: 4700, e: 24e3, col: [0.14, 0.11, 0.2] },
  { id: 'rareore', rho: 5500, e: 22e3, col: [0.1, 0.34, 0.22] },
];
export const ROCKS = {          // host, then [kind, how much of the rock]: the vein noise is cut at that share
  S: { name: 'stony', host: 0, veins: [[1, 0.17], [4, 0.1], [5, 0.07]] },
  M: { name: 'metallic', host: 1, veins: [[0, 0.22], [6, 0.05]] },
  C: { name: 'carbonaceous', host: 3, veins: [[2, 0.26], [0, 0.2]] },
  I: { name: 'icy', host: 2, veins: [[0, 0.16], [3, 0.12]] },
  T: { name: 'titanium', host: 0, veins: [[5, 0.32], [6, 0.08]] },
  U: { name: 'sulfide', host: 0, veins: [[4, 0.34], [1, 0.1]] },
};

// [id, label, stage in the chain (0 raw .. 7 finished), target stock in t]
const R = [
  ['silicate', 'silicate rock', 0, 200], ['nickeliron', 'nickel-iron ore', 0, 240], ['ice', 'ice', 0, 240], ['carbon', 'carbon rock', 0, 100], ['sulfide', 'copper sulfide ore', 0, 100], ['ilmenite', 'ilmenite ore', 0, 80], ['rareore', 'rare earth ore', 0, 60],
  ['grit', 'silicate grit', 1, 60], ['ironfines', 'metal fines', 1, 60], ['sulfidefines', 'sulfide fines', 1, 30], ['ilmfines', 'ilmenite fines', 1, 30], ['rarefines', 'rare fines', 1, 20], ['water', 'water', 1, 120],
  ['ironconc', 'iron concentrate', 2, 50], ['sulfconc', 'copper concentrate', 2, 20], ['rareconc', 'rare concentrate', 2, 6], ['hydrogen', 'hydrogen', 2, 60], ['oxygen', 'oxygen', 2, 80],
  ['iron', 'iron', 3, 60], ['nickel', 'nickel', 3, 10], ['copper', 'copper', 3, 25], ['sulfur', 'sulfur', 3, 6], ['silicon', 'silicon', 3, 15], ['aluminium', 'aluminium', 3, 12], ['titanium', 'titanium', 3, 15], ['rare', 'rare metals', 3, 5], ['slag', 'slag', 3, 0],
  ['steel', 'steel, 0.4 % C', 4, 80], ['tialloy', 'titanium alloy', 4, 25], ['polymer', 'polymer', 4, 15], ['scrap', 'steel scrap', 4, 0],
  ['plate', 'steel plate', 5, 60], ['bar', 'steel bar', 5, 40], ['wire', 'copper wire', 5, 15], ['wafer', 'silicon wafer', 5, 2], ['composite', 'carbon composite', 5, 15],
  ['frame', 'structural frame', 6, 60], ['fluidics', 'pumps, valves, pipe', 6, 20], ['motor', 'motors', 6, 15], ['coil', 'magnet coils', 6, 12], ['chip', 'chips', 6, 3], ['optics', 'optics', 6, 5], ['charge', 'energetics', 6, 6],
  ['shell', '30 mm shells', 7, 12], ['slug', 'rail slugs', 7, 12], ['missile', 'missiles', 7, 12],
  ['heavy', 'heavy shells', 7, 10], ['torpedo', 'torpedoes', 7, 10], ['uranium', 'uranium', 3, 2], ['fuelrod', 'fuel rods', 6, 2], ['food', 'food', 6, 8], ['nitrogen', 'nitrogen', 2, 12], ['argon', 'argon', 2, 5],
];
export const RES = R.map((r, i) => ({ i, id: r[0], label: r[1], stage: r[2], target: r[3] * 1000 }));
export const RI = Object.fromEntries(RES.map(r => [r.id, r.i]));
export const STAGES = ['mined', 'crushed', 'separated', 'smelted', 'alloyed', 'formed', 'made into parts', 'weapons'];

// machine, inputs kg, outputs kg, MJ per kg of input (real process energy)
const P = [
  ['crusher', { nickeliron: 1000 }, { ironfines: 1000 }, 0.06], ['crusher', { silicate: 1000 }, { grit: 1000 }, 0.05], ['crusher', { sulfide: 1000 }, { sulfidefines: 1000 }, 0.05], ['crusher', { ilmenite: 1000 }, { ilmfines: 1000 }, 0.05], ['crusher', { rareore: 1000 }, { rarefines: 1000 }, 0.06],
  ['separator', { ironfines: 1000 }, { ironconc: 880, slag: 120 }, 0.03], ['separator', { sulfidefines: 1000 }, { sulfconc: 350, grit: 650 }, 0.04], ['separator', { rarefines: 1000 }, { rareconc: 90, grit: 910 }, 0.08], ['separator', { ice: 1000 }, { water: 880, nitrogen: 26, argon: 6, slag: 88 }, 0.5],
  ['electrolyser', { water: 900 }, { hydrogen: 100, oxygen: 800 }, 18],
  ['furnace', { ironconc: 1000, carbon: 30 }, { iron: 900, nickel: 80, slag: 50 }, 1.6], ['furnace', { sulfconc: 1000, oxygen: 200 }, { copper: 640, sulfur: 320, slag: 240 }, 2.2], ['furnace', { grit: 1000 }, { silicon: 210, aluminium: 80, oxygen: 400, slag: 310 }, 25],
  ['furnace', { ilmfines: 1000, hydrogen: 14 }, { titanium: 300, iron: 360, water: 126, oxygen: 200, slag: 28 }, 14], ['furnace', { rareconc: 1000 }, { rare: 500, slag: 500 }, 12],
  ['furnace', { iron: 950, nickel: 40, carbon: 10 }, { steel: 1000 }, 1.4], ['furnace', { titanium: 900, aluminium: 100 }, { tialloy: 1000 }, 3], ['furnace', { scrap: 1000 }, { steel: 980, slag: 20 }, 1.5],
  ['chem', { carbon: 860, hydrogen: 140 }, { polymer: 1000 }, 9], ['chem', { polymer: 400, carbon: 600 }, { composite: 1000 }, 20], ['chem', { carbon: 200, hydrogen: 30, oxygen: 170, sulfur: 100 }, { charge: 500 }, 6],
  ['mill', { steel: 1000 }, { plate: 960, scrap: 40 }, 0.8], ['mill', { steel: 1000 }, { bar: 990, scrap: 10 }, 0.6], ['mill', { copper: 1000 }, { wire: 1000 }, 1.2],
  ['fab', { plate: 600, bar: 400 }, { frame: 1000 }, 1], ['fab', { plate: 500, bar: 300, polymer: 200 }, { fluidics: 1000 }, 2], ['fab', { bar: 500, wire: 400, rare: 50, polymer: 50 }, { motor: 1000 }, 3], ['fab', { wire: 500, rare: 100, composite: 400 }, { coil: 1000 }, 5], ['fab', { silicon: 500, rare: 50, aluminium: 450 }, { optics: 1000 }, 8],
  ['chipfab', { silicon: 1000 }, { wafer: 600, grit: 400 }, 60], ['chipfab', { wafer: 50, copper: 20, rare: 5, polymer: 125 }, { chip: 200 }, 200],
  ['foundry', { bar: 800, charge: 200 }, { shell: 1000 }, 2], ['foundry', { steel: 700, tialloy: 200, rare: 100 }, { slug: 1000 }, 3], ['foundry', { charge: 500, frame: 250, chip: 20, motor: 80, hydrogen: 150 }, { missile: 1000 }, 6],
  ['foundry', { bar: 700, charge: 300 }, { heavy: 1000 }, 2], ['foundry', { charge: 600, frame: 200, chip: 10, motor: 70, hydrogen: 120 }, { torpedo: 1000 }, 6],
  ['chem', { rareconc: 1000 }, { uranium: 80, rare: 400, slag: 520 }, 6], ['fab', { uranium: 300, titanium: 700 }, { fuelrod: 1000 }, 4], ['farm', { water: 600, carbon: 400 }, { food: 1000 }, 8],
];
export const RECIPES = P.map(([machine, a, b, e], i) => ({ i, machine, e, in: Object.entries(a).map(([k, v]) => [RI[k], v]), out: Object.entries(b).map(([k, v]) => [RI[k], v]), main: RI[Object.keys(b)[0]], kg: Object.values(a).reduce((x, y) => x + y, 0) }));
export const RATE = { crusher: 160, separator: 140, electrolyser: 24, furnace: 60, chem: 14, mill: 60, fab: 26, chipfab: 1.4, foundry: 10, farm: 6 };   // kg of input a second, on the 40-to-1 clock

// a part's numbers below are for 4 m2 of structure; a part of any shape scales them by its area (sim/shape.js)
export const UNIT = 4;
export const MATS = [{ id: 'steel', hp: 1, m: 1, cost: 'frame', arm: 'plate' }, { id: 'titanium', hp: 1.15, m: 0.58, cost: 'tialloy', arm: 'tialloy' }, { id: 'composite', hp: 0.55, m: 0.26, cost: 'composite', arm: 'composite' }];

// function blocks. kg; hp in MJ the block takes before it breaks; cost as parts by weight (scaled to the mass); pw = MW drawn at full work
const D = {
  core: { n: 'bridge', kg: 4000, hp: 14, air: 1, crew: 2, wheel: 2.2e6, cost: { frame: 5, chip: 0.4, motor: 1, fluidics: 1 }, g: 'crew' },
  hull: { n: 'hull', kg: 2000, hp: 9, shape: 1, cost: { frame: 1 }, g: 'hull' },
  armor: { n: 'armour', kg: 9000, hp: 60, shape: 1, cost: { plate: 1 }, g: 'hull' },
  corridor: { n: 'corridor', kg: 1500, hp: 7, air: 1, cost: { frame: 1 }, g: 'crew' },
  quarters: { n: 'crew quarters', kg: 2600, hp: 7, air: 1, crew: 4, cost: { frame: 6, polymer: 2, fluidics: 1 }, g: 'crew' },
  life: { n: 'life support', kg: 3000, hp: 8, air: 1, pw: 0.5, life: 12, cost: { frame: 3, fluidics: 4, motor: 1, chip: 0.1 }, g: 'crew' },
  reactor: { n: 'fusion reactor', kg: 9000, hp: 22, gen: 160, wheel: 1e6, cost: { frame: 4, coil: 4, fluidics: 2, chip: 0.2 }, g: 'power' },
  battery: { n: 'battery', kg: 4000, hp: 9, store: 900, cost: { frame: 1, copper: 2, nickel: 1, polymer: 1 }, g: 'power' },
  radiator: { n: 'radiator', kg: 1200, hp: 4, rad: 420, cost: { aluminium: 2, fluidics: 1 }, g: 'power' },
  engine: { n: 'fusion engine', kg: 5000, hp: 18, dir: 1, F: 900e3, isp: 1.0e6, pw: 6, cost: { tialloy: 3, coil: 3, fluidics: 2, chip: 0.1 }, g: 'move' },
  rcs: { n: 'manoeuvring jets', kg: 800, hp: 6, rcs: 70e3, isp: 2500, cost: { frame: 1, fluidics: 2 }, g: 'move' },
  gyro: { n: 'gyroscope', kg: 3000, hp: 10, wheel: 7e6, pw: 2, cost: { motor: 3, frame: 1 }, g: 'move' },
  tankh: { n: 'hydrogen tank', kg: 900, hp: 7, tank: 0, cap: 1200, cost: { composite: 2, fluidics: 1 }, g: 'move' },
  tanko: { n: 'oxygen tank', kg: 900, hp: 7, tank: 1, cap: 4000, cost: { composite: 2, fluidics: 1 }, g: 'crew' },
  cargo: { n: 'cargo hold', kg: 1000, hp: 7, hold: 20000, cost: { frame: 1 }, g: 'mine' },
  collector: { n: 'collector', kg: 2000, hp: 7, grab: 95, pw: 2, cost: { coil: 2, frame: 1 }, g: 'mine' },
  laser: { n: 'mining laser', kg: 4000, hp: 9, wpn: 'mine', W: 70e6, range: 340, pw: 90, cost: { optics: 3, frame: 2, coil: 1, chip: 0.1 }, g: 'mine' },
  drill: { n: 'drill head', kg: 6000, hp: 30, dir: 1, wpn: 'drill', W: 120e6, range: 5, pw: 30, cost: { steel: 5, motor: 3, rare: 0.1 }, g: 'mine' },
  gun: { n: '30 mm turret', kg: 3500, hp: 12, wpn: 'gun', v: 1100, slug: 2.4, rof: 0.11, range: 2600, ammo: 'shell', pw: 1, cost: { steel: 3, motor: 2, chip: 0.1 }, g: 'fight' },
  rail: { n: 'railgun', kg: 9000, hp: 16, dir: 1, wpn: 'rail', v: 3200, slug: 14, rof: 2.4, range: 6000, ammo: 'slug', shot: 95, cost: { coil: 5, steel: 3, chip: 0.1 }, g: 'fight' },
  launcher: { n: 'missile launcher', kg: 4000, hp: 11, wpn: 'missile', rof: 3.2, range: 7000, ammo: 'missile', slugT: 260, cost: { frame: 3, motor: 1, chip: 0.2 }, g: 'fight' },
  beam: { n: 'war laser', kg: 7000, hp: 11, wpn: 'beam', W: 130e6, range: 1500, pw: 170, cost: { optics: 5, coil: 2, frame: 2, chip: 0.2 }, g: 'fight' },
  pdc: { n: 'point defence', kg: 1800, hp: 8, wpn: 'pdc', v: 1400, slug: 0.4, rof: 0.05, range: 900, ammo: 'shell', pw: 1, cost: { steel: 2, motor: 2, chip: 0.2 }, g: 'fight' },
  magazine: { n: 'magazine', kg: 1500, hp: 9, mag: 6000, cost: { plate: 1 }, g: 'fight' },
  crusher: { n: 'crusher', kg: 12000, hp: 20, mach: 'crusher', cost: { steel: 4, motor: 1 }, g: 'works' },
  separator: { n: 'separator', kg: 9000, hp: 14, mach: 'separator', cost: { frame: 3, motor: 1, coil: 0.5 }, g: 'works' },
  electrolyser: { n: 'electrolyser', kg: 8000, hp: 12, mach: 'electrolyser', cost: { nickel: 1, frame: 2, fluidics: 2 }, g: 'works' },
  furnace: { n: 'spin furnace', kg: 14000, hp: 24, mach: 'furnace', cost: { steel: 4, coil: 0.5, fluidics: 1 }, g: 'works' },
  chem: { n: 'chemical plant', kg: 9000, hp: 12, mach: 'chem', cost: { frame: 2, fluidics: 3 }, g: 'works' },
  mill: { n: 'rolling mill', kg: 14000, hp: 22, mach: 'mill', cost: { steel: 5, motor: 1 }, g: 'works' },
  fab: { n: 'parts works', kg: 10000, hp: 14, mach: 'fab', cost: { frame: 3, motor: 2, chip: 0.1 }, g: 'works' },
  chipfab: { n: 'chip line', kg: 9000, hp: 10, mach: 'chipfab', cost: { frame: 2, optics: 2, fluidics: 1 }, g: 'works' },
  foundry: { n: 'munitions works', kg: 10000, hp: 16, mach: 'foundry', cost: { steel: 3, motor: 1, frame: 1 }, g: 'works' },
  yard: { n: 'shipyard dock', kg: 12000, hp: 20, yard: 1400, pw: 20, cost: { frame: 5, motor: 2, chip: 0.1 }, g: 'works' },
  // the hive: grown, not built. Same mass, momentum and energy as everything else
  heart: { n: 'heart', kg: 9000, hp: 70, org: 1, wheel: 1.2e7, gen: 120, regen: 0.35 }, flesh: { n: 'flesh', kg: 3500, hp: 20, org: 1 }, shellb: { n: 'carapace', kg: 7000, hp: 48, org: 1 },
  gland: { n: 'spitter', kg: 4000, hp: 16, org: 1, wpn: 'spit', v: 420, slug: 30, rof: 1.5, range: 1500 }, sac: { n: 'gas sac', kg: 2500, hp: 14, org: 1, dir: 1, F: 620e3, isp: 1e9 }, brood: { n: 'brood pod', kg: 6000, hp: 26, org: 1 },
};
// what the first parts also need to say, now that people, lines and belts are real
const EX = { core: { post: 1, auto: 0.6, fam: 'command' }, hull: { fam: 'frames' }, armor: { fam: 'armour' }, corridor: { fam: 'passages' }, quarters: { fam: 'sleeping', bunk: 1 }, life: { fam: 'air plant', g: 'air' }, reactor: { fam: 'fusion', post: 1, auto: 0.7, cool: 0.2 }, battery: { fam: 'stores' }, radiator: { fam: 'radiators', g: 'heat', pipe: 0.7, cool: 0.5, Tmax: 2400 }, engine: { fam: 'main drives', post: 0.5, auto: 0.8, cool: 0.4, Tmax: 2300 }, rcs: { fam: 'side jets' }, gyro: { fam: 'turning' }, tankh: { fam: 'hydrogen tanks' }, tanko: { fam: 'oxygen tanks', g: 'air' }, cargo: { fam: 'holds', g: 'haul' }, collector: { fam: 'gathering' }, laser: { fam: 'mining beams', post: 0.4, auto: 0.75 }, drill: { fam: 'drills', post: 0.4, auto: 0.7 },
  gun: { fam: 'light guns', post: 0.5, auto: 0.6, bar: 2 }, rail: { fam: 'magnetic guns', post: 0.6, auto: 0.6 }, launcher: { fam: 'missiles', post: 0.4, auto: 0.8 }, beam: { fam: 'war beams', post: 0.5, auto: 0.7 }, pdc: { fam: 'point defence', g: 'guard', post: 0.2, auto: 0.9, bar: 3, spin: 1 }, magazine: { fam: 'magazines', belt: 60 },
  crusher: { fam: 'crushing' }, separator: { fam: 'separating' }, electrolyser: { fam: 'splitting water' }, furnace: { fam: 'smelting', Tmax: 2300 }, chem: { fam: 'chemistry' }, mill: { fam: 'forming' }, fab: { fam: 'making parts' }, chipfab: { fam: 'chips' }, foundry: { fam: 'munitions' }, yard: { fam: 'shipyard', post: 1, auto: 0.5 } };
for (const k in EX) Object.assign(D[k], D[k].mach ? { post: 0.6, auto: 0.5 } : {}, EX[k]);
for (const p of [...PARTS, ...LATER]) { if (D[p.id]) throw new Error('two parts called ' + p.id); D[p.id] = p; }
for (const k in D) { const d = D[k]; d.walk = !d.org && !!(d.air || d.gen || d.hold || d.mach || d.F || d.store || d.mag || d.wheel || d.yard || d.in); }
export const TYPES = Object.keys(D);
export const DEF = TYPES.map((id, i) => ({ ...D[id], i, id }));
export const T = Object.fromEntries(TYPES.map((k, i) => [k, i]));
export const GROUPS = [['hull', 'hull'], ['move', 'movement'], ['power', 'power'], ['heat', 'heat'], ['crew', 'crew'], ['air', 'air'], ['haul', 'cargo and transport'], ['mine', 'mining'], ['fight', 'weapons'], ['guard', 'defence and sensing'], ['works', 'factory']];
export const MAT_BLOCK = new Set([T.hull, T.armor]);
export function blockKg(t, k = 1, m = 0) { const d = DEF[t]; return d.kg * k * (d.shape ? MATS[m].m : 1); }
export function blockHp(t, k = 1, m = 0) { const d = DEF[t]; return d.hp * k * (d.shape ? MATS[m].hp : 1); }
export function blockCost(t, k = 1, m = 0) {      // [resource index, kg], adding up to the part's mass
  const d = DEF[t], kg = blockKg(t, k, m); if (!d.cost) return [];
  if (d.shape) return [[RI[t === T.armor ? MATS[m].arm : MATS[m].cost], kg]];
  const w = Object.values(d.cost).reduce((a, b) => a + b, 0); return Object.entries(d.cost).map(([c, v]) => [RI[c], kg * v / w]);
}
// a design is a list of [function, polygon, metal, direction]. These are made by frames and rings, not by squares.
const f = (t, m = 0) => [T[t], m], bk = Math.PI;
const fix = L => L.map(q => [q[0], round3(q[1]), q[2] || 0, q[3] || 0]);
// put a shape on an edge; if it would run into something, try it smaller and slid along, and leave it off if it never fits
const add = (L, i, e, shape, se, t, o = {}) => { const E = edge(L[i][1], e), S = LIB.find(q => q.id === shape).p, n = S.length / 2; for (const k of [1, 0.85, 0.7, 0.55]) for (const sl of [o.s || 0, 1, -1]) for (let q = 0; q < n; q++) { const P = snapTo(E, S, (se + q) % n, sl, (o.k || 1) * k); if (L.some(z => overlap(z[1], P) > 0.08)) continue; const M = mirror(P); if (!o.one && overlap(P, M) > 0.08) continue; L.push([T[t], P, o.m || 0, o.r || 0]); if (!o.one) L.push([T[t], M, o.m || 0, -(o.r || 0)]); return L; } return L; };
const outer = (L, x, y) => { let b = 0, be = 0, bd = 1e9; L.forEach((q, i) => { for (let e = 0; e < q[1].length / 2; e++) { const E = edge(q[1], e), d = Math.hypot(E.mx - x, E.my - y); if (d < bd) { bd = d; b = i; be = e; } } }); return [b, be]; };
const on = (L, x, y, shape, se, t, o) => { const [i, e] = outer(L, x, y); return add(L, i, e, shape, se, t, o); };
const table = (rows) => (i, j) => { const n = rows[j] && rows[j][i]; return n ? f(...(Array.isArray(n) ? n : [n])) : null; };
function prospector() {
  const x = [-9, -6.4, -3.8, -1.2, 1.6, 4.2, 6.6, 9.6], h = [3.2, 5.2, 7, 7.6, 7.2, 5.8, 4, 1.3];
  const L = ribs(x, h, [0, 0.27, 0.56, 0.82, 1], [0, -0.05, -0.28, -0.75, -1.15], table([['gyro', 'reactor', 'corridor', 'life', 'quarters', 'core', 'collector'], ['frozen_fuel_tank', 'frozen_fuel_tank', 'battery', 'corridor', 'cargo', 'cargo', 'hull'], ['engine', 'radiator', 'tanko', 'laser', 'gun', 'hull', null], [null, 'hull', 'launcher', 'rcs', 'hull', null, null]]));
  on(L, 9.6, 0, 'spike', 0, 'hull', { one: 1, k: 0.62 }); on(L, -4.8, 6.8, 'fin', 0, 'hull', { m: 1, k: 0.9 }); return L;
}
function miner() { return ribs([-7, -4.6, -2, 1, 4, 6.4], [2.4, 3.6, 4.4, 4.4, 3.4, 2], [0, 0.45, 1], [0, -0.1, -0.5], table([['tankh', 'reactor', 'core', 'cargo', 'collector'], ['engine', 'radiator', 'cargo', 'cargo', 'laser']])).concat([[T.rcs, [-2, 4.4 + 0, -4.4, 3.4, -3.6, 4.6], 0]].slice(1)); }
// a ship made of fuel: nine tenths of it is frozen hydrogen and antimatter, and it can come close to the speed of light
function lance() { const x = Array.from({ length: 15 }, (_, i) => -30 + i * 4.2), h = x.map((_, i) => i < 11 ? 5.2 : 5.2 - (i - 10) * 1.05), T1 = ['reactor', ...Array(9).fill('frozen_fuel_tank'), 'corridor', 'quarters', 'life', 'core'], T2 = ['antimatter_beam_drive', ...Array(9).fill('frozen_fuel_tank'), 'radiator', 'rcs', 'tanko', 'magnetic_shield']; return ribs(x, h, [0, 0.5, 1], [0, 0, -0.1], table([T1, T2])); }
function hauler() { return ribs([-10, -7.4, -4, 0, 4, 7, 9.4], [2.6, 3.8, 4.6, 4.6, 4.4, 3, 1.6], [0, 0.4, 1], [0, -0.05, -0.3], table([['tankh', 'reactor', 'cargo', 'cargo', 'cargo', 'core'], ['engine', 'radiator', 'cargo', 'cargo', 'cargo', 'rcs']])); }
function wasp() { const L = ribs([-5.6, -3.2, -0.8, 1.8, 4.6], [2.2, 3.2, 3.4, 2.6, 0.7], [0, 0.42, 1], [0, -0.15, -1.1], table([['tankh', 'reactor', 'core', 'magazine'], ['engine', 'gyro', 'gun', ['armor', 1]]])); on(L, -3.6, 3.6, 'blade', 0, 'hull', { m: 1, k: 0.75 }); return L.filter(q => area(q[1]) > 0.3); }
function lancer() { const L = ribs([-15, -11.8, -8.6, -5.2, -1.6, 2.4, 6.6, 10.6, 14.4], [3.6, 5.6, 7, 7.4, 6.8, 6, 5, 3.6, 1.2], [0, 0.24, 0.52, 0.78, 1], [0, 0, -0.2, -0.55, -1], table([['gyro', 'reactor', 'reactor', 'corridor', 'core', 'quarters', 'magazine', 'rail'], ['frozen_fuel_tank', 'frozen_fuel_tank', 'battery', 'life', 'corridor', 'magazine', 'tanko', ['armor', 1]], ['engine', 'radiator', 'radiator', 'gun', 'pdc', 'launcher', ['armor', 1], null], [null, 'hull', 'rcs', ['armor', 1], ['armor', 1], 'armor', null, null]])); on(L, -9.6, 7, 'fin', 0, 'hull', { m: 1, k: 1.3 }); return L; }
function bastion() { const x = [-24, -19.6, -15, -10.4, -5.6, -0.6, 4.8, 10.4, 16, 21, 25], L = ribs(x, [5, 8.4, 10.6, 11.8, 12, 11.4, 10.2, 8.8, 7, 4.6, 1.4], [0, 0.16, 0.34, 0.54, 0.75, 1], [0, 0, -0.08, -0.22, -0.45, -0.8], table([['gyro', 'reactor', 'reactor', 'corridor', 'core', 'quarters', 'corridor', 'magazine', 'rail', 'armor'], ['frozen_fuel_tank', 'frozen_fuel_tank', 'reactor', 'life', 'corridor', 'corridor', 'quarters', 'magazine', 'rail', 'armor'], ['engine', 'frozen_fuel_tank', 'battery', 'battery', 'magazine', 'tanko', 'beam', 'hull', 'armor', null], ['engine', 'radiator', 'radiator', 'gun', 'launcher', 'gun', 'pdc', 'armor', 'armor', null], [null, 'hull', 'rcs', 'pdc', 'armor', 'armor', 'armor', 'armor', null, null]])); on(L, -17.5, 9.6, 'fin', 0, 'hull', { m: 1, k: 2.2 }); on(L, 25, 0, 'spike', 0, 'armor', { one: 1, k: 1.5 }); return L; }
function platform() { const L = rings([2.4, 5.6, 7.6], [6, 6], (r, i) => r ? f(i % 2 ? 'radiator' : 'hull') : f(i === 1 || i === 4 ? 'reactor' : 'cargo'), T.core, 0); const i = L.length - 2; add(L, i, 1, 'spike', 0, 'drill', { one: 1, k: 1.5, r: -Math.PI / 2 }); for (const a of [-1, 1]) { const [q, e] = outer(L, a * 6, -5); add(L, q, e, 'spike', 0, 'drill', { one: 1, k: 1.2, r: -Math.PI / 2 }); } return L; }
function relay() { const L = rings([1.6, 3.4], [4], (r, i) => f(['relay_transponder', 'solar_film', 'battery', 'solar_film'][i]), T.core, 0); return L; }
function den() { return rings([2.6, 6, 9.6, 12.4], [8, 8, 16], (r, i) => r === 0 ? f(i % 2 ? 'corridor' : i % 4 ? 'reactor' : 'quarters') : r === 1 ? f(i % 4 === 0 ? 'magazine' : i % 4 === 1 ? 'life' : i % 4 === 2 ? 'gun' : 'launcher') : f(i % 4 === 0 ? 'pdc' : i % 4 === 2 ? 'radiator' : 'armor'), T.core, Math.PI / 8); }
function station() {
  const W1 = ['corridor', 'life', 'corridor', 'quarters', 'corridor', 'life', 'corridor', 'quarters', 'corridor', 'sick_bay', 'galley', 'quarters'], W2 = ['reactor', 'furnace', 'mill', 'reactor', 'chem', 'fab', 'reactor', 'furnace', 'chipfab', 'reactor', 'foundry', 'crusher'], W3 = ['crusher', 'separator', 'separator', 'electrolyser', 'electrolyser', 'furnace', 'furnace', 'mill', 'fab', 'fab', 'battery', 'reactor', 'cargo', 'cargo', 'beam_mill', 'tankh', 'tankh', 'tanko', 'tanko', 'cargo', 'cargo', 'crusher', 'reactor', 'separator'], W4 = i => ({ 0: 'high_gain_dish', 6: 'repair_robots', 12: 'great_radar', 18: 'porter_robots' })[i] || ['hull', 'radiator', 'cargo', 'pdc', 'cargo', 'radiator', 'hull', 'radiator', 'cargo', 'gun', 'cargo', 'radiator'][i % 12];
  const L = rings([3.6, 8, 14, 20.5, 25], [12, 12, 24, 24], (r, i) => f(r === 0 ? W1[i] : r === 1 ? W2[i] : r === 2 ? W3[i] : W4(i)), T.core, Math.PI / 24);
  for (const s of [1, -1]) { let [i, e] = outer(L, 26 * s, 0); for (const [sh, k] of [['slab', 2.2], ['taper', 2.2], ['hexagon', 1.6]]) { add(L, i, e, sh, 0, 'yard', { one: 1, k }); i = L.length - 1; e = outer([L[i]], 60 * s, 0)[1]; } }
  for (const s of [1, -1]) { const [i, e] = outer(L, 0, 26 * s); let E = edge(L[i][1], e); for (let k = 0; k < 4; k++) { const P = snapTo(E, LIB[2].p, 1, 0, 1.6); L.push([k % 2 ? T.radiator : T.hull, P, 1, 0]); let b = 0, bd = -1; for (let q = 0; q < P.length / 2; q++) { const Z = edge(P, q), d = Z.my * s; if (d > bd) { bd = d; b = q; } } E = edge(P, b); } L.push([T.pdc, snapTo(E, LIB.find(q => q.id === 'octagon').p, 0, 0, 0.8), 0, 0]); }
  return L;
}
const mk = (name, role, L) => ({ name, role, blocks: fix(L) });
// every design is a seed: laid out the first time somebody asks for it
const WORKS = ['crusher', 'separator', 'electrolyser', 'furnace', 'chem', 'mill', 'fab', 'chipfab', 'foundry'];
export const SEEDS = {
  prospector: [{ trade: 'home', form: 'villa', seed: 151, mix: { heron: 1, halo: 0.6 } }, 'Prospector', 'player'], miner: [{ trade: 'mine', form: 'tug', seed: 21, crew: 4 }, 'Mule miner', 'miner'], hauler: [{ trade: 'haul', form: 'freighter', seed: 33 }, 'Ox hauler', 'hauler'], fighter: [{ trade: 'guard', form: 'tug', seed: 47, mix: { manta: 1, lance: 0.5 } }, 'Wasp', 'escort'],
  frigate: [{ trade: 'war', form: 'lance', seed: 58, crew: 16 }, 'Lancer frigate', 'escort'], cruiser: [{ trade: 'war', form: 'twins', seed: 71, crew: 40 }, 'Bastion cruiser', 'escort'], destroyer: [{ trade: 'war', form: 'lance', seed: 18, crew: 10 }, 'Halberd destroyer', 'escort'], station: [{ trade: 'works', form: 'factory', seed: 26, steps: [...WORKS, 'yard'], crew: 30 }, 'Anchorage', 'station'], platform: [{ trade: 'works', form: 'factory', seed: 11, steps: ['crusher', 'separator', 'furnace'], crew: 8, size: 0.85 }, 'Mining platform', 'platform'], outpost: [{ trade: 'fort', form: 'fort', seed: 12, crew: 20 }, 'Raider den', 'base'],
  tanker: [{ trade: 'haul', form: 'tanker', seed: 3 }, 'Pelican tanker', 'hauler'], wheel: [{ trade: 'town', form: 'wheel', seed: 8, crew: 26 }, 'Long Summer', 'liner'], whale: [{ trade: 'town', form: 'whale', seed: 4, crew: 60 }, 'Leviathan', 'liner'], manta: [{ trade: 'home', form: 'manta', seed: 6, crew: 10 }, 'Manta yacht', 'liner'], cluster: [{ trade: 'home', form: 'cluster', seed: 10, crew: 10 }, 'Foam house', 'liner'], carrier: [{ trade: 'war', form: 'carrier', seed: 7, crew: 30 }, 'Hornet carrier', 'escort'], ell: [{ trade: 'war', form: 'ell', seed: 14, crew: 18, nukes: 1 }, 'Halberd missile ship', 'escort'], ark: [{ trade: 'town', form: 'wheel+freighter', seed: 28, crew: 24 }, 'Ark', 'hauler'], shipyard: [{ trade: 'yard', form: 'shipyard', seed: 16 }, 'Cradle yard', 'station'], factory: [{ trade: 'works', form: 'factory', seed: 17, steps: WORKS }, 'Foundry one', 'station'], fort: [{ trade: 'fort', form: 'fort', seed: 18 }, 'Bulwark', 'base'], drone: [{ trade: 'drone', form: 'drone', seed: 19 }, 'Gnat drone', 'escort'],
};
export const DESIGNS = { relay: mk('Relay satellite', 'relay', relay()), lance: mk('Lance', 'escort', lance()) };
const lazy = (k, o, name, role) => { let d = null; Object.defineProperty(DESIGNS, k, { enumerable: true, configurable: true, get: () => d || (d = shipOf(T, o, name, role, DEF)), set: v => { d = v; } }); };
for (const k in SEEDS) lazy(k, ...SEEDS[k]);
// a ship nobody has seen before: any seed, any trade, any two forms joined
export const design = (o, name = 'No name', role = 'escort') => shipOf(T, o, name, role, DEF);
for (const d of DEF) if (d.wpn === 'missile') d.range *= 30;     // in vacuum a missile flies until it is empty
 void bk;
export const LOAD = { shell: 0.45, slug: 0.3, missile: 0.25, heavy: 0.4, torpedo: 0.3 };          // how a magazine is shared, by weight, among what the ship's guns eat
