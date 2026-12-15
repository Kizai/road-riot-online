use super::*;

type Point = (f32, f32);

// Sweep a relative segment against an axis-aligned box, keeping the time of
// entry. Both the rider and the other vehicle move during the same tick.
fn entry(from: Point, to: Point, half: Point) -> Option<f32> {
    let (mut enter, mut leave) = (0.0_f32, 1.0_f32);
    for (start, end, radius) in [(from.0, to.0, half.0), (from.1, to.1, half.1)] {
        if start.min(end) > radius || start.max(end) < -radius {
            return None;
        }
        if start != end {
            let a = (-radius - start) / (end - start);
            let b = (radius - start) / (end - start);
            enter = enter.max(a.min(b));
            leave = leave.min(a.max(b));
        }
    }
    (enter <= leave).then_some(enter)
}

#[derive(Default, Copy, Clone)]
struct Impact {
    loss: f32,
    shove: f32,
    hard: bool,
    hit: bool,
    source: usize,
    touching: u32,
    role: u8,
}

impl World {
    pub(crate) fn action_side(&self, r: &Rider, mask: u32) -> f32 {
        // Explicit controls always win, even if the nearest rival is on
        // the other side. Bots steer independently of their targeting.
        match mask & (LEFT_HIT | RIGHT_HIT) {
            LEFT_HIT => return -1.,
            RIGHT_HIT => return 1.,
            _ => {}
        }
        if r.id < self.humans {
            match mask & (A | D) {
                A => return -1.,
                D => return 1.,
                _ => {}
            }
        }
        let prefer = if r.state.turn_age <= 6 {
            r.state.last_turn
        } else {
            0.
        };
        let mut best = f32::INFINITY;
        let mut side = if prefer == 0. { r.side } else { prefer };
        for o in &self.riders {
            let dx = o.x - r.x;
            let ds = o.s - r.s;
            if o.id == r.id || o.mode != Mode::Ride || dx.abs() > 3.5 || ds.abs() > 2.8 {
                continue;
            }
            let score = dx * dx + ds * ds - if dx * prefer > 0. { 0.65 } else { 0. };
            if score < best {
                side = dx.signum();
                best = score;
            }
        }
        side
    }

    pub(crate) fn contacts(&mut self, before: &[Point; MAX_RIDERS]) {
        let mut impacts = [Impact::default(); MAX_RIDERS];
        let mut landed = [false; MAX_RIDERS];
        // Cars try to steer clear first. Crossing directly in front of one
        // briefly interrupts running, with a grace period against repeated hits.
        for r in &mut self.riders {
            if r.mode != Mode::Run || r.rv == 0. || r.state.immune > 0 {
                continue;
            }
            let (s, x) = before[r.id];
            for t in traffic::nearby(&self.traffic, r.rs, 9.) {
                if (r.rs - t.s).abs() > 9. {
                    continue;
                }
                let relative = (s - t.s + t.v * DT, x - t.previous_x);
                let (ds, dx) = t.bounds();
                if entry(relative, (r.rs - t.s, r.rx - t.x), (ds - 0.6, dx - 0.1)).is_some() {
                    r.state.stagger = 9;
                    r.state.immune = 45;
                    r.rv = 0.;
                    break;
                }
            }
        }
        // Gather first, then apply. Two riders may connect on the same tick.
        for r in &self.riders {
            let i = r.id;
            if r.mode != Mode::Ride {
                continue;
            }
            let (s, x) = before[i];
            let (start, end, _, range, loss, shove) = r.action.tuning(r.kit);
            let mut best = f32::INFINITY;
            let mut target = None;
            for o in &self.riders {
                if i == o.id
                    || o.mode != Mode::Ride
                    || (r.s - o.s).abs() > 8.
                    || (r.air - o.air).abs() > 1.15
                {
                    continue;
                }
                let ds = o.s - r.s;
                let dx = o.x - r.x;
                let ghost = self.tick <= OPENING || r.state.immune > 0 || o.state.immune > 0;
                let bit = 1 << o.id;
                let prev = (before[o.id].0 - s, before[o.id].1 - x);
                if r.state.used == 5 && !ghost && o.state.stagger == 0 && ds * ds + dx * dx <= 64. {
                    let impulse = &mut impacts[o.id];
                    if !impulse.hit {
                        impulse.hit = true;
                        impulse.source = i;
                        impulse.loss += 30.;
                        impulse.shove += if dx >= 0. { 3. } else { -3. };
                        if o.shield == 0 {
                            self.events
                                .push(Event::new(self.tick, Cue::PulseHit, i, o.id));
                        }
                    }
                }
                if ds.abs() > 5. {
                    continue;
                }
                if entry(prev, (ds, dx), (1.86, 0.91)).is_some() {
                    impacts[i].touching |= bit;
                    if !ghost && r.state.touching & bit == 0 {
                        impacts[i].loss += 10.;
                        impacts[i].shove += if dx == 0. {
                            if i < o.id {
                                -1.8
                            } else {
                                1.8
                            }
                        } else {
                            -dx.signum() * 1.8
                        };
                    }
                }
                if ghost
                    || o.state.stagger > 0
                    || r.state.landed
                    || !(start..end).contains(&r.state.action_tick)
                    || entry(
                        (prev.0, prev.1 * r.side - range * 0.5),
                        (ds, dx * r.side - range * 0.5),
                        (2.05, range * 0.5 - 0.03),
                    )
                    .is_none()
                {
                    continue;
                }
                let score = ds * ds + dx * dx;
                if score < best {
                    target = Some(o.id);
                    best = score;
                }
            }
            if let Some(j) = target {
                impacts[j].loss += loss;
                impacts[j].shove += r.side * shove;
                impacts[j].hit = true;
                impacts[j].source = i;
                if r.action == Action::Item {
                    impacts[j].role = r.kit / 3;
                }
                if self.riders[j].shield == 0 {
                    self.events
                        .push(Event::new(self.tick, Cue::impact(r.action), i, j));
                }
                landed[i] = true;
            }
            if r.state.immune != 0 || r.v < 2. {
                continue;
            }
            for t in traffic::nearby(&self.traffic, r.s, 9.) {
                let roof = match t.kind {
                    Kind::Truck => 3.55,
                    Kind::Van => 2.25,
                    _ => 1.53,
                };
                if (r.s - t.s).abs() > 9. || r.air > roof {
                    continue;
                }
                let relative = (s - t.s + t.v * DT, x - t.previous_x);
                if let Some(at) = entry(relative, (r.s - t.s, r.x - t.x), t.bounds()) {
                    if s + at * (r.s - s) > self.length {
                        continue;
                    }
                    let impact = &mut impacts[i];
                    let contact_s = relative.0 + at * (r.s - t.s - relative.0);
                    // Swiping the side of a passing car upsets balance. A fast
                    // closing-speed impact into either end causes a full fall.
                    impact.hard = (r.v - t.v).abs() >= 11. && contact_s.abs() >= t.bounds().0 - 0.1;
                    impact.loss += 21.;
                    impact.shove += (r.x - t.x).signum() * 4.5;
                    break;
                }
            }
        }

        for r in &mut self.riders {
            let impact = impacts[r.id];
            r.state.touching = impact.touching;
            r.state.landed |= landed[r.id];
            if impact.loss == 0. || !impact.hard && r.state.stagger != 0 {
                continue;
            }
            if r.block(self.tick, &mut self.events) {
                continue;
            }
            if impact.hit && !impact.hard {
                r.state.attacker = impact.source;
            } else if !impact.hard {
                self.events
                    .push(Event::new(self.tick, Cue::Bump, r.id, r.id));
            }
            let push = impact.shove.clamp(-5., 5.);
            r.stability = (r.stability - impact.loss.min(80.)).max(0.);
            if impact.hard || r.stability <= 0. {
                r.crash(push.signum());
            } else {
                r.state.shove = push;
                r.state.stagger = if impact.hit { 3 } else { 5 };
                r.state.recover = 36;
                if !impact.hit {
                    r.v *= 0.97;
                } else if impact.role == 2 {
                    r.boost = 0;
                    r.state.cooldown = 12;
                } else if impact.role == 3 {
                    r.state.recover = 75;
                }
            }
        }
    }

    pub(crate) fn pickups(&mut self, before: &[Point; MAX_RIDERS]) {
        // Sweep the bike and a short magnet range. The lateral radius is
        // smaller than half a lane. Never grant an item from client coordinates.
        const REACH: Point = (1.65, 1.55);
        let mut claims = Vec::new();
        for r in &self.riders {
            if r.mode != Mode::Ride || (r.item && !self.can_replace_chase(r)) || r.air > 1.2 {
                continue;
            }
            let (s, x) = before[r.id];
            let start = self.items.partition_point(|i| i.s < s.min(r.s) - REACH.0);
            for item in &self.items[start..] {
                if item.s > s.max(r.s) + REACH.0 {
                    break;
                }
                if (item.power == 1 && r.has_gear())
                    || (item.power == 9 && !self.can_take_chase(r, item))
                {
                    continue;
                }
                if let Some(at) = entry(
                    (s - item.s, x - item.x),
                    (r.s - item.s, r.x - item.x),
                    REACH,
                ) {
                    let tie = mix(self.seed ^ item.id as u32 ^ r.id as u32);
                    claims.push((at, item.s, item.id, tie, r.id, item.power));
                }
            }
        }
        if claims.is_empty() {
            return;
        }
        // Resolve by first contact. A rider losing one contest can still
        // collect a different overlapping drop in the same tick.
        claims.sort_unstable_by(|a, b| a.partial_cmp(b).unwrap());
        let mut taken = [0; MAX_RIDERS];
        let mut count = 0;
        for (_, _, item, _, id, power) in claims {
            let rider = &self.riders[id];
            if (rider.item && !self.can_replace_chase(rider)) || taken[..count].contains(&item) {
                continue;
            }
            taken[count] = item;
            count += 1;
            let rider = &mut self.riders[id];
            rider.item = true;
            rider.power = power;
            rider.state.item_id = item;
            self.events.push(Event::new(self.tick, Cue::Pickup, id, id));
        }
        self.items.retain(|item| !taken[..count].contains(&item.id));
    }
}
