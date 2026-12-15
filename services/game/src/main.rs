mod wire;

use axum::{
    extract::{
        ws::{Message, WebSocket},
        Query, State, WebSocketUpgrade,
    },
    http::{HeaderMap, StatusCode},
    response::Response,
    routing::get,
    serve::ListenerExt,
    Router,
};
use riot_platform::Platform;
use riot_sim::{World, HZ};
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tokio::{
    sync::watch,
    time::{interval, timeout, MissedTickBehavior},
};
use tower_http::services::ServeDir;
use uuid::Uuid;

const MAX_PLAYERS: usize = 24;
const INPUT_TIMEOUT: Duration = Duration::from_millis(175);
const RECONNECT: Duration = Duration::from_secs(20);
type Rooms = Arc<Mutex<Directory>>;

#[derive(Clone)]
struct App {
    db: Platform,

    rooms: Rooms,
}
fn full_route() -> u32 {
    12345678
}
#[derive(Deserialize)]
struct Join {
    mode: String,
    room: Option<String>,
    #[serde(default = "full_route")]
    route: u32,
    #[serde(skip)]
    kit: u8,
}

#[derive(Default)]
struct Controls {
    last: Option<Instant>,
    seq: u32,
    mask: u16,
    edges: u16,
}
impl Controls {
    fn read(&mut self, now: Instant) -> (u32, u32) {
        let edges = std::mem::take(&mut self.edges);
        let fresh = self
            .last
            .is_some_and(|t| now.saturating_duration_since(t) < INPUT_TIMEOUT);
        (if fresh { (self.mask | edges) as u32 } else { 0 }, self.seq)
    }
    fn set(&mut self, data: &[u8]) {
        let seq = u32::from_le_bytes(data[..4].try_into().unwrap());
        if seq <= self.seq {
            return;
        }
        let mask = u16::from_le_bytes([data[4], data[5]]) & riot_sim::INPUT_MASK;
        let fresh = mask & !self.mask & riot_sim::ACTION_MASK;
        if fresh != 0 {
            self.edges = (self.edges & riot_sim::ACTION_MASK) | (mask & (512 | 1024)) | fresh;
        }
        self.mask = mask;
        self.seq = seq;
        self.last = Some(Instant::now());
    }
}

// A seat survives reconnects and has a fixed index once the race starts.
// Never acquire the directory lock while holding a seat lock.
enum Presence {
    Connected,
    AwayUntil(Instant),
    Retired,
}

struct Connection {
    generation: u64,
    presence: Presence,
    input: Controls,
}
impl Connection {
    fn expired(&mut self, now: Instant) -> bool {
        if matches!(self.presence,Presence::AwayUntil(until) if now >= until) {
            self.presence = Presence::Retired;
        }
        matches!(self.presence, Presence::Retired)
    }
    fn owns(&self, generation: u64) -> bool {
        self.generation == generation && matches!(self.presence, Presence::Connected)
    }
}

struct Seat {
    route: u32,
    kit: u8,
    user: String,
    index: AtomicUsize,
    connection: Mutex<Connection>,
}
impl Seat {
    fn new(user: String, index: usize) -> Self {
        Self {
            user,
            route: full_route(),
            kit: 0,
            index: AtomicUsize::new(index),
            connection: Mutex::new(Connection {
                generation: 1,
                presence: Presence::Connected,
                input: Default::default(),
            }),
        }
    }
    fn input(&self, generation: u64, data: &[u8]) -> bool {
        if data.len() != 6 {
            return false;
        }
        let mut conn = self.connection.lock().unwrap();
        if !conn.owns(generation) {
            return false;
        }
        conn.input.set(data);
        true
    }
    fn poll(&self, now: Instant) -> Option<(u32, u32)> {
        let mut conn = self.connection.lock().unwrap();
        if conn.expired(now) {
            return None;
        }
        Some(conn.input.read(now))
    }
}

struct Room {
    route: u32,
    id: Uuid,
    mode: String,
    seats: Vec<Arc<Seat>>,
    running: bool,
    start: Option<Instant>,
    publish: watch::Sender<Message>,
}
impl Room {
    fn minimum(&self) -> usize {
        if self.mode == "riot" {
            21
        } else {
            2
        }
    }
    fn waiting(&self, code: &str) {
        self.publish.send_replace(Message::Text(json!({"type":"lobby","code":code,
            "mode":self.mode,"count":self.seats.len(),"min":self.minimum(),
            "seconds":self.start.map(|s|s.saturating_duration_since(Instant::now()).as_secs_f64().ceil() as u32)
        }).to_string().into()));
    }
    fn can_join(&self, mode: &str) -> bool {
        self.mode == mode && !self.running && self.seats.len() < MAX_PLAYERS
    }
}

#[derive(Default)]
struct Directory {
    rooms: HashMap<String, Room>,
    // At most one active or reconnectable seat per account.
    occupied: HashMap<String, String>,
}
impl Directory {
    fn remove(&mut self, code: &str, id: Uuid) {
        if self.rooms.get(code).is_some_and(|r| r.id == id) {
            let room = self.rooms.remove(code).unwrap();
            for seat in room.seats {
                // A player who quit may already be racing in another room.
                if self.occupied.get(&seat.user).is_some_and(|c| c == code) {
                    self.occupied.remove(&seat.user);
                }
            }
        }
    }
}

struct Member {
    rooms: Rooms,
    seat: Arc<Seat>,
    generation: u64,
    code: String,
    updates: watch::Receiver<Message>,
    quit: bool,
}

impl Member {
    fn join(
        rooms: &Rooms,
        user: String,
        req: Join,
        now: Instant,
    ) -> Result<(Self, Option<Uuid>), &'static str> {
        let mut dir = rooms.lock().unwrap();
        let wanted = req.room.unwrap_or_default().to_ascii_uppercase();
        if let Some(code) = dir.occupied.get(&user).cloned() {
            let room = &dir.rooms[&code];
            let seat = room.seats.iter().find(|s| s.user == user).unwrap();
            let mut conn = seat.connection.lock().unwrap();
            if !conn.expired(now) {
                if (!wanted.is_empty() && wanted != code) || room.mode != req.mode {
                    return Err("你已在另一场比赛中");
                }
                if matches!(conn.presence, Presence::Connected) {
                    return Err("账号已在另一窗口参赛");
                }
                conn.generation += 1;
                conn.presence = Presence::Connected;
                // Wait for a fresh snapshot rather than echoing the old connection's ack.
                return Ok((
                    Self {
                        rooms: rooms.clone(),
                        seat: seat.clone(),
                        generation: conn.generation,
                        code,
                        updates: room.publish.subscribe(),
                        quit: false,
                    },
                    None,
                ));
            }
            drop(conn);
            dir.occupied.remove(&user);
        }
        let mut created = None;
        let code =
            if !wanted.is_empty() {
                if !dir
                    .rooms
                    .get(&wanted)
                    .is_some_and(|r| r.can_join(&req.mode))
                {
                    return Err("房间不存在、已满或比赛已开始");
                }
                wanted
            } else if let Some((code, _)) = dir.rooms.iter().find(|(_, r)| {
                req.mode != "private" && r.route == req.route && r.can_join(&req.mode)
            }) {
                code.clone()
            } else {
                if dir.rooms.len() >= 128 {
                    return Err("当前区域已满，请稍后重试");
                }
                let mut code = String::new();
                while code.is_empty() || dir.rooms.contains_key(&code) {
                    code = Uuid::new_v4().simple().to_string()[..8].to_ascii_uppercase()
                }
                let (publish, _) = watch::channel(Message::Text("{}".into()));
                let id = Uuid::new_v4();
                created = Some(id);
                dir.rooms.insert(
                    code.clone(),
                    Room {
                        id,
                        route: req.route,
                        mode: req.mode,
                        seats: vec![],
                        running: false,
                        start: None,
                        publish,
                    },
                );
                code
            };
        dir.occupied.insert(user.clone(), code.clone());
        let room = dir.rooms.get_mut(&code).unwrap();
        let seat = Arc::new(Seat {
            route: room.route,
            kit: req.kit,
            ..Seat::new(user, room.seats.len())
        });
        room.seats.push(seat.clone());
        let updates = room.publish.subscribe();
        room.waiting(&code);
        Ok((
            Self {
                rooms: rooms.clone(),
                seat,
                generation: 1,
                code,
                updates,
                quit: false,
            },
            created,
        ))
    }

    fn start(&self) {
        let mut dir = self.rooms.lock().unwrap();
        if let Some(room) = dir.rooms.get_mut(&self.code) {
            if !room.running
                && room.mode == "private"
                && room.seats.len() >= 2
                && Arc::ptr_eq(&room.seats[0], &self.seat)
                && room.start.is_none()
            {
                room.start = Some(Instant::now() + Duration::from_secs(3));
            }
        }
    }
}

// Also runs if the socket task is cancelled while waiting for a blocked send.
impl Drop for Member {
    fn drop(&mut self) {
        let mut dir = self.rooms.lock().unwrap();
        let Some(room) = dir.rooms.get_mut(&self.code) else {
            return;
        };
        let index = self.seat.index.load(Ordering::Relaxed);
        if !room
            .seats
            .get(index)
            .is_some_and(|s| Arc::ptr_eq(s, &self.seat))
        {
            return;
        }
        let mut conn = self.seat.connection.lock().unwrap();
        if !conn.owns(self.generation) {
            return;
        }
        conn.input = Controls::default();
        if room.running && !self.quit {
            conn.presence = Presence::AwayUntil(Instant::now() + RECONNECT);
            return;
        }
        conn.presence = Presence::Retired;
        drop(conn);
        if !room.running {
            room.seats.remove(index);
            for (i, seat) in room.seats.iter().enumerate().skip(index) {
                seat.index.store(i, Ordering::Relaxed);
            }
            if room.seats.len() < room.minimum() || (index == 0 && room.mode == "private") {
                room.start = None;
            }
            room.waiting(&self.code);
        }
        let id = room.id;
        let empty = room.seats.is_empty();
        dir.occupied.remove(&self.seat.user);
        if empty {
            dir.remove(&self.code, id)
        }
    }
}

// This type deliberately has no reference to the directory or storage services.
struct Race {
    seats: Vec<Arc<Seat>>,
    world: World,
    masks: Vec<u32>,
    ack: Vec<u32>,
    retired: Vec<bool>,
}
impl Race {
    fn new(seats: Vec<Arc<Seat>>, seed: u32) -> Self {
        let n = seats.len();
        let mut world = World::new(n, n, seed);
        world.configure(
            riot_sim::Route::parse(seats[0].route).expect("validated route"),
            &seats.iter().map(|s| s.kit).collect::<Vec<_>>(),
        );
        Self {
            seats,
            world,
            masks: vec![0; n],
            ack: vec![0; n],
            retired: vec![false; n],
        }
    }
    fn step(&mut self, now: Instant) {
        for (i, seat) in self.seats.iter().enumerate() {
            if self.retired[i] {
                continue;
            }
            if let Some(state) = seat.poll(now) {
                (self.masks[i], self.ack[i]) = state;
            } else {
                self.retired[i] = true;
                self.masks[i] = 0;
                self.ack[i] = 0;
                self.world.retire(i);
            }
        }
        self.world.step(&self.masks);
    }
}

async fn run(app: App, code: String, id: Uuid) {
    let mut beat = interval(Duration::from_millis(250));
    let (seats, publish) = loop {
        beat.tick().await;
        let mut dir = app.rooms.lock().unwrap();
        let Some(room) = dir.rooms.get_mut(&code).filter(|room| room.id == id) else {
            return;
        };
        if room.seats.len() >= room.minimum() && room.mode != "private" && room.start.is_none() {
            room.start = Some(Instant::now() + Duration::from_secs(6));
        }
        if room.start.is_some_and(|t| t <= Instant::now()) && room.seats.len() >= room.minimum() {
            room.running = true;
            break (room.seats.clone(), room.publish.clone());
        }
        room.waiting(&code);
    };
    let mut race = Race::new(seats, id.as_u128() as u32);
    let mut timer = interval(Duration::from_nanos(1_000_000_000 / HZ as u64));
    timer.set_missed_tick_behavior(MissedTickBehavior::Skip);
    while !race.world.done {
        timer.tick().await;
        race.step(Instant::now());
        // One independent snapshot per simulation step. A slow socket only
        // retains the newest state via watch, never a FIFO of stale frames.
        publish.send_replace(Message::Binary(wire::encode(&race.world, &race.ack).into()));
    }
    app.rooms.lock().unwrap().remove(&code, id);
    let results = race
        .seats
        .iter()
        .zip(&race.world.riders)
        .map(|(seat, r)| (seat.user.clone(), r.rank as i32, r.finish as f64))
        .collect::<Vec<_>>();
    let match_id = id.to_string();
    let mut saved = false;
    for attempt in 1..=3 {
        if app
            .db
            .save_results(&match_id, race.seats[0].route, &results)
            .await
            .is_ok()
        {
            saved = true;
            break;
        }
        eprintln!("Match {match_id} result write attempt {attempt} failed");
        tokio::time::sleep(Duration::from_millis(300 * attempt)).await;
    }
    publish.send_replace(Message::Text(
        json!({"type":"end","matchId":match_id,"saved":saved,
            "results":results.iter().map(|r|[r.1 as f64,r.2]).collect::<Vec<_>>()
        })
        .to_string()
        .into(),
    ));
}

async fn send(socket: &mut WebSocket, msg: Message) -> bool {
    matches!(
        timeout(Duration::from_secs(2), socket.send(msg)).await,
        Ok(Ok(()))
    )
}

async fn play(mut socket: WebSocket, app: App, user: String, req: Join) {
    let (mut m, created) = match Member::join(&app.rooms, user, req, Instant::now()) {
        Ok(m) => m,
        Err(error) => {
            send(
                &mut socket,
                Message::Text(json!({"error":error}).to_string().into()),
            )
            .await;
            return;
        }
    };
    if let Some(id) = created {
        tokio::spawn(run(app, m.code.clone(), id));
    }
    let mut last_seat = None;
    let mut rate = (Instant::now(), 0);
    let mut heartbeat = interval(Duration::from_secs(5));
    heartbeat.reset();
    let mut last_rx = Instant::now();
    loop {
        tokio::select! {
            result=m.updates.changed()=>{
                if result.is_err(){break;}
                let msg=m.updates.borrow_and_update().clone();
                let index=m.seat.index.load(Ordering::Relaxed);
                if last_seat!=Some(index) {
                    last_seat=Some(index);
                    let hello=Message::Text(json!({"type":"seat","route":m.seat.route,"kit":m.seat.kit,"index":index,"code":m.code}).to_string().into());
                    if !send(&mut socket,hello).await {break}
                }
                if !send(&mut socket,msg).await {break}
            }
            _=heartbeat.tick()=>{
                if last_rx.elapsed()>=Duration::from_secs(12){break}
                if last_rx.elapsed()>=Duration::from_secs(4) && !send(&mut socket,Message::Ping(Default::default())).await {break}
            }
            input=socket.recv()=>{
                last_rx=Instant::now();
                if rate.0.elapsed()>=Duration::from_secs(1){rate=(last_rx,0)}
                rate.1+=1;
                if rate.1>100 {break;}
                match input{
                    Some(Ok(Message::Binary(bytes)))=>if !m.seat.input(m.generation,&bytes){break},
                    Some(Ok(Message::Text(text))) if text=="start"=>m.start(),
                    Some(Ok(Message::Text(text))) if text=="leave"=>{m.quit=true; break},
                    Some(Ok(Message::Ping(_)|Message::Pong(_)))=>{},
                    _=>break,
                }
            }
        }
    }
}

async fn upgrade(
    State(app): State<App>,
    headers: HeaderMap,
    Query(mut req): Query<Join>,
    ws: WebSocketUpgrade,
) -> Result<Response, StatusCode> {
    if !app.db.accepts(&headers) {
        return Err(StatusCode::FORBIDDEN);
    }
    if !matches!(req.mode.as_str(), "quick" | "private" | "riot") {
        return Err(StatusCode::BAD_REQUEST);
    }
    let user = app
        .db
        .user_id(&headers)
        .await
        .ok_or(StatusCode::UNAUTHORIZED)?;
    riot_sim::Route::parse(req.route).ok_or(StatusCode::BAD_REQUEST)?;
    req.kit = app
        .db
        .kit(&user)
        .await
        .ok_or(StatusCode::SERVICE_UNAVAILABLE)?;
    Ok(ws
        .max_message_size(64)
        .max_frame_size(128)
        .on_upgrade(move |s| play(s, app, user, req)))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    dotenvy::dotenv().ok();
    let db = Platform::connect().await?;

    let state = App {
        db: db.clone(),

        rooms: Default::default(),
    };
    let app = Router::new()
        .route("/api/race", get(upgrade))
        .with_state(state)
        .merge(db.router())
        .fallback_service(ServeDir::new("apps/web/dist"));
    let addr = std::env::var("BIND_ADDR").unwrap_or_else(|_| "127.0.0.1:3140".into());
    let socket = tokio::net::TcpListener::bind(&addr)
        .await?
        .tap_io(|stream| {
            if let Err(err) = stream.set_nodelay(true) {
                eprintln!("TCP_NODELAY: {err}");
            }
        });
    println!("Road Riot Online listening on {addr}");
    axum::serve(
        socket,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use riot_sim::Mode;

    fn request(code: Option<&str>) -> Join {
        Join {
            mode: "private".into(),
            room: code.map(str::to_owned),
            route: full_route(),
            kit: 0,
        }
    }
    fn join(rooms: &Rooms, user: &str, code: Option<&str>) -> Member {
        Member::join(rooms, user.into(), request(code), Instant::now())
            .unwrap()
            .0
    }
    fn race(rooms: &Rooms) -> (Member, Member, Race) {
        let a = join(rooms, "a", None);
        let b = join(rooms, "b", Some(&a.code));
        let mut dir = rooms.lock().unwrap();
        let room = dir.rooms.get_mut(&a.code).unwrap();
        room.running = true;
        (a, b, Race::new(room.seats.clone(), 42))
    }
    fn quit(mut m: Member) {
        m.quit = true;
    }
    fn deadline(seat: &Seat) -> Instant {
        match seat.connection.lock().unwrap().presence {
            Presence::AwayUntil(t) => t,
            _ => panic!("reservation was not held"),
        }
    }

    #[test]
    fn quit_frees_account_and_old_settlement_cannot_remove_new_membership() {
        let rooms = Rooms::default();
        let (a, b, mut race) = race(&rooms);
        let old_id = rooms.lock().unwrap().rooms[&a.code].id;
        assert!(a.seat.input(a.generation, &[1, 0, 0, 0, 1, 0]));
        quit(a);
        let again = join(&rooms, "a", None);
        assert_ne!(again.code, b.code);
        race.step(Instant::now());
        assert_eq!(race.world.riders[0].mode, Mode::Retired);
        assert_eq!(race.world.riders[0].finish, 0.);
        assert_eq!(race.masks[0], 0);
        assert!(!race.world.done);
        let code = b.code.clone();
        quit(b);
        race.step(Instant::now());
        assert!(race.world.done);
        assert!(race.world.riders.iter().all(|r| r.finish == 0.));
        rooms.lock().unwrap().remove(&code, old_id);
        assert_eq!(rooms.lock().unwrap().occupied["a"], again.code);
        drop(again);
        assert!(rooms.lock().unwrap().rooms.is_empty());
    }

    #[test]
    fn reconnect_preserves_index_but_resets_sequences_and_rejects_stale_input() {
        let rooms = Rooms::default();
        let (a, mut b, mut race) = race(&rooms);
        for generation in 1..=3 {
            let seat = b.seat.clone();
            assert_eq!(b.generation, generation);
            assert!(seat.input(generation, &[1, 0, 0, 0, 1, 0]));
            race.step(Instant::now());
            assert_eq!((race.masks[1], race.ack[1]), (1, 1));
            drop(b);
            race.step(Instant::now());
            assert_eq!((race.masks[1], race.ack[1]), (0, 0));
            let until = deadline(&seat);
            b = Member::join(
                &rooms,
                "b".into(),
                request(Some(&a.code)),
                until - Duration::from_millis(1),
            )
            .unwrap()
            .0;
            assert!(Arc::ptr_eq(&b.seat, &seat));
            assert_eq!(b.seat.index.load(Ordering::Relaxed), 1);
            assert!(!seat.input(generation, &[2, 0, 0, 0, 1, 0]));
            assert!(
                Member::join(&rooms, "b".into(), request(Some(&a.code)), Instant::now()).is_err()
            );
        }
    }

    #[test]
    fn timeout_allows_fresh_queue_even_before_the_next_simulation_tick() {
        let rooms = Rooms::default();
        let (a, b, mut race) = race(&rooms);
        drop(a);
        let until = deadline(&race.seats[0]);
        let again = Member::join(&rooms, "a".into(), request(None), until)
            .unwrap()
            .0;
        assert_ne!(again.code, b.code);
        drop(b);
        let later = deadline(&race.seats[1]);
        race.step(later);
        assert!(race.world.done);
        assert!(race.world.riders.iter().all(|r| r.mode == Mode::Retired));
        let b = join(&rooms, "b", Some(&again.code));
        assert_eq!(b.code, again.code);
    }

    #[test]
    fn lobby_handover_and_cleanup() {
        let rooms = Rooms::default();
        let a = join(&rooms, "a", None);
        let b = join(&rooms, "b", Some(&a.code));
        let c = join(&rooms, "c", Some(&a.code));
        a.start();
        drop(a);
        assert_eq!(b.seat.index.load(Ordering::Relaxed), 0);
        assert_eq!(c.seat.index.load(Ordering::Relaxed), 1);
        assert!(rooms.lock().unwrap().rooms[&b.code].start.is_none());
        b.start();
        assert!(rooms.lock().unwrap().rooms[&b.code].start.is_some());
        drop(c);
        assert!(rooms.lock().unwrap().rooms[&b.code].start.is_none());
        drop(b);
        let dir = rooms.lock().unwrap();
        assert!(dir.rooms.is_empty() && dir.occupied.is_empty());
    }

    #[test]
    fn concurrent_joins_claim_one_seat() {
        let rooms = Rooms::default();
        let threads: Vec<_> = (0..8)
            .map(|_| {
                let rooms = rooms.clone();
                std::thread::spawn(move || {
                    Member::join(&rooms, "a".into(), request(None), Instant::now())
                })
            })
            .collect();
        let joined: Vec<_> = threads
            .into_iter()
            .filter_map(|thread| thread.join().unwrap().ok())
            .collect();
        assert_eq!(joined.len(), 1);
        assert_eq!(rooms.lock().unwrap().occupied.len(), 1);
        drop(joined);
        assert!(rooms.lock().unwrap().rooms.is_empty());
    }

    #[test]
    fn stale_inputs_are_neutral_and_attack_edges_only_fire_once() {
        let seat = Seat::new("a".into(), 0);
        assert!(!seat.input(1, &[0; 5]));
        assert!(seat.input(1, &[1, 0, 0, 0, 17, 0]));
        assert!(seat.input(1, &[2, 0, 0, 0, 1, 0]));
        assert!(seat.input(1, &[1, 0, 0, 0, 2, 0]));
        let now = Instant::now();
        assert_eq!(seat.poll(now), Some((17, 2)));
        assert_eq!(seat.poll(now), Some((1, 2)));
        assert_eq!(seat.poll(now + INPUT_TIMEOUT), Some((0, 2)));
    }
}
