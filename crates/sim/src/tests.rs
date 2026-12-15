use super::*;

fn run(w: &mut World, mask: u32, ticks: u32) {
    for _ in 0..ticks {
        w.step(&[mask]);
    }
}

#[test]
fn retiring_cannot_undo_a_finish_or_keep_a_match_alive() {
    let mut world = World::new(2, 2, 1);
    world.riders[0].s = LENGTH - 0.1;
    world.riders[0].v = 30.;
    world.step(&[W, W]);
    world.retire(0);
    world.retire(1);
    world.step(&[W, W]);
    assert!(world.done);
    assert_eq!(world.riders[0].mode, Mode::Finish);
    assert_eq!(world.riders[1].mode, Mode::Retired);
    assert_eq!(world.riders[1].finish, 0.);
}

#[test]
fn acceleration_lane_change_and_braking() {
    let mut w = World::new(1, 1, 0);
    run(&mut w, W, HZ * 4);
    assert!((99.0..102.0).contains(&(w.riders[0].v * 3.6)));
    let mut bike = Rider::new(0);
    bike.v = 160. / 3.6;
    let x = bike.x;
    for _ in 0..24 {
        bike.drive(D | W);
    }
    assert!((3.3..3.9).contains(&(bike.x - x)));
    for _ in 0..120 {
        bike.drive(S);
    }
    assert_eq!(bike.v, 0.);
    assert!(bike.lean.abs() < 0.01);
}

#[test]
fn simultaneous_one_shot_actions_after_opening() {
    let mut w = World::new(2, 2, 0);
    w.riders[1].x = 3.6;
    for _ in 0..OPENING {
        w.step(&[J, J]);
    }
    for r in &w.riders {
        assert_eq!(r.action, Action::None);
        assert_eq!(r.stability, 100.);
    }
    w.step(&[J, J]);
    assert_eq!(w.riders[0].side, 1.);
    assert_eq!(w.riders[1].side, -1.);
    run(&mut w, 0, 14);
    assert!(w.riders.iter().all(|r| r.stability == 65.));
}

#[test]
fn kicking_displaces_and_item_requires_pickup() {
    let mut w = World::new(2, 2, 0);
    run(&mut w, 0, OPENING);
    w.step(&[L, 0]);
    assert_eq!(w.riders[0].action, Action::None);
    w.step(&[K, 0]);
    run(&mut w, 0, 15);
    assert!(w.riders[1].x > 4.8);
    assert_eq!(w.riders[1].stability, 51.);
    run(&mut w, 0, 10);
    w.riders[1].x = 4.;
    w.items[0].s = 0.;
    w.step(&[0]);
    w.step(&[L]);
    assert_eq!(w.riders[0].action, Action::Item);
    assert!(!w.riders[0].item);
    run(&mut w, 0, 10);
    assert_eq!(w.riders[1].mode, Mode::Fall);
}

#[test]
fn item_contest_has_one_winner_and_drop_keeps_id() {
    let mut w = World::new(2, 2, 42);
    w.riders[1].x = w.riders[0].x;
    w.items[0].s = 0.;
    w.step(&[W, W]);
    assert_eq!(w.riders.iter().filter(|r| r.item).count(), 1);
    assert!(!w.items.iter().any(|t| t.id == 0));
    let winner = w.riders.iter_mut().find(|r| r.item).unwrap();
    winner.crash(1.);
    w.step(&[]);
    assert_eq!(w.items.iter().filter(|t| t.id == 0).count(), 1);
}

#[test]
fn oncoming_traffic_displaces_rider_and_requires_manual_recovery() {
    let mut w = World::new(1, 1, 7);
    w.riders[0].x = -2.;
    w.riders[0].v = 48.;
    let car = w.traffic.iter_mut().find(|t| t.x == -2.).unwrap();
    assert!(car.v < 0.);
    car.s = 4.;
    w.step(&[W]);
    assert_eq!(w.riders[0].mode, Mode::Fall);
    run(&mut w, 0, HZ * 10);
    let r = &w.riders[0];
    assert_eq!(r.mode, Mode::Run);
    assert!((6.0..20.0).contains(&(r.s - r.rs)));
    run(&mut w, E, HZ);
    assert_eq!(w.riders[0].mode, Mode::Run);
    // Walk to the bike with only keys, release halfway, then complete the lift.
    for _ in 0..120 {
        let mask = w.bot_input(&w.riders[0]);
        w.step(&[mask]);
        if w.riders[0].mode == Mode::Lift {
            break;
        }
    }
    assert_eq!(w.riders[0].mode, Mode::Lift);
    run(&mut w, E, 12);
    w.step(&[]);
    assert_eq!(w.riders[0].mode, Mode::Run);
    run(&mut w, E, 25);
    assert_eq!(w.riders[0].mode, Mode::Push);
    run(&mut w, 0, HZ);
    assert_eq!(w.riders[0].mode, Mode::Push);
    run(&mut w, W, 18);
    assert_eq!(w.riders[0].mode, Mode::Ride);
    assert!(w.riders[0].v > 0.);
    w.step(&[J]);
    assert_eq!(w.riders[0].action, Action::None);
}

#[test]
fn sliding_past_finish_requires_backing_up_and_remounting() {
    let mut w = World::new(1, 1, 97);
    let r = &mut w.riders[0];
    r.s = LENGTH - 3.;
    r.v = 30.;
    r.crash(1.);
    run(&mut w, 0, 60);
    assert!(w.riders[0].s > LENGTH);
    assert_eq!(w.riders[0].finish, 0.);
    for _ in 0..150 {
        let mask = w.bot_input(&w.riders[0]);
        w.step(&[mask]);
        if w.riders[0].mode == Mode::Push {
            break;
        }
    }
    assert!(w.riders[0].back);
    run(&mut w, W, 30);
    assert_eq!(w.riders[0].mode, Mode::Push);
    run(&mut w, S, 180);
    assert!(!w.riders[0].back);
    assert!(w.riders[0].s < LENGTH - 2.5);
    run(&mut w, W, 90);
    assert_eq!(w.riders[0].mode, Mode::Finish);
    assert!(w.riders[0].finish > 0.);
    assert!(w.done);
    let final_state = w.snapshot();
    run(&mut w, S, HZ);
    assert_eq!(w.snapshot(), final_state);
}

#[test]
fn finish_is_interpolated_and_ties_share_rank() {
    let mut w = World::new(3, 3, 0);
    for r in &mut w.riders[..2] {
        r.s = LENGTH - 0.4;
        r.v = 30.;
    }
    w.step(&[W, W, W]);
    assert_eq!(w.riders[0].finish, 0.013);
    assert_eq!(w.riders[0].rank, 1);
    assert_eq!(w.riders[1].rank, 1);
    assert_eq!(w.riders[2].rank, 3);
    assert!(!w.done);
    run(&mut w, 0, FINISH_WINDOW);
    assert!(w.done);
    assert_eq!(w.riders[2].finish, 0.);
}

#[test]
fn pursuit_stops_a_stationary_rider_only() {
    let mut w = World::new(2, 2, 42);
    let r = &mut w.riders[0];
    r.s = 929.;
    r.v = 33.;
    r.attach();
    w.step(&[W]);
    assert!(w.riders[0].police);
    assert!(w.traffic[0].v > 0.);
    run(&mut w, S, 12 * HZ);
    assert_eq!(w.riders[0].mode, Mode::Busted);
    assert_eq!(w.riders[1].mode, Mode::Ride);
    assert!(!w.done);
}

#[test]
fn full_bot_grid_resolves_and_external_inputs_cannot_drive_bots() {
    let mut w = World::new(24, 0, 42);
    let mut control = World::new(24, 0, 42);
    for _ in 0..MAX_TIME {
        w.step(&[S; 24]);
        control.step(&[]);
        if w.done {
            break;
        }
    }
    assert!(w.done);
    assert_eq!(w.snapshot(), control.snapshot());
    // Rivals with permanent gear can accumulate wanted levels, too.
    assert!(w.riders.iter().filter(|r| r.mode == Mode::Finish).count() >= 20);
    for r in &w.riders {
        match r.mode {
            Mode::Finish => assert!(r.finish > 600.),
            Mode::Busted => assert_eq!(r.custody, 100),
            _ => panic!("rider {} stranded at {}", r.id, r.s),
        }
    }
}

#[test]
fn max_grid_replays_identically_and_timeout_is_bounded() {
    let mut a = World::new(usize::MAX, usize::MAX, 3);
    let mut b = World::new(32, 32, 3);
    assert_eq!(a.riders.len(), MAX_RIDERS);
    for _ in 0..900 {
        a.step(&[W | D; MAX_RIDERS]);
        b.step(&[W | D; MAX_RIDERS]);
    }
    assert_eq!(a.snapshot(), b.snapshot());
    let mut lone = World::new(0, 1, 0);
    run(&mut lone, 0, 361 * HZ);
    assert!(!lone.done);
    run(&mut lone, 0, MAX_TIME);
    assert!(lone.done);
    assert_eq!(lone.tick, MAX_TIME);
}

#[test]
fn crossing_traffic_briefly_stops_a_runner() {
    let mut w = World::new(1, 1, 7);
    let r = &mut w.riders[0];
    r.crash(1.);
    run(&mut w, 0, 60);
    assert_eq!(w.riders[0].s, 0.);
    assert_eq!(w.riders[0].rs, 0.);
    let car = w.traffic.iter_mut().find(|t| t.x == 2.).unwrap();
    car.s = -1.;
    w.step(&[W]);
    assert_eq!(w.riders[0].rv, 0.);
    let stop = w.riders[0].rs;
    run(&mut w, W, 8);
    assert_eq!(w.riders[0].rs, stop);
    w.step(&[W]);
    assert!(w.riders[0].rs > stop);
    assert_eq!(w.riders[0].mode, Mode::Run);
}
