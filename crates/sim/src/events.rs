use super::*;

// Keep one-shots for 400 ms. Active duel markers last up to one second.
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
    Spikes,
    Nova,
    Frost,
    SpikesHit,
    NovaHit,
    FrostHit,
    Detained,
    Duel,
    Double,
    Finisher,
    Counter,
    Chase,
    ChaseHit,
    ChaseLost,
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
            5 => Self::Pulse,
            6 => Self::Spikes,
            7 => Self::Nova,
            8 => Self::Frost,
            _ => unreachable!(),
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
