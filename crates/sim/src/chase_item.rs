//! Catch-up pickup. The live cue doubles as the flight state, so delayed
//! spectators and rejoining clients see the same target and remaining time.
use super::*;

const FLIGHT: u32 = 2 * HZ;
impl World {
    pub(crate) fn chase_target(&self, rider: &Rider) -> Option<&Rider> {
        self.riders.iter().find(|other| {
            other.rank + 1 == rider.rank
                && other.mode == Mode::Ride
                && other.state.immune == 0
                && other.s > rider.s
                && other.s < self.length
        })
    }

    pub(crate) fn can_take_chase(&self, rider: &Rider, item: &Item) -> bool {
        // Bots leave these for the pack unless they are genuinely trailing.
        self.chase_target(rider).is_some_and(|t| {
            rider.id < self.humans || (t.s - rider.s > 100. && item.id.is_multiple_of(3))
        })
    }

    pub(crate) fn can_replace_chase(&self, rider: &Rider) -> bool {
        rider.power == 9 && self.chase_target(rider).is_none()
    }

    pub(crate) fn chase_items(&mut self) {
        // All inputs (including same-tick shields) have been applied. Never
        // transfer a lock to another seat when the running order changes.
        for i in 0..self.riders.len() {
            let r = &self.riders[i];
            if r.state.used != 9 || r.mode != Mode::Ride {
                continue;
            }
            let Some(target) = self.chase_target(r).map(|t| t.id) else {
                continue;
            };
            if self.events.iter().any(|e| {
                e.kind == Cue::Chase as u8 && (e.actor as usize == i || e.target as usize == target)
            }) {
                continue;
            }
            let r = &mut self.riders[i];
            r.item = false;
            r.power = 0;
            r.state.cooldown = 6;
            self.events
                .push(Event::new(self.tick, Cue::Chase, i, target));
        }
        let mut outcomes = Vec::new();
        self.events.retain(|e| {
            if e.kind != Cue::Chase as u8 {
                return true;
            }
            let actor = e.actor as usize;
            let target = e.target as usize;
            let source = &self.riders[actor];
            let victim = &self.riders[target];
            let valid = !source.out()
                && victim.mode == Mode::Ride
                && victim.s > source.s
                && victim.s < self.length
                && victim.state.immune == 0;
            if valid && self.tick - e.tick < FLIGHT {
                return true;
            }
            let victim = &mut self.riders[target];
            let cue = if !valid || victim.block(self.tick, &mut outcomes) {
                Cue::ChaseLost
            } else {
                victim.state.attacker = actor;
                victim.crash(if victim.x < 0. { -1. } else { 1. });
                Cue::ChaseHit
            };
            outcomes.push(Event::new(self.tick, cue, actor, target));
            false
        });
        self.events.extend(outcomes);
    }
}
