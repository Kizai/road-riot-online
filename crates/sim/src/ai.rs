use super::*;

fn steer(dx: f32, deadband: f32) -> u32 {
    if dx > deadband {
        D
    } else if dx < -deadband {
        A
    } else {
        0
    }
}

impl World {
    /// Bots only submit keys. They cannot adjust their speed or position directly.
    pub(crate) fn bot_input(&self, r: &Rider) -> u32 {
        match r.mode {
            Mode::Run => {
                let ds = r.s - r.rs;
                let dx = r.x - r.rx;
                if ds * ds + dx * dx < 1.15 {
                    return E;
                }
                let along = if ds > 0.2 {
                    W
                } else if ds < -0.2 {
                    S
                } else {
                    0
                };
                return SHIFT | along | steer(dx, 0.2);
            }
            Mode::Lift => return E,
            Mode::Push => return if r.back { S } else { W },
            Mode::Ride => {}
            _ => return 0,
        }

        let style = mix(self.seed ^ ((r.id as u32 + 1) * 199));
        if self.tick < 5 + style % 21 {
            return 0;
        }
        let player = &self.riders[0];
        let solo = self.humans == 1 && !player.out();
        let duel = solo && r.id % 4 < 2 && player.mode == Mode::Ride;
        let gap = r.s - player.state.progress;
        // Alternate attacks and a breather. A leader easing off gives the
        // player time to recover; a pursuer still has to close by using W.
        let phase = (self.tick / HZ + style % 28) % 28;
        let cruise = 45. + (style % 85) as f32 * 0.1;
        let mut speed = cruise
            + match phase {
                0..=6 => -4.,
                7..=12 => 2.5,
                _ => 0.,
            };
        if solo {
            if gap > 65. {
                speed -= ((gap - 65.) / 75.).min(6.);
            } else if gap < -45. && phase >= 7 {
                speed += ((-gap - 45.) / 42.).min(6.);
            } else if duel && gap.abs() < 45. {
                speed = (player.v - gap * 0.13).clamp(cruise - 6., cruise + 3.5);
            }
        }
        speed = speed.clamp(39., 59.);
        let mut home: f32 = [-6., -2., 0., 2., 4., 6.][(style as usize / 17) % 6];
        // After a fall, return to the right for cruising. Passing on the
        // left remains possible, but avoid repeating the same head-on run.
        let remount = self.tick.saturating_sub(r.state.ticks);
        if remount > 0 && home < 0. && r.state.ticks < 45 * HZ {
            home = home.abs();
        }
        // Each rider observes traffic at 2–6 Hz. Reconstruct the relative
        // range at the last observation so a new threat cannot be read early.
        let wrong_way = r.x < -0.8;
        let scan = 5 + (style / 13) % 6 + if wrong_way { 3 } else { 0 };
        if wrong_way {
            speed -= 2.5;
        }
        let latency = ((self.tick + style % scan) % scan) as f32 * DT;
        // Treat remounting as a fresh attempt. Otherwise a rider may make
        // exactly the same mistake every time they catch the same truck.
        let cautious = remount > 0 && r.state.ticks < 12 * HZ;
        let horizon = 1.07 + (style % 10) as f32 * 0.062 + if cautious { 0.25 } else { 0. };
        let lanes = [-6_f32, -4., -2., 0., 2., 4., 6., 7.8];
        let mut scores = lanes.map(|lane| (lane - home).abs() * 0.52 + (lane - r.x).abs() * 0.4);
        // A pass can still use the other side, but avoid cruising there.
        for (x, score) in lanes.iter().zip(&mut scores) {
            if *x < 0. {
                *score += 1.35;
            }
        }
        if duel && gap.abs() < 22. {
            let sign = if r.x < player.x { -1. } else { 1. };
            for (x, score) in lanes.iter().zip(&mut scores) {
                let dx = x - player.x;
                *score += (dx - sign * 1.87).abs().min(6.) * 1.3;
                if dx.abs() < 1.1 {
                    *score += 5.;
                }
            }
        }
        if !r.item {
            let at = self.items.partition_point(|p| p.s < r.s);
            if let Some(drop) = self.items[at..].iter().find(|d| {
                (d.power != 1 || !r.has_gear()) && (d.power != 9 || self.can_take_chase(r, d))
            }) {
                let ds = drop.s - r.s;
                if ds < r.v * 1.45 && (drop.x - r.x).abs() < 4.5 {
                    for (x, score) in lanes.iter().zip(&mut scores) {
                        if (x - drop.x).abs() < 0.6 {
                            *score -= if duel && drop.power == 3 { 6. } else { 3.2 };
                        }
                    }
                }
            }
        }
        let mut clear = true;
        // Score all steering options in one pass over the relevant road.
        for t in traffic::nearby(&self.traffic, r.s, 6. + (r.v + 36.) * horizon) {
            let ds = t.s - r.s;
            let closing = r.v - t.v;
            // A missed observation is tied to the vehicle and the rider,
            // not a random roll every frame. The late dodge can still succeed.
            let perception = mix(style ^ (t.id as u32 * 413) ^ remount);
            let distracted = duel && gap.abs() < 7. || r.action != Action::None;
            let approaching = t.v < 0. && wrong_way;
            let lapse = match (approaching, distracted) {
                (true, true) => 20,
                (true, false) => 10,
                (false, true) => 8,
                (false, false) => 2,
            };
            let late = !cautious && perception % 100 < lapse;
            let notice = if late {
                0.36 + ((perception / 100) % 6) as f32 * 0.037
            } else if approaching && !cautious {
                horizon * 0.78
            } else {
                horizon
            };
            if ds < -6. || closing < 0. || ds + closing * latency > 6. + closing * notice {
                continue;
            }
            let clearance = t.bounds().1 + 0.24;
            clear &= (t.x - r.x).abs() > clearance;
            for (lane, score) in lanes.iter().zip(&mut scores) {
                if (t.x - lane).abs() < clearance {
                    *score += 24. - ds / 16.;
                }
            }
        }
        let mut beside = false;
        let mut in_range = false;
        let mut threatened = false;
        for o in &self.riders {
            if o.id == r.id || o.mode != Mode::Ride {
                continue;
            }
            let ds = o.s - r.s;
            if !(-8.0..9.0).contains(&ds) {
                continue;
            }
            let dx = (o.x - r.x).abs();
            let vulnerable = o.state.immune == 0 && o.state.stagger == 0;
            in_range |= ds * ds + dx * dx <= 64. && vulnerable;
            beside |= ds.abs() < 1.6 && dx < 2.65 && vulnerable;
            threatened |= o.action != Action::None && ds.abs() < 3. && dx < 3.5;
            if ds > -2. {
                for (lane, score) in lanes.iter().zip(&mut scores) {
                    if (o.x - lane).abs() < 1.1 {
                        *score += 2.4;
                    }
                }
            }
        }
        let mut best = 0;
        for i in 1..scores.len() {
            if scores[i] < scores[best] {
                best = i;
            }
        }
        let target = lanes[best];
        let use_power = r.item
            && match r.power {
                1 => beside,
                2 => r.shield == 0 && (threatened || beside || !clear || r.stability < 65.),
                3 => {
                    r.boost == 0 && clear && (r.x - target).abs() < 1. && (8.0..62.0).contains(&r.v)
                }
                4 => r.stability <= 70.,
                5 => in_range,
                9 => self.chase_target(r).is_some(),
                6..=8 => self.riders.iter().any(|o| {
                    o.id != r.id
                        && o.mode == Mode::Ride
                        && (4.0..32.0).contains(&(r.s - o.s))
                        && (r.x - o.x).abs() < 2.3
                }),
                _ => false,
            };
        // A nearby rival has a chance to reply during an exchange. They
        // still turn and attack through normal input and recovery rules.
        let reply = self.events.iter().any(|e| {
            e.link()
                && e.target as usize == r.id
                && self.tick - e.tick == 10 + style % 9
                && !style.is_multiple_of(3)
        });
        let action = if use_power {
            if r.has_gear() {
                U
            } else {
                L
            }
        } else if beside && (reply || (self.tick + style % 75).is_multiple_of(75)) {
            if r.has_gear() {
                L
            } else if style.is_multiple_of(3) {
                K
            } else {
                J
            }
        } else {
            0
        };
        let throttle = if r.v < speed || r.boost > 0 || (use_power && r.power == 3) {
            W
        } else {
            0
        };
        throttle | action | steer(target - r.x - r.lean * 0.51, 0.17)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bots_save_each_power_for_a_matching_situation() {
        let mut w = World::new(2, 0, 9);
        w.tick = 120;
        w.riders[0].state.ticks = w.tick; // Fresh rider, not a remount.
        w.riders[0].item = true;
        w.riders[1].s = 20.;
        for power in 1..=5 {
            w.riders[0].power = power;
            assert_eq!(
                w.bot_input(&w.riders[0]) & L,
                0,
                "spent power {power} too early"
            );
        }
        w.riders[1].s = 0.;
        for power in [1, 2, 5] {
            w.riders[0].power = power;
            assert_ne!(w.bot_input(&w.riders[0]) & L, 0);
        }
        w.riders[0].power = 4;
        w.riders[0].stability = 50.;
        assert_ne!(w.bot_input(&w.riders[0]) & L, 0);
        w.riders[1].s = 20.;
        w.riders[0].power = 3;
        w.riders[0].v = 32.;
        w.riders[0].x = [-6., -2., 0., 2., 4., 6.][(mix(w.seed ^ 199) as usize / 17) % 6];
        assert_eq!(w.bot_input(&w.riders[0]) & (L | W), L | W);
    }

    #[test]
    fn solo_pace_allows_a_late_start_to_recover() {
        let mut w = World::new(24, 1, 42);
        for _ in 0..8 * HZ {
            w.step(&[0]);
        }
        assert_eq!(w.riders[0].rank, 24);
        for _ in 0..90 * HZ {
            let r = &w.riders[0];
            let mask = if r.mode == Mode::Ride {
                W | steer(-r.x - r.lean * 0.51, 0.16)
            } else {
                w.bot_input(r)
            };
            w.step(&[mask]);
        }
        assert!(w.riders[0].rank <= 12);
    }

    #[test]
    fn bots_make_mistakes_and_remount_under_normal_physics() {
        let mut w = World::new(24, 0, 674);
        let mut fell = [false; 24];
        let mut remounted = [false; 24];
        for _ in 0..90 * HZ {
            w.step(&[]);
            for r in &w.riders {
                fell[r.id] |= r.mode == Mode::Fall;
                remounted[r.id] |= fell[r.id] && r.mode == Mode::Ride;
            }
        }
        assert!(remounted.iter().filter(|&&back| back).count() >= 2);
    }
}
