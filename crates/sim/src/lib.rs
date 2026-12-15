//! Pure 30 Hz simulation shared by the browser worker and the game server.
//! Coordinates are metres along (s) and right of (x) the road centreline.
use serde::Serialize;

mod ai;
mod chase_item;
mod contacts;
mod duels;
mod events;
mod hazards;
mod streets;
pub use hazards::Hazard;
pub use streets::{Route, Walker};
mod rider;
mod surface;
mod traffic;
#[cfg(target_arch = "wasm32")]
mod wasm;

pub use events::{Cue, Event};
pub use rider::{Action, Mode, Rider};
pub use traffic::{Kind, Traffic};

pub const HZ: u32 = 30;
pub const STAGE_LENGTH: f32 = 5120.;
pub const LENGTH: f32 = STAGE_LENGTH * 8.;
const MAX_TIME: u32 = 35 * 60 * HZ;
const FINISH_WINDOW: u32 = 6 * 60 * HZ;
pub const MAX_RIDERS: usize = 32;
const DT: f32 = 1.0 / HZ as f32;
const OPENING: u32 = 3 * HZ;
const EDGE: f32 = 10.0;
const W: u32 = 1;
const S: u32 = 2;
const A: u32 = 4;
const D: u32 = 8;
const J: u32 = 16;
const K: u32 = 32;
const L: u32 = 64;
const E: u32 = 128;
const SHIFT: u32 = 256;
const LEFT_HIT: u32 = 512;
const RIGHT_HIT: u32 = 1024;
const U: u32 = 2048;
pub const INPUT_MASK: u16 = (U * 2 - 1) as u16;
pub const ACTION_MASK: u16 = (J | K | L | U) as u16;

// Stateless randomness: adding a bot or changing draw order cannot perturb the traffic.
fn mix(mut n: u32) -> u32 {
    n ^= n >> 16;
    n = n.wrapping_mul(0x7feb352d);
    n ^= n >> 15;
    n = n.wrapping_mul(0x846ca68b);
    n ^ (n >> 16)
}

fn approach(current: f32, target: f32, amount: f32) -> f32 {
    current + (target - current).clamp(-amount, amount)
}

#[derive(Serialize)]
pub struct Item {
    pub id: usize,
    pub s: f32,
    pub x: f32,
    pub power: u8,
}

#[derive(Serialize)]
pub struct World {
    pub tick: u32,
    pub length: f32,
    pub riders: Vec<Rider>,
    pub traffic: Vec<Traffic>,
    pub items: Vec<Item>,
    pub hazards: Vec<Hazard>,
    pub walkers: Vec<Walker>,
    pub events: Vec<Event>,
    pub done: bool,
    #[serde(skip)]
    seed: u32,
    #[serde(skip)]
    humans: usize,
    #[serde(skip)]
    cutoff: u32,
    #[serde(skip)]
    pursuit: Option<traffic::Pursuit>,
}

impl World {
    /// Riders 0..humans are player-controlled. All other slots run the same
    /// driving and recovery state machines from locally generated inputs.
    pub fn new(count: usize, humans: usize, seed: u32) -> Self {
        let count = count.clamp(1, MAX_RIDERS);
        let humans = humans.min(count);
        let lanes = [2., 6., 4., -2., 0., 4., -6., 2., 6., -4., 0., 4., 6.];
        let mut items: Vec<Item> = (0..(LENGTH as usize / 216))
            .map(|id| Item {
                id,
                s: 125. + id as f32 * 216.,
                x: lanes[id % lanes.len()],
                power: (id % 8 + 1) as u8,
            })
            .collect();
        // Extra catch-up pads leave the existing eight-drop cycle and IDs intact.
        if count > 1 {
            let base = items.len();
            for (i, s) in (665..LENGTH as usize).step_by(1728).enumerate() {
                items.push(Item {
                    id: base + i,
                    s: s as f32,
                    x: 4.,
                    power: 9,
                });
            }
            items.sort_by(|a, b| a.s.total_cmp(&b.s));
        }
        // Give the solo player a pack to overtake. Rotate the online grid
        // using the match seed so joining first doesn't guarantee pole.
        let mut riders: Vec<_> = (0..count).map(Rider::new).collect();
        if humans == 1 && count > 4 {
            riders.swap(0, (count - 1) / 4 * 4);
        } else if humans == count && count > 4 {
            riders.rotate_left(seed as usize % count);
        }
        for (id, rider) in riders.iter_mut().enumerate() {
            rider.id = id;
        }
        let mut world = Self {
            tick: 0,
            length: LENGTH,
            riders,
            traffic: traffic::spawn(seed),
            walkers: vec![],
            items,
            hazards: vec![],
            events: Vec::with_capacity(64),
            done: false,
            seed,
            humans,
            cutoff: MAX_TIME,
            pursuit: None,
        };
        world.configure(Route::default(), &[]);
        world.rank();
        world
    }

    pub fn retire(&mut self, id: usize) {
        if let Some(r) = self.riders.get_mut(id) {
            if !self.done && !r.out() {
                r.set_mode(Mode::Retired);
            }
        }
    }

    /// Exactly one authoritative tick. A missing input releases all keys.
    pub fn step(&mut self, inputs: &[u32]) {
        if self.done {
            return;
        }
        let mut masks = [0; MAX_RIDERS];
        let mut before = [(0., 0.); MAX_RIDERS];
        let mut side = [1.; MAX_RIDERS];
        for r in &self.riders {
            before[r.id] = if r.mode == Mode::Run {
                (r.rs, r.rx)
            } else {
                (r.s, r.x)
            };
            let mask = if r.id < self.humans {
                inputs.get(r.id).copied().unwrap_or(0)
            } else {
                self.bot_input(r)
            };
            masks[r.id] = mask;
            if mask & (J | K | L) != 0 {
                side[r.id] = self.action_side(r, mask);
            }
        }
        self.tick += 1;
        self.events.retain(|e| {
            e.kind == Cue::Chase as u8 || self.tick - e.tick < if e.link() { HZ } else { 12 }
        });
        self.move_traffic();
        for r in &mut self.riders {
            let sliding = r.skid.abs() > 0.28 || r.risk > 0.15;
            r.advance(masks[r.id], side[r.id], self.tick);
            if r.state.wipeout {
                self.events
                    .push(Event::new(self.tick, Cue::SlideOut, r.id, r.id));
            } else if !sliding && (r.skid.abs() > 0.28 || r.risk > 0.15) {
                self.events
                    .push(Event::new(self.tick, Cue::Skid, r.id, r.id));
            }
            if r.state.action_tick == 0 && r.action != Action::None {
                self.events
                    .push(Event::new(self.tick, Cue::swing(r.action), r.id, r.id));
            }
            if (2..=8).contains(&r.state.used) {
                self.events
                    .push(Event::new(self.tick, Cue::power(r.state.used), r.id, r.id));
            }
        }
        self.chase_items();
        self.chase();
        self.contacts(&before);
        self.obstacles(&before);
        for e in self.events.iter().rev().take_while(|e| e.tick == self.tick) {
            if e.actor != e.target
                && (matches!(e.kind,4..=6 | 13 | 24..=26) || e.kind == Cue::ChaseHit as u8)
            {
                let r = &mut self.riders[e.actor as usize];
                r.wanted = (r.wanted + 1).min(3);
                r.state.last_offence = self.tick;
            }
        }
        self.crossings(&before);
        self.duels(&masks);
        self.pickups(&before);
        for r in &mut self.riders {
            if r.mode == Mode::Fall && r.state.ticks == 0 {
                self.events
                    .push(Event::new(self.tick, Cue::Down, r.id, r.state.attacker));
            }
            if r.mode == Mode::Fall && r.item {
                let index = self.items.partition_point(|i| i.s < r.s);
                self.items.insert(
                    index,
                    Item {
                        id: r.state.item_id,
                        s: r.s,
                        x: r.x,
                        power: r.power,
                    },
                );
                r.item = false;
                r.power = 0;
            }
            if r.mode != Mode::Ride {
                continue;
            }
            r.attach();
            r.state.progress = r.s;
            let start = before[r.id].0;
            if start < self.length && r.s >= self.length {
                let fraction = (self.length - start) / (r.s - start);
                let millis = ((self.tick as f32 - 1. + fraction) * 1000. / HZ as f32).round();
                r.finish = millis / 1000.;
                r.set_mode(Mode::Finish);
                // A solo run must not be cut off because an AI rider finished.
                if self.humans != 1 {
                    self.cutoff = self.cutoff.min(self.tick + FINISH_WINDOW);
                }
            }
        }
        self.rank();
        self.done = self.tick >= self.cutoff || self.riders.iter().all(|r| r.out());
    }

    fn rank(&mut self) {
        // Count riders ahead instead of sorting the seat array. Equal finish
        // times share a rank. Dismounted riders retain their last ridden s.
        for i in 0..self.riders.len() {
            let r = &self.riders[i];
            let ahead = self
                .riders
                .iter()
                .filter(|other| {
                    if other.finish > 0. || r.finish > 0. {
                        return other.finish > 0. && (r.finish == 0. || other.finish < r.finish);
                    }
                    if r.out() != other.out() {
                        return r.out();
                    }
                    other.state.progress > r.state.progress
                        || (other.state.progress == r.state.progress && other.id < r.id)
                })
                .count();
            self.riders[i].rank = ahead + 1;
        }
    }

    pub fn snapshot(&self) -> String {
        serde_json::to_string(self).expect("finite simulation state")
    }

    // The worker sends a local view. The simulation still owns the entire track.
    pub fn local_snapshot(&self) -> String {
        #[derive(Serialize)]
        struct View<'a> {
            tick: u32,
            length: f32,
            done: bool,
            riders: &'a [Rider],
            traffic: Vec<&'a Traffic>,
            items: Vec<&'a Item>,
            walkers: Vec<&'a Walker>,
            hazards: Vec<&'a Hazard>,
            events: &'a [Event],
        }
        let p = &self.riders[0];
        let near = |s: f32| (s - p.s).abs() < 480. || (s - p.rs).abs() < 480.;
        serde_json::to_string(&View {
            tick: self.tick,
            length: self.length,
            done: self.done,
            riders: &self.riders,
            traffic: self.traffic.iter().filter(|t| near(t.s)).collect(),
            hazards: self.hazards.iter().filter(|h| near(h.s)).collect(),
            walkers: self.walkers.iter().filter(|w| near(w.s)).collect(),
            items: self.items.iter().filter(|i| near(i.s)).collect(),
            events: &self.events,
        })
        .expect("finite local view")
    }
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tour_tests;

#[cfg(test)]
mod handling_tests;
