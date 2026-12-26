// sim/rounds: a missile, a torpedo or a nuke is a very small ship. It is put together from the same list of parts as the big ones: a seeker
// (a radar or a heat telescope), a computer, a link home, a battery, a warhead in its magazine, armour round it, decoys, tanks, side jets
// and an engine. What it can do follows from what is in it, and it loses exactly that when the part is shot away.
import { DEF, T } from './data.js';
import { rng } from './util.js';
export const JOB = { seek: 1, brain: 2, link: 4, power: 8, charge: 16, lure: 32, tank: 64, jets: 128, drive: 256, skin: 512 };
const G0 = 9.81, DENS = 1500, made = new Map();
const SEEK = ['heat_seeker_head', 'fire_control_radar', 'phased_array_radar', 'infrared_telescope'], DRIVE = [['hydrogen_oxygen_rocket', 440], ['aerospike_rocket', 455], ['landing_rocket', 430]], LINK = ['laser_link', 'ship_radio', 'high_gain_dish'], RACK = ['decoy_launcher', 'dazzler'];
// t: number of the weapon that fires it, seed: whose make it is. The same two numbers always give the same round, on every machine
export function round(t, seed = 0) {
  const key = t + ':' + (seed %= 4096), had = made.get(key); if (had) return had; const d = DEF[t], R = rng(t * 7919 + seed * 104729 + 17), pick = L => L[Math.floor(R() * L.length)], m = d.slugT || 260, big = m > 700, nuke = !!d.nuke, tough = R() < (big ? 0.75 : 0.35) || nuke, smart = big || R() < 0.6, lures = big ? 2 + Math.floor(R() * 5) : R() < 0.35 ? 2 : 0, eng = pick(DRIVE), parts = [];
  const put = (job, id, share, o = {}) => { if (T[id] === undefined || share <= 0) return; const q = DEF[T[id]]; parts.push({ job, t: T[id], n: q.n, kg: m * share, hp: (0.35 + (q.hp || 8) / 40) * Math.cbrt(m * share / 20), ...o }); };
  const dry = { seek: 0.045 + R() * 0.03, brain: smart ? 0.04 : 0.02, link: big || R() < 0.5 ? 0.015 : 0, power: 0.03, charge: nuke ? 0.26 : 0.17 + R() * 0.12, lure: lures * 0.012, jets: 0.03 + R() * 0.03, drive: 0.09 + R() * 0.04, skin: tough ? 0.1 + R() * 0.07 : 0.03 }, fore = R() < 0.5 ? dry.jets * 0.4 : 0, used = Object.values(dry).reduce((a, b) => a + b, fore), fuel = Math.min(1 - used, 0.72); dry.charge += Math.max(0, 1 - used - fuel);
  put('seek', pick(SEEK), dry.seek); put('brain', smart ? 'combat_centre' : 'laser_rangefinder', dry.brain); put('link', pick(LINK), dry.link); put('jets', 'cold_gas_jets', fore); put('charge', 'magazine', dry.charge, { nuke }); put('power', 'battery', dry.power); put('lure', pick(RACK), dry.lure); put('tank', 'tankh', fuel * 0.55, { fuel: 1 }); put('tank', 'tanko', fuel * 0.45, { fuel: 1 }); put('jets', big ? 'hydrolox_verniers' : 'rcs', dry.jets); put('drive', eng[0], dry.drive);
  // real sizes: a tube as long as its mass needs, every part as long as its share
  const slim = nuke ? 7 : big ? 9 + R() * 3 : 11 + R() * 5, D = Math.cbrt(m / DENS / (Math.PI / 4 * slim)), vol = q => q.kg / (q.fuel ? 700 : q.job === 'charge' ? 2600 : q.job === 'drive' ? 1100 : 1900), all = parts.reduce((a, q) => a + vol(q), 0), L = D * slim; let x = L / 2; for (const q of parts) { q.len = L * vol(q) / all; q.x1 = x; x -= q.len; q.x0 = x; }
  const ve = eng[1] * G0, dv = ve * Math.log(1 / (1 - fuel)), acc = d.acc || 210, r = { t, seed, m, parts, fuel: m * fuel, ve, dv, F: m * acc, len: L, rad: D / 2, skin: m * dry.skin, flute: R() < 0.4, bands: 1 + Math.floor(R() * 3), hue: R(), vanes: R() < 0.7 ? 3 + Math.floor(R() * 2) * 1 : 0, smart: smart ? 0.5 + R() * 0.5 : 0, link: dry.link > 0, lures, hard: m * dry.skin / (Math.PI * D * L * 7850), turn: (d.turn || 4) * (0.85 + dry.jets * 5), boom: (d.boom || 1600) * (nuke ? 1 : dry.charge / 0.23), nuke, n: `${parts.length} parts, ${(m).toFixed(0)} kg, ${(dv / 1e3).toFixed(1)} km/s` }; made.set(key, r); if (made.size > 4000) made.delete(made.keys().next().value); return r;
}
export const lost = (q, job) => ((q.gone || 0) & JOB[job]) !== 0;
// a bullet meets the round. along: where on its length, -1 tail to 1 nose. Returns 'off' glanced off, 'hurt', 'dead' or 'blow'
export function strikeRound(q, r, J, along, rnd) {
  const skin = r.hard * 1000, need = 9e3 * skin * skin * Math.sqrt(r.m / 260); if (J < need) { q.dent = (q.dent || 0) + J / need; if (q.dent < 1) return ['off', null]; q.dent = 0; } J -= need * 0.7; const x = along * r.len / 2; let p = r.parts.find(o => x <= o.x1 && x >= o.x0) || r.parts[0]; if (q.gone & JOB[p.job]) p = r.parts[Math.min(r.parts.length - 1, r.parts.indexOf(p) + 1)];
  q.gone = (q.gone || 0) | JOB[p.job]; q.holes = (q.holes || 0) + 1; if (p.job === 'charge') return [r.nuke || rnd > 0.55 ? 'dead' : 'blow', p]; if (p.fuel) { q.kg = Math.min(q.kg, r.fuel * 0.15); if (rnd < 0.45) return ['dead', p]; } if (p.job === 'drive') q.kg = 0; if (J > 2.5e6 * Math.cbrt(r.m / 260) || q.holes > 3 + r.m / 400) return ['dead', p]; return ['hurt', p];
}
