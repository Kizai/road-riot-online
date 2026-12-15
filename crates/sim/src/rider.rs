use super::*;

#[repr(u8)]
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Ride,
    Fall,
    Run,
    Lift,
    Push,
    Busted,
    Finish,
    Retired,
}

#[repr(u8)]
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    #[serde(rename = "")]
    None,
    Punch,
    Kick,
    Item,
}

impl Action {
    // (first active tick, exclusive end, full animation, range, balance loss, shove)
    pub(crate) fn tuning(self, kit: u8) -> (u32, u32, u32, f32, f32, f32) {
        match self {
            Self::Punch => (2, 7, 12, 2.35, 35., 1.6),
            Self::Kick => (4, 10, 17, 2.7, 49., 4.1),
            Self::Item => match kit / 3 {
                1 => (4, 10, 18, 3.0, 42., 2.1),
                2 => (2, 6, 12, 2.4, 27., 0.45),
                3 => (6, 12, 21, 2.65, 55., 1.65),
                4 => (5, 12, 20, 3.8, 31., -1.9),
                _ => (4, 11, 19, 3.2, 78., 3.4),
            },
            Self::None => (0, 0, 1, 0., 0., 0.),
        }
    }
}

#[derive(Serialize)]
pub struct Rider {
    pub id: usize,
    pub kit: u8,
    #[serde(skip)]
    pub(crate) route: Route,
    pub s: f32,
    pub x: f32,
    pub v: f32,
    pub lean: f32,
    pub mode: Mode,
    pub rs: f32,
    pub rx: f32,
    pub rv: f32,
    pub stability: f32,
    pub action: Action,
    pub side: f32,
    pub phase: f32,
    pub item: bool,
    pub power: u8,
    pub shield: u8,
    pub boost: u8,
    pub air: f32,
    pub vy: f32,
    pub skid: f32,
    pub risk: f32,
    pub rank: usize,
    pub police: bool,
    pub wanted: u8,
    pub custody: u8,
    pub finish: f32,
    pub back: bool,
    pub braking: bool,
    #[serde(skip)]
    pub(crate) state: State,
}

#[derive(Default)]
pub(crate) struct State {
    pub progress: f32,
    pub last_offence: u32,
    pub block_until: u32,
    pub item_id: usize,
    pub immune: u32,
    pub stagger: u32,
    pub recover: u32,
    pub shove: f32,
    pub touching: u32,
    pub action_tick: u32,
    pub landed: bool,
    pub last_turn: f32,
    pub turn_age: u32,
    pub ticks: u32,
    pub attacker: usize,
    pub used: u8,
    pub cooldown: u8,
    pub wipeout: bool,
    pressed: u32,
    queued: u32,
    queued_until: u32,
    queued_side: f32,
    slide_speed: f32,
    pushed: f32,
}

// A bounded approximation keeps corner forces identical on native and WASM.
// The renderer uses X(s)=35 sin(s/160)+18 sin(s/95). Outward slip follows -X''.
fn bend(angle: f32) -> f32 {
    let turns = angle / std::f32::consts::TAU;
    let t = 2. * (turns - turns.round());
    let y = 4. * t * (1. - t.abs());
    y * (0.775 + 0.225 * y.abs())
}

fn axis(keys: u32, positive: u32, negative: u32) -> f32 {
    ((keys & positive != 0) as i32 - (keys & negative != 0) as i32) as f32
}

impl Rider {
    pub(crate) fn new(id: usize) -> Self {
        let s = -5. * (id / 4) as f32;
        let x = [2., 4.25, -0.25, 6.5][id % 4];
        Self {
            id,
            kit: 0,
            route: Route::default(),
            s,
            x,
            v: 0.,
            lean: 0.,
            mode: Mode::Ride,
            rs: s,
            rx: x,
            rv: 0.,
            stability: 100.,
            action: Action::None,
            side: 1.,
            phase: 0.,
            item: false,
            power: 0,
            shield: 0,
            boost: 0,
            air: 0.,
            vy: 0.,
            skid: 0.,
            risk: 0.,
            rank: id + 1,
            police: false,
            wanted: 0,
            custody: 0,
            finish: 0.,
            back: false,
            braking: false,
            state: State {
                progress: s,
                ..State::default()
            },
        }
    }

    // The character owns this equipment. Only road pickups occupy the drop slot.
    pub(crate) fn has_gear(&self) -> bool {
        self.kit >= 3
    }

    pub(crate) fn out(&self) -> bool {
        matches!(self.mode, Mode::Finish | Mode::Busted | Mode::Retired)
    }

    pub(crate) fn set_mode(&mut self, mode: Mode) {
        self.mode = mode;
        self.skid = 0.;
        self.risk = 0.;
        self.air = 0.;
        self.vy = 0.;
        self.action = Action::None;
        self.phase = 0.;
        self.state.queued = 0;
        self.state.pressed = 0;
        self.state.ticks = 0;
        if self.out() {
            self.police = false;
            self.v = 0.;
            self.rv = 0.;
        }
    }

    pub(crate) fn attach(&mut self) {
        self.rs = self.s;
        self.rx = self.x;
        self.rv = self.v;
    }

    pub(crate) fn block(&mut self, tick: u32, events: &mut Vec<Event>) -> bool {
        if self.shield == 0 {
            return false;
        }
        if tick >= self.state.block_until {
            self.state.block_until = tick + 6;
            events.push(Event::new(tick, Cue::Block, self.id, self.id));
        }
        true
    }

    pub(crate) fn crash(&mut self, direction: f32) {
        self.set_mode(Mode::Fall);
        self.shield = 0;
        self.boost = 0;
        self.stability = 0.;
        self.lean = direction;
        // A fall at a standstill must not launch the bike down the road.
        self.state.slide_speed = self.v;
        self.v = self.state.slide_speed * 0.72;
        self.rs = self.s;
        self.rx = self.x;
        self.rv = self.state.slide_speed * 0.43;
        self.state.shove = 0.;
    }

    pub(crate) fn advance(&mut self, mask: u32, side: f32, tick: u32) {
        if self.wanted > 0 && !self.police && tick.saturating_sub(self.state.last_offence) > 30 * HZ
        {
            self.wanted = 0;
        }
        self.state.ticks += 1;
        self.state.attacker = self.id;
        self.state.used = 0;
        self.braking = self.mode == Mode::Ride && mask & S != 0;
        self.state.wipeout = false;
        self.boost = self.boost.saturating_sub(1);
        self.shield = self.shield.saturating_sub(1);
        self.state.cooldown = self.state.cooldown.saturating_sub(1);
        self.state.immune = self.state.immune.saturating_sub(1);
        self.state.stagger = self.state.stagger.saturating_sub(1);
        self.state.recover = self.state.recover.saturating_sub(1);
        match self.mode {
            Mode::Ride => {
                let turn = axis(mask, D, A);
                if turn != 0. {
                    self.state.last_turn = turn;
                    self.state.turn_age = 0;
                } else {
                    self.state.turn_age += 1;
                }
                if self.state.recover == 0 {
                    self.stability = (self.stability + 11. * DT).min(100.);
                }
                self.attack(mask, side, tick);
                if self.drive(mask) && self.state.immune == 0 && self.shield == 0 {
                    self.state.wipeout = self.risk >= 1.;
                    self.crash(if self.state.wipeout {
                        self.skid.signum()
                    } else {
                        -self.x.signum()
                    });
                }
            }
            Mode::Fall => {
                self.rs += self.rv * DT;
                self.rx = (self.rx + self.lean * self.rv * 0.12 * DT).clamp(-EDGE, EDGE);
                self.rv = (self.rv - self.state.slide_speed * 0.54 * DT).max(0.);
                self.phase = self.state.ticks as f32 / 34.;
                if self.state.ticks >= 34 {
                    self.set_mode(Mode::Run);
                }
            }
            Mode::Run => {
                let dx = axis(mask, D, A);
                let ds = axis(mask, W, S);
                let speed = if self.state.stagger > 0 {
                    0.
                } else if mask & SHIFT != 0 {
                    7.5
                } else {
                    5.5
                };
                let stride = speed / (dx * dx + ds * ds).max(1.).sqrt();
                self.rx = (self.rx + dx * stride * DT).clamp(-EDGE, EDGE);
                self.rs = (self.rs + ds * stride * DT).clamp(-80., self.route.length() + 80.);
                self.rv = (dx * dx + ds * ds).sqrt() * stride;
                let range2 = (self.s - self.rs).powi(2) + (self.x - self.rx).powi(2);
                if mask & E != 0 && self.v == 0. && range2 <= 1.5 * 1.5 {
                    self.set_mode(Mode::Lift);
                    self.rv = 0.;
                }
            }
            Mode::Lift => {
                if mask & E == 0 {
                    self.set_mode(Mode::Run);
                    self.lean = self.lean.signum();
                } else {
                    self.phase = self.state.ticks as f32 / 24.;
                    self.lean = self.lean.signum() * (1. - self.phase);
                    self.rx = approach(self.rx, self.x - self.x.signum() * 0.62, 0.1);
                    self.rs = approach(self.rs, self.s - 0.4, 0.1);
                    if self.state.ticks >= 24 {
                        self.set_mode(Mode::Push);
                        self.state.pushed = 0.;
                        self.back = self.s >= self.route.length() - 2.5;
                    }
                }
            }
            Mode::Push => {
                let ds = axis(mask, W, S);
                self.v = if ds < 0. {
                    -3.
                } else if ds > 0. && !self.back {
                    3.5
                } else {
                    0.
                };
                self.s = (self.s + self.v * DT).max(-70.);
                self.x = (self.x + axis(mask, D, A) * 2. * DT).clamp(-EDGE, EDGE);
                self.rx = approach(self.rx, self.x - self.x.signum() * 0.62, 0.1);
                self.rs = self.s - 0.4;
                self.rv = self.v;
                if self.s < self.route.length() - 2.5 {
                    self.back = false;
                }
                self.state.pushed = (self.state.pushed + self.v * DT).max(0.);
                self.phase = (self.state.pushed / 2.).min(1.);
                if self.state.pushed >= 2. {
                    self.set_mode(Mode::Ride);
                    self.stability = 85.;
                    self.lean = 0.;
                    self.state.immune = 45;
                    self.attach();
                }
            }
            Mode::Finish | Mode::Busted | Mode::Retired => {}
        }
        if matches!(self.mode, Mode::Fall | Mode::Run) && self.v > 0. {
            self.s += self.v * DT;
            self.x = (self.x - self.lean * self.v * 0.04 * DT).clamp(-EDGE, EDGE);
            self.v = (self.v - self.state.slide_speed * 0.52 * DT).max(0.);
        }
    }

    fn attack(&mut self, mask: u32, side: f32, tick: u32) {
        if self.action != Action::None {
            self.state.action_tick += 1;
            let duration = self.action.tuning(self.kit).2;
            self.phase = self.state.action_tick as f32 / duration as f32;
            if self.state.action_tick >= duration {
                self.action = Action::None;
                self.phase = 0.;
            }
        }
        let pressed = mask & u32::from(ACTION_MASK);
        let fresh = pressed & !self.state.pressed;
        self.state.pressed = pressed;
        // Remember one tap and its direction, including a very short key press
        // between two snapshots. Holding an attack still repeats at recovery.
        if fresh != 0 {
            self.state.queued = fresh;
            self.state.queued_until = tick + 9;
            self.state.queued_side = side;
        }
        if tick > self.state.queued_until {
            self.state.queued = 0;
        }
        if tick <= OPENING {
            return;
        }
        let buffered = self.state.queued != 0;
        let command = if buffered { self.state.queued } else { pressed };
        let direction = if buffered {
            self.state.queued_side
        } else {
            side
        };
        let use_gear = self.has_gear() && command & L != 0;
        let use_item = self.item && command & (if self.has_gear() { U } else { L }) != 0;
        // A utility pickup should not be lost to a punch recovery animation.
        // Pulse and chase items observe the remount immunity window.
        if use_item && self.power >= 2 {
            if self.state.cooldown > 0 || (matches!(self.power, 5 | 9) && self.state.immune > 0) {
                return;
            }
            self.state.queued = 0;
            if self.power == 9 {
                // The world only consumes this slot after confirming a valid opponent.
                self.state.used = 9;
                return;
            }
            self.item = false;
            self.state.used = std::mem::take(&mut self.power);
            self.state.cooldown = 6;
            match self.state.used {
                2 => {
                    self.shield = 180;
                    self.state.shove = 0.;
                    self.state.stagger = 0;
                    self.skid = 0.;
                    self.risk = 0.;
                }
                3 => self.boost = 135,
                4 => {
                    self.stability = 100.;
                    self.state.recover = 0;
                    self.state.stagger = 0;
                }
                _ => {}
            }
            return;
        }
        if self.state.immune > 0 || self.state.stagger > 0 || self.action != Action::None {
            return;
        }
        self.action = if use_gear {
            Action::Item
        } else if use_item {
            self.item = false;
            self.state.used = std::mem::take(&mut self.power);
            Action::Item
        } else if command & K != 0 {
            Action::Kick
        } else if command & J != 0 {
            Action::Punch
        } else {
            return;
        };
        self.state.queued = 0;
        self.side = direction;
        self.state.action_tick = 0;
        self.state.landed = false;
    }

    /// Two 60 Hz substeps per input. Returns whether we hit a rail hard.
    /// Local prediction uses this same integrator without resolving collisions.
    pub(crate) fn drive(&mut self, mask: u32) -> bool {
        let turn = axis(mask, D, A);
        let h = DT / 2.;
        let mut wall = false;
        for _ in 0..2 {
            let old = self.s;
            if self.air > 0. {
                self.s += self.v * h;
                self.x = (self.x + self.lean * 2.3 * h).clamp(-EDGE, EDGE);
                surface::flight(self, old, h);
                continue;
            }
            let road = surface::road_on(self.route, self.s, self.x);
            let top =
                [61.1, 64.4, 67.8][self.kit as usize % 3] + if self.boost > 0 { 4.4 } else { 0. };
            let accel = if mask & S != 0 {
                -15. * road.grip
            } else if self.v > top {
                -5.
            } else if mask & W != 0 {
                7.55 * (1. - (self.v / top).powi(2)) + if self.boost > 0 { 12. } else { 0. }
            } else {
                -2.4 - self.v * self.v * 0.0011
            };
            let drag = if self.x.abs() > 8. {
                (self.v - 22.).max(0.) * 0.7
            } else {
                0.
            };
            self.v = (self.v + (accel - drag) * h).clamp(0., self.v.max(top));
            self.lean += (turn - self.lean) * 0.14;
            road.slide(self, mask & S != 0, h);
            let curvature =
                bend(self.s / 160.) * (35. / 25600.) + bend(self.s / 95.) * (18. / 9025.);
            let slip = curvature * self.v * self.v * 0.082;
            let lateral = self.lean * (self.v * 0.58).min(5.12) * road.grip
                + slip / road.grip.max(0.5)
                + self.state.shove
                + self.skid;
            self.state.shove *= 0.946;
            self.x += lateral * h;
            self.s += self.v * h;
            surface::flight(self, old, h);
            if self.x.abs() >= EDGE {
                wall |= self.v > 17. && lateral.abs() > 2.;
                self.x = self.x.clamp(-EDGE, EDGE);
            }
        }
        wall || self.risk >= 1.
    }
}
