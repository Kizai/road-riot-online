use super::*;

#[derive(Serialize)]
pub struct Hazard {
    pub id: usize,
    pub s: f32,
    pub x: f32,
    pub power: u8,
    pub ticks: u16,
    #[serde(skip)]
    owner: usize,
}

impl World {
    pub(crate) fn obstacles(&mut self, before: &[(f32, f32); MAX_RIDERS]) {
        for r in &self.riders {
            if (6..=8).contains(&r.state.used) {
                self.hazards.push(Hazard {
                    id: r.state.item_id,
                    owner: r.id,
                    s: r.s - 2.5,
                    x: r.x,
                    power: r.state.used,
                    ticks: 240,
                });
            }
        }
        self.hazards.retain_mut(|h| {
            h.ticks -= 1;
            if h.ticks == 0 {
                return false;
            }
            let eligible = |r: &Rider| {
                r.id != h.owner && r.mode == Mode::Ride && r.state.immune == 0 && r.air < 1.2
            };
            let crossed = |r: &Rider| {
                before[r.id].0 <= h.s + 0.95 && r.s >= h.s - 0.95 && (r.x - h.x).abs() < 1.65
            };
            if !self.riders.iter().any(|r| eligible(r) && crossed(r)) {
                return true;
            }
            for r in &mut self.riders {
                if !eligible(r)
                    || !(crossed(r) || h.power == 7 && (r.s - h.s).hypot(r.x - h.x) < 5.)
                {
                    continue;
                }
                if r.block(self.tick, &mut self.events) {
                    continue;
                }
                let cue = match h.power {
                    6 => {
                        r.state.cooldown = 18;
                        r.stability = (r.stability - 18.).max(0.);
                        r.state.recover = 42;
                        r.boost = 0;
                        Cue::SpikesHit
                    }
                    7 => {
                        r.stability = (r.stability - 45.).max(0.);
                        r.air = 0.05;
                        r.vy = 4.1;
                        r.state.shove = if r.x < h.x { -4. } else { 4. };
                        Cue::NovaHit
                    }
                    _ => {
                        r.skid = if r.x < h.x { -3. } else { 3. };
                        r.risk = 0.66;
                        r.state.shove = r.skid * 0.5;
                        Cue::FrostHit
                    }
                };
                self.events.push(Event::new(self.tick, cue, h.owner, r.id));
                if r.stability == 0. {
                    r.state.attacker = h.owner;
                    r.crash(r.state.shove.signum());
                }
            }
            false
        });
    }
}
