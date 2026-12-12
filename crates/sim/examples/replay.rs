//! Replay an input trace on native Rust. Read a JSON object on stdin,
//! output one newline-delimited JSON snapshot per tick.
use riot_sim::World;
use serde::Deserialize;
use std::io::{self, BufWriter, Write};

#[derive(Deserialize)]
struct Trace {
    count: usize,
    humans: usize,
    seed: u32,
    inputs: Vec<Vec<u32>>,
}

fn main() -> io::Result<()> {
    let trace: Trace = serde_json::from_reader(io::stdin().lock())?;
    let mut world = World::new(trace.count, trace.humans, trace.seed);
    let mut out = BufWriter::new(io::stdout().lock());
    for keys in trace.inputs {
        world.step(&keys);
        writeln!(out, "{}", world.local_snapshot())?;
    }
    out.flush()
}
