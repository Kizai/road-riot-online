//! A duel is represented by one live event per pair. The same marker is
//! present in solo, replay, late snapshots and reconnects.
use super::*;

impl Event {
    pub(crate) fn link(&self) -> bool {
        self.kind == Cue::Duel as u8
            || self.kind == Cue::Double as u8
            || self.kind == Cue::Counter as u8
    }
    fn involves(&self, other: &Self) -> bool {
        self.actor == other.actor
            || self.actor == other.target
            || self.target == other.actor
            || self.target == other.target
    }
}

impl World {
    pub(crate) fn duels(&mut self, masks: &[u32; MAX_RIDERS]) {
        let riders = &self.riders;
        let close = |e: &Event| {
            let a = &riders[e.actor as usize];
            let b = &riders[e.target as usize];
            [a, b].iter().all(|r| {
                r.mode == Mode::Ride
                    && r.v > 8.
                    && r.shield == 0
                    && r.air < 0.5
                    && masks[r.id] & S == 0
            }) && (a.v - b.v).abs() < 8.
                && (a.s - b.s).abs() < 2.8
                && (a.x - b.x).abs() < 3.95
        };
        // The third contact can already have knocked the target down.
        // Keep that pair until its finishing cue is emitted, without crashing it twice.
        let dropped = |e: &Event| {
            let target = &riders[e.target as usize];
            e.kind == Cue::Double as u8
                && target.mode == Mode::Fall
                && target.state.ticks == 0
                && target.state.attacker == e.actor as usize
                && (masks[e.actor as usize] | masks[e.target as usize]) & S == 0
        };
        self.events.retain(|e| !e.link() || close(e) || dropped(e));
        // Process confirmed hits only. Reciprocal hits on the same tick
        // count as a trade, never an instant double or a free counter.
        let mut links = Vec::new();
        for hit in self.events.iter().rev().take_while(|e| e.tick == self.tick) {
            if !(4..=6).contains(&hit.kind) || links.iter().any(|e: &Event| e.involves(hit)) {
                continue;
            }
            let last = self.events.iter().find(|e| {
                e.link()
                    && ((e.actor == hit.actor && e.target == hit.target)
                        || (e.actor == hit.target && e.target == hit.actor))
            });
            if !close(hit) && !last.is_some_and(|e| e.actor == hit.actor && dropped(e)) {
                continue;
            }
            let cue = match last {
                Some(e) if e.target == hit.actor => Cue::Counter,
                Some(e) if e.kind == Cue::Double as u8 => Cue::Finisher,
                Some(_) => Cue::Double,
                None => Cue::Duel,
            };
            links.push(Event::new(
                self.tick,
                cue,
                hit.actor as usize,
                hit.target as usize,
            ));
        }
        self.events.retain(|e| !e.link() || !dropped(e));
        if !links.is_empty() {
            self.events
                .retain(|e| !e.link() || !links.iter().any(|l| l.involves(e)));
            for e in &links {
                if e.kind == Cue::Finisher as u8 {
                    let r = &mut self.riders[e.target as usize];
                    if r.mode != Mode::Ride {
                        continue;
                    }
                    r.stability = (r.stability - 30.).max(0.);
                    if r.stability == 0. {
                        r.crash(r.state.shove.signum());
                    } else {
                        r.state.shove = r.state.shove.signum() * 5.;
                    }
                }
            }
            self.events.extend(links);
        }
        for e in self.events.iter().filter(|e| e.link()) {
            let i = e.actor as usize;
            let j = e.target as usize;
            let a = &self.riders[i];
            let b = &self.riders[j];
            if masks[i] & masks[j] & W == 0 {
                continue;
            }
            // Only equalize relative speed. Never steer either player or
            // generate net forward momentum. Brake or separate to disengage.
            let delta = ((b.v - a.v) * 0.17 + (b.s - a.s) * 0.12).clamp(-0.36, 0.36);
            self.riders[i].v += delta;
            self.riders[j].v -= delta;
        }
    }
}
