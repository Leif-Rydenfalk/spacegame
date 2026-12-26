// Driver for the spacegame n-body runs.
//   nbody bench [dt_days] [years]            steps per second and what 200 Myr would cost
//   nbody long <runs> <years> <dt_days> <out_dir> [threads] [phase_rad]
//   nbody moons <e_giant> <years> <dt_days> <out_csv>
//   nbody hill                               static Hill and spacing report, no integration
use nbody::*;
use std::fmt::Write as _;
use std::io::Write as _;

const DAY: f64 = 86400.0;

fn arg(i: usize, d: f64) -> f64 {
    std::env::args().nth(i).and_then(|s| s.parse().ok()).unwrap_or(d)
}

fn main() {
    let cmd = std::env::args().nth(1).unwrap_or_else(|| "hill".into());
    match cmd.as_str() {
        "bench" => bench(arg(2, 3.0), arg(3, 200.0)),
        "long" => long(),
        "moons" => moons(),
        _ => hill_report(),
    }
}

// ---------------------------------------------------------------- static report

fn hill_report() {
    println!("body        mu            a(AU)   P(yr)    m/M*      R_Hill(AU)");
    for p in PLANETS.iter() {
        let a = p.a_au * AU;
        let per = std::f64::consts::TAU * (a * a * a / MU_STAR).sqrt() / YEAR;
        println!("{:<10} {:<12.3e} {:>7.3} {:>8.3} {:>9.2e} {:>10.5}",
            p.name, p.mu, p.a_au, per, p.mu / MU_STAR, hill(a, p.mu, MU_STAR) / AU);
    }
    println!("\nneighbour pairs, separation in mutual Hill radii (Hill-stable needs > 2*sqrt(3) = 3.46,");
    println!("long-term multi-planet stability usually wants > 8 to 10):");
    for i in 0..PLANETS.len() - 1 {
        let (p, q) = (&PLANETS[i], &PLANETS[i + 1]);
        let am = 0.5 * (p.a_au + q.a_au) * AU;
        let rh = am * ((p.mu + q.mu) / (3.0 * MU_STAR)).powf(1.0 / 3.0);
        let sep = (q.a_au - p.a_au) * AU;
        let gap = (q.a_au * (1.0 - q.e) - p.a_au * (1.0 + p.e)) * AU;
        println!("  {:<6}-{:<6} da = {:>6.3} AU = {:>6.2} R_H,m   apo-to-peri gap = {:>6.2} R_H,m",
            p.name, q.name, sep / AU, sep / rh, gap / rh);
    }
    let rh = hill(PLANETS[GIANT].a_au * AU, PLANETS[GIANT].mu, MU_STAR);
    println!("\ngiant Hill radius {:.4e} m; moons at {:.4e} and {:.4e} m = {:.4} and {:.4} R_H",
        rh, MOON_A[0], MOON_A[1], MOON_A[0] / rh, MOON_A[1] / rh);
}

// ---------------------------------------------------------------- bench

fn bench(dt_days: f64, years: f64) {
    let dt = dt_days * DAY;
    let mut s = system(&[]);
    let n = (years * YEAR / dt) as usize;
    let e0 = s.energy();
    let t0 = std::time::Instant::now();
    for _ in 0..n { s.step(dt); }
    let el = t0.elapsed().as_secs_f64();
    let sps = n as f64 / el;
    let need = 200.0e6 * YEAR / dt;
    println!("dt = {} d, {} steps in {:.2} s = {:.0} steps/s", dt_days, n, el, sps);
    println!("energy error after {} yr: {:e}", years, (s.energy() - e0).abs() / e0.abs());
    println!("200 Myr needs {:.3e} steps = {:.2} h of one core", need, need / sps / 3600.0);
}

// ---------------------------------------------------------------- the long run

struct Acc {
    asum: Vec<f64>,
    emax: Vec<f64>,
    qmin: f64,
    cnt: f64,
}

fn long() {
    let runs = arg(2, 6.0) as usize;
    let years = arg(3, 200.0e6);
    let dt = arg(4, 3.0) * DAY;
    let dir = std::env::args().nth(5).unwrap_or_else(|| ".".into());
    let threads = arg(6, 2.0) as usize;
    let amp = arg(7, 0.02); // mean-anomaly spread in radians
    let out_every = 100_000.0 * YEAR;
    std::fs::create_dir_all(&dir).unwrap();
    println!("{} runs, {} yr, dt = {} d, {} threads, phase spread {} rad", runs, years, dt / DAY, threads, amp);

    let mut queue: Vec<usize> = (0..runs).collect();
    while !queue.is_empty() {
        let batch: Vec<usize> = queue.drain(..threads.min(queue.len())).collect();
        let hs: Vec<_> = batch.into_iter().map(|k| {
            let dir = dir.clone();
            std::thread::spawn(move || one_run(k, years, dt, out_every, amp, &dir))
        }).collect();
        for h in hs { h.join().unwrap(); }
    }
    println!("all runs finished");
}

fn one_run(k: usize, years: f64, dt: f64, out_every: f64, amp: f64, dir: &str) {
    // run 0 is the game's own numbers, the rest shift every mean anomaly a little
    let mut ph = vec![0.0; PLANETS.len()];
    if k > 0 {
        let mut r = Rng(0x9E3779B97F4A7C15u64.wrapping_mul(k as u64 + 1) | 1);
        for p in ph.iter_mut() { *p = amp * r.next(); }
    }
    let mut s = system(&ph);
    let np = s.n();
    let e0 = s.energy();
    let l0 = s.angmom();
    let a_start: Vec<f64> = (0..np).map(|i| s.el(i).0).collect();

    let path = format!("{}/run{}.csv", dir, k);
    let mut f = std::io::BufWriter::new(std::fs::File::create(&path).unwrap());
    let mut head = String::from("run,t_yr,eerr,lerr,flag,qmin_au,minsep_au");
    for p in PLANETS.iter() { let _ = write!(head, ",a_{}", p.name); }
    for p in PLANETS.iter() { let _ = write!(head, ",emax_{}", p.name); }
    for i in 0..np - 1 { let _ = write!(head, ",sep_{}_{}", PLANETS[i].name, PLANETS[i + 1].name); }
    for p in PLANETS.iter() { let _ = write!(head, ",da_{}", p.name); }
    let _ = writeln!(f, "{}", head);
    let _ = writeln!(f, "# phase offsets (rad): {:?}", ph);
    let _ = writeln!(f, "# dt = {} d, E0 = {:e}, L0 = {:e}", dt / DAY, e0, l0);

    // squared mutual Hill radius of every neighbour pair, the close-encounter trigger
    let mrh2: Vec<f64> = (0..np - 1).map(|i| {
        let r = 0.5 * (a_start[i] + a_start[i + 1])
            * ((PLANETS[i].mu + PLANETS[i + 1].mu) / (3.0 * MU_STAR)).powf(1.0 / 3.0);
        r * r
    }).collect();
    let mut rows = 0u64;
    let mut acc = Acc { asum: vec![0.0; np], emax: vec![0.0; np], qmin: f64::MAX, cnt: 0.0 };
    let mut next = out_every;
    let t_end = years * YEAR;
    let mut flag = 0i32;
    let mut steps: u64 = 0;
    let t0 = std::time::Instant::now();

    while s.t < t_end && flag == 0 {
        s.step(dt);
        steps += 1;
        if steps % 64 == 0 {
            for i in 0..np {
                let (a, e) = s.el(i);
                acc.asum[i] += a;
                if e > acc.emax[i] { acc.emax[i] = e }
                if a > 0.0 && e < 1.0 { acc.qmin = acc.qmin.min(a * (1.0 - e)) } else { flag = 1 }
            }
            acc.cnt += 1.0;
        }
        // a neighbour pair inside one mutual Hill radius counts as a close encounter
        if steps % 64 == 0 {
            for i in 0..np - 1 { if s.min_r2[i] < mrh2[i] { flag = 2 } }
        }
        if s.t >= next || flag != 0 {
            rows += 1;
            let mut line = format!("{},{:.1},{:e},{:e},{},{:.6},{:.6}", k, s.t / YEAR,
                (s.energy() - e0).abs() / e0.abs(), (s.angmom() - l0).abs() / l0.abs(), flag,
                acc.qmin / AU, s.min_r2.iter().cloned().fold(f64::MAX, f64::min).sqrt() / AU);
            for i in 0..np { let _ = write!(line, ",{:.9}", acc.asum[i] / acc.cnt.max(1.0) / AU); }
            for i in 0..np { let _ = write!(line, ",{:.6}", acc.emax[i]); }
            for i in 0..np - 1 { let _ = write!(line, ",{:.6}", s.min_r2[i].sqrt() / AU); }
            for i in 0..np { let _ = write!(line, ",{:.3e}", acc.asum[i] / acc.cnt.max(1.0) / a_start[i] - 1.0); }
            let _ = writeln!(f, "{}", line);
            let _ = f.flush();
            if rows % 50 == 0 || flag != 0 {
                println!("run {}: t = {:.3} Myr, {:.0} steps/s, flag {}", k, s.t / YEAR / 1e6,
                    steps as f64 / t0.elapsed().as_secs_f64(), flag);
            }
            for i in 0..np { acc.asum[i] = 0.0; acc.emax[i] = 0.0; }
            acc.cnt = 0.0;
            acc.qmin = f64::MAX;
            for v in s.min_r2.iter_mut() { *v = f64::MAX }
            next += out_every;
        }
    }
    println!("run {} done: t = {:.4} Myr, flag {}, {:.0} steps/s, wall {:.0} s", k, s.t / YEAR / 1e6,
        flag, steps as f64 / t0.elapsed().as_secs_f64(), t0.elapsed().as_secs_f64());
}

// ---------------------------------------------------------------- the moons

// The two moons around the giant, with the giant itself on a fixed ellipse of the given
// eccentricity at a = 1.1 AU. The star's tide is the direct pull minus the pull on the giant.
fn moons() {
    let eg = arg(2, 0.03);
    let years = arg(3, 100_000.0);
    let dt = arg(4, 0.05) * DAY;
    let path = std::env::args().nth(5).unwrap_or_else(|| "moons.csv".into());
    let ag = PLANETS[GIANT].a_au * AU;
    let mug = MU_STAR + PLANETS[GIANT].mu;
    // the giant starts at apoapsis so the first perihelion passage comes half a period in
    let mut gq = [-ag * (1.0 + eg), 0.0];
    let mut gw = [0.0, -(mug * (1.0 - eg) / (ag * (1.0 + eg))).sqrt()];
    let mut s = moon_system();
    let e0 = s.energy();
    let a0: Vec<f64> = (0..2).map(|i| s.el(i).0).collect();
    let mut f = std::io::BufWriter::new(std::fs::File::create(&path).unwrap());
    let _ = writeln!(f, "t_yr,eerr,a_home_m,e_home,a_moon_m,e_moon,rhill_m,outer_over_hill");
    let mut next = 0.0;
    let out_every = years / 2000.0 * YEAR;
    let t_end = years * YEAR;
    let (mut emax, mut rh_min) = ([0.0f64; 2], f64::MAX);
    let t0 = std::time::Instant::now();
    let mut steps: u64 = 0;
    while s.t < t_end {
        kepler_step(&mut gq, &mut gw, mug, dt);
        s.step_tide(dt, [-gq[0], -gq[1]], MU_STAR);
        steps += 1;
        let rg = gq[0].hypot(gq[1]);
        let rh = hill(rg, PLANETS[GIANT].mu, MU_STAR);
        if rh < rh_min { rh_min = rh }
        if s.t >= next {
            let (ah, eh) = s.el(0);
            let (am, em) = s.el(1);
            emax[0] = emax[0].max(eh);
            emax[1] = emax[1].max(em);
            let _ = writeln!(f, "{:.1},{:e},{:.6e},{:.6},{:.6e},{:.6},{:.6e},{:.5}", s.t / YEAR,
                (s.energy() - e0).abs() / e0.abs(), ah, eh, am, em, rh, am / rh);
            let _ = f.flush();
            next += out_every;
        }
    }
    println!("giant e = {}, {} yr at dt = {} d, {:.0} steps/s", eg, years, dt / DAY, steps as f64 / t0.elapsed().as_secs_f64());
    println!("e_max home {:.5} moon {:.5}; a drift home {:.3e} moon {:.3e}; smallest Hill radius {:.4e} m, outer moon at {:.4} R_H",
        emax[0], emax[1], s.el(0).0 / a0[0] - 1.0, s.el(1).0 / a0[1] - 1.0, rh_min, MOON_A[1] / rh_min);
}
