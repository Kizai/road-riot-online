use super::*;

// Replicate short-lived events for 400 ms, including contacts between snapshots.
// The client consumes each simulation tick once, even on a slow render frame.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Event {
    pub tick: u32,
    pub kind: u8,
    pub actor: u8,
    pub target: u8,
}
#[repr(u8)]
#[derive(Clone, Copy)]
pub enum Cue {
    Punch = 1,
    Kick,
    Item,
    PunchHit,
    KickHit,
    ItemHit,
    Down,
    Pickup,
    Shield,
    Boost,
    Restore,
    Pulse,
    PulseHit,
    Block,
    Bump,
    Siren,
    PoliceHit,
    Escape,
    Skid,
    SlideOut,
}
impl Cue {
    pub(crate) fn swing(a: Action) -> Self {
        match a {
            Action::Punch => Self::Punch,
            Action::Kick => Self::Kick,
            Action::Item => Self::Item,
            Action::None => unreachable!(),
        }
    }
    pub(crate) fn impact(a: Action) -> Self {
        match a {
            Action::Punch => Self::PunchHit,
            Action::Kick => Self::KickHit,
            Action::Item => Self::ItemHit,
            Action::None => Self::PulseHit,
        }
    }
    pub(crate) fn power(kind: u8) -> Self {
        match kind {
            2 => Self::Shield,
            3 => Self::Boost,
            4 => Self::Restore,
            _ => Self::Pulse,
        }
    }
}
impl Event {
    pub(crate) fn new(tick: u32, kind: Cue, actor: usize, target: usize) -> Self {
        Self {
            tick,
            kind: kind as u8,
            actor: actor as u8,
            target: target as u8,
        }
    }
}
