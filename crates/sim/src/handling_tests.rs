use super::*;

#[test]
fn manual_sides_override_steering_and_nearer_riders() {
    let mut w = World::new(3, 3, 14);
    w.tick = OPENING;
    w.riders[1].x = 3.3;
    w.riders[2].x = 0.;
    w.step(&[J | D | LEFT_HIT]);
    assert_eq!(w.riders[0].side, -1.);
    w.step(&[]);
    w.step(&[]);
    assert_eq!(w.riders[2].stability, 65.);
    assert_eq!(w.riders[1].stability, 100.);
    // Tap the opposite side during recovery, release, then steer away.
    w.step(&[K | RIGHT_HIT]);
    for _ in 0..9 {
        w.step(&[A]);
    }
    assert_eq!(w.riders[0].action, Action::Kick);
    assert_eq!(w.riders[0].side, 1.);
    for _ in 0..4 {
        w.step(&[]);
    }
    assert_eq!(w.riders[1].stability, 51.);
    for _ in 0..15 {
        w.step(&[]);
    }
    assert_eq!(w.riders[0].action, Action::None);
}
#[test]
fn utility_immediate_during_swing_and_stale_taps_expire() {
    let mut w = World::new(1, 1, 14);
    w.tick = OPENING;
    w.riders[0].item = true;
    w.riders[0].power = 2;
    w.step(&[K | LEFT_HIT]);
    w.step(&[L]);
    assert_eq!(w.riders[0].shield, 180);
    assert_eq!(w.riders[0].action, Action::Kick);
    w.step(&[J | RIGHT_HIT]);
    for _ in 0..16 {
        w.step(&[]);
    }
    assert_eq!(w.riders[0].action, Action::None);
    assert!(!w.events.iter().any(|e| e.kind == Cue::Punch as u8));
}

#[test]
fn rainy_braking_loses_grip_and_can_eject_a_rider() {
    let puddle = (1..103)
        .filter_map(surface::patch)
        .find(|p| p.half_width >= 2.25 && p.half_length >= 14. && p.x.abs() <= 4.)
        .unwrap();
    let pass = |speed: f32, mask: u32| {
        let mut w = World::new(1, 1, 44);
        w.tick = OPENING;
        let r = &mut w.riders[0];
        r.s = puddle.s - puddle.half_length;
        r.x = puddle.x;
        r.v = speed;
        // Keep the fixture free of traffic, test only the surface force.
        w.traffic.truncate(1);
        let mut max_skid = 0_f32;
        for _ in 0..20 {
            w.traffic.truncate(1);
            w.step(&[mask]);
            max_skid = max_skid.max(w.riders[0].skid.abs());
            if w.riders[0].mode == Mode::Fall {
                break;
            }
        }
        (w, max_skid)
    };
    let (straight, drift) = pass(61., W);
    assert!(drift > 0.35);
    assert_eq!(straight.riders[0].mode, Mode::Ride);
    assert!(straight.riders[0].v < 61.);
    let (slow, _) = pass(19., S | D);
    assert_eq!(slow.riders[0].mode, Mode::Ride);
    let (fast, _) = pass(61., S | D);
    assert!(fast.events.iter().any(|e| e.kind == Cue::SlideOut as u8));
    assert_eq!(fast.riders[0].mode, Mode::Fall);
}
#[test]
fn four_seasons_affect_handling_and_rises_launch_at_speed() {
    let grip = |s| surface::road(s, 0.).grip;
    assert!(grip(0.) < grip(12000.));
    assert!(grip(21000.) > grip(30720.));
    for kind in 1..=3 {
        let p = (1..425)
            .filter_map(surface::patch)
            .find(|p| p.kind == kind)
            .unwrap();
        assert!(surface::road(p.s, p.x).grip < surface::road(p.s, p.x + p.half_width).grip);
    }
    for initial in [17., 60.] {
        let mut bike = Rider::new(0);
        bike.s = 1129.;
        bike.v = initial;
        let mut max = 0_f32;
        for _ in 0..135 {
            bike.drive(W);
            max = max.max(bike.air);
        }
        if initial > 48. {
            assert!(max > 1.6 && max < 7., "peak {max}");
        } else {
            assert_eq!(max, 0.);
        }
        assert_eq!(bike.air, 0.);
        assert_eq!(bike.vy, 0.);
    }
}
