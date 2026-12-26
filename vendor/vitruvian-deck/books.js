// The books: each says what one kind of ship wants. A ship is made from one book, or from several that are argued together by weight.
// Lengths are metres. Numbers without a unit are shares from 0 to 1.
//  lead    how large the main room is against what the crew needs       ring   the walk round it        petals  rooms that lean on the walk
//  loop    the spine parts in two round a room and closes again         pearl  rooms along the spine    long    how far they stand apart
//  wing    reach of the crescents that carry fuel and guns               sweep  how far they lean back   prow    how long the nose is
//  soft    how much the hull flows from one form into the next          bare   rooms with a wall to the stars instead of armour
//  hull    how much stands between the rooms and space                   drives how many                  round   circle (1) or long oval (0)
export const BOOKS = {
  halo:    { lead: 1.25, ring: 1, petals: 1.0, loop: 0.2, pearl: 0.4, long: 0.8, wing: 0.25, sweep: 0.2, prow: 0.35, soft: 5.5, bare: 0.95, hull: 2.2, drives: 2, round: 1.0 },
  whale:   { lead: 0.95, ring: 0.6, petals: 0.5, loop: 0.8, pearl: 1.0, long: 1.1, wing: 0.15, sweep: 0.6, prow: 0.9, soft: 9.0, bare: 0.45, hull: 3.4, drives: 1, round: 0.55 },
  manta:   { lead: 1.05, ring: 1, petals: 0.7, loop: 0.4, pearl: 0.4, long: 0.7, wing: 1.0, sweep: 0.75, prow: 0.3, soft: 7.5, bare: 0.55, hull: 2.6, drives: 4, round: 0.8 },
  heron:   { lead: 0.8, ring: 0.8, petals: 0.8, loop: 1.0, pearl: 0.8, long: 1.35, wing: 0.55, sweep: 0.3, prow: 1.2, soft: 4.0, bare: 0.7, hull: 1.8, drives: 2, round: 0.7 },
  lance:   { lead: 0.7, ring: 0.4, petals: 0.2, loop: 0.3, pearl: 0.7, long: 1.1, wing: 0.7, sweep: 0.9, prow: 1.5, soft: 5.0, bare: 0.1, hull: 4.4, drives: 3, round: 0.5 },
  seed:    { lead: 1.0, ring: 0.9, petals: 1.0, loop: 0.1, pearl: 0.1, long: 0.6, wing: 0.0, sweep: 0.2, prow: 0.6, soft: 8.0, bare: 0.7, hull: 2.6, drives: 1, round: 0.9 },
};
// what each trade must have aboard. petals: rooms round the ring, in order of need. pearls: fore and aft of it. fill: shares of the space between
export const TRADES = {
  home:  { crew: 8,  petals: ['cabin', 'cabin', 'kitchen', 'bath', 'cabin', 'cabin', 'study', 'med', 'cabin', 'gym'], fore: ['garden', 'bridge'], aft: ['works', 'reactor'], fill: { fuel: 40, oxygen: 8, hold: 16, battery: 7, air: 6, gyro: 5, tractor: 4 }, arms: ['cutter', 'gun', 'missile'], pace: 1 },
  haul:  { crew: 6,  petals: ['cabin', 'kitchen', 'cabin', 'bath', 'cabin', 'gym'], fore: ['bridge'], aft: ['hold', 'hold', 'reactor'], fill: { fuel: 30, hold: 44, oxygen: 6, battery: 5, air: 5, gyro: 4 }, arms: ['point'], pace: 0.9 },
  mine:  { crew: 6,  petals: ['cabin', 'kitchen', 'bath', 'cabin', 'med', 'cabin'], fore: ['bridge'], aft: ['hold', 'works', 'reactor'], fill: { fuel: 30, hold: 30, oxygen: 6, battery: 8, air: 5, gyro: 5, tractor: 9 }, arms: ['cutter', 'cutter'], pace: 0.9 },
  town:  { crew: 60, petals: [], fore: [], aft: [], fill: { fuel: 30, hold: 26, oxygen: 8, battery: 8, air: 8, gyro: 5, shield: 3 }, arms: ['point', 'point', 'missile'], pace: 0.8 },
  base:  { crew: 40, petals: [], fore: [], aft: [], fill: { hold: 36, battery: 12, oxygen: 8, air: 8, fuel: 18, gyro: 5 }, arms: ['point', 'gun', 'missile'], pace: 0.8 },
  works: { crew: 24, petals: [], fore: [], aft: [], fill: { hold: 44, battery: 14, oxygen: 8, air: 8, fuel: 14, gyro: 4 }, arms: ['point', 'point'], pace: 0.8 },
  yard:  { crew: 30, petals: [], fore: [], aft: [], fill: { hold: 46, battery: 12, oxygen: 8, air: 8, fuel: 16, gyro: 4 }, arms: ['point', 'point', 'missile'], pace: 0.8 },
  fort:  { crew: 30, petals: [], fore: [], aft: [], fill: { ammo: 26, battery: 20, hold: 14, oxygen: 7, air: 7, fuel: 10, shield: 8, gyro: 4 }, arms: ['gun', 'rail', 'missile', 'point', 'beam', 'gun', 'missile'], pace: 1.2, steel: 1 },
  drone: { crew: 0,  petals: [], fore: [], aft: [], fill: { fuel: 60, battery: 20 }, arms: ['gun'], pace: 1.6 },
  guard: { crew: 3,  petals: ['cabin', 'kitchen', 'ammo'], fore: ['bridge'], aft: ['reactor'], fill: { fuel: 42, oxygen: 6, battery: 10, ammo: 12, air: 6, gyro: 8 }, arms: ['gun', 'gun', 'missile'], pace: 1.5, steel: 0.35 },
  war:   { crew: 24, petals: ['bunks', 'kitchen', 'med', 'bunks', 'ammo', 'bath', 'bunks', 'gym', 'cabin', 'cabin'], fore: ['ammo', 'combat', 'bridge'], aft: ['works', 'reactor', 'reactor'], fill: { fuel: 34, oxygen: 6, battery: 10, ammo: 14, air: 6, gyro: 5, shield: 4 }, arms: ['rail', 'gun', 'gun', 'point', 'missile', 'missile', 'beam'], pace: 1.1, steel: 0.75 },
};
const lerp = (a, b, t) => a + (b - a) * t;
// Numbers meet in between by weight, and every ship leans a little its own way. The heaviest book is the one that leads
export function merge(mix, R, own = 0.16) { const out = {}, W = Object.values(mix).reduce((a, b) => a + b, 0) || 1; for (const k in BOOKS.halo) { let v = 0; for (const b in mix) v += BOOKS[b][k] * mix[b] / W; out[k] = Math.max(0, v * lerp(1 - own, 1 + own, R())); } return out; }
export function anyMix(R) { const K = Object.keys(BOOKS), a = K[Math.floor(R() * K.length)], b = K[Math.floor(R() * K.length)], c = K[Math.floor(R() * K.length)], m = { [a]: 1 }; m[b] = (m[b] || 0) + R() * 0.9; if (R() < 0.4) m[c] = (m[c] || 0) + R() * 0.6; return m; }
