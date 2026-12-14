use super::*;
use riot_sim::{Route, World};
use serde::Deserialize;

const PRICES: [i32; 6] = [500, 1000, 300, 450, 350, 400];
const INVALID: Error = Error(StatusCode::BAD_REQUEST, "无效的比赛或商品");
const EXPIRED: Error = Error(StatusCode::CONFLICT, "场次已结算或失效");
fn profile((credits, owned, kit): (i32, i32, i32)) -> Json<Value> {
    Json(json!({"credits":credits,"owned":owned,"kit":kit,"prices":PRICES}))
}
impl Platform {
    pub async fn kit(&self, user: &str) -> Option<u8> {
        sqlx::query_scalar::<_, i32>("SELECT kit FROM rro_users WHERE id=$1")
            .bind(user)
            .fetch_one(&self.db)
            .await
            .ok()
            .map(|k| k as u8)
    }
}
pub(super) async fn view(State(p): State<Platform>, h: HeaderMap) -> Api<Json<Value>> {
    let user = p.session(&h).await?.ok_or(UNAUTHORIZED)?;
    Ok(profile(
        sqlx::query_as("SELECT credits,owned,kit FROM rro_users WHERE id=$1")
            .bind(user)
            .fetch_one(&p.db)
            .await?,
    ))
}
#[derive(Deserialize)]
pub(super) struct Selection {
    sku: u8,
    buy: bool,
}
pub(super) async fn purchase(
    State(p): State<Platform>,
    h: HeaderMap,
    Json(req): Json<Selection>,
) -> Api<Json<Value>> {
    let id = p.session(&h).await?.ok_or(UNAUTHORIZED)?;
    let mut tx = p.db.begin().await?;
    let (credits, owned, kit): (i32, i32, i32) =
        sqlx::query_as("SELECT credits,owned,kit FROM rro_users WHERE id=$1 FOR UPDATE")
            .bind(&id)
            .fetch_one(&mut *tx)
            .await?;
    // 0 and 3 are the free bike and character. All other slots are permanent unlocks.
    let sku = i32::from(req.sku);
    let next = match sku {
        0..=2 => kit / 3 * 3 + sku,
        3..=7 => kit % 3 + (sku - 3) * 3,
        _ => return Err(INVALID),
    };
    let cost = if sku == 0 || sku == 3 || owned & (1 << sku) != 0 {
        0
    } else {
        if !req.buy {
            return Err(Error(StatusCode::FORBIDDEN, "尚未解锁"));
        }
        PRICES[(if sku < 3 { sku - 1 } else { sku - 2 }) as usize]
    };
    if credits < cost {
        return Err(Error(StatusCode::CONFLICT, "积分不足，完赛可获得积分"));
    }
    let updated = sqlx::query_as(
        "UPDATE rro_users SET credits=credits-$2,owned=$3,kit=$4 WHERE id=$1 RETURNING credits,owned,kit",
    )
    .bind(id)
    .bind(cost)
    .bind(owned | (1 << sku))
    .bind(next)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(profile(updated))
}
#[derive(Deserialize)]
pub(super) struct Start {
    route: u32,
    grid: usize,
}
pub(super) async fn start(
    State(p): State<Platform>,
    h: HeaderMap,
    Json(req): Json<Start>,
) -> Api<Json<Value>> {
    let id = p.session(&h).await?.ok_or(UNAUTHORIZED)?;
    Route::parse(req.route).ok_or(INVALID)?;
    if !matches!(req.grid, 1 | 8 | 12 | 24) {
        return Err(INVALID);
    }
    p.limit("solo", &id, 20).await?;
    let ticket = uuid::Uuid::new_v4().to_string();
    let seed = rand::random::<u32>();
    let kit = p.kit(&id).await.ok_or(UNAUTHORIZED)?;
    sqlx::query("DELETE FROM rro_solo WHERE user_id=$1 AND created_at<now()-interval '1 hour'")
        .bind(&id)
        .execute(&p.db)
        .await?;
    sqlx::query(
        "INSERT INTO rro_solo(ticket,user_id,route,grid,seed,kit) VALUES($1,$2,$3,$4,$5,$6)",
    )
    .bind(&ticket)
    .bind(id)
    .bind(req.route as i32)
    .bind(req.grid as i32)
    .bind(seed as i64)
    .bind(kit as i32)
    .execute(&p.db)
    .await?;
    Ok(Json(json!({"ticket":ticket,"seed":seed,"kit":kit})))
}
#[derive(Deserialize)]
pub(super) struct Finish {
    ticket: String,
    inputs: Vec<u16>,
}
pub(super) async fn finish(
    State(p): State<Platform>,
    h: HeaderMap,
    Json(req): Json<Finish>,
) -> Api<Json<Value>> {
    let id = p.session(&h).await?.ok_or(UNAUTHORIZED)?;
    if req.inputs.len() > 63000 || req.inputs.iter().any(|&v| v > riot_sim::INPUT_MASK) {
        return Err(INVALID);
    }
    let permit = p
        .replay
        .clone()
        .try_acquire_owned()
        .map_err(|_| THROTTLED)?;
    // Validate before replay. Avoid holding a database connection during simulation.
    let (route, grid, seed, kit): (i32, i32, i64, i32) = sqlx::query_as(
        "SELECT route,grid,seed,kit FROM rro_solo WHERE user_id=$1 AND ticket=$2
         AND created_at>=now()-interval '1 hour'
         AND EXTRACT(EPOCH FROM now()-created_at)*30+15 >= $3::int",
    )
    .bind(&id)
    .bind(&req.ticket)
    .bind(req.inputs.len() as i32)
    .fetch_optional(&p.db)
    .await?
    .ok_or(EXPIRED)?;
    let course = Route::parse(route as u32).ok_or(INVALID)?;
    let millis = tokio::task::spawn_blocking(move || {
        let _guard = permit;
        let mut world = World::new(grid as usize, 1, seed as u32);
        world.configure(course, &[kit as u8]);
        let mut inputs = req.inputs.into_iter();
        while let Some(input) = inputs.next() {
            // The worker emits a snapshot after a batch of up to four ticks.
            if world.riders[0].finish > 0. && inputs.len() < 3 {
                break;
            }
            if world.done || world.riders[0].finish > 0. {
                return Err(INVALID);
            }
            world.step(&[u32::from(input)]);
        }
        if world.riders[0].finish == 0. {
            return Err(INVALID);
        }
        Ok((world.riders[0].finish * 1000.).round() as i32)
    })
    .await
    .map_err(|_| UNAVAILABLE)??;
    // Atomically redeem once, even if several requests finished replay together.
    let mut tx = p.db.begin().await?;
    if sqlx::query("DELETE FROM rro_solo WHERE ticket=$1 AND user_id=$2")
        .bind(req.ticket)
        .bind(&id)
        .execute(&mut *tx)
        .await?
        .rows_affected()
        != 1
    {
        return Err(EXPIRED);
    }
    let reward = (course.length() / riot_sim::STAGE_LENGTH) as i32 * 100;
    let credits: i32 = sqlx::query_scalar(
        "UPDATE rro_users SET credits=credits+$2,earned=earned+$2 WHERE id=$1 RETURNING credits",
    )
    .bind(&id)
    .bind(reward)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO rro_best(route,user_id,millis,online) VALUES($1,$2,$3,false)
        ON CONFLICT(route,user_id) DO UPDATE SET millis=EXCLUDED.millis,online=false
        WHERE EXCLUDED.millis<rro_best.millis",
    )
    .bind(route)
    .bind(id)
    .bind(millis)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(json!({"reward":reward,"credits":credits})))
}
