use super::*;

// One ellipse per 96 m cell at most. Independent of frame rate, seed and
// camera, so a reconnect or a dropped snapshot cannot move a puddle.
#[derive(Clone, Copy)]
pub(crate) struct Patch {
    pub s: f32,
    pub x: f32,
    pub half_length: f32,
    pub half_width: f32,
    pub kind: u8,
}
#[cfg(test)]
pub(crate) fn patch(i: usize) -> Option<Patch> {
    patch_on(Route::default(), i)
}
pub(crate) fn patch_on(route: Route, i: usize) -> Option<Patch> {
    if i == 0 || i > (LENGTH as usize) / 96 {
        return None;
    }
    let s = (i * 96 + 48) as f32;
    if s > route.length() - 60. {
        return None;
    }
    let weather = route.stage(s) / 2;
    let key = (i * 73 + i * i * 19 + 31) % 997;
    if key % 10 >= [7, 1, 5, 8][weather] {
        return None;
    }
    Some(Patch {
        s,
        x: [-6., -3., -1., 2., 4., 6., 1., 5., -4.][(key + i) % 9],
        half_length: 10. + (key % 7) as f32,
        half_width: 1.75 + (key % 5) as f32 * 0.25,
        kind: [1, 1, 2, 3][weather],
    })
}

pub(crate) struct Road {
    pub grip: f32,
    hazard: f32,
    bias: f32,
}
#[cfg(test)]
pub(crate) fn road(s: f32, x: f32) -> Road {
    road_on(Route::default(), s, x)
}
pub(crate) fn road_on(route: Route, s: f32, x: f32) -> Road {
    let mut road = Road {
        grip: [0.91, 1., 0.95, 0.78][route.stage(s) / 2],
        hazard: 0.,
        bias: 0.,
    };
    if let Some(p) = patch_on(route, (s / 96.) as usize) {
        let dx = (x - p.x) / p.half_width;
        let ds = (s - p.s) / p.half_length;
        let depth = (1. - ds * ds - dx * dx).clamp(0., 1.);
        if depth > 0. {
            let covering = (depth * 2.4).min(1.);
            road.hazard = covering * [0., 0.9, 0.72, 1.12][p.kind as usize];
            road.grip -= covering * [0., 0.54, 0.43, 0.59][p.kind as usize];
            road.bias = if p.x < 0. { -1. } else { 1. };
        }
    }
    road
}
impl Road {
    // Lateral slip carries past the edge of a wet patch. A straight, calm
    // pass sheds speed; sustained hard braking/steering can break traction.
    pub(crate) fn slide(&self, r: &mut Rider, braking: bool, h: f32) {
        let speed = ((r.v - 21.) / 36.).clamp(0., 1.12);
        let load = r.lean.abs() + if braking { 0.83 } else { 0. } + r.state.shove.abs() * 0.14;
        let force = self.hazard * speed * speed;
        let target = force * (self.bias * 1.06 + r.lean * 3.25);
        r.skid += (target - r.skid) * h * (3.2 + 3.8 * self.grip);
        let rate = force * (load - 0.32).max(0.) * 5.4;
        r.risk = (r.risk + h * (rate - 0.96 * self.grip)).clamp(0., 1.);
        if r.skid.abs() < 0.005 && force == 0. {
            r.skid = 0.;
        }
        r.v = (r.v - h * force * 6.).max(0.);
    }
}

// Compact polynomial profile shared with crestHeight. Integrate motion in a
// frame following the long, gentle inclines. Only local crests cause lift.
fn height(d: f32) -> f32 {
    let f = (1. - (d / 79.).powi(2)).max(0.);
    5.2 * f * f * f
}
pub(crate) fn flight(r: &mut Rider, old: f32, h: f32) {
    let index = (old / 768.) as u32;
    let centre = (index * 768 + 384) as f32;
    let stage = r.route.stage(centre);
    let flat = centre < 1024.
        || stage == 6
        || centre > r.route.length() - 150.
        || (stage != 5 && index.is_multiple_of(2));
    let d = old - centre;
    let next = r.s - centre;
    if !flat && d < -19. && next >= -19. && r.v > 48. {
        // Velocity tangent to the approach, measured from the last contact.
        r.vy = r.v * (-31.2 * d / (79. * 79.)) * (1. - (d / 79.).powi(2)).powi(2);
    }
    if r.air > 0. || r.vy > 0. {
        let terrain = if flat { 0. } else { height(d) - height(next) };
        r.air = (r.air + terrain + r.vy * h - 4.905 * h * h).max(0.);
        r.vy = if r.air > 0. { r.vy - 9.81 * h } else { 0. };
    }
}
