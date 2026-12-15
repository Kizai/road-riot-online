use super::*;

#[derive(Clone, Copy)]
pub struct Route {
    stages: [u8; 8],
    count: usize,
}
impl Default for Route {
    fn default() -> Self {
        Self {
            stages: [0, 1, 2, 3, 4, 5, 6, 7],
            count: 8,
        }
    }
}
impl Route {
    pub fn parse(code: u32) -> Option<Self> {
        let digits = code.to_string();
        if digits.len() > 8 {
            return None;
        }
        let mut stages = [0; 8];
        for (i, n) in digits.bytes().enumerate() {
            if !(b'1'..=b'8').contains(&n) || stages[..i].contains(&(n - b'1')) {
                return None;
            }
            stages[i] = n - b'1';
        }
        Some(Self {
            stages,
            count: digits.len(),
        })
    }
    pub fn length(self) -> f32 {
        self.count as f32 * STAGE_LENGTH
    }
    pub fn stage(self, s: f32) -> usize {
        self.stages[((s / STAGE_LENGTH) as usize).min(self.count - 1)] as usize
    }
}
#[derive(Serialize)]
pub struct Walker {
    pub id: usize,
    pub s: f32,
    pub x: f32,
    pub dir: f32,
    pub down: u32,
    #[serde(skip)]
    offset: u32,
}
impl World {
    pub fn configure(&mut self, route: Route, kits: &[u8]) {
        self.length = route.length();
        self.items.retain(|item| item.s < self.length);
        self.walkers.clear();
        for r in &mut self.riders {
            r.route = route;
            r.kit = if r.id >= self.humans && r.id % 3 == 1 {
                // A deterministic mix of rivals; player loadouts remain account-owned.
                3 * (1 + ((r.id / 3) % 4) as u8) + (r.id / 3 % 3) as u8
            } else {
                kits.get(r.id).copied().unwrap_or(0).min(14)
            };
        }
        for (i, &stage) in route.stages[..route.count].iter().enumerate() {
            let crossings: &[f32] = match stage {
                0 => &[538., 3482.],
                1 | 5 | 7 => &[302., 1214., 2094., 3134., 4030., 4798.],
                _ => &[],
            };
            for &local in crossings {
                let id = self.walkers.len();
                self.walkers.push(Walker {
                    id,
                    s: i as f32 * STAGE_LENGTH + local,
                    x: -9.6,
                    dir: 1.,
                    down: 0,
                    offset: mix(self.seed ^ id as u32) % 760,
                });
            }
        }
    }
    pub(crate) fn crossings(&mut self, before: &[(f32, f32); MAX_RIDERS]) {
        for w in &mut self.walkers {
            if w.down > 0 {
                w.down -= 1;
                if w.down == 0 {
                    // Resume the interrupted crossing at the same spot.
                    let along = if w.dir > 0. { w.x + 9.6 } else { 28.8 - w.x };
                    w.offset = ((along * 20.) as u32 + 768 - self.tick % 768) % 768;
                }
                continue;
            }
            let phase = (self.tick + w.offset) % 768;
            w.dir = if phase < 384 { 1. } else { -1. };
            w.x = w.dir * ((phase % 384) as f32 * 0.05 - 9.6);
            for r in &mut self.riders {
                if r.mode != Mode::Ride || r.air > 1.55 || r.v < 1. {
                    continue;
                }
                let (s, x) = before[r.id];
                if s > w.s + 1.1 || r.s < w.s - 1.1 {
                    continue;
                }
                let t = ((w.s - s) / (r.s - s).max(0.001)).clamp(0., 1.);
                if (x + (r.x - x) * t - w.x).abs() > 0.71 {
                    continue;
                }
                if r.block(self.tick, &mut self.events) {
                    continue;
                }
                w.down = 105;
                r.v *= 0.72;
                r.stability = (r.stability - 22.).max(1.);
                self.events
                    .push(Event::new(self.tick, Cue::Bump, r.id, r.id));
                break;
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn custom_route_and_machine() {
        for code in [0, 19, 11, 123456781] {
            assert!(Route::parse(code).is_none())
        }
        let route = Route::parse(83).unwrap();
        let mut w = World::new(1, 1, 1);
        w.configure(route, &[14]);
        assert_eq!(w.length, 10240.);
        assert_eq!(route.stage(5200.), 2);
        assert!(w.riders[0].has_gear());
        assert!(!w.riders[0].item);
        let r = &mut w.riders[0];
        r.s = w.length - 0.5;
        r.v = 66.;
        w.step(&[W]);
        assert!(w.riders[0].finish > 0.);
    }
    #[test]
    fn bike_limits_apply_to_every_character() {
        for kit in 0..15 {
            let mut r = Rider::new(0);
            r.kit = kit;
            r.route = Route::parse(3).unwrap();
            for _ in 0..1500 {
                // Keep the test on the same dry stretch, clear of traffic and bends.
                r.s = 10.;
                r.x = 0.;
                r.drive(W);
            }
            let expected = [220., 232., 244.][kit as usize % 3];
            assert_eq!((r.v * 3.6).round(), expected);
        }
    }
    #[test]
    fn crossing_knockdown_and_recovery() {
        let mut w = World::new(1, 1, 12);
        w.walkers[0].offset = 191;
        w.riders[0].s = w.walkers[0].s - 1.;
        w.riders[0].v = 60.;
        w.riders[0].x = 0.;
        w.step(&[W]);
        assert_eq!(w.walkers[0].down, 105);
        assert!(w.riders[0].v < 45.);
        for _ in 0..106 {
            w.step(&[])
        }
        assert_eq!(w.walkers[0].down, 0);
        assert!(w.walkers[0].x.abs() < 0.15);
    }
}
