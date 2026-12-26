// matter/law: what matter does. One table and one set of laws for everything there is: a planet, a hull plate, a toilet, the air in a
// room. Nothing in here knows how big a thing is. Whoever computes (the graphics card on a million grains, or the ship model on whole parts)
// asks the same questions here and only chooses how finely to ask them.
// SI units: kg, m, s, J, K, Pa. e is heat content in J/kg counted from 0 K.
//   rho density, E Young, nu Poisson, Y yield stress, S tensile strength, epsF strain at failure, mu inner friction
//   cp heat capacity, k conduction W/(m K), Tm melts, Lf heat of melting, Tb boils at 1 bar, Lv heat of boiling, M kg/mol of the vapour
//   Kp how fast it stiffens when squeezed (4 for most; for the deep Earth the value that meets PREM's pressures with this law)
//   gru Grüneisen, em emissivity, ab share of near infrared light it takes up
export const SIGMA = 5.670374e-8, RGAS = 8.314462, CLIGHT = 299792458, G = 6.6743e-11, BAR = 1e5;
const m = (kind, rho, E, nu, Y, S, epsF, mu, cp, k, Tm, Lf, Tb, Lv, M, gru, em, ab, Kp = 4) => ({ Kp, kind, rho, E, nu, Y, S, epsF, mu, cp, k, Tm, Lf, Tb, Lv, M, gru, em, ab, K: kind < 2 ? E / (3 * (1 - 2 * nu)) : E, Gs: kind < 2 ? E / (2 * (1 + nu)) : 0, Rs: RGAS / M, gam: kind === 0 ? 1.667 : Math.abs(M - 0.018) < 1e-4 ? 1.33 : 1.4 });
// kind: 0 metal, 1 brittle, 2 liquid at room temperature, 3 gas. For liquids and gases the E column is the bulk modulus
export const LAW = {
  steel: m(0, 7850, 200e9, 0.29, 350e6, 500e6, 0.35, 0, 490, 45, 1770, 2.5e5, 3134, 6.09e6, 0.0558, 1.7, 0.6, 0.35),
  titanium: m(0, 4430, 114e9, 0.34, 880e6, 950e6, 0.14, 0, 526, 7, 1900, 2.95e5, 3560, 8.88e6, 0.0479, 1.1, 0.5, 0.45),
  aluminium: m(0, 2700, 69e9, 0.33, 276e6, 310e6, 0.17, 0, 896, 167, 900, 3.97e5, 2743, 1.09e7, 0.027, 2.1, 0.2, 0.1),
  copper: m(0, 8960, 118e9, 0.34, 70e6, 220e6, 0.45, 0, 385, 400, 1358, 2.05e5, 2835, 4.73e6, 0.0635, 2, 0.1, 0.05),
  tungsten: m(0, 19250, 400e9, 0.28, 750e6, 980e6, 0.05, 0, 134, 173, 3695, 1.92e5, 6203, 4.48e6, 0.1838, 1.6, 0.4, 0.4),
  ironrock: m(0, 7800, 190e9, 0.29, 420e6, 500e6, 0.25, 0, 450, 40, 1770, 2.5e5, 3134, 6.09e6, 0.0558, 1.7, 0.8, 0.6),
  composite: m(1, 1600, 70e9, 0.3, 900e6, 600e6, 0.015, 0.6, 1000, 5, 3900, 1e5, 4100, 5.9e7, 0.012, 0.8, 0.9, 0.9),
  ceramic: m(1, 3900, 370e9, 0.22, 2600e6, 300e6, 0.002, 0.7, 880, 30, 2345, 1.07e6, 3250, 1.06e7, 0.04, 1.3, 0.8, 0.2),
  porcelain: m(1, 2400, 70e9, 0.2, 500e6, 45e6, 0.001, 0.7, 900, 1.5, 1900, 5e5, 3200, 1.1e7, 0.045, 1, 0.9, 0.2),
  glass: m(1, 2500, 70e9, 0.23, 1000e6, 50e6, 0.001, 0.4, 840, 1, 1700, 4e5, 3000, 1.1e7, 0.045, 0.6, 0.9, 0.1),
  rock: m(1, 2900, 60e9, 0.25, 300e6, 15e6, 0.002, 0.75, 840, 2.5, 1500, 4.2e5, 3000, 1.1e7, 0.045, 0.9, 0.95, 0.85),
  basalt: m(1, 2900, 78e9, 0.25, 350e6, 17e6, 0.002, 0.75, 840, 2, 1450, 4.2e5, 3000, 1.1e7, 0.045, 0.9, 0.95, 0.9),
  mantle: m(1, 4100, 426e9, 0.217, 300e6, 10e6, 0.002, 0.6, 1100, 4, 1900, 5.5e5, 3300, 1.2e7, 0.045, 1.1, 0.95, 0.9, 3.7),
  core: m(0, 8170, 206e9, 0.289, 200e6, 200e6, 0.3, 0, 700, 80, 1811, 2.5e5, 3134, 6.09e6, 0.0558, 1.6, 0.6, 0.6, 4.8),
  chondrite: m(1, 3400, 55e9, 0.25, 150e6, 9e6, 0.002, 0.8, 800, 1.5, 1500, 4.2e5, 3000, 1.1e7, 0.045, 0.9, 0.95, 0.95),
  rubble: m(1, 2100, 12e9, 0.3, 20e6, 2e5, 0.001, 0.85, 840, 0.1, 1500, 4.2e5, 3000, 1.1e7, 0.045, 0.7, 0.95, 0.95),
  dust: m(1, 1400, 2e8, 0.3, 1e6, 1e3, 0.001, 0.55, 840, 0.01, 1500, 4.2e5, 3000, 1.1e7, 0.045, 0.5, 0.95, 0.95),
  ice: m(1, 917, 9e9, 0.33, 25e6, 2e6, 0.001, 0.25, 2050, 2.2, 273.15, 3.34e5, 373.15, 2.26e6, 0.018, 0.9, 0.97, 0.7),
  polymer: m(0, 1200, 2.4e9, 0.38, 60e6, 65e6, 0.6, 0, 1400, 0.25, 500, 1e5, 700, 1.8e6, 0.05, 1, 0.9, 0.8),
  flesh: m(0, 1050, 5e5, 0.45, 2e5, 5e5, 0.6, 0, 3500, 0.5, 273, 2.4e5, 373, 1.6e6, 0.018, 0.5, 0.97, 0.9),
  water: m(2, 1000, 2.2e9, 0.5, 0, 0, 1, 0, 4180, 0.6, 273.15, 3.34e5, 373.15, 2.26e6, 0.018, 0.5, 0.96, 0.6),
  fuel: m(2, 71, 5e7, 0.5, 0, 0, 1, 0, 9700, 0.1, 14, 5.9e4, 20.3, 4.46e5, 0.002, 0.5, 0.9, 0.3),
  air: m(3, 1.2, 101325, 0, 0, 0, 1, 0, 1005, 0.026, 60, 0, 80, 0, 0.029, 0.4, 0.05, 0.001),
  oxygen: m(3, 1.33, 101325, 0, 0, 0, 1, 0, 918, 0.026, 54, 0, 90, 0, 0.032, 0.4, 0.05, 0.001),
};
export const LAWS = Object.keys(LAW), LID = Object.fromEntries(LAWS.map((k, i) => [k, i]));
// ---- heat: how warm is so much heat, and what state is it in. Melting and boiling take heat without getting warmer ------------------------
// f = share melted, x = share turned to vapour. Under pressure things boil later (Clausius and Clapeyron), and deep inside a world never
export function boils(a, P = BAR) { if (P === BAR) return a.Tb; const d = 1 - a.Rs * a.Tb / a.Lv * Math.log(Math.max(1, P) / BAR); return d < 0.25 ? Infinity : Math.max(a.Tm + 1, a.Tb / d); }
export function state(a, e, o = {}, P = BAR) {
  if (a.kind === 3) { o.T = e / a.cp; o.f = 1; o.x = 1; return o; }
  const e1 = a.cp * a.Tm, e2 = e1 + a.Lf, Tb = boils(a, P), e3 = e2 + a.cp * (Tb - a.Tm), e4 = e3 + a.Lv;
  if (e < e1) { o.T = e / a.cp; o.f = 0; o.x = 0; } else if (e < e2) { o.T = a.Tm; o.f = (e - e1) / a.Lf; o.x = 0; } else if (e < e3) { o.T = a.Tm + (e - e2) / a.cp; o.f = 1; o.x = 0; }
  else if (e < e4) { o.T = Tb; o.f = 1; o.x = (e - e3) / a.Lv; } else { o.T = Tb + (e - e4) * (a.gam - 1) / a.Rs; o.f = 1; o.x = 1; } return o;
}
export const heatOf = (a, T, molten = T > a.Tm) => a.kind === 3 || !molten ? a.cp * T : a.cp * T + a.Lf;       // J/kg, up to boiling
// ---- pressure: squeezed matter pushes back, hot matter pushes more, vapour is a gas ------------------------------------------------------------
export function pressure(a, rho, e) {
  if (a.kind === 3) return rho * a.Rs * e / a.cp; const s = state(a, e, tmp), q = rho / a.rho, cold = a.K / a.Kp * (q ** a.Kp - 1), x = s.x * Math.min(1, Math.max(0, (1 - q) / 0.6)), warm = a.gru * rho * Math.max(0, e - a.cp * 293);
  const solid = s.f >= 1 || q < 0.9 ? Math.max(0, cold + warm * Math.min(1, q * q)) : cold + warm; return (1 - x) * solid + x * rho * a.Rs * s.T;   // matter as dense as the solid is no gas, however hot
}
const tmp = {};
export const sound = (a, T = 293) => a.kind === 3 ? Math.sqrt(a.gam * a.Rs * T) : Math.sqrt((a.K + 4 / 3 * a.Gs) / a.rho);
// ---- strength: what it bears before it flows or parts. Warm metal is soft, molten has none; broken rock still rubs under pressure -----------------
export function strength(a, T, P = 0, dmg = 0, ep = 0, f = 0) {
  if (f >= 1 || a.kind > 1) return 0; const h = Math.min(1, Math.max(0, (T - 293) / (a.Tm - 293))), soft = (1 - h ** 1.03) * (1 - f);
  if (a.kind === 0) return a.Y * (1 + 0.6 * Math.min(1, ep) ** 0.36) * soft * (1 - dmg); return Math.min(a.Y * 4, (a.Y * 0.5 * (1 - dmg) + a.mu * Math.max(0, P))) * soft;
}
export const parts = (a, T, dmg = 0) => a.kind > 1 ? 0 : a.S * Math.max(0, 1 - Math.max(0, (T - 293) / (a.Tm - 293))) * (1 - dmg);
// ---- light and vapour: a surface under a beam. The hotter it is the more it boils (Clausius and Clapeyron), what boils off carries its heat away
// (Hertz and Knudsen), and it pushes on what it left. The surface settles where what comes in is what goes out.
// I W/m2 taken up. Gives T of the surface, kg/(m2 s) thrown off, its speed, and the pressure of the recoil
export const vapour = (a, T) => BAR * Math.exp(Math.min(30, a.Lv / a.Rs * (1 / a.Tb - 1 / T)));
export function boil(a, I, T0 = 293) {
  const Tc = a.Tb * 3.2, out = T => { const p = vapour(a, T), kg = 0.82 * p * Math.sqrt(1 / (TAU_ * a.Rs * T)), h = a.cp * Math.max(0, Math.min(T, Tc) - T0) + a.Lf + a.Lv + 2.2 * a.Rs * T; return [kg * h + a.em * SIGMA * T ** 4, kg, p]; };
  let lo = T0, hi = Tc; if (out(hi)[0] < I) { // more light than the surface can hand on: the vapour itself takes it up and leaves faster
    const [w, kg, p] = out(hi), more = (I - w) / Math.max(1e-9, kg), v0 = Math.sqrt(a.gam * a.Rs * hi), v = Math.sqrt(v0 * v0 + 0.6 * more), s = Math.cbrt(I / w); return { T: hi, kg: kg * s, v: Math.min(v / Math.sqrt(s), 3e5), P: kg * s * Math.min(v / Math.sqrt(s), 3e5) + 0.55 * p }; }
  for (let i = 0; i < 40; i++) { const t = (lo + hi) / 2; if (out(t)[0] > I) hi = t; else lo = t; } const [, kg, p] = out(lo), v = Math.sqrt(a.gam * a.Rs * lo); return { T: lo, kg, v, P: 0.55 * p };
}
const TAU_ = Math.PI * 2;
// what a beam does to a wall in dt: watts w on a spot of radius r, wall d thick at temperature T. Heat runs off sideways and inwards.
// The vapour presses on the molten skin and squirts it out sideways, which takes far less heat than boiling it: that is how a beam really cuts.
// Gives {J kept as heat, kg of vapour, v its speed, melt kg squirted out, vm, N push along the beam, deep metres eaten}
export function beam(a, w, r, dt, T = 293, d = 1) {     // a beam that has begun to dig shines into its own hole, and little finds the way out again
  const A = Math.PI * r * r, deepIn = vapour(a, Math.max(T, boil(a, w * a.ab / A, T).T)) > 2e4, ab = deepIn ? 0.5 + 0.5 * a.ab : a.ab, I = w * ab / A, lead = 4 * a.k * r * Math.max(0, a.Tb - T) * Math.min(1, d / r + 0.2) / A, B = boil(a, Math.max(0, I - lead), T), light = w * (2 - ab) / CLIGHT;
  const hv = a.cp * Math.max(0, B.T - T) + a.Lf + a.Lv + 0.5 * B.v * B.v, hm = a.cp * Math.max(0, a.Tm * 1.1 - T) + a.Lf, vm = Math.sqrt(2 * B.P / a.rho), q = a.kind < 2 ? 0.55 * Math.max(0, 1 - 2e4 / Math.max(1, B.P)) : 0;
  const kg = B.kg * A * dt * (1 - q), melt = B.kg * A * dt * q * hv / (hm + 0.5 * vm * vm), eat = (kg + melt) / a.rho / A, gone = kg * hv + melt * (hm + 0.5 * vm * vm); return { T: B.T, kg, v: B.v, melt, vm, N: B.P * A * (1 - q * 0.5) + light, deep: eat, J: Math.max(0, w * ab * dt - gone), back: w * (1 - ab) };
}
// how wide a beam of wavelength l from a mirror of diameter D is after z metres: light spreads, no mirror can help it
export const spot = (D, l, z, M2 = 1.3) => Math.hypot(0.61 * M2 * l * z / D, Math.min(D / 2, 0.004 * D));
// ---- things that hit. A rod in a wall: both flow, and the wall also resists with its strength (Alekseevskii and Tate) -----------------------------
export function drive(p, t, v, L, Tt = 293, far = 1e9) {   // p rod of length L into t, no thicker than far: how deep, how much of the rod is left
  const Yp = p.Y, Rt = Math.max(1e5, (t.kind ? 0.6 : 3.5) * strength(t, Tt, 0) + (t.kind ? t.Y : 0)); let l = L, z = 0, V = v; const q = Math.sqrt(t.rho / p.rho); for (let i = 0; i < 400 && l > L * 0.02 && V > 20 && z < far; i++) {
    const A = 0.5 * p.rho, B = 0.5 * t.rho, push = Rt - Yp; let u; if (A * V * V < push) { if (push > 0) break; } if (Math.abs(q - 1) < 1e-3) u = (V - 2 * push / (p.rho * V)) / 2; else { const a = B - A, b = 2 * A * V, c = push - A * V * V, D = b * b - 4 * a * c; if (D < 0) break; u = (-b + Math.sqrt(D)) / (2 * a); }
    if (!(u > 0)) break; if (u >= V) { const E = 0.5 * p.rho * l * V * V, r = E / (Rt + B * V * V * 0.5); if (z + r > far) { V *= Math.sqrt(1 - (far - z) / r); z = far; } else { z += r; V = 0; } break; } const dt = Math.min(l / (V - u) / 60, (far - z) / u + 1e-12); z += u * dt; l -= (V - u) * dt; V -= Yp / (p.rho * l) * dt; } return { z, left: Math.max(0, l / L), v: V };
}
// a plate thinner than the thing that hits it does not flow: a round plug is sheared out of it and carried along (after Recht and Ipson)
export function punch(t, m, D, v, h, Tt = 293) {
  const W = Math.PI * D * h * h * 0.6 * strength(t, Tt, 0), plug = t.rho * Math.PI / 4 * D * D * h, E = 0.5 * m * v * v; return E <= W ? { z: h * Math.sqrt(E / W), left: 1, v: 0 } : { z: h, left: 1, v: Math.sqrt(v * v - 2 * W / m) * m / (m + plug) };
}
// a crater: energy against strength in small things, against weight in large ones. Radius in metres (after Holsapple)
export function crater(t, mass, v, rho, g = 0) { const r = Math.cbrt(mass / rho / 4.19), str = Math.max(1e4, t.S * 0.6 + t.Y * 0.02), p2 = 3.22 * g * r / (v * v), p3 = str / (t.rho * v * v), q = rho / t.rho, V = 0.4 * mass / t.rho * (p2 * q ** (1 / 3) + p3 ** 1.275) ** -0.647; return Math.cbrt(V * 3 / (2 * Math.PI)) + r; }
// ---- the same table for the graphics card: five vec4 for each kind of matter, in the order of LAWS ------------------------------------------------
//   0: rho K Gs kind    1: Y S epsF mu    2: cp k Tm Lf    3: Tb Lv Rs gam    4: gru em ab E
export function table() { const o = new Float32Array(LAWS.length * 20); LAWS.forEach((n, i) => { const a = LAW[n]; o.set([a.rho, a.K, a.Gs, a.kind, a.Y, a.S, a.epsF, a.mu, a.cp, a.k, a.Tm, a.Lf, a.Tb, a.Lv, a.Rs, a.gam, a.gru, a.em, a.ab, a.E], i * 20); }); return o; }
