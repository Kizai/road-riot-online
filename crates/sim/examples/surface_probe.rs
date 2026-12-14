//! Native data source for tests/surface.mjs. Compile the private module
//! with its real Rider, without exposing test APIs in the game or WASM.
#[allow(dead_code, unused_imports)]
#[path = "../src/lib.rs"]
mod sim;
#[allow(
    dead_code,
    clippy::duplicate_mod,
    reason = "sim::surface is private, so the probe needs its own access to this module"
)]
#[path = "../src/surface.rs"]
mod surface;

use serde_json::json;
use sim::{Rider, Route, LENGTH, STAGE_LENGTH};
use std::io;

fn crest_at(rider: &mut Rider, s: f32) -> f32 {
    // Probe the height difference used by flight itself. At zero elapsed
    // time, with a positive vertical velocity and no forward speed, gravity
    // and launch impulses vanish. The next point is on the flat end of the
    // profile, so the resulting clearance equals the original height.
    rider.s = s + 768.;
    rider.air = 0.;
    rider.vy = 1.;
    surface::flight(rider, s, 0.);
    rider.air
}

fn main() -> serde_json::Result<()> {
    let patches: Vec<_> = (0..=LENGTH as usize / 96 + 1)
        .map(|index| {
            surface::patch_on(Route::default(), index).map(|p| {
                json!({
                    "s": p.s, "x": p.x, "kind": p.kind,
                    "halfLength": p.half_length, "halfWidth": p.half_width
                })
            })
        })
        .collect();

    let mut rider = Rider::new(0);
    let crests: Vec<_> = (0..=LENGTH as usize * 4)
        .map(|i| crest_at(&mut rider, i as f32 / 4.))
        .collect();
    serde_json::to_writer(
        io::stdout().lock(),
        &json!({
            "length": LENGTH, "stageLength": STAGE_LENGTH,
            "patches": patches, "crests": crests
        }),
    )
}
