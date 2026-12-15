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
fn shield_blocks_repeated_contacts_until_expiry() {
    let (mut w, _) = with_pickup(2, 2);
    w.riders[1].x = 3.6;
    w.step(&[L, J]);
    wait(&mut w, 2);
    assert!(w.events.contains(&Event::new(w.tick, Cue::Block, 0, 0)));
    assert!(!w.events.iter().any(|e| e.kind == Cue::PunchHit as u8));
    assert_eq!(w.riders[0].stability, 100.);
    assert_eq!(w.riders[0].shield, 178);
    wait(&mut w, 12);
    w.step(&[0, J]);
    wait(&mut w, 2);
    assert_eq!(w.riders[0].stability, 100.);
    wait(&mut w, 180);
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
            Event::new(released + 1, Cue::Siren, 0, 0),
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
        let siren = Event::new(start + delay + 1, Cue::Siren, 0, 0);
        assert_eq!(w.events, [attack, contact, down, siren]);
        w.step(&[]);
        wait(&mut w, delay - 1);
        assert_eq!(w.events, [contact, down, siren]);
        w.step(&[]);
        assert_eq!(w.events, [siren]);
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
        r.shield = 0;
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

#[test]
fn gear_survives_repeated_actions_a_fall_and_remount() {
    for kit in [3, 7, 11, 12] {
        let mut w = World::new(1, 1, 42);
        w.configure(Route::parse(1).unwrap(), &[kit]);
        let count = w.items.len();
        wait(&mut w, OPENING);
        for side in [LEFT_HIT, RIGHT_HIT] {
            w.step(&[L | side]);
            assert_eq!(w.riders[0].action, Action::Item);
            assert!(!w.riders[0].item);
            wait(&mut w, 22);
        }
        w.riders[0].crash(1.);
        for _ in 0..300 {
            let input = w.bot_input(&w.riders[0]);
            w.step(&[input]);
            if w.riders[0].mode == Mode::Ride {
                break;
            }
        }
        assert_eq!(w.riders[0].mode, Mode::Ride);
        assert_eq!(w.items.len(), count);
        assert_eq!(w.riders[0].kit, kit);
        wait(&mut w, 90);
        w.step(&[L]);
        assert_eq!(w.riders[0].action, Action::Item);
    }
}

#[test]
fn permanent_gear_and_collectible_slots_are_independent() {
    let mut w = World::new(1, 1, 18);
    w.configure(Route::default(), &[6]);
    wait(&mut w, OPENING);
    let r = &w.riders[0];
    for item in &mut w.items[..2] {
        item.s = r.s;
        item.x = r.x;
    }
    let gold = w.items[0].id;
    w.step(&[]);
    assert_eq!(w.items[0].id, gold);
    assert_eq!(w.riders[0].power, 2);
    w.step(&[L]);
    assert_eq!(w.riders[0].action, Action::Item);
    assert_eq!(w.riders[0].power, 2);
    w.step(&[U]);
    assert_eq!(w.riders[0].shield, 180);
    assert_eq!(w.riders[0].power, 0);
    wait(&mut w, 24);
    w.step(&[L]);
    assert_eq!(w.riders[0].action, Action::Item);
    w.items[1].s = w.riders[0].s;
    w.items[1].x = w.riders[0].x;
    w.step(&[]);
    assert_eq!(w.riders[0].power, 3);
    let count = w.items.len();
    w.riders[0].crash(-1.);
    w.step(&[]);
    assert_eq!(w.riders[0].power, 0);
    assert_eq!(w.items.len(), count + 1);
    assert!(w.riders[0].has_gear());
}

#[test]
fn barriers_trigger_once_and_shield_works_on_all_three() {
    for power in 6..=8 {
        for protected in [true, false] {
            let (mut w, _) = with_pickup(2, power);
            w.riders[0].s = 200.;
            w.riders[1].s = 190.;
            w.riders[1].x = w.riders[0].x;
            w.riders[1].v = 30.;
            w.riders[1].shield = if protected { 60 } else { 0 };
            w.step(&[L]);
            assert_eq!(w.hazards.len(), 1);
            for _ in 0..9 {
                if w.hazards.is_empty() {
                    break;
                }
                w.step(&[]);
            }
            assert!(w.hazards.is_empty());
            let cue = if protected {
                Cue::Block as u8
            } else {
                power + 18
            };
            assert_eq!(w.events.iter().filter(|e| e.kind == cue).count(), 1);
            assert_eq!(w.riders[0].wanted, u8::from(!protected));
            let r = &w.riders[1];
            if protected {
                assert_eq!((r.state.cooldown, r.air, r.stability), (0, 0., 100.));
            } else {
                match power {
                    6 => assert!(r.state.cooldown > 0 && r.stability == 82.),
                    7 => {
                        assert!(r.air > 0. && r.stability == 55.);
                        wait(&mut w, 30);
                        assert_eq!(w.riders[1].air, 0.);
                    }
                    _ => assert!(r.skid.abs() > 1. && r.risk > 0.),
                }
            }
        }
    }
}

#[test]
fn patrol_targets_attacker_and_detains_after_continuous_contact() {
    let (mut w, _) = with_pickup(2, 1);
    w.riders[1].x = 3.6;
    w.step(&[0, J]);
    wait(&mut w, 3);
    assert!(w.riders[1].police);
    assert!(!w.riders[0].police);
    wait(&mut w, 10 * HZ);
    assert_eq!(w.riders[1].mode, Mode::Busted);
    assert_eq!(w.riders[1].custody, 100);
    assert_eq!(w.riders[0].mode, Mode::Ride);
}
#[test]
fn shield_absorbs_head_on_traffic_without_spending_remaining_time() {
    let mut w = World::new(1, 1, 7);
    w.riders[0].x = -2.;
    w.riders[0].v = 48.;
    w.riders[0].shield = 125;
    let car = w.traffic.iter_mut().find(|t| t.x == -2.).unwrap();
    car.s = 4.;
    w.step(&[W]);
    assert_eq!(w.riders[0].mode, Mode::Ride);
    assert_eq!(w.riders[0].shield, 124);
    assert!(w.events.iter().any(|e| e.kind == Cue::Block as u8));
}

#[test]
fn high_speed_pickup_sweeps_edges_without_collecting_across_lanes() {
    for (offset, expected) in [(1.48, true), (-1.48, true), (1.8, false), (-2.0, false)] {
        let mut w = World::new(1, 1, 24);
        w.riders[0].v = 71.;
        w.items[0].s = 1.15;
        w.items[0].x = w.riders[0].x + offset;
        w.step(&[W]);
        assert_eq!(w.riders[0].item, expected);
        assert_eq!(w.items[0].id, usize::from(expected));
    }
}

#[test]
fn simultaneous_contest_can_fall_back_to_another_drop_without_overwriting() {
    let mut w = World::new(2, 2, 42);
    for item in &mut w.items[..3] {
        item.s = 0.;
        item.x = 3.125;
    }
    w.step(&[]);
    let mut got = [w.riders[0].power, w.riders[1].power];
    got.sort();
    assert_eq!(got, [1, 2]);
    assert_eq!(w.items[0].power, 3);
    w.step(&[]);
    assert_eq!(w.items[0].power, 3);
    assert_eq!(
        w.events
            .iter()
            .filter(|e| e.kind == Cue::Pickup as u8)
            .count(),
        2
    );
}

fn side_by_side(kit: u8) -> World {
    let mut w = World::new(2, 2, 42);
    w.configure(Route::default(), &[kit, 0]);
    wait(&mut w, OPENING);
    for r in &mut w.riders {
        r.s = 12.;
        r.x = 2. + 1.8 * r.id as f32;
        r.v = 34.;
    }
    w
}

#[test]
fn permanent_gear_has_distinct_timing_and_outcomes() {
    for (kit, delay, balance) in [(3, 5, 58.), (6, 3, 73.), (9, 7, 45.), (12, 6, 69.)] {
        let mut w = side_by_side(kit);
        for _ in 1..delay {
            w.step(&[W | L, W]);
            assert_eq!(w.riders[1].stability, 100.);
        }
        w.step(&[W | L, W]);
        let target = &w.riders[1];
        assert_eq!(target.stability, balance);
        assert_eq!(target.v, w.riders[0].v);
        assert!(w.events.iter().any(Event::link));
        match kit {
            3 => assert!(target.state.shove > 2.),
            6 => assert_eq!(target.state.cooldown, 12),
            9 => assert_eq!(target.state.recover, 75),
            _ => assert!(target.state.shove < 0.),
        }
    }
}

#[test]
fn exchanges_allow_counter_braking_and_finishing() {
    let mut w = side_by_side(6);
    for _ in 0..3 {
        w.step(&[W | L, W]);
    }
    assert!(w.events.iter().any(Event::link));
    for _ in 0..8 {
        w.step(&[W, W | J]);
    }
    assert!(w
        .events
        .iter()
        .any(|e| e.kind == Cue::Counter as u8 && e.actor == 1));
    w.step(&[W, S]);
    assert!(!w.events.iter().any(Event::link));

    let mut w = side_by_side(6);
    let mut hits = Vec::new();
    for _ in 0..32 {
        w.step(&[W | L, W]);
        hits.extend(
            w.events
                .iter()
                .filter(|e| e.tick == w.tick && (e.link() || e.kind == Cue::Finisher as u8))
                .map(|e| e.kind),
        );
    }
    assert_eq!(hits, [28, 29, 30]);
    assert_eq!(w.riders[1].mode, Mode::Fall);
}

#[test]
fn a_direct_knockdown_on_the_third_hit_also_plays_the_finisher() {
    let mut w = side_by_side(6);
    w.riders[1].stability = 75.;
    for _ in 0..29 {
        w.step(&[W | L, W]);
    }
    assert_eq!(w.riders[1].mode, Mode::Fall);
    for cue in [Cue::Finisher, Cue::Down] {
        assert_eq!(w.events.iter().filter(|e| e.kind == cue as u8).count(), 1);
    }
    assert!(!w.events.iter().any(Event::link));
}

#[test]
fn links_expire_and_shields_prevent_contact() {
    let mut w = side_by_side(6);
    w.riders[1].shield = 30;
    for _ in 0..6 {
        w.step(&[W | L, W]);
    }
    assert!(!w.events.iter().any(Event::link));
    assert_eq!(w.riders[1].stability, 100.);
    let mut w = side_by_side(6);
    for _ in 0..3 {
        w.step(&[W | L, W]);
    }
    for _ in 1..HZ {
        w.step(&[W, W]);
    }
    assert!(w.events.iter().any(Event::link));
    w.step(&[W, W]);
    assert!(!w.events.iter().any(Event::link));
}

fn chase_grid(seat: usize) -> World {
    let mut w = World::new(3, 3, 41);
    wait(&mut w, OPENING);
    for (r, s) in w.riders.iter_mut().zip([15., 80., 145.]) {
        r.s = s;
        r.x = 3.;
        r.v = 0.;
        r.state.progress = s;
    }
    w.rank();
    let mut item = w
        .items
        .remove(w.items.iter().position(|d| d.power == 9).unwrap());
    item.s = w.riders[seat].s;
    item.x = w.riders[seat].x;
    let pos = w.items.partition_point(|i| i.s < item.s);
    w.items.insert(pos, item);
    w.step(&[]);
    w
}

#[test]
fn chase_hits_only_the_preceding_rank_after_two_seconds() {
    for seat in [0, 1] {
        let mut w = chase_grid(seat);
        assert_eq!(w.riders[seat].power, 9);
        let mut input = [0; 3];
        if seat == 1 {
            w.riders[seat].kit = 7;
            input[seat] = U;
        } else {
            input[seat] = L;
        }
        w.step(&input);
        let launch = Event::new(w.tick, Cue::Chase, seat, seat + 1);
        assert!(w.events.contains(&launch));
        assert!(!w.riders[seat].item);
        wait(&mut w, 59);
        assert!(w.events.contains(&launch));
        assert!(w.riders.iter().all(|r| r.mode == Mode::Ride));
        w.step(&[]);
        assert!(!w.events.contains(&launch));
        assert!(w
            .events
            .contains(&Event::new(w.tick, Cue::ChaseHit, seat, seat + 1)));
        assert!(w
            .events
            .contains(&Event::new(w.tick, Cue::Down, seat + 1, seat)));
        assert_eq!(w.riders[seat + 1].mode, Mode::Fall);
        assert_eq!(w.riders[seat].wanted, 1);
        assert_eq!(w.riders.iter().filter(|r| r.mode == Mode::Fall).count(), 1);
    }
}

#[test]
fn chase_respects_last_tick_shield_and_cancels_after_passing() {
    for protected in [true, false] {
        let mut w = chase_grid(0);
        w.step(&[L]);
        wait(&mut w, 59);
        if protected {
            w.riders[1].item = true;
            w.riders[1].power = 2;
        } else {
            w.riders[0].s = 95.;
        }
        w.step(&[0, L]);
        assert!(w.events.contains(&Event::new(w.tick, Cue::ChaseLost, 0, 1)));
        assert_eq!(w.riders[0].wanted, 0);
        assert!(w.riders.iter().all(|r| r.mode == Mode::Ride));
        assert_eq!(
            w.events.iter().any(|e| e.kind == Cue::Block as u8),
            protected
        );
    }
}

#[test]
fn leading_or_unavailable_rider_does_not_waste_chase() {
    assert!(!chase_grid(2).riders[2].item);
    let mut w = chase_grid(0);
    w.riders[1].crash(1.);
    w.step(&[L]);
    assert_eq!(w.riders[0].power, 9);
    assert!(!w.events.iter().any(|e| e.kind == Cue::Chase as u8));
    w.items.insert(
        0,
        Item {
            id: 888,
            power: 3,
            s: 15.,
            x: 3.,
        },
    );
    w.step(&[]);
    assert_eq!(w.riders[0].power, 3);
}
