//! One worker owns one world. The snapshot slice stays valid until the next
//! snapshot_ptr or reset. Read WebAssembly.Memory.buffer after obtaining ptr.
use crate::World;
use std::cell::RefCell;

thread_local! {
    static SIM: RefCell<(World, String)> = RefCell::new((World::new(1, 1, 0), String::new()));
}

#[no_mangle]
pub extern "C" fn reset(count: usize, humans: usize, seed: u32) {
    SIM.with_borrow_mut(|pair| *pair = (World::new(count, humans, seed), String::new()));
}

#[no_mangle]
pub extern "C" fn advance(mask: u32) {
    SIM.with_borrow_mut(|pair| pair.0.step(&[mask]));
}

#[no_mangle]
pub extern "C" fn snapshot_ptr() -> *const u8 {
    SIM.with_borrow_mut(|pair| {
        pair.1 = pair.0.local_snapshot();
        pair.1.as_ptr()
    })
}

#[no_mangle]
pub extern "C" fn snapshot_len() -> usize {
    SIM.with_borrow(|pair| pair.1.len())
}

use crate::Rider;
thread_local! {
    static PREDICT: RefCell<(Rider, [f32; 4])> = RefCell::new((Rider::new(0), [0.; 4]));
}

#[no_mangle]
pub extern "C" fn predict_reset(
    s: f32,
    x: f32,
    v: f32,
    lean: f32,
    boost: u8,
    skid: f32,
    risk: f32,
    air: f32,
    vy: f32,
) {
    PREDICT.with_borrow_mut(|(r, _)| {
        r.s = s;
        r.x = x;
        r.v = v;
        r.lean = lean;
        r.boost = boost;
        r.skid = skid;
        r.risk = risk;
        r.air = air;
        r.vy = vy;
    });
}

#[no_mangle]
pub extern "C" fn predict_step(mask: u32) {
    PREDICT.with_borrow_mut(|(r, _)| {
        r.boost = r.boost.saturating_sub(1);
        r.drive(mask);
    });
}

#[no_mangle]
pub extern "C" fn predict_ptr() -> *const f32 {
    PREDICT.with_borrow_mut(|(r, data)| {
        *data = [r.s, r.x, r.v, r.lean];
        data.as_ptr()
    })
}

#[no_mangle]
pub extern "C" fn configure(code: u32, kit: u8) {
    let route = crate::Route::parse(code).unwrap_or_default();
    SIM.with_borrow_mut(|pair| pair.0.configure(route, &[kit]));
    PREDICT.with_borrow_mut(|(r, _)| {
        r.route = route;
        r.kit = kit.min(14);
    });
}
