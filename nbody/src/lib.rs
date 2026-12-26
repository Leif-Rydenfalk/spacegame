// Symplectic n-body integrator for a star with planets, 2-D (planar), double precision.
//
// Scheme: Wisdom-Holman in democratic heliocentric coordinates with the Hernandez-Dehnen
// splitting (WHDS). Coordinates are heliocentric positions Q_i = q_i - q_star and barycentric
// velocities V_i = p_i / m_i. The Hamiltonian splits in three pieces:
//   H_kepler = sum_i [ P_i^2 / (2 m~_i) - G m0 m_i / |Q_i| ],  m~_i = m0 m_i / (m0 + m_i)
//   H_jump   = sum_{i<j} P_i . P_j / m0
//   H_inter  = - sum_{i<j} G m_i m_j / |Q_i - Q_j|
// H_kepler is an exact two-body problem with mu = G(m0 + m_i), so one planet alone reproduces
// Kepler to machine precision. H_jump moves positions only, H_inter moves velocities only.
// One step is kick(dt/2) jump(dt/2) kepler(dt) jump(dt/2) kick(dt/2): second order, symplectic,
// time reversible, so the energy error stays bounded instead of growing.
//
// Masses are given as mu = G*m in m^3/s^2 (that is what the game's orbit.js carries), lengths in
// metres, time in seconds. The energy and angular momentum this module reports are G times the
// physical values; only their relative drift is used anywhere.

pub const AU: f64 = 1.495978707e11;
pub const MU_STAR: f64 = 1.32712440018e20;
pub const YEAR: f64 = 365.25 * 86400.0;

// ---------------------------------------------------------------- Stumpff + universal Kepler

// C(z) = (1-cos sqrt z)/z and S(z) = (sqrt z - sin sqrt z)/z^1.5, by series near zero where the
// closed forms cancel. Works for z < 0 (hyperbolic) as well.
// The series is C = sum (-z)^k/(2k+2)! and S = sum (-z)^k/(2k+3)!, written out by Horner with the
// factorials as constants: nine terms, no division, truncation below 1e-13 at |z| = 1 and below
// 1e-20 at the |z| < 0.1 of a normal step. This runs 14 times per step of the whole system, so it
// is the one place where the shape of the code decides the speed of a 200 Myr run.
#[inline(always)]
fn stumpff(z: f64) -> (f64, f64) {
    if z.abs() < 1.0 {
        let c = 0.5 - z * (4.1666666666666664e-2 - z * (1.3888888888888889e-3
            - z * (2.4801587301587302e-5 - z * (2.7557319223985893e-7 - z * (2.0876756987868099e-9
            - z * (1.1470745597729725e-11 - z * (4.7794773323873853e-14 - z * 1.5619206968586225e-16)))))));
        let s = 1.0 / 6.0 - z * (8.3333333333333333e-3 - z * (1.9841269841269841e-4
            - z * (2.7557319223985893e-6 - z * (2.5052108385441719e-8 - z * (1.6059043836821613e-10
            - z * (7.6471637318198165e-13 - z * (2.8114572543455208e-15 - z * 8.2206352466243297e-18)))))));
        (c, s)
    } else if z > 0.0 {
        let r = z.sqrt();
        ((1.0 - r.cos()) / z, (r - r.sin()) / (z * r))
    } else {
        let r = (-z).sqrt();
        ((r.cosh() - 1.0) / (-z), (r.sinh() - r) / ((-z) * r))
    }
}

// Advance a two-body state (position q, velocity w = dq/dt) by dt on its conic, universal
// variables with Newton iteration. Handles ellipse, parabola and hyperbola.
pub fn kepler_step(q: &mut [f64; 2], w: &mut [f64; 2], mu: f64, dt: f64) {
    kepler_hint(q, w, mu, dt, 0.0);
}

// Same, but hint is the universal anomaly the last step of this body came out with. With a fixed
// step size that is nearly the right answer already, so Newton finishes in one or two passes
// instead of four or five. Returns the x it found, to feed the next step. hint = 0 means none.
pub fn kepler_hint(q: &mut [f64; 2], w: &mut [f64; 2], mu: f64, dt: f64, hint: f64) -> f64 {
    if dt == 0.0 {
        return hint;
    }
    let r0 = (q[0] * q[0] + q[1] * q[1]).sqrt();
    let v2 = w[0] * w[0] + w[1] * w[1];
    let sm = mu.sqrt();
    let alpha = 2.0 / r0 - v2 / mu; // 1/a
    let sig = (q[0] * w[0] + q[1] * w[1]) / sm;
    let target = sm * dt;
    // first guess: ellipse gets the linear term, otherwise scale by the conic size
    let mut x = if hint.is_finite() && hint != 0.0 && hint * dt > 0.0 {
        hint
    } else if alpha > 1e-30 {
        target * alpha
    } else {
        dt.signum() * (target.abs() / r0).min(1e12)
    };
    for _ in 0..80 {
        let z = alpha * x * x;
        let (c, s) = stumpff(z);
        let f = sig * x * x * c + (1.0 - r0 * alpha) * x * x * x * s + r0 * x - target;
        let fp = x * x * c + sig * x * (1.0 - z * s) + r0 * (1.0 - z * c);
        if fp == 0.0 {
            break;
        }
        let d = f / fp;
        x -= d;
        if d.abs() <= 1e-14 * x.abs().max(1.0) {
            break;
        }
    }
    let z = alpha * x * x;
    let (c, s) = stumpff(z);
    let f = 1.0 - x * x * c / r0;
    let g = dt - x * x * x * s / sm;
    let nx = f * q[0] + g * w[0];
    let ny = f * q[1] + g * w[1];
    let r = (nx * nx + ny * ny).sqrt();
    let fd = sm / (r * r0) * x * (z * s - 1.0);
    let gd = 1.0 - x * x * c / r;
    let nwx = fd * q[0] + gd * w[0];
    let nwy = fd * q[1] + gd * w[1];
    q[0] = nx;
    q[1] = ny;
    w[0] = nwx;
    w[1] = nwy;
    x
}

// ---------------------------------------------------------------- the system

#[derive(Clone)]
pub struct Sys {
    pub mu0: f64,      // G*M of the central star
    pub mu: Vec<f64>,  // G*m of each orbiting body
    pub s: Vec<f64>,   // flat state, 4 per body: Qx Qy Vx Vy
    pub t: f64,        // seconds since the start
    acc: Vec<f64>,     // scratch for the kick, 2 per body
    xl: Vec<f64>,      // last universal anomaly per body, the Kepler solver's warm start
    pub min_r2: Vec<f64>, // smallest squared distance seen for pair (i, i+1), reset by hand
}

impl Sys {
    pub fn new(mu0: f64, mu: Vec<f64>) -> Sys {
        let n = mu.len();
        Sys { mu0, mu, s: vec![0.0; 4 * n], t: 0.0, acc: vec![0.0; 2 * n], xl: vec![0.0; n], min_r2: vec![f64::MAX; n.max(1) - 1] }
    }
    pub fn n(&self) -> usize { self.mu.len() }

    // Put a body on a Kepler orbit of the central body, elements as in the game's orbit.js
    // (a in metres, mean anomaly M0 at t=0, prograde, argument of periapsis w). The game builds
    // its orbits with mu = mu0 only, so we do the same and the n-body run starts from exactly the
    // state the game shows at t = 0.
    pub fn set_el(&mut self, i: usize, a: f64, e: f64, w: f64, m0: f64) {
        self.set_el_with(i, a, e, w, m0, self.mu0)
    }

    // same, but with the two-body parameter named, so a test can ask for a that is exact under
    // mu0 + mu_i instead of the game's mu0
    pub fn set_el_with(&mut self, i: usize, a: f64, e: f64, w: f64, m0: f64, mu: f64) {
        let mut ea = m0;
        for _ in 0..60 {
            let d = (ea - e * ea.sin() - m0) / (1.0 - e * ea.cos());
            ea -= d;
            if d.abs() < 1e-15 { break; }
        }
        let nu = 2.0 * ((1.0 + e).sqrt() * (ea / 2.0).sin()).atan2((1.0 - e).sqrt() * (ea / 2.0).cos());
        let p = a * (1.0 - e * e);
        let r = p / (1.0 + e * nu.cos());
        let th = w + nu;
        let (ct, st) = (th.cos(), th.sin());
        let k = (mu / p).sqrt();
        let vr = k * e * nu.sin();
        let vt = k * (1.0 + e * nu.cos());
        self.s[4 * i] = r * ct;
        self.s[4 * i + 1] = r * st;
        self.s[4 * i + 2] = vr * ct - vt * st;
        self.s[4 * i + 3] = vr * st + vt * ct;
    }

    // The velocities written by set_el are relative to the star. Call this once after all bodies
    // are placed to turn them into barycentric velocities (V_i = v_i - v_com).
    pub fn to_bary(&mut self) {
        let mut mt = self.mu0;
        let (mut px, mut py) = (0.0, 0.0);
        for i in 0..self.n() {
            mt += self.mu[i];
            px += self.mu[i] * self.s[4 * i + 2];
            py += self.mu[i] * self.s[4 * i + 3];
        }
        let (cx, cy) = (px / mt, py / mt);
        for i in 0..self.n() {
            self.s[4 * i + 2] -= cx;
            self.s[4 * i + 3] -= cy;
        }
    }

    // acceleration from the other orbiting bodies; also records the closest approach of each
    // neighbouring pair, which costs nothing here because the distances are already computed
    fn kick(&mut self, dt: f64) {
        let n = self.n();
        for a in self.acc.iter_mut() { *a = 0.0; }
        for i in 0..n {
            let (xi, yi) = (self.s[4 * i], self.s[4 * i + 1]);
            for j in (i + 1)..n {
                let dx = self.s[4 * j] - xi;
                let dy = self.s[4 * j + 1] - yi;
                let r2 = dx * dx + dy * dy;
                if j == i + 1 && r2 < self.min_r2[i] { self.min_r2[i] = r2; }
                let inv = 1.0 / (r2 * r2.sqrt());
                let (fx, fy) = (dx * inv, dy * inv);
                self.acc[2 * i] += self.mu[j] * fx;
                self.acc[2 * i + 1] += self.mu[j] * fy;
                self.acc[2 * j] -= self.mu[i] * fx;
                self.acc[2 * j + 1] -= self.mu[i] * fy;
            }
        }
        for i in 0..n {
            self.s[4 * i + 2] += dt * self.acc[2 * i];
            self.s[4 * i + 3] += dt * self.acc[2 * i + 1];
        }
    }

    // H_jump: every position drifts with the summed momentum of the *other* bodies over the star
    fn jump(&mut self, dt: f64) {
        let n = self.n();
        let (mut px, mut py) = (0.0, 0.0);
        for i in 0..n {
            px += self.mu[i] * self.s[4 * i + 2];
            py += self.mu[i] * self.s[4 * i + 3];
        }
        for i in 0..n {
            let ox = px - self.mu[i] * self.s[4 * i + 2];
            let oy = py - self.mu[i] * self.s[4 * i + 3];
            self.s[4 * i] += dt * ox / self.mu0;
            self.s[4 * i + 1] += dt * oy / self.mu0;
        }
    }

    // H_kepler: each body on its own two-body orbit with mu0 + mu_i. V is the barycentric
    // velocity, dQ/dt is V scaled by (1 + mu_i/mu0), so convert in and out.
    fn drift(&mut self, dt: f64) {
        for i in 0..self.n() {
            let f = 1.0 + self.mu[i] / self.mu0;
            let mut q = [self.s[4 * i], self.s[4 * i + 1]];
            let mut w = [self.s[4 * i + 2] * f, self.s[4 * i + 3] * f];
            self.xl[i] = kepler_hint(&mut q, &mut w, self.mu0 + self.mu[i], dt, self.xl[i]);
            self.s[4 * i] = q[0];
            self.s[4 * i + 1] = q[1];
            self.s[4 * i + 2] = w[0] / f;
            self.s[4 * i + 3] = w[1] / f;
        }
    }

    pub fn step(&mut self, dt: f64) {
        self.kick(0.5 * dt);
        self.jump(0.5 * dt);
        self.drift(dt);
        self.jump(0.5 * dt);
        self.kick(0.5 * dt);
        self.t += dt;
    }

    // Kick from the star on a giant-centred moon system: the direct pull on the moon minus the
    // pull on the giant itself (the indirect term). star is the star's position relative to the
    // giant. Position-only, so it is a valid extra term in the kick half-steps.
    fn tide(&mut self, star: [f64; 2], mu_star: f64, dt: f64) {
        let rs = (star[0] * star[0] + star[1] * star[1]).sqrt();
        let is3 = 1.0 / (rs * rs * rs);
        for i in 0..self.n() {
            let dx = star[0] - self.s[4 * i];
            let dy = star[1] - self.s[4 * i + 1];
            let d2 = dx * dx + dy * dy;
            let id3 = 1.0 / (d2 * d2.sqrt());
            self.s[4 * i + 2] += dt * mu_star * (dx * id3 - star[0] * is3);
            self.s[4 * i + 3] += dt * mu_star * (dy * id3 - star[1] * is3);
        }
    }

    // one step of a moon system, with the star's tide folded into the two kick half-steps
    pub fn step_tide(&mut self, dt: f64, star: [f64; 2], mu_star: f64) {
        self.kick(0.5 * dt);
        self.tide(star, mu_star, 0.5 * dt);
        self.jump(0.5 * dt);
        self.drift(dt);
        self.jump(0.5 * dt);
        self.tide(star, mu_star, 0.5 * dt);
        self.kick(0.5 * dt);
        self.t += dt;
    }

    // delta-v on one body in the inertial frame: the body gains dv, the rest of the system keeps
    // its velocity, and all barycentric velocities shift by the new centre-of-mass motion.
    pub fn push(&mut self, i: usize, dvx: f64, dvy: f64) {
        let mut mt = self.mu0;
        for k in 0..self.n() { mt += self.mu[k]; }
        let (sx, sy) = (self.mu[i] * dvx / mt, self.mu[i] * dvy / mt);
        self.s[4 * i + 2] += dvx;
        self.s[4 * i + 3] += dvy;
        for k in 0..self.n() {
            self.s[4 * k + 2] -= sx;
            self.s[4 * k + 3] -= sy;
        }
    }

    // G times the total energy
    pub fn energy(&self) -> f64 {
        let n = self.n();
        let mut e = 0.0;
        for i in 0..n {
            let (x, y) = (self.s[4 * i], self.s[4 * i + 1]);
            let (vx, vy) = (self.s[4 * i + 2], self.s[4 * i + 3]);
            let r = (x * x + y * y).sqrt();
            e += self.mu[i] * (self.mu0 + self.mu[i]) * (vx * vx + vy * vy) / (2.0 * self.mu0);
            e -= self.mu0 * self.mu[i] / r;
            for j in (i + 1)..n {
                let dx = self.s[4 * j] - x;
                let dy = self.s[4 * j + 1] - y;
                let mm = self.mu[i] * self.mu[j];
                e += mm * (vx * self.s[4 * j + 2] + vy * self.s[4 * j + 3]) / self.mu0;
                e -= mm / (dx * dx + dy * dy).sqrt();
            }
        }
        e
    }

    // G times the total angular momentum (scalar, the system is planar)
    pub fn angmom(&self) -> f64 {
        let mut l = 0.0;
        for i in 0..self.n() {
            l += self.mu[i] * (self.s[4 * i] * self.s[4 * i + 3] - self.s[4 * i + 1] * self.s[4 * i + 2]);
        }
        l
    }

    // true star-relative velocity of body i: V_i minus the star's own barycentric velocity
    pub fn helio_v(&self, i: usize) -> (f64, f64) {
        let (mut px, mut py) = (0.0, 0.0);
        for k in 0..self.n() {
            px += self.mu[k] * self.s[4 * k + 2];
            py += self.mu[k] * self.s[4 * k + 3];
        }
        (self.s[4 * i + 2] + px / self.mu0, self.s[4 * i + 3] + py / self.mu0)
    }

    // osculating semi-major axis and eccentricity around the star, no trig needed
    pub fn el(&self, i: usize) -> (f64, f64) {
        let (x, y) = (self.s[4 * i], self.s[4 * i + 1]);
        let (vx, vy) = self.helio_v(i);
        let mu = self.mu0 + self.mu[i];
        let r = (x * x + y * y).sqrt();
        let v2 = vx * vx + vy * vy;
        let a = 1.0 / (2.0 / r - v2 / mu);
        let h = x * vy - y * vx;
        let q = 1.0 - h * h / (mu * a);
        (a, if q > 0.0 { q.sqrt() } else { 0.0 })
    }

    // mu0, t, then mu, state and the Kepler warm starts, so a reloaded run is bit for bit the one
    // that was dumped
    pub fn dump(&self) -> Vec<f64> {
        let mut v = vec![self.mu0, self.t];
        v.extend_from_slice(&self.mu);
        v.extend_from_slice(&self.s);
        v.extend_from_slice(&self.xl);
        v
    }
    pub fn load(v: &[f64]) -> Sys {
        let n = (v.len() - 2) / 6;
        let mut s = Sys::new(v[0], v[2..2 + n].to_vec());
        s.t = v[1];
        s.s.copy_from_slice(&v[2 + n..2 + 5 * n]);
        s.xl.copy_from_slice(&v[2 + 5 * n..2 + 6 * n]);
        s
    }
}

// ---------------------------------------------------------------- the game's own system

pub struct Plan { pub name: &'static str, pub mu: f64, pub a_au: f64, pub e: f64, pub w: f64, pub m0: f64 }

// exactly the numbers in src/space/orbit.js
pub const PLANETS: [Plan; 7] = [
    Plan { name: "I",    mu: 2.2e13, a_au: 0.4,  e: 0.09, w: 1.2, m0: 0.5 },
    Plan { name: "II",   mu: 3.2e14, a_au: 0.72, e: 0.01, w: 0.3, m0: 2.9 },
    Plan { name: "GIANT", mu: 1.2e17, a_au: 1.1, e: 0.03, w: 2.0, m0: 4.1 },
    Plan { name: "IV",   mu: 4.3e13, a_au: 1.6,  e: 0.07, w: 5.0, m0: 1.0 },
    Plan { name: "V",    mu: 9.0e16, a_au: 5.4,  e: 0.05, w: 0.2, m0: 3.3 },
    Plan { name: "VI",   mu: 2.4e16, a_au: 11.0, e: 0.04, w: 4.0, m0: 5.5 },
    Plan { name: "VII",  mu: 6.8e15, a_au: 30.0, e: 0.01, w: 1.0, m0: 0.7 },
];
pub const GIANT: usize = 2;
// the giant's two moons: home (g = 8.7 m/s^2 at R = 5200 km) and the small one
pub const MOONS: [Plan; 2] = [
    Plan { name: "HOME", mu: 8.7 * 5.2e6 * 5.2e6, a_au: 0.0, e: 0.004, w: 0.4, m0: 1.3 },
    Plan { name: "MOON", mu: 3.0e12, a_au: 0.0, e: 0.02, w: 3.0, m0: 0.2 },
];
pub const MOON_A: [f64; 2] = [4.2e8, 9.5e8]; // metres from the giant

// dphase shifts every mean anomaly, for runs from slightly different starting phases
pub fn system(dphase: &[f64]) -> Sys {
    let mut s = Sys::new(MU_STAR, PLANETS.iter().map(|p| p.mu).collect());
    for (i, p) in PLANETS.iter().enumerate() {
        let d = if i < dphase.len() { dphase[i] } else { 0.0 };
        s.set_el(i, p.a_au * AU, p.e, p.w, p.m0 + d);
    }
    s.to_bary();
    s
}

// giant-centred system of the two moons. The star's pull is added by the caller as a tide.
pub fn moon_system() -> Sys {
    let mut s = Sys::new(PLANETS[GIANT].mu, MOONS.iter().map(|m| m.mu).collect());
    for (i, m) in MOONS.iter().enumerate() {
        s.set_el(i, MOON_A[i], m.e, m.w, m.m0);
    }
    s.to_bary();
    s
}

// Hill radius of a body of mass mu at distance r from a star of mass mu0
pub fn hill(r: f64, mu: f64, mu0: f64) -> f64 { r * (mu / (3.0 * mu0)).powf(1.0 / 3.0) }

// smallest xoshiro-style pseudo random in [-1,1), seeded, so runs are repeatable
pub struct Rng(pub u64);
impl Rng {
    pub fn next(&mut self) -> f64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        ((x >> 11) as f64 / (1u64 << 53) as f64) * 2.0 - 1.0
    }
}

// ---------------------------------------------------------------- C ABI, also used from wasm

#[no_mangle]
pub extern "C" fn nb_alloc(bytes: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(bytes);
    let p = v.as_mut_ptr();
    core::mem::forget(v);
    p
}

#[no_mangle]
pub extern "C" fn nb_free(p: *mut u8, bytes: usize) {
    if !p.is_null() { unsafe { drop(Vec::from_raw_parts(p, 0, bytes)); } }
}

/// mus points at n doubles, state at 4n doubles (Qx Qy Vx Vy per body, star-relative velocities).
#[no_mangle]
pub extern "C" fn nb_new(mu0: f64, n: usize, mus: *const f64, state: *const f64) -> *mut Sys {
    let mu = unsafe { core::slice::from_raw_parts(mus, n) }.to_vec();
    let mut s = Sys::new(mu0, mu);
    s.s.copy_from_slice(unsafe { core::slice::from_raw_parts(state, 4 * n) });
    s.to_bary();
    Box::into_raw(Box::new(s))
}

#[no_mangle]
pub extern "C" fn nb_step(p: *mut Sys, dt: f64, times: u32) {
    let s = unsafe { &mut *p };
    for _ in 0..times { s.step(dt); }
}

/// pointer to 4n doubles, valid until the next call that changes the system
#[no_mangle]
pub extern "C" fn nb_state(p: *mut Sys) -> *const f64 { unsafe { (*p).s.as_ptr() } }

#[no_mangle]
pub extern "C" fn nb_time(p: *mut Sys) -> f64 { unsafe { (*p).t } }

#[no_mangle]
pub extern "C" fn nb_push(p: *mut Sys, i: usize, dvx: f64, dvy: f64) {
    unsafe { (*p).push(i, dvx, dvy) }
}

#[no_mangle]
pub extern "C" fn nb_energy(p: *mut Sys) -> f64 { unsafe { (*p).energy() } }

#[no_mangle]
pub extern "C" fn nb_angmom(p: *mut Sys) -> f64 { unsafe { (*p).angmom() } }

#[no_mangle]
pub extern "C" fn nb_drop(p: *mut Sys) { if !p.is_null() { unsafe { drop(Box::from_raw(p)); } } }

#[cfg(test)]
mod tests;
