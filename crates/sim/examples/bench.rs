//! cargo run --release -p riot-sim --example bench
//! Single-thread wall-clock proxy for CPU service time with one hot world.
//! No network, scheduler, serialization, input generation or setup in timed regions.
use riot_sim::{Mode, World, HZ, MAX_RIDERS};
use std::{hint::black_box, time::Instant};

const WARMUP: usize = 1_800;
const SAMPLES: usize = 14_400;
const OPENING: usize = (HZ * 3) as usize;
const GAS: u32 = 1;
const LEFT: u32 = 4;
const RIGHT: u32 = 8;
const KICK: u32 = 32;
const SPRINT: u32 = 256;

fn pack(tick: usize, id: usize) -> u32 {
    // Weave adjacent columns together and apart, periodically contesting space.
    let inward = if id.is_multiple_of(2) { RIGHT } else { LEFT };
    let outward = inward ^ LEFT ^ RIGHT;
    GAS | match (tick + 3 * (id / 4)) % 60 {
        0..=3 => inward,
        6..=8 => KICK,
        18..=21 => outward,
        _ => 0,
    }
}

fn measure(name: &str, count: usize, humans: usize, window: usize, keys: fn(usize, usize) -> u32) {
    let inputs: Vec<[u32; MAX_RIDERS]> = (0..window)
        .map(|tick| std::array::from_fn(|id| keys(tick, id)))
        .collect();
    let mut samples = Vec::with_capacity(SAMPLES);
    let mut max_off_bike = 0;
    let mut visited = 0;
    for seed in 0.. {
        // Restart before the field disperses or finishes. Opening protection
        // would hide most contacts, so skip those steps on every restart.
        let mut world = World::new(count, humans, seed);
        for _ in 0..OPENING {
            world.step(&[GAS; MAX_RIDERS][..humans]);
        }
        for row in &inputs {
            assert!(!world.done);
            let keys = black_box(&row[..humans]);
            let start = Instant::now();
            world.step(keys);
            black_box(&world);
            let ns = start.elapsed().as_nanos() as u64;
            visited += 1;
            if visited > WARMUP {
                samples.push(ns);
                let off_bike = world.riders.iter().filter(|r| r.mode != Mode::Ride).count();
                max_off_bike = max_off_bike.max(off_bike);
            }
            if samples.len() == SAMPLES {
                break;
            }
        }
        if samples.len() == SAMPLES {
            break;
        }
    }
    samples.sort_unstable();
    let mean_us = samples.iter().sum::<u64>() as f64 / (SAMPLES as f64 * 1_000.);
    let percentile = |p: usize| samples[(p * SAMPLES).div_ceil(100) - 1] as f64 / 1_000.;
    println!(
        "{name:20} avg {mean_us:8.3} us  p95 {:8.3} us  p99 {:8.3} us  {:9.0} steps/s  peak off bike {max_off_bike}",
        percentile(95), percentile(99), 1_000_000. / mean_us
    );
}

fn main() {
    println!("Single-thread World::step, {WARMUP} warmup + {SAMPLES} measured ticks per scenario");
    measure("24 packed inputs", 24, 24, 240, pack);
    measure("1 input + 23 bots", 24, 1, 1_800, |_, _| GAS);
    measure("32 packed inputs", 32, 32, 240, pack);
    measure("32 rail crashes", 32, 32, 120, |_, _| GAS | RIGHT | SPRINT);
}
