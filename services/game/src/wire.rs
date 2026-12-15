use riot_sim::{Mode, World};

// v4 LE. One encoding per frame is shared by the room.
// Longitudinal offsets use centimetres (i32), lateral offsets and speed i16.
// On foot we send the rider separately from the sliding motorcycle.
fn point(out: &mut Vec<u8>, s: f32, x: f32, v: f32) {
    out.extend(((s * 100.).round() as i32).to_le_bytes());
    out.extend(((x * 100.).round() as i16).to_le_bytes());
    out.extend(((v * 100.).round() as i16).to_le_bytes());
}
pub fn encode(w: &World, ack: &[u32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(2048);
    out.extend([4, w.riders.len() as u8, w.done as u8]);
    out.extend(w.tick.to_le_bytes());
    out.extend((w.length as u16).to_le_bytes());
    let near = |s: f32| {
        w.riders
            .iter()
            .any(|p| (s - p.s).abs() < 480. || (s - p.rs).abs() < 480.)
    };
    let vehicles = w.traffic.iter().filter(|t| near(t.s));
    let count_offset = out.len();
    out.extend([0, 0, 0, 0]);
    out.extend((w.events.len() as u16).to_le_bytes());
    for (r, seq) in w.riders.iter().zip(ack) {
        point(&mut out, r.s, r.x, r.v);
        out.extend([
            (r.lean * 127.) as i8 as u8,
            r.mode as u8,
            r.stability.round() as u8,
            r.action as u8,
            (r.phase * 255.) as u8,
            r.rank as u8,
            (r.item as u8)
                | ((r.police as u8) << 1)
                // Bit 2 denotes braking while riding and reverse push when dismounted.
                | ((if r.mode==Mode::Ride {r.braking} else {r.back}) as u8)<<2
                | (((r.side > 0.) as u8) << 3)
                | (r.kit << 4),
        ]);
        out.extend(r.finish.to_le_bytes());
        out.extend(seq.to_le_bytes());
        out.extend([
            r.power,
            r.shield,
            r.boost,
            (r.skid * 20.).round() as i8 as u8,
            (r.risk * 255.).round() as u8,
            (r.air * 20.).round() as u8,
            (r.vy * 6.).round() as i8 as u8,
            r.wanted,
            r.custody,
        ]);
        if r.mode != Mode::Ride {
            point(&mut out, r.rs, r.rx, r.rv);
        }
    }
    let mut count = 0u16;
    for t in vehicles {
        out.extend((t.id as u16).to_le_bytes());
        out.push(t.kind as u8);
        point(&mut out, t.s, t.x, t.v);
        count += 1;
    }
    // Extra traffic kinds use signed speed for direction and remaining fall ticks.
    for w in w.walkers.iter().filter(|w| near(w.s)) {
        out.extend((w.id as u16).to_le_bytes());
        out.push(4);
        point(&mut out, w.s, w.x, w.dir * (w.down + 1) as f32);
        count += 1;
    }
    for h in w.hazards.iter().filter(|h| near(h.s)) {
        out.extend((h.id as u16).to_le_bytes());
        out.push(h.power);
        point(&mut out, h.s, h.x, h.ticks as f32);
        count += 1;
    }
    out[count_offset..count_offset + 2].copy_from_slice(&count.to_le_bytes());
    let mut drops = 0u16;
    for p in w.items.iter().filter(|t| near(t.s)) {
        drops += 1;
        out.extend((p.id as u16).to_le_bytes());
        point(&mut out, p.s, p.x, p.power as f32);
    }
    out[count_offset + 2..count_offset + 4].copy_from_slice(&drops.to_le_bytes());
    for e in &w.events {
        out.extend([(w.tick - e.tick) as u8, e.kind, e.actor, e.target]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn flight_survives_late_snapshots_and_resolves_once() {
        let mut w = World::new(2, 2, 42);
        for _ in 0..90 {
            w.step(&[]);
        }
        w.riders[0].s = 20.;
        w.riders[1].s = 98.;
        w.riders[0].power = 9;
        w.riders[0].item = true;
        w.step(&[]);
        w.step(&[64, 0]);
        for age in 0..60 {
            let bytes = encode(&w, &[0, 0]);
            assert!(bytes.ends_with(&[age, riot_sim::Cue::Chase as u8, 0, 1]));
            w.step(&[]);
        }
        let bytes = encode(&w, &[0, 0]);
        assert!(bytes.ends_with(&[
            0,
            riot_sim::Cue::ChaseHit as u8,
            0,
            1,
            0,
            riot_sim::Cue::Down as u8,
            1,
            0
        ]));
    }
    #[test]
    fn riding_brake_light_tracks_input_without_affecting_other_flags() {
        let mut w = World::new(2, 2, 42);
        let mut lights = Vec::new();
        for mask in [1, 2, 2, 0] {
            w.step(&[mask, 0]);
            let bytes = encode(&w, &[1, 1]);
            lights.push(bytes[15 + 14] & 4 != 0);
            assert_eq!(bytes[15 + 32 + 14] & 4, 0);
            assert!(!w.riders[0].back);
        }
        assert_eq!(lights, [false, true, true, false]);
    }
    #[test]
    fn wire_length() {
        let mut w = World::new(24, 24, 42);
        for step in 0..300 {
            w.step(&[1; 24]);
            let packet = encode(&w, &[step; 24]);
            let vehicles = u16::from_le_bytes([packet[9], packet[10]]) as usize;
            let drops = u16::from_le_bytes([packet[11], packet[12]]) as usize;
            assert!(drops < w.items.len());
            assert_eq!(
                u16::from_le_bytes([packet[13], packet[14]]) as usize,
                w.events.len()
            );
            let off = w.riders.iter().filter(|r| r.mode != Mode::Ride).count();
            assert_eq!(
                packet.len(),
                15 + 32 * 24 + 8 * off + 11 * vehicles + 10 * drops + 4 * w.events.len()
            );
        }
    }
}
