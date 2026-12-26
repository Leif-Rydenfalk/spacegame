// Tests: the Kepler solver, the splitting, conserved quantities, one known real case, and a push.
use super::*;

fn rel(a: f64, b: f64) -> f64 { (a - b).abs() / b.abs().max(1e-300) }

// Kepler's third law: the universal-variable propagator returns a body to its starting state
// after exactly one period.
#[test]
fn kepler_closes_the_orbit() {
    let mu = MU_STAR;
    for &e in &[0.0, 0.1, 0.5, 0.9] {
        let a = 2.0 * AU;
        let rp = a * (1.0 - e);
        let mut q = [rp, 0.0];
        let mut w = [0.0, (mu * (1.0 + e) / rp).sqrt()];
        let p = std::f64::consts::TAU * (a * a * a / mu).sqrt();
        kepler_step(&mut q, &mut w, mu, p);
        assert!(rel(q[0], rp) < 1e-11 && q[1].abs() < 1e-11 * rp, "e={} q={:?}", e, q);
    }
    // hyperbolic branch: forward then back is the identity
    let mut q = [AU, 0.0];
    let mut w = [0.0, 60000.0];
    let (q0, w0) = (q, w);
    kepler_step(&mut q, &mut w, mu, 4.0e7);
    kepler_step(&mut q, &mut w, mu, -4.0e7);
    assert!(rel(q[0], q0[0]) < 1e-10 && rel(w[1], w0[1]) < 1e-10, "q={:?} w={:?}", q, w);
}

// With one planet the jump term vanishes and the kick is empty, so the WHDS step must reproduce
// the exact two-body motion. 200 orbits at 50 steps per orbit against one analytic Kepler call.
#[test]
fn two_body_matches_kepler() {
    let mu1 = 1.0e17; // about the giant's mass
    let mu = MU_STAR + mu1;
    let (a, e) = (1.0 * AU, 0.2);
    let mut s = Sys::new(MU_STAR, vec![mu1]);
    s.set_el_with(0, a, e, 0.7, 1.9, mu);
    s.to_bary();
    let (ax, ay) = (s.s[0], s.s[1]);
    let (hvx, hvy) = s.helio_v(0);
    let p = std::f64::consts::TAU * (a * a * a / mu).sqrt();
    let n = 200 * 50;
    let dt = p / 50.0;
    for _ in 0..n { s.step(dt); }
    let mut q = [ax, ay];
    let mut w = [hvx, hvy];
    kepler_step(&mut q, &mut w, mu, dt * n as f64);
    let err = ((s.s[0] - q[0]).hypot(s.s[1] - q[1])) / a;
    assert!(err < 1e-10, "two-body drift {:e} of a", err);
    let (ea, ee) = s.el(0);
    assert!(rel(ea, a) < 1e-12 && rel(ee, e) < 1e-9, "a={} e={}", ea / AU, ee);
}

// Energy and angular momentum of the whole game system must stay bounded, not grow.
#[test]
fn energy_and_angmom_bounded() {
    let mut s = system(&[]);
    let e0 = s.energy();
    let l0 = s.angmom();
    let dt = 3.0 * 86400.0;
    let steps = (3000.0 * YEAR / dt) as usize;
    let (mut e_first, mut e_last, mut lmax) = (0.0f64, 0.0f64, 0.0f64);
    for k in 0..steps {
        s.step(dt);
        if k % 64 == 0 {
            let de = rel(s.energy(), e0);
            if k < steps / 2 { e_first = e_first.max(de) } else { e_last = e_last.max(de) }
            lmax = lmax.max(rel(s.angmom(), l0));
        }
    }
    println!("energy error first half {:e} second half {:e}, angmom {:e}", e_first, e_last, lmax);
    assert!(e_last < 1e-6, "energy error {:e} too large", e_last);
    assert!(e_last < 5.0 * e_first.max(1e-16), "energy error is growing: {:e} -> {:e}", e_first, e_last);
    assert!(lmax < 1e-12, "angular momentum error {:e}", lmax);
}

// Known case: Sun, Jupiter and Saturn. Their 5:2 near resonance makes the "great inequality",
// an oscillation of Jupiter's semi-major axis with period 2*pi/|2 n_J - 5 n_S| = about 880 years.
// Here we average out the 19.9-year synodic wobble and look for the dominant long period.
#[test]
fn jupiter_saturn_great_inequality() {
    let mut s = Sys::new(MU_STAR, vec![1.26686534e17, 3.7931187e16]);
    s.set_el_with(0, 5.2044 * AU, 0.0489, 0.25, 0.0, MU_STAR + 1.26686534e17);
    s.set_el_with(1, 9.5826 * AU, 0.0565, 1.61, 2.3, MU_STAR + 3.7931187e16);
    s.to_bary();
    let dt = 0.2 * YEAR;
    let per_bin = 100; // 20 years, just over one synodic period
    let bins = 450; // 9000 years
    let mut x = Vec::with_capacity(bins);
    // the mean motions are read off the swept angle, not off the osculating a: under a
    // perturbation as big as Saturn's the mean of the osculating a is not the mean orbit
    let mut sweep = [0.0f64; 2];
    let mut last = [s.s[1].atan2(s.s[0]), s.s[5].atan2(s.s[4])];
    for _ in 0..bins {
        let mut acc = 0.0;
        for _ in 0..per_bin {
            s.step(dt);
            acc += s.el(0).0;
            for i in 0..2 {
                let th = s.s[4 * i + 1].atan2(s.s[4 * i]);
                let mut d = th - last[i];
                while d > std::f64::consts::PI { d -= std::f64::consts::TAU }
                while d < -std::f64::consts::PI { d += std::f64::consts::TAU }
                sweep[i] += d;
                last[i] = th;
            }
        }
        x.push(acc / per_bin as f64);
    }
    let span = bins as f64 * per_bin as f64 * dt;
    let (nj, ns) = (sweep[0] / span, sweep[1] / span);
    let mean = x.iter().sum::<f64>() / bins as f64;
    for v in x.iter_mut() { *v -= mean; }
    let mut spec: Vec<(f64, f64)> = Vec::new();
    let (mut best, mut bestp) = (0.0, 0.0);
    let mut t = 300.0;
    while t <= 2500.0 {
        let (mut cr, mut ci) = (0.0, 0.0);
        for (k, v) in x.iter().enumerate() {
            let ph = std::f64::consts::TAU * (k as f64 * 20.0) / t;
            cr += v * ph.cos();
            ci += v * ph.sin();
        }
        let pw = cr * cr + ci * ci;
        spec.push((pw, t));
        if pw > best { best = pw; bestp = t; }
        t += 5.0;
    }
    spec.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap());
    println!("top periods: {:?}", spec.iter().take(6).map(|p| (p.1, p.0 / best)).collect::<Vec<_>>());
    // the period the two measured mean motions give the 5:2 argument
    let want = std::f64::consts::TAU / (2.0 * nj - 5.0 * ns).abs() / YEAR;
    let ratio = nj / ns;
    let spread = (x.iter().cloned().fold(f64::MIN, f64::max) - x.iter().cloned().fold(f64::MAX, f64::min)) / AU;
    println!("great inequality: measured {} yr, 2*pi/|2nJ-5nS| = {:.0} yr, period ratio {:.4} (real 2.4833), a_J spread {:e} AU, mean a_J {:.4} AU",
        bestp, want, ratio, spread, mean / AU);
    assert!(rel(bestp, want) < 0.15, "the 5:2 term showed up at {} yr, the mean motions say {:.0}", bestp, want);
    assert!(ratio > 2.45 && ratio < 2.52, "period ratio {:.4}, Jupiter and Saturn sit at 2.483", ratio);
    assert!(want > 400.0 && want < 4000.0, "the 5:2 period came out {:.0} yr, nothing like the real 880", want);
    assert!(spread < 0.02, "Jupiter's a swings {:e} AU, far more than the real 0.0005", spread);
}

// A delta-v must change the orbit exactly as vis-viva says, and the body must then really follow
// the new orbit: it comes back after the new period and reaches the new apoapsis on the way.
#[test]
fn push_follows_vis_viva() {
    let mu1 = 1.0e14;
    let mu = MU_STAR + mu1;
    let a0 = 1.6 * AU;
    let mut s = Sys::new(MU_STAR, vec![mu1]);
    s.set_el_with(0, a0, 0.02, 0.9, 0.3, mu);
    s.to_bary();
    let p0 = std::f64::consts::TAU * (a0 * a0 * a0 / mu).sqrt();
    for _ in 0..137 { s.step(p0 / 400.0); }

    let r = s.s[0].hypot(s.s[1]);
    let (vx, vy) = s.helio_v(0);
    let sp = vx.hypot(vy);
    let dv = 900.0; // prograde
    let (dvx, dvy) = (dv * vx / sp, dv * vy / sp);
    s.push(0, dvx, dvy);
    let v2 = (vx + dvx).powi(2) + (vy + dvy).powi(2);
    let a1 = 1.0 / (2.0 / r - v2 / mu);
    let (ea, ee) = s.el(0);
    assert!(rel(ea, a1) < 1e-12, "vis-viva says a={} AU, element says {} AU", a1 / AU, ea / AU);

    let p1 = std::f64::consts::TAU * (a1 * a1 * a1 / mu).sqrt();
    let (x0, y0) = (s.s[0], s.s[1]);
    let n = 2000;
    let mut rmax = 0.0f64;
    for _ in 0..n {
        s.step(p1 / n as f64);
        rmax = rmax.max(s.s[0].hypot(s.s[1]));
    }
    let back = (s.s[0] - x0).hypot(s.s[1] - y0) / a1;
    assert!(back < 1e-9, "orbit did not close after the new period: {:e} of a", back);
    assert!(rel(rmax, a1 * (1.0 + ee)) < 1e-5, "apoapsis {} AU, expected {} AU", rmax / AU, a1 * (1.0 + ee) / AU);
    assert!(a1 > a0, "a prograde push must raise a");
}

// The two moons of the giant stay on their own orbits: both sit at under a tenth of the giant's
// Hill radius, so the star's tide only rocks them. The giant has to be on its real orbit here,
// not parked: a tide whose direction never turns pumps eccentricity without limit, which is an
// artefact of holding the star still, not physics.
#[test]
fn moons_stay_bound() {
    let mut s = moon_system();
    let ag = PLANETS[GIANT].a_au * AU;
    let mug = MU_STAR + PLANETS[GIANT].mu;
    let eg = PLANETS[GIANT].e;
    let mut gq = [ag * (1.0 - eg), 0.0];
    let mut gw = [0.0, (mug * (1.0 + eg) / (ag * (1.0 - eg))).sqrt()];
    let dt = 0.05 * 86400.0;
    let steps = (300.0 * YEAR / dt) as usize;
    let mut emax = [0.0f64; 2];
    // mean a over the first and the last tenth of the run: the osculating value swings about a
    // per cent under the tide, so only the difference of the two means shows a real drift
    let (mut head, mut tail, mut nh, mut nt) = ([0.0f64; 2], [0.0f64; 2], 0.0, 0.0);
    for k in 0..steps {
        kepler_step(&mut gq, &mut gw, mug, dt);
        s.step_tide(dt, [-gq[0], -gq[1]], MU_STAR);
        if k % 32 == 0 {
            for i in 0..2 {
                let (a, e) = s.el(i);
                emax[i] = emax[i].max(e);
                if k < steps / 10 { head[i] += a } else if k > steps - steps / 10 { tail[i] += a }
            }
            if k < steps / 10 { nh += 1.0 } else if k > steps - steps / 10 { nt += 1.0 }
        }
    }
    let eerr = (0..2).map(|i| ((tail[i] / nt) / (head[i] / nh) - 1.0).abs()).fold(0.0, f64::max);
    let rh = hill(PLANETS[GIANT].a_au * AU, PLANETS[GIANT].mu, MU_STAR);
    println!("moon e_max {:?}, giant Hill radius {:.4e} m, outer moon a/R_H {:.4}, worst a drift {:e}",
        emax, rh, MOON_A[1] / rh, eerr);
    assert!(emax[0] < 0.05 && emax[1] < 0.08, "moon eccentricity ran up: {:?}", emax);
    assert!(eerr < 1e-3, "a moon's semi-major axis moved {:e}", eerr);
    assert!(MOON_A[1] / rh < 0.4, "the outer moon sits at {} Hill radii", MOON_A[1] / rh);
}

#[test]
fn dump_and_load_round_trip() {
    let mut s = system(&[0.001, 0.0, -0.002, 0.0, 0.0, 0.0, 0.0]);
    for _ in 0..50 { s.step(2.0 * 86400.0); }
    let d = s.dump();
    let mut b = Sys::load(&d);
    assert_eq!(b.n(), s.n());
    assert!(rel(b.energy(), s.energy()) < 1e-15 && b.t == s.t);
    for _ in 0..50 { s.step(2.0 * 86400.0); b.step(2.0 * 86400.0); }
    for k in 0..s.s.len() { assert_eq!(s.s[k], b.s[k]); }
}
