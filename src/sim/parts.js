// sim/parts: the catalogue. A family says what a kind of part does; each row under it is a real way of doing that job, with what it
// costs in mass, power, heat, people and materials. Numbers are for 4 m2 of structure and scale with the area of whatever shape you
// draw. APPEND ONLY: a save keeps a part as its place in this list, so new rows go at the end of LATER, never in the middle.
//
// what a part may carry, besides the fields in data.js
//  post   people it takes to run it        auto   share of its work it does with nobody there
//  wire   MW through a metre of seam       pipe   MW per kelvin through a metre of seam     belt  kg/s through a metre of seam
//  Tmax   K before it takes harm           cp     heat it soaks up, times plain steel       cool  MW per kelvin into the ship's loop
//  burn   { resource: kg per MJ } it eats to make power      rods  runs on fuel rods        trickle  makes power with no fuel at all
//  boom   MJ in each shell                 bar    barrels      prox  m, bursts near things  acc, turn  how a missile flies
//  vb vs vx  how much of a beam, a slug, a blast it lets through          metal  which metal in sim/lattice it breaks like
//  bunk meal med fun wash gym suit fire grow scrub o2gen  what the room does for the people aboard
//  bots   [kind, how many] machines that live here           fast  how much quicker people move through it
//  aim    share of gun scatter removed     see  m of radar     jam  chance a second a missile loses the ship
//  look, in  the generators in belt/model that draw it from outside and within
const F = [];
const fam = (g, name, base, rows) => { for (const [n, o = {}, id] of rows) F.push({ id: id || n.replace(/[^a-z0-9]+/gi, '_').toLowerCase(), n, fam: name, g, ...base, ...o }); };
const ROOM = { air: 1, kg: 2400, hp: 7, cost: { frame: 5, polymer: 2, fluidics: 1 } };

// ---- structure -------------------------------------------------------------------------------------------------------
fam('hull', 'frames', { kg: 1400, hp: 8, cost: { frame: 1 }, look: 'truss', wire: 20 }, [
  ['open truss', { kg: 700, hp: 5, metal: 'frame' }], ['box girder', { kg: 2600, hp: 14, metal: 'steel' }], ['keel beam', { kg: 5200, hp: 30, metal: 'plate', cost: { bar: 2, frame: 1 } }], ['titanium lattice', { kg: 520, hp: 7, metal: 'titanium', cost: { tialloy: 1 } }],
  ['carbon tube frame', { kg: 260, hp: 4, metal: 'composite', cost: { composite: 1 } }], ['honeycomb panel', { kg: 600, hp: 5, look: 'panel', cost: { aluminium: 2, composite: 1 } }], ['foam-filled hull', { kg: 1500, hp: 11, look: 'panel', cost: { plate: 3, polymer: 1 }, vx: 0.7 }],
  ['spring frame', { kg: 1900, hp: 10, metal: 'spring', cost: { bar: 3, polymer: 1 } }], ['shock mount', { kg: 2200, hp: 12, metal: 'spring', vx: 0.55, cost: { bar: 2, polymer: 1 } }], ['bulkhead', { kg: 3600, hp: 22, metal: 'plate', look: 'panel', cost: { plate: 1 } }],
  ['fairing', { kg: 420, hp: 3, look: 'panel', metal: 'titanium', cost: { aluminium: 1 } }], ['landing leg', { kg: 1800, hp: 14, look: 'leg', metal: 'spring', cost: { bar: 2, motor: 1 } }],
]);
fam('hull', 'armour', { kg: 9000, hp: 60, metal: 'plate', cost: { plate: 1 }, look: 'plate', wire: 4 }, [
  ['face-hardened plate', { kg: 9400, hp: 74, metal: 'brittle', vs: 0.8 }], ['nickel-iron slab', { kg: 13000, hp: 52, cost: { nickeliron: 1 }, metal: 'iron', look: 'slab' }], ['slag brick', { kg: 7000, hp: 26, cost: { slag: 1 }, metal: 'brick', look: 'slab', vb: 0.6 }],
  ['rubble bags', { kg: 6400, hp: 20, cost: { silicate: 9, polymer: 1 }, metal: 'brick', look: 'slab', vx: 0.5 }], ['ice armour', { kg: 3700, hp: 12, cost: { ice: 1 }, metal: 'brick', look: 'slab', vb: 0.35, cp: 4 }], ['ceramic tile', { kg: 3900, hp: 40, cost: { silicon: 2, carbon: 1 }, metal: 'brittle', look: 'tile', vs: 0.65 }],
  ['boron carbide', { kg: 2700, hp: 42, cost: { carbon: 3, rare: 1 }, metal: 'brittle', look: 'tile', vs: 0.6 }], ['spaced shield', { kg: 2600, hp: 24, cost: { plate: 2, aluminium: 1 }, look: 'spaced', split: 6, vs: 0.7, vx: 0.6 }], ['reactive armour', { kg: 6000, hp: 34, cost: { plate: 3, charge: 1 }, look: 'tile', vx: 0.3, vs: 0.8 }],
  ['ablative coat', { kg: 3200, hp: 22, cost: { composite: 1, polymer: 2 }, metal: 'composite', vb: 0.25 }], ['mirror plate', { kg: 5200, hp: 30, cost: { aluminium: 2, optics: 1 }, look: 'mirror', vb: 0.3 }], ['heavy metal armour', { kg: 21000, hp: 128, cost: { rare: 1, plate: 2 }, metal: 'plate', vs: 0.85 }],
  ['nanotube weave', { kg: 900, hp: 26, cost: { composite: 1 }, metal: 'weave', look: 'panel', vs: 0.75 }], ['bar cage', { kg: 1500, hp: 12, cost: { bar: 1 }, look: 'cage', vx: 0.45 }], ['laminate armour', { kg: 8200, hp: 66, cost: { plate: 3, composite: 1, silicon: 1 }, look: 'tile', vs: 0.7, vb: 0.7, vx: 0.7 }],
]);
fam('hull', 'glass and light', { kg: 1500, hp: 5, cost: { silicon: 3, frame: 2 }, look: 'window', in: 'gallery', air: 1 }, [
  ['window gallery', { fun: 1 }], ['observation dome', { fun: 3, kg: 1900, look: 'dome' }], ['bay window', { fun: 2, kg: 1700 }], ['armoured glass', { kg: 4200, hp: 26, fun: 1, cost: { silicon: 4, polymer: 1 } }],
]);

// ---- movement --------------------------------------------------------------------------------------------------------
fam('move', 'main drives', { kg: 5000, hp: 18, dir: 1, look: 'engine', in: 'engine', post: 0.5, auto: 0.8, cool: 0.4, Tmax: 2300, cost: { tialloy: 3, coil: 3, fluidics: 2, chip: 0.1 } }, [
  ['fusion torch', { F: 1.7e6, isp: 4.5e5, pw: 14, kg: 7600 }], ['fusion cruiser drive', { F: 520e3, isp: 2.1e6, pw: 9, kg: 6200 }], ['pulse drive', { F: 1.3e6, isp: 7e5, pw: 30, kg: 8800, bell: 'plate' }], ['solid core nuclear rocket', { F: 340e3, isp: 900, pw: 1, kg: 3200, rods: 1, cost: { steel: 3, fuelrod: 0.3, fluidics: 2 } }],
  ['gas core nuclear rocket', { F: 760e3, isp: 2500, pw: 3, kg: 6400, rods: 1, cost: { tialloy: 3, fuelrod: 0.4, fluidics: 2 } }], ['hydrogen-oxygen rocket', { F: 2.1e6, isp: 450, ox: 5.5, pw: 0.2, kg: 1100, auto: 1, cost: { tialloy: 2, fluidics: 2 } }],
  ['aerospike rocket', { F: 1.9e6, isp: 462, ox: 5.5, pw: 0.2, kg: 1300, auto: 1, bell: 'spike', cost: { tialloy: 2, copper: 1, fluidics: 2 } }], ['landing rocket', { F: 900e3, isp: 430, ox: 5.5, pw: 0.1, kg: 600, auto: 1, cost: { tialloy: 2, fluidics: 2 } }],
  ['plasma drive', { F: 160e3, isp: 9e5, pw: 60, kg: 4200, bell: 'ring' }], ['magnetic nozzle drive', { F: 1.05e6, isp: 1.3e6, pw: 16, kg: 9800, bell: 'ring', cost: { coil: 6, tialloy: 2, chip: 0.2 } }], ['escort sprint drive', { F: 2.6e6, isp: 2.6e5, pw: 20, kg: 9200, Tmax: 2500 }],
]);
fam('move', 'side jets', { kg: 800, hp: 6, look: 'rcs', cost: { frame: 1, fluidics: 2 } }, [
  ['cold gas jets', { rcs: 22e3, isp: 270, kg: 260 }], ['warm gas jets', { rcs: 60e3, isp: 700, kg: 520 }], ['hydrolox verniers', { rcs: 260e3, isp: 420, kg: 1100 }], ['plasma jets', { rcs: 34e3, isp: 9000, pw: 8, kg: 1200, cost: { coil: 2, fluidics: 1 } }], ['heavy jets', { rcs: 150e3, isp: 1800, kg: 1900 }], ['armoured jets', { rcs: 64e3, isp: 2500, kg: 3600, hp: 26, cost: { plate: 3, fluidics: 2 } }],
]);
fam('move', 'turning', { kg: 3000, hp: 10, look: 'gyro', in: 'gyro', cost: { motor: 3, frame: 1 } }, [
  ['reaction wheel', { wheel: 3.2e6, pw: 1, kg: 1200 }], ['control moment gyro', { wheel: 1.2e7, pw: 3, kg: 4400 }], ['superconducting wheel', { wheel: 2.4e7, pw: 5, kg: 6200, cost: { coil: 3, motor: 2 } }], ['twin gimbal gyro', { wheel: 9e6, pw: 2, kg: 3300, cost: { motor: 3, rare: 0.3 } }],
]);
fam('move', 'hydrogen tanks', { kg: 900, hp: 7, tank: 0, cap: 1200, look: 'tank', cost: { composite: 2, fluidics: 1 } }, [
  ['balloon tank', { kg: 240, hp: 2, cap: 1250 }], ['steel hydrogen tank', { kg: 2600, hp: 20, cap: 1050, cost: { steel: 1 } }], ['slush tank', { kg: 1500, hp: 7, cap: 1650, pw: 0.3 }], ['drop tank', { kg: 420, hp: 4, cap: 1150 }], ['armoured hydrogen tank', { kg: 7200, hp: 52, cap: 900, cost: { plate: 5, fluidics: 1 } }], ['foam-lined tank', { kg: 1300, hp: 10, cap: 1000, seal: 0.35, cost: { composite: 2, polymer: 2 } }], ['metal hydride store', { kg: 9000, hp: 22, cap: 1900, seal: 0.05, cost: { titanium: 4, rare: 0.2 } }],
]);

// ---- power ------------------------------------------------------------------------------------------------------------
fam('power', 'fusion', { kg: 9000, hp: 22, gen: 160, wheel: 5e5, post: 1, auto: 0.7, cool: 0.2, Tmax: 1750, look: 'reactor', in: 'reactor', cost: { frame: 4, coil: 4, fluidics: 2, chip: 0.2 } }, [
  ['tokamak', { kg: 14000, gen: 260, post: 1.6, auto: 0.5, shape: 0, core: 'torus' }], ['stellarator', { kg: 19000, gen: 290, post: 0.6, auto: 0.9, core: 'twist', cost: { frame: 3, coil: 6, chip: 0.2 } }], ['spheromak', { kg: 6500, gen: 130, core: 'ball' }], ['mirror machine', { kg: 8000, gen: 145, core: 'long' }],
  ['laser fusion chamber', { kg: 16000, gen: 330, post: 2, auto: 0.35, core: 'laser', cost: { frame: 3, optics: 4, chip: 0.3 } }], ['compact field reactor', { kg: 3800, gen: 84, core: 'ball', auto: 0.85 }], ['pinch reactor', { kg: 7000, gen: 175, hp: 14, core: 'long', auto: 0.6 }],
]);
fam('power', 'fission', { kg: 12000, hp: 30, gen: 70, rods: 1, post: 1, auto: 0.8, cool: 0.2, Tmax: 1450, look: 'pile', in: 'pile', cost: { steel: 5, fuelrod: 0.4, fluidics: 2 } }, [
  ['pebble bed pile', { gen: 52, auto: 0.95, kg: 11000 }], ['molten salt pile', { gen: 95, kg: 15000, Tmax: 1650 }], ['gas-cooled pile', { gen: 75, kg: 10500 }], ['fast pile', { gen: 130, kg: 13000, post: 1.6, auto: 0.5, Tmax: 1250 }], ['submarine pile', { gen: 60, kg: 18000, hp: 70, cost: { plate: 6, fuelrod: 0.4, fluidics: 2 } }],
]);
fam('power', 'small power', { kg: 1500, hp: 8, look: 'genset', in: 'genset', cost: { frame: 2, fluidics: 2, motor: 1 } }, [
  ['fuel cell stack', { gen: 14, burn: { hydrogen: 0.0118, oxygen: 0.094 } }], ['solid oxide cells', { gen: 24, kg: 2600, burn: { hydrogen: 0.0101, oxygen: 0.081 }, cost: { nickel: 2, silicon: 1, fluidics: 1 } }], ['gas turbine', { gen: 46, kg: 2200, burn: { hydrogen: 0.0176, oxygen: 0.141 }, cool: 0.2 }], ['piston generator', { gen: 9, kg: 1800, burn: { hydrogen: 0.0235, oxygen: 0.188 }, cost: { steel: 4, fluidics: 1 } }],
  ['isotope battery', { gen: 0.5, kg: 900, trickle: 1, cost: { uranium: 1, frame: 1 } }], ['solar film', { gen: 0.12, kg: 60, hp: 1, trickle: 1, look: 'solar', cost: { wafer: 1, polymer: 2 } }], ['solar mirror', { gen: 0.3, kg: 260, hp: 1, trickle: 1, look: 'solar', cost: { aluminium: 2, wafer: 1 } }], ['beam receiver', { gen: 90, recv: 1, kg: 1100, look: 'dish', cost: { coil: 1, copper: 2, frame: 1 } }],
]);
fam('power', 'stores', { kg: 4000, hp: 9, store: 900, look: 'battery', in: 'battery', cost: { copper: 2, nickel: 1, polymer: 1, frame: 1 } }, [
  ['nickel hydrogen cells', { store: 620, kg: 4200, hp: 14 }], ['sodium sulfur cells', { store: 1300, kg: 5200, Tmax: 900, cost: { sulfur: 2, aluminium: 1, frame: 1 } }], ['solid state cells', { store: 1700, kg: 5000, cost: { polymer: 2, copper: 1, chip: 0.1 } }], ['capacitor bank', { store: 420, kg: 2600, wire: 900, cost: { aluminium: 2, polymer: 2 } }], ['flywheel store', { store: 1100, wheel: 9e5, kg: 6000, wire: 500, cost: { composite: 3, motor: 1 } }], ['superconducting ring', { store: 2600, kg: 8800, wire: 2200, hp: 7, cost: { coil: 5, frame: 1 } }],
]);
fam('power', 'cables', { kg: 900, hp: 6, look: 'conduit', in: 'conduit', cost: { copper: 3, frame: 1 } }, [
  ['cable tray', { wire: 220 }], ['bus bar', { wire: 700, kg: 2400 }], ['superconducting line', { wire: 4000, kg: 2000, hp: 4, cost: { coil: 2, fluidics: 1 } }], ['armoured cable run', { wire: 400, kg: 5200, hp: 34, cost: { plate: 3, copper: 1 } }], ['switchboard', { wire: 1200, kg: 2100, air: 1, post: 0.5, auto: 0.8, store: 60, in: 'desk', cost: { copper: 2, chip: 0.2, frame: 1 } }], ['cable corridor', { wire: 260, air: 1, fast: 1, kg: 2100, look: 'corridor', in: 'corridor' }],
]);

// ---- heat --------------------------------------------------------------------------------------------------------------
fam('heat', 'radiators', { kg: 1200, hp: 4, rad: 420, pipe: 0.7, cool: 0.5, Tmax: 2400, look: 'radiator', cost: { aluminium: 2, fluidics: 1 } }, [
  ['skin radiator', { rad: 260, hp: 9, kg: 1700, look: 'panel' }], ['graphite radiator', { rad: 560, kg: 1600, cost: { carbon: 2, composite: 1 } }], ['heat pipe panel', { rad: 480, kg: 1500, pipe: 1.4 }], ['droplet radiator', { rad: 980, kg: 900, hp: 2, pw: 0.6, cost: { fluidics: 2, frame: 1 } }], ['moving belt radiator', { rad: 760, kg: 1700, hp: 3, pw: 0.5, cost: { motor: 1, steel: 2 } }], ['armoured radiator', { rad: 300, kg: 6200, hp: 34, cost: { plate: 4, fluidics: 1 } }], ['folding radiator', { rad: 640, kg: 1500, hp: 3, cost: { aluminium: 2, motor: 1, fluidics: 1 } }],
]);
fam('heat', 'coolant', { kg: 1100, hp: 6, look: 'pipes', in: 'pipes', cost: { fluidics: 3, frame: 1 } }, [
  ['water loop', { pipe: 1.5, cool: 0.3, cp: 1.6 }], ['ammonia loop', { pipe: 2.4, cool: 0.4 }], ['sodium loop', { pipe: 5, cool: 0.6, kg: 1900 }], ['helium loop', { pipe: 3.4, cool: 0.5, kg: 700 }], ['coolant pump', { pipe: 4, cool: 1.8, pw: 0.6, kg: 2400, look: 'pump', cost: { motor: 2, fluidics: 3 } }], ['heat exchanger', { pipe: 3, cool: 1.2, kg: 2800, look: 'pump' }],
]);
fam('heat', 'heat stores', { kg: 6000, hp: 14, pipe: 1.2, cool: 0.6, look: 'sink', in: 'pipes', cost: { copper: 3, frame: 1 } }, [
  ['copper heat sink', { cp: 1.2, kg: 14000 }], ['salt heat store', { cp: 5, kg: 7000, cost: { silicate: 5, fluidics: 1 } }], ['water wall', { cp: 8.4, kg: 5000, vx: 0.6, cost: { water: 4, polymer: 1 } }], ['steam vent', { cp: 2, kg: 2200, boil: 6, look: 'vent', cost: { fluidics: 2, frame: 1 } }],
]);

// ---- crew ---------------------------------------------------------------------------------------------------------------
fam('crew', 'command', { ...ROOM, kg: 4000, hp: 14, post: 1, auto: 0.6, in: 'core', look: 'bridge', cost: { frame: 5, chip: 0.6, optics: 0.5, fluidics: 1 } }, [
  ['combat centre', { aim: 0.45, crew: 1 }], ['navigation room', { see: 3800, aim: 0.1, crew: 1 }], ['engineering control', { fix: 0.5, crew: 1, eng: 0.12 }], ['damage control', { fix: 1, fire: 1, suit: 6 }], ['thinking machine', { kg: 5200, robo: 0.3, pw: 3, auto: 1, in: 'servers', cost: { chip: 2, frame: 3, fluidics: 1 } }], ['captain\'s office', { fun: 1, crew: 1, in: 'desk' }], ['briefing room', { fun: 1, mood: 0.03, in: 'mess' }],
]);
fam('crew', 'passages', { ...ROOM, kg: 1500, look: 'corridor', in: 'corridor', cost: { frame: 1 } }, [
  ['crawlway', { kg: 700, hp: 5, fast: 0.6 }], ['wide passage', { kg: 1900, fast: 1.2 }], ['moving walkway', { kg: 2300, fast: 2.2, pw: 0.1, cost: { frame: 2, motor: 1 } }], ['handrail tube', { kg: 900, fast: 1.5 }], ['crew tram', { kg: 3200, fast: 3.4, pw: 0.3, in: 'tram', cost: { frame: 2, motor: 1, coil: 0.5 } }], ['blast door', { kg: 5200, hp: 40, fast: 0.8, seal: 0.1, in: 'door', cost: { plate: 3, motor: 1 } }], ['airlock', { kg: 2400, suit: 4, in: 'airlock', look: 'airlock' }], ['docking tunnel', { kg: 2800, dock: 1, look: 'airlock', in: 'airlock' }], ['lift shaft', { kg: 2600, fast: 2.6, pw: 0.1, cost: { frame: 2, motor: 1 } }],
]);
fam('crew', 'sleeping', { ...ROOM, look: 'quarters', in: 'quarters', kg: 2600 }, [
  ['hammock bay', { crew: 9, bunk: 0.6, kg: 1500 }], ['bunk room', { crew: 6, bunk: 0.8 }], ['cabins', { crew: 3, bunk: 1.2, kg: 2900, mood: 0.02 }], ['officer suite', { crew: 1.5, bunk: 1.6, fun: 1, kg: 3200 }], ['sleep pods', { crew: 12, bunk: 0.7, pw: 0.1, kg: 3400, in: 'pods' }], ['cold sleep bay', { crew: 14, bunk: 0.4, pw: 0.4, kg: 5200, in: 'pods', cost: { frame: 3, fluidics: 3, chip: 0.1 } }], ['family flat', { crew: 2, bunk: 1.6, fun: 2, kg: 3400 }],
]);
fam('crew', 'food', { ...ROOM, kg: 2800, look: 'galley', in: 'galley' }, [
  ['galley', { meal: 1, post: 0.5, auto: 0.6 }], ['mess hall', { meal: 1.6, fun: 1, post: 0.7, auto: 0.5, in: 'mess' }], ['food printer', { meal: 0.8, pw: 0.2, kg: 1800 }], ['cold store', { hold: 9000, meal: 0.3, pw: 0.1, in: 'racks', cost: { frame: 3, fluidics: 1, polymer: 1 } }],
]);
fam('crew', 'gardens', { ...ROOM, kg: 4200, look: 'garden', in: 'garden', post: 0.4, auto: 0.5, cost: { frame: 3, fluidics: 2, polymer: 2, water: 2 } }, [
  ['hydroponic bay', { grow: 1, pw: 1 }], ['algae tanks', { grow: 2.4, pw: 1.6, kg: 6400, in: 'algae' }], ['greenhouse', { grow: 0.8, fun: 3, pw: 0.6, look: 'dome' }], ['mushroom cellar', { grow: 0.4, kg: 2600 }], ['orchard', { grow: 0.6, fun: 4, pw: 0.8, kg: 7600 }], ['vat meat plant', { grow: 1.4, pw: 1.4, meal: 0.5, in: 'algae' }],
]);
fam('crew', 'care', { ...ROOM, look: 'medical', in: 'medical', kg: 2900 }, [
  ['sick bay', { med: 1, post: 0.5, auto: 0.4 }], ['surgery', { med: 2.4, post: 1, auto: 0.15, kg: 3600, cost: { frame: 4, optics: 1, chip: 0.2, fluidics: 1 } }], ['auto-doctor', { med: 1.4, auto: 1, pw: 0.3, cost: { frame: 3, chip: 0.6, motor: 1 } }], ['pharmacy', { med: 0.6, hold: 600 }], ['gym', { gym: 1, fun: 1, in: 'gym' }], ['centrifuge gym', { gym: 2.5, pw: 0.2, wheel: 2e5, kg: 5200, in: 'gym' }],
]);
fam('crew', 'comfort', { ...ROOM, look: 'lounge', in: 'lounge' }, [
  ['lounge', { fun: 2 }], ['library', { fun: 2, kg: 3000, in: 'library' }], ['cinema', { fun: 3, pw: 0.1 }], ['bar', { fun: 4, meal: 0.3 }], ['chapel', { fun: 2, mood: 0.02 }], ['bath house', { fun: 2, wash: 2, kg: 5200, in: 'wash' }], ['washroom', { wash: 1, in: 'wash' }], ['laundry', { wash: 1.5, pw: 0.1, in: 'wash' }], ['music room', { fun: 3 }], ['school room', { fun: 1, mood: 0.03, in: 'mess' }],
]);
fam('crew', 'security', { ...ROOM, kg: 3600, hp: 16, look: 'quarters', in: 'locker', cost: { plate: 3, frame: 3 } }, [
  ['barracks', { crew: 7, bunk: 0.7, in: 'quarters' }], ['armoury', { hold: 3000, fix: 0.2 }], ['suit locker', { suit: 12, kg: 2200 }], ['escape pod bay', { pods: 6, suit: 4, kg: 4600, look: 'pods', in: 'pods' }],
]);

// ---- air -----------------------------------------------------------------------------------------------------------------
fam('air', 'air plant', { ...ROOM, kg: 3000, hp: 8, pw: 0.5, look: 'life', in: 'life', cost: { frame: 3, fluidics: 4, motor: 1, chip: 0.1 } }, [
  ['amine scrubber', { life: 9, pw: 0.3, kg: 2200 }], ['molecular sieve', { life: 15, pw: 0.6 }], ['methane reactor scrubber', { life: 18, pw: 1.1, kg: 4400, o2gen: 0.002 }], ['backup scrubber', { life: 4, pw: 0.05, kg: 900 }], ['great air plant', { life: 34, pw: 2, kg: 7800, post: 0.6, auto: 0.6 }], ['fan room', { duct: 3, pw: 0.2, kg: 1400 }], ['air duct', { duct: 1.5, kg: 700, look: 'corridor', in: 'pipes' }],
]);
fam('air', 'oxygen makers', { ...ROOM, kg: 3400, look: 'cells', in: 'life', cost: { nickel: 1, frame: 2, fluidics: 2 } }, [
  ['water splitter', { o2gen: 0.02, pw: 1 }], ['big water splitter', { o2gen: 0.09, pw: 3, kg: 7600 }], ['oxygen candles', { o2gen: 0.006, dry: 1, kg: 1500, auto: 1 }],
]);
fam('air', 'oxygen tanks', { kg: 900, hp: 7, tank: 1, cap: 4000, look: 'tank', cost: { composite: 2, fluidics: 1 } }, [
  ['oxygen bottles', { kg: 1700, hp: 14, cap: 2200, cost: { steel: 1 } }], ['liquid oxygen sphere', { cap: 6400, kg: 1300 }], ['armoured oxygen tank', { kg: 7200, hp: 52, cap: 3200, cost: { plate: 5, fluidics: 1 } }], ['foam-lined oxygen tank', { kg: 1300, hp: 10, cap: 3400, seal: 0.35, cost: { composite: 2, polymer: 2 } }],
]);
fam('air', 'fire and breach', { ...ROOM, kg: 1300, look: 'pump', in: 'pipes', auto: 1, cost: { fluidics: 2, frame: 2 } }, [
  ['water mist system', { fire: 2, pw: 0.05 }], ['nitrogen flood', { fire: 4, kg: 1700 }], ['foam store', { fire: 1.4, seal: 0.2 }], ['breach foam', { patch: 1, seal: 0.1, kg: 1600, cost: { polymer: 3, fluidics: 1 } }],
]);

// ---- cargo and transport ----------------------------------------------------------------------------------------------------
fam('haul', 'holds', { kg: 1000, hp: 7, hold: 20000, look: 'cargo', in: 'cargo', cost: { frame: 1 } }, [
  ['container rack', { hold: 24000, kg: 1500 }], ['bulk hopper', { hold: 34000, kg: 1900, look: 'hopper', belt: 60, cost: { plate: 1 } }], ['silo', { hold: 40000, kg: 3200, look: 'silo', belt: 90, cost: { steel: 1 } }], ['net hold', { hold: 15000, kg: 260, hp: 2, look: 'cage', cost: { polymer: 1, bar: 1 } }], ['liquid hold', { hold: 26000, kg: 1700, look: 'tank', cost: { aluminium: 2, fluidics: 1 } }], ['strong room', { hold: 9000, kg: 7600, hp: 60, look: 'plate', cost: { plate: 1 } }], ['pressurised hold', { hold: 16000, kg: 2300, air: 1, cost: { frame: 3, fluidics: 1 } }], ['shock-proof hold', { hold: 13000, kg: 2600, hp: 20, vx: 0.5, metal: 'spring', cost: { frame: 2, polymer: 1 } }],
]);
fam('haul', 'conveyors', { kg: 1300, hp: 6, look: 'belt', in: 'belt', pw: 0.1, cost: { frame: 2, motor: 1 } }, [
  ['belt conveyor', { belt: 120 }], ['fast belt', { belt: 300, kg: 2100, pw: 0.3 }], ['bucket elevator', { belt: 180, kg: 1900 }], ['screw conveyor', { belt: 80, kg: 1500, hp: 12 }], ['air tube', { belt: 40, kg: 500, look: 'pipes' }], ['cargo rail', { belt: 700, kg: 3600, pw: 0.6, cost: { steel: 3, motor: 1, coil: 0.3 } }], ['belt corridor', { belt: 90, air: 1, kg: 2300, look: 'corridor' }], ['sorting hub', { belt: 600, kg: 4200, hold: 4000, post: 0.3, auto: 0.7, cost: { frame: 2, motor: 2, chip: 0.2 } }], ['armoured belt', { belt: 120, kg: 6200, hp: 40, cost: { plate: 3, motor: 1 } }],
]);
fam('haul', 'loading', { kg: 2600, hp: 8, look: 'crane', in: 'crane', cost: { frame: 3, motor: 2 } }, [
  ['gantry crane', { belt: 260, load: 1 }], ['robot arm', { belt: 60, load: 0.4, grab: 24, kg: 1500, pw: 0.5, look: 'arm' }], ['cargo airlock', { load: 1.2, air: 1, kg: 3600, look: 'airlock' }], ['container lift', { belt: 220, load: 0.8, kg: 3200 }], ['ammunition hoist', { belt: 140, mag: 800, kg: 2400, cost: { plate: 1, motor: 1 } }],
]);
fam('haul', 'robots', { kg: 2800, hp: 9, pw: 0.4, look: 'hutch', in: 'hutch', cost: { frame: 2, motor: 2, chip: 0.4 } }, [
  ['porter robots', { bots: ['porter', 2] }], ['heavy loader robots', { bots: ['loader', 1], kg: 4600 }], ['repair robots', { bots: ['mender', 2] }], ['fire robots', { bots: ['fireman', 2] }], ['robot swarm hive', { bots: ['mite', 6], kg: 3600, cost: { chip: 1, motor: 2, frame: 1 } }],
]);

// ---- mining -----------------------------------------------------------------------------------------------------------------
fam('mine', 'mining beams', { kg: 4000, hp: 9, wpn: 'mine', W: 70e6, range: 340, pw: 90, post: 0.4, auto: 0.75, look: 'laser', tur: 'lens', cost: { optics: 3, frame: 2, coil: 1, chip: 0.1 } }, [
  ['pulsed laser cutter', { W: 105e6, range: 220, pw: 125, kg: 4600 }], ['carbon dioxide laser', { W: 42e6, range: 420, pw: 84, kg: 5200, cost: { frame: 3, optics: 1, fluidics: 1 } }], ['fibre laser cutter', { W: 62e6, range: 380, pw: 66, kg: 3000 }], ['far cutter', { W: 48e6, range: 760, pw: 96, kg: 6200 }], ['microwave rock splitter', { W: 130e6, range: 140, pw: 170, kg: 5200, tur: 'horn', cost: { coil: 3, copper: 2, frame: 1 } }], ['electron beam cutter', { W: 88e6, range: 260, pw: 100, kg: 5000, tur: 'horn', cost: { coil: 3, frame: 2, chip: 0.1 } }], ['deep mining laser', { W: 190e6, range: 300, pw: 260, kg: 11000, tur: 'triple', cost: { optics: 6, coil: 2, frame: 3 } }],
]);
fam('mine', 'drills', { kg: 6000, hp: 30, dir: 1, wpn: 'drill', W: 120e6, range: 5, pw: 30, post: 0.4, auto: 0.7, look: 'drill', cost: { steel: 5, motor: 3, rare: 0.1 } }, [
  ['auger', { W: 85e6, pw: 18, kg: 4200 }], ['tunnel borer', { W: 260e6, pw: 70, kg: 16000, hp: 60, head: 'disc' }], ['percussion drill', { W: 150e6, pw: 24, kg: 7000 }], ['plasma torch drill', { W: 210e6, pw: 95, kg: 5200, hp: 18, range: 8, head: 'torch' }], ['bucket wheel', { W: 175e6, pw: 34, kg: 12000, head: 'wheel', cost: { steel: 6, motor: 3 } }], ['water jet drill', { W: 95e6, pw: 26, kg: 3600, range: 9, head: 'torch' }],
]);
fam('mine', 'gathering', { kg: 2000, hp: 7, grab: 95, pw: 2, look: 'collector', cost: { coil: 2, frame: 1 } }, [
  ['magnet collector', { grab: 70, pull: 2, pw: 3 }], ['far collector', { grab: 190, pull: 0.6, pw: 5, kg: 3600 }], ['charged scoop', { grab: 120, pw: 1.4, kg: 1500 }], ['heavy tractor coil', { grab: 140, pull: 3, pw: 9, kg: 7400 }], ['net caster', { grab: 60, pull: 1.4, pw: 0.2, kg: 700, cost: { polymer: 2, motor: 1 } }],
]);

// ---- weapons ------------------------------------------------------------------------------------------------------------------
fam('fight', 'light guns', { kg: 3500, hp: 12, wpn: 'gun', ammo: 'shell', pw: 1, post: 0.5, auto: 0.6, tur: 'gun', look: 'laser', cost: { steel: 3, motor: 2, chip: 0.1 } }, [
  ['20 mm cannon', { v: 1250, slug: 0.9, rof: 0.05, range: 2000, kg: 2200, bar: 1 }], ['twin 30 mm turret', { v: 1100, slug: 2.4, rof: 0.12, range: 2600, kg: 5200, bar: 2 }], ['quad 20 mm turret', { v: 1250, slug: 0.8, rof: 0.1, range: 2000, kg: 5600, bar: 4 }], ['40 mm autocannon', { v: 1000, slug: 3, rof: 0.2, range: 3000, boom: 1, kg: 4200, bar: 1 }], ['57 mm gun', { v: 1050, slug: 5, rof: 0.42, range: 3600, boom: 3, kg: 5200, bar: 1 }], ['rotary cannon', { v: 1050, slug: 1.4, rof: 0.05, range: 1900, kg: 4400, bar: 6, spin: 1 }], ['fixed nose cannon', { v: 1300, slug: 3.2, rof: 0.13, range: 3000, kg: 3000, dir: 1, bar: 2, look: 'barrel' }],
]);
fam('fight', 'heavy guns', { kg: 9000, hp: 20, wpn: 'gun', ammo: 'heavy', pw: 1, post: 1, auto: 0.45, tur: 'cannon', look: 'laser', cost: { steel: 5, motor: 2, chip: 0.1 } }, [
  ['76 mm gun', { v: 950, slug: 6, rof: 0.8, range: 4200, boom: 6, kg: 6200, bar: 1 }], ['105 mm gun', { v: 1500, slug: 8, rof: 1.3, range: 4600, kg: 7400, bar: 1 }], ['127 mm twin mount', { v: 850, slug: 9, rof: 1.9, range: 5000, boom: 9, kg: 9800, bar: 2 }], ['155 mm howitzer', { v: 760, slug: 14, rof: 2.6, range: 5600, boom: 26, kg: 9000, bar: 1 }], ['203 mm gun', { v: 850, slug: 24, rof: 4.4, range: 6400, boom: 42, kg: 13000, bar: 1 }],
  ['triple 203 mm turret', { v: 850, slug: 22, rof: 6, range: 6400, boom: 20, kg: 19000, bar: 3 }], ['305 mm battery', { v: 800, slug: 60, rof: 9, range: 7400, boom: 90, kg: 26000, bar: 2, post: 1.6, auto: 0.2 }], ['406 mm siege gun', { v: 760, slug: 130, rof: 15, range: 8200, boom: 190, kg: 34000, bar: 1, post: 2, auto: 0.1 }], ['spinal howitzer', { v: 1100, slug: 50, rof: 6.5, range: 8000, boom: 80, kg: 21000, dir: 1, bar: 1, look: 'barrel' }],
]);
fam('fight', 'magnetic guns', { kg: 9000, hp: 16, wpn: 'rail', ammo: 'slug', post: 0.6, auto: 0.6, look: 'rail', cost: { coil: 5, steel: 3, chip: 0.1 } }, [
  ['light railgun', { v: 3000, slug: 5, rof: 1, range: 4800, shot: 32, dir: 1, kg: 4600 }], ['twin railgun', { v: 3200, slug: 9, rof: 2.4, range: 6000, shot: 122, dir: 1, kg: 13000, bar: 2 }], ['siege railgun', { v: 3800, slug: 52, rof: 10, range: 9000, shot: 500, dir: 1, kg: 26000, post: 1.4, auto: 0.3 }], ['railgun turret', { v: 2700, slug: 8, rof: 2, range: 5200, shot: 45, tur: 'rail', look: 'laser', kg: 11000 }],
  ['coilgun', { v: 2100, slug: 18, rof: 2, range: 5200, shot: 58, dir: 1, kg: 8800, rings: 1 }], ['coilgun turret', { v: 1900, slug: 10, rof: 1.4, range: 4400, shot: 28, tur: 'coil', look: 'laser', kg: 8600 }], ['spinal mass driver', { v: 5200, slug: 90, rof: 18, range: 12000, shot: 1700, dir: 1, kg: 42000, post: 2, auto: 0.1, rings: 1 }],
]);
fam('fight', 'missiles', { kg: 4000, hp: 11, wpn: 'missile', ammo: 'missile', rof: 3.2, range: 7000, slugT: 260, post: 0.4, auto: 0.8, look: 'launcher', cost: { frame: 3, motor: 1, chip: 0.2 } }, [
  ['swarm rack', { rof: 0.5, slugT: 45, boom: 150, acc: 330, turn: 6, range: 3600, kg: 2600 }], ['interceptor cells', { rof: 1.2, slugT: 120, boom: 380, acc: 520, turn: 9, range: 4000, kg: 3400 }], ['cruise missile cell', { rof: 9, slugT: 700, boom: 4600, acc: 120, turn: 2.4, range: 16000, kg: 6200 }], ['fast missile rail', { rof: 2.2, slugT: 180, boom: 900, acc: 420, turn: 4, range: 6000 }], ['deep magazine launcher', { rof: 2, mag: 3000, kg: 7600 }], ['bomb rack', { rof: 3, slugT: 420, boom: 3000, acc: 40, turn: 0.6, range: 1200, kg: 1500 }],
]);
fam('fight', 'torpedoes', { kg: 8000, hp: 18, wpn: 'missile', ammo: 'torpedo', dir: 1, post: 1, auto: 0.4, look: 'tube', cost: { steel: 4, motor: 1, chip: 0.2 } }, [
  ['torpedo tube', { rof: 9, slugT: 1400, boom: 9000, acc: 90, turn: 1.4, range: 14000 }], ['twin torpedo tube', { rof: 5, slugT: 1400, boom: 9000, acc: 90, turn: 1.4, range: 14000, kg: 13000 }], ['breaching torpedo tube', { rof: 11, slugT: 1800, boom: 14000, acc: 70, turn: 1.1, range: 9000, kg: 9800 }], ['sprint torpedo tube', { rof: 8, slugT: 900, boom: 4200, acc: 240, turn: 1.8, range: 9000, kg: 7600 }],
]);
fam('fight', 'war beams', { kg: 7000, hp: 11, wpn: 'beam', W: 130e6, range: 1500, pw: 170, post: 0.5, auto: 0.7, look: 'laser', tur: 'lens', cost: { optics: 5, coil: 2, frame: 2, chip: 0.2 } }, [
  ['infrared war laser', { W: 90e6, range: 1900, pw: 105, kg: 5200 }], ['ultraviolet laser', { W: 120e6, range: 2900, pw: 230, kg: 8600 }], ['x-ray laser', { W: 170e6, range: 5200, pw: 520, kg: 21000, tur: 'triple', post: 1.2, auto: 0.35 }], ['plasma lance', { W: 420e6, range: 380, pw: 420, kg: 9600, tur: 'horn', cost: { coil: 5, tialloy: 2, chip: 0.1 } }], ['particle beam', { W: 230e6, range: 1700, pw: 350, kg: 15000, dir: 1, look: 'rail', rings: 1, cost: { coil: 6, frame: 2, chip: 0.2 } }], ['neutral particle beam', { W: 200e6, range: 3600, pw: 460, kg: 19000, dir: 1, look: 'rail', rings: 1, cost: { coil: 7, frame: 2, chip: 0.2 } }], ['laser battery', { W: 260e6, range: 1500, pw: 340, kg: 12500, tur: 'triple' }],
]);
fam('fight', 'magazines', { kg: 1500, hp: 9, mag: 6000, look: 'magazine', in: 'magazine', belt: 60, cost: { plate: 1 } }, [
  ['armoured magazine', { kg: 8800, hp: 64, mag: 5200 }], ['wet magazine', { kg: 3400, hp: 12, mag: 4600, wet: 1, cost: { plate: 2, water: 2 } }], ['blow-out magazine', { kg: 3000, hp: 12, mag: 5000, blow: 1, cost: { plate: 3, frame: 1 } }], ['carousel loader', { kg: 3200, mag: 4000, belt: 260, pw: 0.2, cost: { plate: 2, motor: 1 } }], ['ready rack', { kg: 700, hp: 6, mag: 2200, belt: 120 }], ['deep magazine', { kg: 2600, hp: 10, mag: 11000, belt: 40 }], ['torpedo room', { kg: 3600, hp: 14, mag: 9000, air: 1, belt: 70, post: 0.4, auto: 0.6 }],
]);

// ---- defence and sensing ---------------------------------------------------------------------------------------------------------
fam('guard', 'point defence', { kg: 1800, hp: 8, wpn: 'pdc', ammo: 'shell', pw: 1, auto: 0.9, post: 0.2, tur: 'pdc', look: 'laser', cost: { steel: 2, motor: 2, chip: 0.2 } }, [
  ['radar gatling', { v: 1300, slug: 0.35, rof: 0.034, range: 1000, bar: 6, spin: 1, kg: 2600 }], ['twin flak mount', { v: 950, slug: 1.4, rof: 0.34, range: 1700, prox: 9, boom: 1.5, bar: 2, kg: 2900 }], ['heavy flak gun', { v: 900, slug: 5, rof: 1, range: 2600, prox: 20, boom: 8, bar: 1, ammo: 'heavy', kg: 4600 }], ['shot scatterer', { v: 700, slug: 0.3, rof: 0.5, range: 600, bar: 9, spread: 0.12, kg: 1500 }], ['magnetic interceptor', { v: 2800, slug: 0.7, rof: 0.32, range: 2600, prox: 5, bar: 1, tur: 'coil', ammo: 'slug', shot: 3, kg: 4200, cost: { coil: 2, motor: 1, chip: 0.2 } }],
]);
fam('guard', 'sensors', { kg: 1200, hp: 4, pw: 0.6, look: 'dish', cost: { frame: 1, chip: 0.5, copper: 1 } }, [
  ['search radar', { see: 5200 }], ['great radar', { see: 9500, kg: 4200, pw: 4 }], ['fire control radar', { aim: 0.4, see: 2600 }], ['laser rangefinder', { aim: 0.3, kg: 400, look: 'mast', cost: { optics: 1, chip: 0.2 } }], ['infrared telescope', { see: 7000, ir: 1, kg: 900, pw: 0.1, look: 'scope', cost: { optics: 3, frame: 1 } }], ['listening array', { see: 6200, pw: 0.05, look: 'mast' }],
]);
fam('guard', 'deception', { kg: 1300, hp: 5, look: 'mast', cost: { frame: 1, chip: 0.5, copper: 1 } }, [
  ['jammer', { jam: 0.18, pw: 5 }], ['great jammer', { jam: 0.4, pw: 22, kg: 4600 }], ['decoy launcher', { jam: 0.24, kg: 900, look: 'launcher', cost: { frame: 1, charge: 1 } }], ['dazzler', { jam: 0.3, pw: 12, kg: 2200, look: 'scope', cost: { optics: 2, frame: 1, chip: 0.1 } }],
]);

// ---- works -----------------------------------------------------------------------------------------------------------------------
// speed and ef are against the plain machine of that kind; hands says how many people it wants
const works = (mach, base, rows) => fam('works', { crusher: 'crushing', separator: 'separating', electrolyser: 'splitting water', furnace: 'smelting', chem: 'chemistry', mill: 'forming', fab: 'making parts', chipfab: 'chips', foundry: 'munitions', farm: 'food' }[mach], { mach, post: 0.6, auto: 0.5, look: mach, in: 'mach', ...base }, rows);
works('crusher', { kg: 12000, hp: 20, cost: { steel: 4, motor: 1 } }, [['jaw crusher', { speed: 0.8, ef: 0.7, kg: 10000 }], ['gyratory crusher', { speed: 1.5, ef: 1.1, kg: 19000 }], ['ball mill', { speed: 1.1, ef: 1.4, auto: 0.9 }], ['roller crusher', { speed: 1.2, ef: 0.8, kg: 15000 }]]);
works('separator', { kg: 9000, hp: 14, cost: { frame: 3, motor: 1, coil: 0.5 } }, [['magnet drum separator', { speed: 1.3, ef: 0.8, cost: { frame: 2, coil: 2 } }], ['flotation tanks', { speed: 1.1, ef: 0.6, kg: 13000, cost: { frame: 3, fluidics: 2, water: 2 } }], ['centrifuge separator', { speed: 1.6, ef: 1.8, kg: 10000 }], ['electrostatic separator', { speed: 0.9, ef: 0.4, auto: 0.95, kg: 6000 }]]);
works('electrolyser', { kg: 8000, hp: 12, cost: { nickel: 1, frame: 2, fluidics: 2 } }, [['alkaline electrolyser', { speed: 0.8, ef: 1.1, auto: 0.9, kg: 7000 }], ['membrane electrolyser', { speed: 1.4, ef: 1, kg: 6000, cost: { polymer: 2, rare: 0.1, fluidics: 2 } }], ['steam electrolyser', { speed: 1.2, ef: 0.75, kg: 9000 }]]);
works('furnace', { kg: 14000, hp: 24, Tmax: 2300, cost: { steel: 4, coil: 0.5, fluidics: 1 } }, [['arc furnace', { speed: 1.6, ef: 1.15, kg: 17000, post: 1, auto: 0.35 }], ['induction furnace', { speed: 1.1, ef: 0.85, cost: { steel: 3, coil: 2 } }], ['vacuum furnace', { speed: 0.9, ef: 0.75, auto: 0.8 }], ['molten oxide cell', { speed: 1.3, ef: 0.9, kg: 18000 }], ['solar furnace', { speed: 0.4, ef: 0.1, auto: 0.95, kg: 5000, look: 'dish', cost: { aluminium: 2, steel: 1 } }]]);
works('chem', { kg: 9000, hp: 12, cost: { frame: 2, fluidics: 3 } }, [['autoclave', { speed: 0.9, ef: 0.8, kg: 11000 }], ['polymer reactor', { speed: 1.4, ef: 1.1 }], ['cracking tower', { speed: 1.8, ef: 1.3, kg: 15000, post: 1, auto: 0.35 }]]);
works('mill', { kg: 14000, hp: 22, cost: { steel: 5, motor: 1 } }, [['hot rolling mill', { speed: 1.5, ef: 1.2, kg: 19000, post: 1 }], ['cold rolling mill', { speed: 0.9, ef: 0.8, auto: 0.8 }], ['forging press', { speed: 1.2, ef: 1, kg: 24000, hp: 40 }], ['extruder', { speed: 1.1, ef: 0.7, kg: 11000 }], ['wire mill', { speed: 1, ef: 0.6, auto: 0.9, kg: 8000 }]]);
works('fab', { kg: 10000, hp: 14, cost: { frame: 3, motor: 2, chip: 0.1 } }, [['machine shop', { speed: 0.8, ef: 0.7, post: 1.2, auto: 0.2, kg: 8000 }], ['laser sinter works', { speed: 0.9, ef: 1.5, auto: 0.95, cost: { optics: 2, frame: 2, chip: 0.2 } }], ['assembly line', { speed: 1.8, ef: 1, post: 1.6, auto: 0.3, kg: 15000 }], ['robot assembly cell', { speed: 1.4, ef: 1.3, auto: 1, cost: { motor: 4, chip: 0.5, frame: 2 } }]]);
works('chipfab', { kg: 9000, hp: 10, cost: { frame: 2, optics: 2, fluidics: 1 } }, [['clean room chip line', { speed: 1.5, ef: 1.1, post: 1.2, auto: 0.3, kg: 12000 }], ['electron beam chip writer', { speed: 0.6, ef: 0.7, auto: 0.9 }]]);
works('foundry', { kg: 10000, hp: 16, cost: { steel: 3, motor: 1, frame: 1 } }, [['shell press', { speed: 1.5, ef: 1, kg: 13000, post: 1 }], ['slug forge', { speed: 1.2, ef: 0.8 }], ['missile hall', { speed: 1.4, ef: 1.2, kg: 16000, post: 1.5, auto: 0.25 }], ['torpedo works', { speed: 1.7, ef: 1.4, kg: 20000, post: 1.5, auto: 0.25 }]]);
works('farm', { kg: 6000, hp: 8, air: 1, look: 'garden', in: 'garden', cost: { frame: 3, fluidics: 2, polymer: 2, water: 2 } }, [['food farm', { speed: 1 }], ['stacked farm', { speed: 2.2, ef: 1.4, kg: 11000, auto: 0.8 }]]);
fam('works', 'shipyard', { kg: 12000, hp: 20, yard: 1400, pw: 20, post: 1, auto: 0.5, look: 'yard', cost: { frame: 5, motor: 2, chip: 0.1 } }, [['welding dock', { yard: 900, kg: 7000, pw: 12 }], ['great dry dock', { yard: 3200, kg: 26000, pw: 48, post: 2 }], ['robot dock', { yard: 1900, auto: 1, pw: 34, cost: { frame: 3, motor: 4, chip: 0.6 } }]]);

// rows added after the first saves were made go here, in the order they were thought of
const first = F.length;
fam('guard', 'signals', { kg: 700, hp: 4, pw: 0.4, look: 'mast', cost: { frame: 1, chip: 0.5, copper: 1 } }, [
  ['ship radio', { radio: 12 }], ['high gain dish', { radio: 90, kg: 1600, pw: 1.5, look: 'dish' }], ['deep space antenna', { radio: 600, kg: 6200, pw: 6, look: 'dish' }], ['laser link', { laser: 60000, kg: 500, look: 'scope', cost: { optics: 2, frame: 1, chip: 0.4 } }], ['long wave mast', { wave: 40, kg: 1900, pw: 3 }], ['relay transponder', { relay: 1, radio: 40, laser: 45000, kg: 900, look: 'dish' }],
]);
fam('guard', 'sensors', { kg: 1200, hp: 4, pw: 0.6, look: 'dish', cost: { frame: 1, chip: 0.5, copper: 1 } }, [['phased array radar', { see: 14000, kg: 5200, pw: 9, look: 'panel' }], ['heat seeker head', { see: 9000, ir: 1, kg: 700, pw: 0.1, look: 'scope', cost: { optics: 3, chip: 0.4 } }]]);
// ---- machines that do one job. only: the pieces (their form) or the stock (its name) it can make; it makes those much faster than a plain
// machine. kit: what it is put together from, drawn by belt/fits
const K = { crusher: { kg: 11000, hp: 20, cost: { steel: 4, motor: 1 } }, separator: { kg: 8000, hp: 14, cost: { frame: 3, motor: 1, coil: 0.5 } }, electrolyser: { kg: 7000, hp: 12, cost: { nickel: 1, frame: 2, fluidics: 2 } }, furnace: { kg: 13000, hp: 22, Tmax: 2300, cost: { steel: 4, coil: 0.5, fluidics: 1 } }, chem: { kg: 8000, hp: 12, cost: { frame: 2, fluidics: 3 } }, mill: { kg: 11000, hp: 20, cost: { steel: 5, motor: 1 } }, fab: { kg: 8000, hp: 14, cost: { frame: 3, motor: 2, chip: 0.1 } }, chipfab: { kg: 7000, hp: 9, cost: { frame: 2, optics: 2, fluidics: 1 } }, foundry: { kg: 9000, hp: 15, cost: { steel: 3, motor: 1, frame: 1 } } };
const only = (mach, what, name, rows) => fam('works', name, { mach, post: 0.4, auto: 0.6, look: 'rig', in: 'mach', only: what.split(' '), speed: 2.6, ef: 0.8, ...K[mach] }, rows.map(([n, kit, o = {}]) => [n, { kit, ...o }]));
only('crusher', 'ironfines', 'ore preparation', [['iron ore cone crusher', 'hopper drum belt'], ['magnetite rod mill', 'drum drum gear'], ['high pressure grinding rolls', 'rolls press hopper', { speed: 3.2, kg: 17000 }]]);
only('crusher', 'grit', 'ore preparation', [['silicate hammer mill', 'hopper drum stack'], ['vibrating screen', 'bed hopper belt', { kg: 5000 }], ['rock melter', 'kiln hopper pipes', { ef: 1.4 }]]);
only('crusher', 'sulfidefines ilmfines', 'ore preparation', [['sulfide impact crusher', 'hopper rolls gear'], ['ilmenite pulveriser', 'drum hopper arm']]);
only('crusher', 'rarefines', 'ore preparation', [['jet mill', 'tanks pipes chamber', { kg: 6000 }], ['cryogenic mill', 'chamber tanks drum']]);
only('separator', 'ironconc', 'refining', [['wet magnetic separator', 'drum tanks belt'], ['high gradient magnet', 'coil chamber pipes']]);
only('separator', 'sulfconc', 'refining', [['froth flotation column', 'tower tanks pipes'], ['hydrocyclone bank', 'stack stack pipes', { kg: 5000 }]]);
only('separator', 'rareconc', 'refining', [['solvent extraction row', 'tanks tanks pipes'], ['ion exchange column', 'tower tower pipes'], ['plasma mass filter', 'coil coil chamber', { speed: 3.4, ef: 2.4 }]]);
only('separator', 'water', 'refining', [['ice sublimator', 'chamber tanks pipes'], ['vapour still', 'tower kiln pipes'], ['reverse osmosis rack', 'stack tanks pipes', { kg: 5000 }]]);
only('electrolyser', 'hydrogen', 'gas works', [['solid oxide stack', 'stack kiln pipes', { ef: 0.7 }], ['high pressure electrolyser', 'stack tanks pipes'], ['photolysis panel', 'laser tanks bed', { ef: 0.55, speed: 1.6 }]]);
only('furnace', 'iron', 'metal works', [['hydrogen shaft furnace', 'tower hopper pipes'], ['rotary kiln', 'kiln gear hopper'], ['electrowinning cells', 'tanks stack pipes', { ef: 1 }]]);
only('furnace', 'steel', 'metal works', [['oxygen converter', 'kiln arm pipes'], ['ladle furnace', 'kiln gantry arm'], ['vacuum degasser', 'chamber kiln pipes'], ['continuous caster', 'tower rolls belt', { speed: 3.4, kg: 21000 }], ['scrap remelter', 'hopper kiln press']]);
only('furnace', 'copper', 'metal works', [['flash smelter', 'kiln tower pipes'], ['copper refining cells', 'tanks tanks gantry']]);
only('furnace', 'silicon', 'metal works', [['crystal puller', 'tower chamber spindle'], ['zone refiner', 'coil bed chamber'], ['silicon arc pit', 'kiln arm hopper']]);
only('furnace', 'titanium tialloy', 'metal works', [['titanium sponge retort', 'chamber tanks kiln'], ['electron beam hearth', 'chamber laser kiln'], ['vacuum arc remelter', 'tower chamber coil', { speed: 3, kg: 16000 }]]);
only('furnace', 'rare', 'metal works', [['rare earth reduction cell', 'kiln stack pipes'], ['molten salt pot line', 'stack stack gantry']]);
only('chem', 'polymer', 'chemical works', [['film blower', 'tower rolls reel'], ['injection moulder', 'hopper press bed'], ['foam line', 'tanks belt chamber']]);
only('chem', 'composite', 'chemical works', [['carbon fibre oven', 'kiln rolls reel'], ['filament winder', 'spindle reel gantry'], ['tape layer', 'gantry arm bed'], ['curing press', 'press chamber stack']]);
only('chem', 'charge', 'chemical works', [['nitration loop', 'tanks pipes chamber'], ['propellant mixer', 'drum hopper arm'], ['charge casting pit', 'chamber stack gantry']]);
only('chem', 'uranium', 'chemical works', [['gas centrifuge hall', 'stack stack stack', { speed: 3, kg: 14000 }], ['fuel dissolver', 'tanks chamber pipes']]);
only('chem', 'hose bolts', 'rubber works', [['hose braider', 'spindle reel reel'], ['gasket cutter', 'gantry bed laser', { kg: 4000 }], ['rubber press', 'press stack bed']]);
only('chem', 'pipe plate', 'composite works', [['tank winding machine', 'spindle reel arm'], ['autoclave tunnel', 'chamber chamber pipes'], ['honeycomb expander', 'bed rolls gantry']]);
only('mill', 'ibeam box channel angle', 'section works', [['beam mill', 'rolls rolls belt', { speed: 3.6, kg: 22000 }], ['tube welder', 'rolls arm laser'], ['section bender', 'rolls press gear'], ['beam saw', 'bed gantry spindle', { kg: 6000 }], ['roll former', 'rolls rolls bed']]);
only('mill', 'plate', 'plate works', [['plate mill', 'rolls press belt', { speed: 3.4, kg: 24000 }], ['plasma cutter', 'bed gantry laser'], ['water jet cutter', 'bed gantry tanks'], ['plate shear', 'press bed', { kg: 9000 }], ['armour quench tank', 'tanks gantry kiln'], ['embossing press', 'press rolls', { kg: 10000 }]]);
only('mill', 'bolts', 'fastener works', [['bolt header', 'press reel hopper'], ['thread roller', 'rolls hopper gear'], ['nut former', 'press hopper gear'], ['rivet machine', 'press reel', { kg: 5000 }], ['screw lathe', 'spindle reel bed']]);
only('mill', 'rod', 'bar works', [['bar peeler', 'spindle rolls bed'], ['shaft lathe', 'bed spindle spindle'], ['cross wedge roll', 'rolls rolls gear'], ['centreless grinder', 'spindle bed gear']]);
only('mill', 'pipe duct', 'tube works', [['seamless tube piercer', 'rolls kiln spindle'], ['pipe drawing bench', 'bed arm rolls'], ['duct former', 'rolls press bed'], ['barrel rifling bench', 'bed spindle arm'], ['gun drill', 'spindle bed tanks']]);
only('mill', 'block ring', 'forge', [['drop hammer', 'press tower', { kg: 26000, hp: 36 }], ['ring rolling mill', 'rolls drum press'], ['isostatic press', 'chamber press tanks'], ['sand foundry', 'hopper kiln gantry']]);
only('mill', 'busbar reel wire', 'conductor works', [['wire drawing line', 'reel rolls reel'], ['cable strander', 'drum reel reel'], ['busbar bender', 'press arm bed'], ['foil mill', 'rolls reel rolls'], ['superconductor extruder', 'press coil reel']]);
only('mill', 'fins board', 'sheet works', [['fin press', 'press reel bed'], ['electrode coater', 'rolls tanks reel'], ['cell can drawer', 'press hopper belt']]);
only('fab', 'gear', 'gear works', [['gear hobber', 'spindle gear bed'], ['gear shaper', 'press gear spindle'], ['gear grinder', 'spindle gear laser'], ['ring gear broach', 'tower gear press']]);
only('fab', 'bearing spring', 'bearing works', [['ball lapping machine', 'drum gear hopper'], ['race grinder', 'spindle gear bed'], ['spring coiler', 'reel arm spindle'], ['bearing press', 'press arm belt']]);
only('fab', 'valve elbow', 'fitting works', [['pipe bender', 'arm rolls bed'], ['valve machining centre', 'gantry spindle bed'], ['flange lathe', 'spindle bed gear'], ['orbital welder', 'arm gear laser']]);
only('fab', 'pump tank', 'vessel works', [['pump assembly bench', 'bed arm arm'], ['tank spinning lathe', 'spindle drum arm'], ['vessel welder', 'gantry laser drum'], ['leak test chamber', 'chamber tanks pipes']]);
only('fab', 'motor', 'motor works', [['stator winder', 'spindle reel coil'], ['rotor balancer', 'spindle bed laser'], ['motor assembly cell', 'arm arm belt'], ['lamination stamper', 'press reel stack']]);
only('fab', 'coil', 'magnet works', [['coil winder', 'reel coil arm'], ['magnet charger', 'coil coil stack'], ['toroid winder', 'coil spindle reel'], ['cryostat bench', 'chamber tanks coil']]);
only('fab', 'lens', 'optical works', [['lens polisher', 'spindle spindle tanks'], ['mirror coater', 'chamber drum laser'], ['laser rod grower', 'tower kiln chamber'], ['fibre drawing tower', 'tower reel kiln']]);
only('fab', 'bracket door', 'joinery', [['bracket press', 'press belt arm'], ['door assembly jig', 'gantry bed arm'], ['robot weld cell', 'arm arm bed'], ['metal printer', 'chamber gantry laser', { ef: 1.4 }]]);
only('fab', 'block', 'magnet works', [['magnet sintering press', 'press kiln chamber'], ['catalyst coater', 'drum tanks chamber']]);
only('fab', 'frame', 'structure works', [['truss welding jig', 'gantry arm arm', { speed: 3.2 }], ['node caster', 'kiln press hopper']]);
only('fab', 'fluidics', 'fitting works', [['manifold mill', 'gantry spindle bed'], ['fluid rig line', 'arm belt pipes', { speed: 3 }]]);
only('fab', 'fuelrod', 'fuel works', [['pellet press', 'press hopper kiln'], ['rod filling cell', 'chamber arm stack']]);
only('fab', 'optics', 'optical works', [['glass float bath', 'kiln belt rolls'], ['crystal grower', 'tower chamber kiln']]);
only('chipfab', 'wafer', 'chip works', [['wafer saw', 'spindle bed stack', { kg: 4000 }], ['epitaxy reactor', 'chamber pipes tanks'], ['wafer polisher', 'spindle tanks arm']]);
only('chipfab', 'chip', 'chip works', [['lithography scanner', 'chamber laser gantry', { speed: 3, kg: 12000 }], ['plasma etcher', 'chamber pipes stack'], ['ion implanter', 'coil chamber stack'], ['bonding line', 'belt arm arm']]);
only('chipfab', 'board', 'board works', [['pick and place line', 'belt gantry arm'], ['reflow oven', 'kiln belt', { kg: 4000 }], ['board tester', 'stack arm bed', { kg: 3500 }]]);
only('foundry', 'shell', 'munitions works', [['shell body forge', 'press kiln belt'], ['fuse assembly line', 'belt arm stack'], ['shell filling line', 'hopper belt tanks']]);
only('foundry', 'heavy', 'munitions works', [['heavy shell lathe', 'spindle bed gantry'], ['heavy shell press', 'press press belt', { kg: 19000 }]]);
only('foundry', 'slug', 'munitions works', [['slug sinter press', 'press kiln hopper'], ['sabot moulder', 'hopper press reel']]);
only('foundry', 'missile torpedo', 'munitions works', [['seeker bench', 'bed laser stack'], ['motor casting pit', 'chamber gantry tanks'], ['warhead hall', 'gantry arm stack'], ['missile mating rail', 'bed gantry belt', { speed: 3.4, kg: 18000 }]]);
// close to light: matter and antimatter, thrown out at six tenths of the speed of light, and hydrogen pressed until it is a metal
fam('move', 'antimatter drives', { kg: 9000, hp: 20, dir: 1, look: 'engine', in: 'engine', post: 0.5, auto: 0.8, cool: 0.4, Tmax: 2600, bell: 'ring', cost: { tialloy: 4, coil: 6, fluidics: 2, chip: 0.4 } }, [['antimatter beam drive', { F: 2.4e6, isp: 1.834e7, pw: 12 }]]);
fam('move', 'hydrogen tanks', { kg: 1500, hp: 12, tank: 0, look: 'tank', cost: { composite: 3, coil: 1, fluidics: 1 } }, [['frozen fuel tank', { cap: 12000 }]]);
// a magnet as wide as the ship: what is charged goes round it, from the star's storms and from the gas ahead at a fraction of light
fam('guard', 'shields', { kg: 2400, hp: 8, look: 'dish', pw: 6, cost: { coil: 5, frame: 1, chip: 0.2 } }, [['magnetic shield', { field: 1 }], ['great magnetic shield', { field: 4, pw: 20, kg: 7200, cost: { coil: 14, frame: 3, chip: 0.4 } }]]);
// rooms to live in, not to be stored in: space enough to walk about, plants, daylight lamps, a window of one's own
fam('crew', 'homes', { ...ROOM, kg: 1900, look: 'lounge', in: 'commons', pw: 0.05, cost: { frame: 4, polymer: 3, fluidics: 1 } }, [['great room', { fun: 3, mood: 0.02 }], ['promenade', { kg: 1300, look: 'corridor', in: 'promenade', fast: 1.15, pw: 0 }], ['cabin for one', { crew: 0.25, bunk: 1.7, fun: 0.5, mood: 0.03, look: 'quarters', in: 'cabin' }], ['kitchen', { meal: 1.4, fun: 1, post: 0.1, auto: 0.6, look: 'galley', in: 'kitchen' }],
  ['laboratory aboard', { kg: 2400, fun: 0.5, in: 'lab' }], ['picture house', { fun: 5, in: 'cinema' }], ['swimming hall', { fun: 5, wash: 1, kg: 6200, in: 'pool' }], ['class room', { fun: 2, in: 'class' }],
  ['bath', { wash: 2, fun: 2, kg: 2900, in: 'bath' }], ['study', { fun: 2, in: 'study' }], ['gym hall', { gym: 1, fun: 0.5, in: 'gymhall' }], ['winter garden', { grow: 0.5, fun: 4, pw: 0.25, kg: 3200, look: 'dome', in: 'park' }]]);
// a hangar: a floor for craft to stand on, open to the front. A round tank for the fuel of others. Freight in boxes, locked to the back of a ship
fam('haul', 'decks and freight', { kg: 900, hp: 9, cost: { frame: 2, plate: 1 } }, [['hangar deck', { hold: 9000, load: 1, air: 1, kg: 1100, look: 'deck', in: 'hangar' }], ['round tank', { hold: 38000, kg: 1500, look: 'sphere', cost: { plate: 2, fluidics: 1 } }], ['freight box', { hold: 26000, kg: 620, look: 'box', cost: { frame: 1, plate: 1 } }]]);
// many thin sheets with room between: the first one shatters a small fast thing, the rest catch the dust. Light, and no use against a rail gun
fam('hull', 'layered armour', { kg: 1500, hp: 20, metal: 'plate', look: 'spaced', split: 9, vs: 0.7, vx: 0.55, cost: { plate: 1, composite: 1 } }, [['layered bumper', {}], ['steel honeycomb belt', { kg: 7400, hp: 62, split: 14, cost: { plate: 3 } }]]);
// ---- the forge ---------------------------------------------------------------------------------------------------------------------
// A weapon from a number. Bore, length and pressure give the muzzle speed; the energy of the shot gives the weight of the gun that can
// take it, the heat it must lose gives how often it may fire. Any whole number is a weapon, the same one on every machine; the catalogue
// holds the first few hundred, forge(seed) makes the rest
export const forge = seed => {
  let h = (Math.imul(seed + 1, 2654435761) >>> 0) || 1; const R = () => ((h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0, h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0, h ^= h >>> 16, h >>>= 0) / 4294967296), pick = a => a[Math.floor(R() * a.length)], r1 = v => +v.toPrecision(2), kind = pick(['gun', 'gun', 'gun', 'auto', 'flak', 'rail', 'coil', 'msl', 'msl', 'torp', 'laser', 'laser', 'horn']), who = pick(['Harrow', 'Kestrel', 'Anvil', 'Thorn', 'Osprey', 'Mace', 'Basalt', 'Viper', 'Lodestar', 'Rook', 'Tempest', 'Brand', 'Halberd', 'Sable', 'Pike', 'Garnet']), mk = 1 + Math.floor(R() * 9), cost = { steel: 4, motor: 2, chip: 0.1 };
  if (kind === 'gun' || kind === 'auto' || kind === 'flak') { const cal = kind === 'auto' ? pick([20, 25, 30, 35, 40, 50]) : kind === 'flak' ? pick([35, 40, 57, 76, 90]) : pick([57, 76, 88, 100, 105, 120, 127, 152, 180, 203, 240]), L = 30 + Math.round(R() * 45), n = kind === 'auto' ? pick([1, 2, 4, 6]) : cal > 150 ? pick([1, 1, 2, 3]) : pick([1, 1, 2, 3, 4]), m = 7800 * 0.785 * (cal / 1000) ** 3 * 3.4 * (kind === 'gun' ? 0.75 : 0.6), v = Math.round((620 + 9.5 * L) * (0.85 + 0.35 * R())), E = 0.5 * m * v * v, spin = n === 6; const rof = spin ? 0.05 : Math.max(0.06, 0.045 * Math.cbrt(E / 1e4) ** 1.6), kg = Math.round(900 + 7e-4 * E * Math.sqrt(n) + 420 * n);
    return { n: `${cal} mm ${who} L${L}${n > 1 ? ['', '', ' twin', ' triple', ' quad', '', ' rotary'][n] : ''}`, base: { wpn: kind === 'flak' ? 'pdc' : 'gun', ammo: cal > 60 ? 'heavy' : 'shell', pw: 1, post: cal > 90 ? 1 : 0.5, auto: 0.55, tur: cal > 60 ? 'cannon' : 'gun', look: 'laser', cost, kg, hp: Math.round(8 + kg / 900), v, slug: r1(m), rof: r1(rof), range: Math.round(1200 + v * 2.2 + cal * 14), bar: n, ...(spin ? { spin: 1 } : {}), ...(cal >= 57 ? { boom: r1(m * 1.3) } : {}), ...(kind === 'flak' ? { prox: 6 + Math.round(cal / 6) } : {}) } }; }
  if (kind === 'rail' || kind === 'coil') { const m = r1(1.5 * Math.pow(20, R())), v = Math.round((kind === 'rail' ? 2400 : 1600) + 2600 * R()), E = 0.5 * m * v * v / 1e6, n = R() < 0.25 ? 2 : 1, fixed = R() < 0.4; return { n: `${who} ${kind === 'rail' ? 'railgun' : 'coilgun'} ${Math.round(E * n)} MJ${n > 1 ? ' twin' : ''}`, base: { wpn: 'rail', ammo: 'slug', post: 0.6, auto: 0.6, v, slug: m, rof: r1(0.5 + E / 38), range: Math.round(2600 + v * 1.1), shot: r1(E * 1.45), kg: Math.round(3200 + E * 95 * n), hp: 16, bar: n, ...(fixed ? { dir: 1, look: 'rail' } : { look: 'laser', tur: kind }), ...(kind === 'coil' && fixed ? { rings: 1 } : {}), cost: { coil: 5, steel: 3, chip: 0.1 } } }; }
  if (kind === 'msl' || kind === 'torp') { const t = kind === 'torp', M = Math.round((t ? 700 : 40) * Math.pow(t ? 4 : 18, R())), acc = Math.round((t ? 80 : 160) + 380 * R() * Math.sqrt((t ? 700 : 40) / M)), warhead = r1(M * (t ? 6 : 4.2) * (0.6 + R())); return { n: `${who} Mk ${mk} ${t ? 'torpedo tube' : M < 90 ? 'swarm rack' : M > 450 ? 'cruise cells' : 'missile cells'}`, base: { wpn: 'missile', ammo: t ? 'torpedo' : 'missile', post: t ? 1 : 0.4, auto: t ? 0.4 : 0.8, look: t ? 'tube' : 'launcher', ...(t ? { dir: 1 } : {}), slugT: M, boom: warhead, acc, turn: r1((t ? 1 : 2) + 6 * R() * Math.cbrt(60 / M)), rof: r1(0.4 + M / 130), range: Math.round(3000 + 9 * M + 5000 * R()), kg: Math.round(1800 + M * 5.5), hp: 12, cost: { frame: 3, motor: 1, chip: 0.2 } } }; }
  const horn = kind === 'horn', W = r1((horn ? 180 : 55) * Math.pow(4, R())), war = R() < 0.6; return { n: `${who} ${Math.round(W)} MW ${horn ? 'plasma horn' : war ? 'war laser' : 'cutting laser'}`, base: { wpn: war || horn ? 'beam' : 'mine', W: W * 1e6, range: horn ? Math.round(250 + 300 * R()) : Math.round((war ? 1100 : 220) * (1 + 1.8 * R())), pw: Math.round(W * (1.15 + 0.7 * R())), post: 0.5, auto: 0.7, look: 'laser', tur: horn ? 'horn' : R() < 0.3 ? 'triple' : 'lens', kg: Math.round(2600 + W * 42), hp: 11, cost: { optics: 4, coil: 2, frame: 2, chip: 0.2 } } };
};
{ const seen = new Set(); for (let i = 0; i < 260; i++) { const { n, base } = forge(i); if (seen.has(n)) continue; seen.add(n); const f = { gun: 'forged guns', pdc: 'forged point defence', rail: 'forged magnetic guns', missile: base.dir ? 'forged torpedoes' : 'forged missiles', beam: 'forged beams', mine: 'forged cutters' }[base.wpn]; fam(base.wpn === 'mine' ? 'mine' : base.wpn === 'pdc' ? 'guard' : 'fight', f, base, [[n, {}]]); } }
// the bomb. No air, so no blast wave: a flash of x-rays that boils the skin off whatever faces it, falling with the square of the distance
fam('fight', 'nuclear arms', { kg: 9000, hp: 22, wpn: 'missile', ammo: 'torpedo', nuke: 1, post: 1, auto: 0.3, look: 'launcher', cost: { steel: 4, motor: 1, chip: 0.6, uranium: 2 } }, [['nuclear missile cell', { rof: 60, slugT: 900, boom: 4.2e6, acc: 210, turn: 3, range: 24000 }], ['nuclear torpedo bay', { rof: 90, slugT: 2600, boom: 2.1e7, acc: 90, turn: 1.2, range: 40000, kg: 21000 }], ['nuclear depth rack', { rof: 40, slugT: 400, boom: 8e5, acc: 300, turn: 4, range: 9000, kg: 5200 }]]);
// ---- rooms full of thinking machines. comp: this part is racks, not people, and every watt it draws comes straight back out as heat.
// The draw is per unit of area: a data centre of 4 m2 eats megawatts, so it lives or dies by the pipe that reaches it
fam('crew', 'computer rooms', { ...ROOM, kg: 3400, hp: 9, air: 1, comp: 1, auto: 1, Tmax: 330, cool: 0.5, pipe: 0.9, cp: 0.8, look: 'servers', in: 'servers', cost: { chip: 1.5, frame: 3, fluidics: 2, copper: 1 } }, [
  ['server room', { pw: 0.4, kg: 2600, see: 2600, aim: 0.12, Tmax: 332, cool: 0.35, pipe: 0.7 }],
  ['data centre', { pw: 3.2, kg: 6400, see: 7000, aim: 0.3, robo: 0.2, Tmax: 328, cool: 1.1, pipe: 1.4, cost: { chip: 4, frame: 4, fluidics: 3, copper: 2 } }],
  ['training cluster', { pw: 5.4, kg: 7600, robo: 0.45, eng: 0.08, fix: 0.3, Tmax: 336, cool: 1.4, pipe: 1.6, cost: { chip: 6, frame: 4, fluidics: 3, rare: 0.4 } }],
  ['immersion cooled hall', { pw: 6.8, kg: 9800, see: 5200, aim: 0.25, robo: 0.3, Tmax: 362, cool: 2.2, pipe: 2.2, cp: 2.4, cost: { chip: 5, frame: 4, fluidics: 6, polymer: 2 } }],
]);
// ---- keeping a temperature where it is wanted. therm: a valve that shuts its branch when what is behind it is cold enough.
// chill: a real heat pump, so the coolant leaving it is colder than the radiators, paid for in electricity at a Carnot-limited price
fam('heat', 'regulation', { kg: 1600, hp: 7, pipe: 1.2, cool: 0.5, auto: 1, look: 'pump', in: 'pipes', cost: { fluidics: 3, motor: 1, chip: 0.2 } }, [
  ['thermostat valve', { therm: 1, kg: 700, hp: 4, pw: 0.02, pipe: 1.6, cool: 0.2, cost: { fluidics: 2, motor: 1, chip: 0.1 } }],
  ['chiller', { chill: 0.9, pw: 0.3, kg: 3200, pipe: 1.6, cool: 1.1, cost: { fluidics: 4, motor: 2, coil: 0.5 } }],
  ['great chiller', { chill: 3.4, pw: 1.1, kg: 7400, hp: 14, pipe: 2.4, cool: 1.8, cost: { fluidics: 6, motor: 3, coil: 1 } }],
  ['air conditioner', { acon: 0.25, air: 1, pw: 0.12, kg: 2200, pipe: 0.9, cool: 0.6, look: 'life', in: 'life', cost: { fluidics: 3, motor: 1, polymer: 1 } }],
]);
export const LATER = F.splice(first);
export const PARTS = F;
