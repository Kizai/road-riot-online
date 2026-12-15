use super::*;

// The renderer sees 315 m and the wire sends 480 m. Even a 98 m/s head-on
// approach cannot traverse the extra margin between half-second refreshes.
const RANGE: f32 = 600.;
const REFRESH: u32 = HZ / 2;
const SECTION: f64 = STAGE_LENGTH as f64;
const STAGES: usize = (LENGTH / STAGE_LENGTH) as usize;
const PERIOD: i32 = 256; // More slots than a full lane including both margins.

#[repr(u8)]
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Car,
    Van,
    Truck,
    Police,
}

#[derive(Serialize)]
pub struct Traffic {
    pub id: usize,
    pub s: f32,
    pub x: f32,
    pub v: f32,
    pub kind: Kind,
    #[serde(skip)]
    pub(crate) previous_x: f32,
    // Preserve sub-millimetre motion at the far end of the route.
    #[serde(skip)]
    remainder: f64,
}

impl Traffic {
    pub(crate) fn bounds(&self) -> (f32, f32) {
        match self.kind {
            Kind::Car => (3., 1.25),
            Kind::Van => (3.55, 1.36),
            Kind::Truck => (5.1, 1.55),
            Kind::Police => (1.9, 0.88),
        }
    }
}

// Vehicles are evenly distributed in flow coordinates, with bounded seeded
// jitter per slot. Each stage has exactly 'first + added * stage' slots. The
// slot velocity is constant, so traffic slows as it compresses and crosses
// stage boundaries continuously. No vehicles spawn at stage transitions.
#[derive(Clone, Copy)]
struct Lane {
    x: f32,
    first: f64,
    added: f64,
    initial_speed: f64,
    phase: f64,
}

const LANES: [Lane; 4] = [
    Lane {
        x: 2.,
        first: 14.,
        added: 0.,
        initial_speed: 19.,
        phase: 0.58,
    },
    Lane {
        x: 6.,
        first: 16.,
        added: 0.,
        initial_speed: 15.,
        phase: 0.43,
    },
    Lane {
        x: -2.,
        first: 16.,
        added: 4.,
        initial_speed: -32.,
        phase: 0.78,
    },
    Lane {
        x: -6.,
        first: 16.,
        added: 4.,
        initial_speed: -36.,
        phase: 0.52,
    },
];

fn stage(s: f64) -> usize {
    ((s / SECTION) as usize).min(STAGES - 1)
}

impl Lane {
    fn count(self, i: usize) -> f64 {
        self.first + self.added * i as f64
    }

    fn start(self, i: usize) -> f64 {
        let n = i as f64;
        n * (self.first + 0.5 * (n - 1.) * self.added)
    }

    fn slot(self, s: f32) -> f64 {
        let i = stage(s as f64);
        self.start(i) + (s as f64 / SECTION - i as f64) * self.count(i)
    }

    fn speed(self, i: usize) -> f64 {
        self.initial_speed * self.first / self.count(i)
    }

    // Only needed when activating a previously unseen car.
    fn position(self, slot: f64) -> f64 {
        let mut i = 0;
        while i + 1 < STAGES && slot >= self.start(i + 1) {
            i += 1;
        }
        (i as f64 + (slot - self.start(i)) / self.count(i)) * SECTION
    }
}

fn sort_traffic(traffic: &mut [Traffic]) {
    traffic[1..].sort_unstable_by(|a, b| a.s.total_cmp(&b.s).then(a.id.cmp(&b.id)));
}

pub(crate) fn nearby(traffic: &[Traffic], s: f32, radius: f32) -> &[Traffic] {
    let cars = &traffic[1..];
    let lo = cars.partition_point(|t| t.s < s - radius);
    let hi = cars[lo..].partition_point(|t| t.s <= s + radius);
    &cars[lo..lo + hi]
}

pub(crate) fn spawn(seed: u32) -> Vec<Traffic> {
    let mut traffic = Vec::with_capacity(32);
    traffic.push(Traffic {
        id: 0,
        s: 900.,
        x: 8.8,
        v: 0.,
        kind: Kind::Police,
        previous_x: 8.8,
        remainder: 0.,
    });
    refresh(&mut traffic, seed, 0, &mut [0.]);
    sort_traffic(&mut traffic);
    traffic
}

// Merge overlapping rider/bike windows first. Work depends on occupied road
// rather than the distance between the first and last rider.
fn refresh(traffic: &mut Vec<Traffic>, seed: u32, tick: u32, centres: &mut [f32]) {
    centres.sort_unstable_by(f32::total_cmp);
    let mut active = [false; PERIOD as usize * LANES.len() + 1];
    let mut keep = [false; PERIOD as usize * LANES.len() + 1];
    keep[0] = true;
    for vehicle in &traffic[1..] {
        active[vehicle.id] = true;
    }
    let mut k = 0;
    while k < centres.len() {
        let start = centres[k] - RANGE;
        let mut end = centres[k] + RANGE;
        k += 1;
        while k < centres.len() && centres[k] - RANGE <= end {
            end = centres[k] + RANGE;
            k += 1;
        }
        for (index, lane) in LANES.iter().copied().enumerate() {
            let drift = lane.initial_speed * lane.first * tick as f64 / (SECTION * HZ as f64);
            let lo = lane.slot(start);
            let hi = lane.slot(end);
            for n in (lo - drift).floor() as i32..=(hi - drift).floor() as i32 {
                let id = n.rem_euclid(PERIOD) as usize * LANES.len() + index + 1;
                let noise = mix(seed ^ (id as u32 * 71));
                let slot = n as f64 + drift + lane.phase + ((noise % 221) as f64 - 110.) * 0.001;
                if slot < lo || slot > hi || keep[id] {
                    continue;
                }
                keep[id] = true;
                if active[id] {
                    continue;
                }
                let s = lane.position(slot);
                traffic.push(Traffic {
                    id,
                    s: s as f32,
                    x: lane.x,
                    previous_x: lane.x,
                    v: lane.speed(stage(s)) as f32,
                    kind: match (noise >> 10) % 6 {
                        1 => Kind::Van,
                        3 => Kind::Truck,
                        _ => Kind::Car,
                    },
                    remainder: s - s as f32 as f64,
                });
            }
        }
    }
    traffic.retain(|t| keep[t.id]);
}

// Police share the road coordinates of a normal car. Approach from the rear,
// pace beside the rider, then commit to one lane. Once committed the patrol
// cannot follow a dodge. A collision breaks the manoeuvre for both vehicles.
#[derive(Clone, Copy)]
enum Manoeuvre {
    Closing,
    Alongside(u32),
    Intercept { tick: u32, x: f32, v: f32 },
    Regroup(u32),
}

pub(crate) struct Pursuit {
    target: usize,
    start: u32,
    stopped: u32,
    side: f32,
    manoeuvre: Manoeuvre,
}

impl Pursuit {
    fn new(r: &Rider, tick: u32) -> Self {
        Self {
            target: r.id,
            start: tick,
            stopped: 0,
            side: if r.rx > 4. { -1. } else { 1. },
            manoeuvre: Manoeuvre::Closing,
        }
    }

    fn strike(&mut self, car: &Traffic, r: &mut Rider, tick: u32, events: &mut Vec<Event>) {
        if !r.block(tick, events) {
            // Leave enough control to pull away. Any subsequent fall must
            // come from the same handling or contact rules as a normal pass.
            r.boost = 0;
            r.action = Action::None;
            r.phase = 0.;
            r.v *= if r.wanted > 0 { 0.48 } else { 0.77 };
            r.stability = (r.stability - 26.).max(1.);
            r.state.stagger = 12;
            r.state.recover = 45;
            r.state.shove = (r.rx - car.x).signum() * 3.2;
            events.push(Event::new(tick, Cue::PoliceHit, r.id, r.id));
        }
        self.manoeuvre = Manoeuvre::Regroup(tick);
    }

    // Custody requires continuous close contact. A passing patrol never arrests.
    fn advance(
        &mut self,
        car: &mut Traffic,
        r: &mut Rider,
        tick: u32,
        events: &mut Vec<Event>,
    ) -> bool {
        let gap = r.rs - car.s;
        let side_gap = (r.rx - car.x).abs();

        if r.state.used == 5 && gap * gap + side_gap * side_gap <= 64. {
            return true;
        }
        let stopped = match r.mode {
            Mode::Ride => r.v.abs() < 0.1,
            Mode::Run | Mode::Push => r.rv.abs() < 0.1 && r.v.abs() < 0.1,
            _ => false,
        };
        let duration = if r.wanted > 0 { 3 * HZ } else { 6 * HZ };
        let restrained = r.wanted > 0
            && (matches!(r.mode, Mode::Run | Mode::Lift | Mode::Push)
                || (r.mode == Mode::Ride && r.v < 9.));
        if (stopped || restrained) && gap.abs() <= 5. && side_gap <= 3.2 && r.shield == 0 {
            self.stopped += 1;
            r.custody = (self.stopped * 100 / duration) as u8;
            if self.stopped >= duration {
                events.push(Event::new(tick, Cue::Detained, r.id, r.id));
                r.set_mode(Mode::Busted);
                return false;
            }
        } else {
            self.stopped = 0;
            r.custody = 0;
        }
        if gap > 10. || side_gap > 6. {
            if r.rx > 5. {
                self.side = -1.;
            }
            if r.rx < -5. {
                self.side = 1.;
            }
        }
        let adjacent = (r.rx + self.side * 2.65).clamp(-8.8, 8.8);
        let driving = r.mode == Mode::Ride && r.v >= 6.;
        if !driving && !matches!(self.manoeuvre, Manoeuvre::Regroup(_)) {
            self.manoeuvre = Manoeuvre::Closing;
        }
        let approaching = (r.v + (gap + 0.9) * 1.65).clamp(0., 76.);
        let (x, lateral, desired) = match self.manoeuvre {
            Manoeuvre::Closing => {
                if driving && gap.abs() < 2.4 && (car.x - adjacent).abs() < 0.45 {
                    self.manoeuvre = Manoeuvre::Alongside(tick);
                }
                let catch = if driving {
                    approaching
                } else {
                    (gap * 1.8).clamp(0., 54.)
                };
                (adjacent, 5., catch)
            }
            Manoeuvre::Alongside(since) => {
                if tick - since >= if r.wanted > 0 { HZ } else { HZ * 3 / 2 } {
                    self.manoeuvre = Manoeuvre::Intercept {
                        tick,
                        x: r.rx,
                        v: r.v,
                    };
                }
                (adjacent, 3.5, approaching)
            }
            Manoeuvre::Intercept { tick: start, x, v } => {
                if gap.abs() <= 3. && side_gap < 1.42 && r.air <= 1.5 && r.state.immune == 0 {
                    self.strike(car, r, tick, events);
                } else if tick - start >= HZ * 3 / 2 {
                    return true;
                }
                (x, 1.8, v)
            }
            Manoeuvre::Regroup(start) => {
                if r.wanted > 0 && tick - start >= HZ && gap < 55. {
                    self.side = -self.side;
                    self.manoeuvre = Manoeuvre::Closing;
                } else if gap > 55.
                    || (r.wanted == 0 && (gap > 19. || driving && tick - start >= HZ * 3))
                {
                    return true;
                }
                let speed = if driving {
                    (r.v - 16.).max(0.)
                } else {
                    (gap * 1.8).clamp(0., 54.)
                };
                (adjacent, 4., speed)
            }
        };
        car.x = approach(car.x, x, lateral * DT);
        car.v = approach(
            car.v,
            desired,
            if desired > car.v { 19. * DT } else { 36. * DT },
        );
        if !driving || matches!(self.manoeuvre, Manoeuvre::Closing | Manoeuvre::Alongside(_)) {
            let lead = if driving { 2. } else { 0. };
            car.v = car.v.min(((gap + lead) / DT + r.rv).max(0.));
        }
        car.s += car.v * DT;
        driving && (gap > 260. || tick - self.start >= 33 * HZ)
    }
}

impl World {
    pub(crate) fn move_traffic(&mut self) {
        if (self.tick - 1).is_multiple_of(REFRESH) {
            let mut centres = [0.; MAX_RIDERS * 2];
            let mut count = 0;
            for r in self.riders.iter().filter(|r| !r.out()) {
                centres[count] = r.s;
                count += 1;
                if r.mode != Mode::Ride && r.rs != r.s {
                    centres[count] = r.rs;
                    count += 1;
                }
            }
            refresh(
                &mut self.traffic,
                self.seed,
                self.tick - 1,
                &mut centres[..count],
            );
        }
        let mut walkers = [0; MAX_RIDERS];
        let mut num_walkers = 0;
        for r in &self.riders {
            if matches!(r.mode, Mode::Run | Mode::Lift | Mode::Push | Mode::Fall) {
                walkers[num_walkers] = r.id;
                num_walkers += 1;
            }
        }
        for t in &mut self.traffic[1..] {
            let lane = LANES[(t.id - 1) % LANES.len()];
            let s = t.s as f64 + t.remainder;
            let i = stage(s);
            let v = lane.speed(i);
            let mut next = s + v / HZ as f64;
            let j = stage(next);
            if i != j {
                // Travel only the remaining fraction of this tick at the new speed.
                let boundary = i.max(j) as f64 * SECTION;
                next = boundary + (next - boundary) * lane.count(i) / lane.count(j);
            }
            t.s = next as f32;
            t.remainder = next - t.s as f64;
            t.v = ((next - s) * HZ as f64) as f32;
            let mut target = lane.x;
            for &id in &walkers[..num_walkers] {
                let r = &self.riders[id];
                let ahead = (r.rs - t.s) * t.v.signum();
                if (-8.0..45.0).contains(&ahead) && (r.rx - lane.x).abs() < 1.65 {
                    target += if r.rx > lane.x { -1.85 } else { 1.85 };
                    break;
                }
            }
            t.previous_x = t.x;
            t.x = approach(t.x, target, 2.5 * DT);
        }
        sort_traffic(&mut self.traffic);
    }

    pub(crate) fn chase(&mut self) {
        // Prioritise confirmed aggressors, including AI. Dispatch out of sight
        // or use the car already present on the road.
        let patrol = &mut self.traffic[0];
        let active = self
            .pursuit
            .as_ref()
            .map(|p| self.riders[p.target].wanted)
            .unwrap_or(0);
        let offender = self
            .riders
            .iter()
            .filter(|r| {
                !r.out()
                    && r.wanted > active
                    && (r.id < self.humans
                        || self.humans == 0
                        || self.riders[..self.humans]
                            .iter()
                            .any(|p| (p.rs - r.rs).abs() < 180.))
            })
            .max_by_key(|r| (r.wanted, r.id < self.humans, r.state.last_offence))
            .map(|r| r.id);
        if let Some(id) = offender {
            let s = self.riders[id].rs;
            if (patrol.s - s).abs() > 350.
                && self.riders[..self.humans]
                    .iter()
                    .all(|p| (p.rs - patrol.s).abs() > 320.)
            {
                patrol.s = s - 80.;
                patrol.v = self.riders[id].v.max(32.);
                patrol.x = 7.;
            }
            if (-5.0..=350.).contains(&(s - patrol.s)) {
                if let Some(old) = self.pursuit.take() {
                    self.riders[old.target].police = false;
                    self.riders[old.target].custody = 0;
                }
                self.pursuit = Some(Pursuit::new(&self.riders[id], self.tick));
                self.events.push(Event::new(self.tick, Cue::Siren, id, id));
            }
        }
        if self.pursuit.is_none() {
            let candidates = if self.humans == 0 {
                &self.riders[..]
            } else {
                &self.riders[..self.humans]
            };
            if patrol.v > 0. {
                // Between patrol posts, pull off to the shoulder. Relocate
                // only if both positions are outside every player's view.
                // Bots do not render or observe the returning patrol.
                let post = 900. + ((patrol.s - 900.) / STAGE_LENGTH).ceil() * STAGE_LENGTH;
                let hidden = candidates.iter().filter(|r| !r.out()).all(|r| {
                    [r.s, r.rs]
                        .iter()
                        .all(|s| (s - patrol.s).abs() > RANGE && (s - post).abs() > RANGE)
                });
                // Let the escaping rider pull ahead instead of immediately
                // passing them again at pursuit speed with the siren off.
                let ahead = candidates
                    .iter()
                    .any(|r| !r.out() && r.s > patrol.s + RANGE + 120.);
                patrol.x = approach(patrol.x, 8.8, 5. * DT);
                patrol.v = approach(patrol.v, if ahead { 72. } else { 18. }, 14. * DT);
                patrol.s += patrol.v * DT;
                if post < self.length && (hidden || patrol.s >= post) {
                    patrol.s = post;
                    patrol.x = 8.8;
                    patrol.v = 0.;
                }
                return;
            }
            if let Some(r) = candidates.iter().find(|r| {
                r.mode == Mode::Ride && r.v > 28. && (20.0..220.0).contains(&(r.s - patrol.s))
            }) {
                self.events
                    .push(Event::new(self.tick, Cue::Siren, r.id, r.id));
                self.pursuit = Some(Pursuit::new(r, self.tick));
            } else {
                if candidates.iter().any(|r| !r.out() && r.s > patrol.s + 220.) {
                    patrol.s += DT;
                    patrol.v = 1.;
                }
                return;
            }
        }
        let chase = self.pursuit.as_mut().unwrap();
        let target = &mut self.riders[chase.target];
        target.police = true;
        let escaped = !target.out() && chase.advance(patrol, target, self.tick, &mut self.events);
        if escaped || target.out() {
            if escaped {
                self.events
                    .push(Event::new(self.tick, Cue::Escape, target.id, target.id));
            }
            target.police = false;
            if escaped {
                target.wanted = 0;
                target.custody = 0;
            }
            patrol.v = patrol.v.max(1.);
            self.pursuit = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lane_density_is_spatial_even_late_in_the_race() {
        // Cover the entire track to count actual active vehicles without
        // depending on where any particular player's camera happens to be.
        for seconds in [0, 600, 1200] {
            let mut cars = spawn(674);
            cars.truncate(1);
            let mut centres: Vec<_> = (0..=40).map(|i| i as f32 * 1024.).collect();
            refresh(&mut cars, 674, seconds * HZ, &mut centres);
            let mut oncoming = [0; STAGES];
            let mut outbound = [0; STAGES];
            for t in &cars[1..] {
                if (0.0..LENGTH).contains(&t.s) {
                    let bin = stage(t.s as f64);
                    if t.v < 0. {
                        oncoming[bin] += 1;
                    } else {
                        outbound[bin] += 1;
                    }
                }
            }
            println!("{seconds}s: oncoming {oncoming:?}, outbound {outbound:?}");
            assert!(oncoming.windows(2).all(|pair| pair[1] > pair[0]));
            assert!(oncoming[0] >= 30 && oncoming[7] >= 86);
            assert!(outbound.iter().all(|n| (28..=32).contains(n)));
        }
    }

    #[test]
    fn separated_players_see_continuous_traffic_across_long_runs() {
        let mut world = World::new(3, 3, 42);
        let mut last = [0; PERIOD as usize * 4 + 1];
        let mut peak = 0;
        for tick in 1..=1200 * HZ {
            world.tick = tick;
            let moving = (tick as f32 * 55. / HZ as f32).min(LENGTH - 100.);
            let centres = [0., moving, LENGTH - 650.];
            for (r, &s) in world.riders.iter_mut().zip(&centres) {
                r.s = s;
                r.rs = s;
            }
            world.move_traffic();
            peak = peak.max(world.traffic.len());
            for car in &world.traffic[1..] {
                assert_ne!(last[car.id], tick, "duplicated active vehicle");
                if centres.iter().any(|s| (car.s - s).abs() < 480.) {
                    assert_eq!(last[car.id], tick - 1, "vehicle appeared within view");
                }
                last[car.id] = tick;
            }
            if tick % (600 * HZ) == 0 {
                let mut expected = spawn(world.seed);
                expected.truncate(1);
                refresh(&mut expected, world.seed, tick, &mut centres.clone());
                for car in &expected[1..] {
                    if centres.iter().any(|s| (car.s - s).abs() < 480.) {
                        let actual = world.traffic.iter().find(|t| t.id == car.id).unwrap();
                        assert!((actual.s - car.s).abs() < 0.005);
                        assert_eq!(actual.kind, car.kind);
                    }
                }
                assert!(nearby(&world.traffic, LENGTH - 650., 480.).len() >= 12);
            }
        }
        assert!(peak < 90, "active set unexpectedly large: {peak}");
    }

    #[test]
    fn patrol_returns_in_each_stage() {
        let mut w = World::new(1, 1, 7);
        let mut posts = Vec::new();
        for tick in 1..=((LENGTH / 50.) * HZ as f32) as u32 {
            w.tick = tick;
            let rider = &mut w.riders[0];
            rider.s = tick as f32 * 50. / HZ as f32;
            rider.v = 50.;
            rider.attach();
            let was_active = rider.police;
            w.chase();
            if !was_active && w.riders[0].police {
                posts.push(stage(w.riders[0].s as f64));
            }
        }
        assert_eq!(posts, (0..STAGES).collect::<Vec<_>>());
    }

    #[test]
    fn patrol_waits_until_both_positions_are_hidden_from_all_players() {
        let mut w = World::new(24, 2, 7);
        let next = 900. + STAGE_LENGTH;
        w.traffic[0].s = 1600.;
        w.traffic[0].v = 18.;
        for (i, r) in w.riders.iter_mut().enumerate() {
            r.s = if i % 2 == 0 { 1600. } else { next };
            r.attach();
        }
        for id in [0, 1] {
            w.chase();
            assert!((w.traffic[0].s - 1600.).abs() < 2.);
            w.riders[id].s = 3600.;
            w.riders[id].attach();
        }
        // Non-viewing bots near either post cannot stall the next chase.
        w.chase();
        assert_eq!(w.traffic[0].s, next);
        assert_eq!(w.traffic[0].v, 0.);
    }

    // Drive a normal solo bike at the limiter. Each response is made with
    // player inputs, including the two cases that use a held pickup.
    fn evade(power: u8, dodge: bool) -> (World, Vec<Event>) {
        let mut w = World::new(1, 1, 11);
        let r = &mut w.riders[0];
        r.s = 921.;
        r.x = 0.;
        r.v = 61.1;
        r.item = power != 0;
        r.power = power;
        r.attach();
        let mut cues = Vec::new();
        let mut paired = 0;
        let mut change_lane = false;
        for _ in 0..30 * HZ {
            let mut input = W;
            match w.pursuit.as_ref().map(|p| p.manoeuvre) {
                Some(Manoeuvre::Alongside(_)) => {
                    paired += 1;
                    assert!((w.traffic[0].s - w.riders[0].s).abs() < 3.);
                    if power != 0 {
                        input |= L;
                    }
                }
                Some(Manoeuvre::Intercept { .. }) => change_lane |= dodge,
                _ => {}
            }
            let r = &w.riders[0];
            let lane = if change_lane { -4. } else { 0. };
            let dx = lane - r.x - r.lean * 0.51;
            if dx.abs() > 0.15 {
                input |= if dx > 0. { D } else { A };
            }
            w.step(&[input]);
            for e in w.events.iter().filter(|e| e.tick == w.tick) {
                if e.kind == Cue::PoliceHit as u8 {
                    assert!(w.riders[0].v < 48.);
                    assert!(w.riders[0].stability <= 74.);
                    assert_ne!(w.riders[0].state.stagger, 0);
                }
                cues.push(*e);
            }
            if w.pursuit.is_none() {
                break;
            }
        }
        assert_eq!(w.riders[0].mode, Mode::Ride);
        assert!(!w.riders[0].police);
        assert_eq!(cues.first().unwrap().kind, Cue::Siren as u8);
        assert_eq!(cues.last().unwrap().kind, Cue::Escape as u8);
        if power != 5 {
            assert_eq!(paired, HZ * 3 / 2);
        }
        (w, cues)
    }

    #[test]
    fn patrol_paces_then_contacts_once_and_breaks_off() {
        let (mut w, cues) = evade(0, false);
        assert_eq!(
            cues.iter()
                .filter(|e| e.kind == Cue::PoliceHit as u8)
                .count(),
            1
        );
        assert!(w.riders[0].s - w.traffic[0].s > 19.);
        for _ in 0..2 * HZ {
            w.step(&[W]);
        }
        assert!(w.riders[0].s - w.traffic[0].s > 50.);
    }

    #[test]
    fn patrol_intercept_can_be_dodged_blocked_or_interrupted() {
        for (power, dodge) in [(0, true), (2, false), (5, false)] {
            let (w, cues) = evade(power, dodge);
            assert!(cues.iter().all(|e| e.kind != Cue::PoliceHit as u8));
            assert_eq!(w.riders[0].shield > 0, power == 2);
            assert_eq!(cues.iter().any(|e| e.kind == Cue::Block as u8), power == 2);
            assert_eq!(cues.iter().any(|e| e.kind == Cue::Pulse as u8), power == 5);
        }
    }

    #[test]
    fn patrol_cannot_hit_a_rider_above_the_roof() {
        let mut w = World::new(1, 1, 7);
        let r = &mut w.riders[0];
        r.s = 921.;
        r.v = 50.;
        r.air = 1.6;
        r.attach();
        let mut pursuit = Pursuit::new(r, 1);
        pursuit.manoeuvre = Manoeuvre::Intercept {
            tick: 90,
            x: r.x,
            v: r.v,
        };
        let car = &mut w.traffic[0];
        car.s = r.s;
        car.x = r.x;
        car.v = r.v;
        assert!(!pursuit.advance(car, r, 91, &mut w.events));
        assert_eq!(r.stability, 100.);
        assert!(w.events.is_empty());
    }

    #[test]
    fn getting_up_or_moving_resets_arrest_timer() {
        let mut w = World::new(1, 1, 7);
        let r = &mut w.riders[0];
        r.s = 928.;
        r.v = 33.;
        r.attach();
        w.step(&[W]);
        // Isolate the arrest clock from normal vehicle movement.
        let mut tick = |mode, speed| {
            w.tick += 1;
            let r = &mut w.riders[0];
            r.mode = mode;
            r.v = 0.;
            r.rv = speed;
            w.traffic[0].s = r.rs;
            w.traffic[0].x = r.rx + 2.;
            w.chase();
            w.riders[0].mode
        };
        for (mode, speed) in [
            (Mode::Fall, 0.),
            (Mode::Run, 5.),
            (Mode::Lift, 0.),
            (Mode::Push, 3.5),
        ] {
            for _ in 0..6 * HZ - 1 {
                assert_eq!(tick(Mode::Run, 0.), Mode::Run);
            }
            assert_eq!(tick(mode, speed), mode);
        }
        for _ in 0..6 * HZ - 1 {
            assert_eq!(tick(Mode::Run, 0.), Mode::Run);
        }
        assert_eq!(tick(Mode::Run, 0.), Mode::Busted);
    }
}
