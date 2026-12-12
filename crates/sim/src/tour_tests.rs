//! Exercise pickups, their effects, and replicated cues through World::step.
use super::*;

fn wait(w: &mut World, steps: u32) {
    for _ in 0..steps {
        w.step(&[]);
    }
}

fn with_pickup(count: usize, power: u8) -> (World, usize) {
    let mut w = World::new(count, count, 18);
    let i = w.items.iter().position(|p| p.power == power).unwrap();
    let mut item = w.items.remove(i);
    let id = item.id;
    item.s = w.riders[0].s;
    item.x = w.riders[0].x;
    w.items.insert(0, item);
    w.step(&[]);
    assert_eq!(w.events, [Event::new(1, Cue::Pickup, 0, 0)]);
    assert!(w.riders[0].item);
    assert_eq!(w.riders[0].power, power);
    assert!(!w.items.iter().any(|p| p.id == id));
    // Opening protection also prevents prematurely consuming a held power.
    w.step(&[L]);
    assert_eq!(w.riders[0].power, power);
    wait(&mut w, OPENING - 2);
    (w, id)
}

#[test]
fn all_five_powers_are_single_use_and_have_distinct_effects() {
    for (power, cue) in [
        (1, Cue::Item),
        (2, Cue::Shield),
        (3, Cue::Boost),
        (4, Cue::Restore),
        (5, Cue::Pulse),
    ] {
        let (mut w, _) = with_pickup(1, power);
        w.riders[0].stability = 40.;
        w.step(&[L]);
        let expected = Event::new(w.tick, cue, 0, 0);
        assert_eq!(w.events, [expected]);
        let r = &w.riders[0];
        assert!(!r.item);
        assert_eq!(r.power, 0);
        assert_eq!(r.action == Action::Item, power == 1);
        assert_eq!(r.shield, if power == 2 { 180 } else { 0 });
        assert_eq!(r.boost, if power == 3 { 135 } else { 0 });
        assert_eq!(r.stability == 100., power == 4);
        for _ in 0..11 {
            w.step(&[L]);
        }
        assert_eq!(w.events, [expected]);
        w.step(&[L]);
        assert!(w.events.is_empty());
    }
}

#[test]
fn timed_powers_expire_at_the_simulation_tick_and_boost_respects_speed_limit() {
    let (mut shielded, _) = with_pickup(1, 2);
    shielded.step(&[L]);
    wait(&mut shielded, 179);
    assert_eq!(shielded.riders[0].shield, 1);
    shielded.step(&[]);
    assert_eq!(shielded.riders[0].shield, 0);

    let (mut boosted, _) = with_pickup(1, 3);
    boosted.step(&[W | L]);
    for _ in 0..134 {
        boosted.step(&[W]);
        assert!(boosted.riders[0].v <= 65.5);
    }
    assert_eq!(boosted.riders[0].boost, 1);
    assert!(boosted.riders[0].v > 64.);
    boosted.step(&[W]);
    assert_eq!(boosted.riders[0].boost, 0);
    assert!(boosted.riders[0].v > 64.);
    for _ in 0..HZ {
        boosted.step(&[W]);
    }
    assert!(boosted.riders[0].v <= 61.1);
}

#[test]
fn shield_spends_one_charge_without_confirming_a_hit() {
    let (mut w, _) = with_pickup(2, 2);
    w.riders[1].x = 3.6;
    w.step(&[L, J]);
    wait(&mut w, 2);
    assert!(w.events.contains(&Event::new(w.tick, Cue::Block, 0, 0)));
    assert!(!w.events.iter().any(|e| e.kind == Cue::PunchHit as u8));
    assert_eq!(w.riders[0].stability, 100.);
    assert_eq!(w.riders[0].shield, 0);
    wait(&mut w, 12);
    w.step(&[0, J]);
    wait(&mut w, 2);
    assert_eq!(w.riders[0].stability, 65.);
    assert!(w.events.contains(&Event::new(w.tick, Cue::PunchHit, 1, 0)));
}

#[test]
fn pulse_hits_only_eligible_riders_within_eight_metres_once() {
    let (mut w, _) = with_pickup(4, 5);
    w.riders[1].x = 2.;
    w.riders[1].s = 8.;
    w.riders[2].x = 2.;
    w.riders[2].s = -8.01;
    w.riders[3].state.immune = 30;
    w.step(&[L]);
    let released = w.tick;
    wait(&mut w, 5);
    assert_eq!(
        w.events,
        [
            Event::new(released, Cue::Pulse, 0, 0),
            Event::new(released, Cue::PulseHit, 0, 1),
        ]
    );
    assert_eq!(w.riders[1].stability, 70.);
    for i in [0, 2, 3] {
        assert_eq!(w.riders[i].stability, 100.);
    }
}

#[test]
fn swing_hit_and_knockdown_have_independent_twelve_tick_windows() {
    for (key, delay, swing, hit) in [
        (J, 2, Cue::Punch, Cue::PunchHit),
        (K, 4, Cue::Kick, Cue::KickHit),
        (L, 4, Cue::Item, Cue::ItemHit),
    ] {
        let (mut w, _) = with_pickup(2, 1);
        w.riders[1].x = 3.6;
        w.riders[1].stability = 10.;
        w.step(&[key]);
        let start = w.tick;
        let attack = Event::new(start, swing, 0, 0);
        wait(&mut w, delay - 1);
        assert_eq!(w.events, [attack]);
        assert_eq!(w.riders[1].mode, Mode::Ride);
        w.step(&[]);
        let contact = Event::new(start + delay, hit, 0, 1);
        let down = Event::new(start + delay, Cue::Down, 1, 0);
        assert_eq!(w.riders[1].mode, Mode::Fall);
        wait(&mut w, 11 - delay);
        assert_eq!(w.events, [attack, contact, down]);
        w.step(&[]);
        wait(&mut w, delay - 1);
        assert_eq!(w.events, [contact, down]);
        w.step(&[]);
        assert!(w.events.is_empty());
    }
}

#[test]
fn a_crash_drops_the_original_power_once_and_another_rider_can_collect_it() {
    for power in 1..=5 {
        let (mut w, id) = with_pickup(2, power);
        let r = &mut w.riders[0];
        r.s = 815.;
        r.x = EDGE - 0.01;
        r.v = 40.;
        r.lean = 1.;
        r.shield = 40;
        r.boost = 40;
        w.step(&[W | D]);
        let r = &w.riders[0];
        assert_eq!(r.mode, Mode::Fall);
        assert!(!r.item);
        assert_eq!((r.power, r.shield, r.boost), (0, 0, 0));
        assert!(w.items.windows(2).all(|pair| pair[0].s <= pair[1].s));
        let mut matches = w.items.iter().filter(|p| p.id == id);
        let drop = matches.next().unwrap();
        assert_eq!((drop.s, drop.x, drop.power), (r.s, r.x, power));
        assert!(matches.next().is_none());
        w.riders[1].s = drop.s;
        w.riders[1].x = drop.x;
        w.step(&[]);
        assert_eq!(w.riders[1].power, power);
        assert!(w.riders[1].item);
        assert!(!w.items.iter().any(|p| p.id == id));
    }
}
