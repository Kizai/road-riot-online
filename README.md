# 狂飙街斗 · Road Riot Online

浏览器里的原创 3D 公路摩托竞速游戏。湾岸长途赛从晚潮港出发，连续穿过 8 个路段，终点在 40.96 km 外的霓虹海港。途中可以借道超车、并排交锋、抢补给，也要避开逐段增多的迎面车流和巡警。摔车后要自己跑回摩托，扶正再推车起步。

![晚潮港春雨，24 车手并排交锋](docs/assets/seasons/duel.jpg)

[试听引擎、拳脚与倒地](docs/assets/race-fx.mp3) · [巡警追击](docs/assets/seasons/patrol.jpg) · [坡顶腾空](docs/assets/seasons/air.jpg) · [人车分离](docs/assets/seasons/tumble.jpg) · [旧城秋风](docs/assets/seasons/stage-6.jpg) · [海港冬雪](docs/assets/seasons/stage-8.jpg) · [本机验证记录](docs/validation.md)

## 现在就玩

服务启动后，用支持 WebGL 2 的浏览器打开[游戏](http://127.0.0.1:3140/play/)。原有根路径也可以使用。登录和 WebSocket 会检查来源，打开的地址需与 `APP_ORIGIN` 一致。

首页点「试听引擎和打斗」可单独听 4.8 秒的引擎拉转、拳脚命中和摔车滑行，直接开跑也能解锁音频。若上次只保留音乐，比赛中可点「开启引擎和打斗声」。按 M 切换静音，Esc 菜单可以分别开关音乐和音效。画质默认自动调节，首页和比赛菜单都可以切换。「流畅」降低内部渲染分辨率和远处车手显示距离，保留接地阴影，关闭实时投影。「高清」使用固定分辨率上限。

比赛时按 Esc 可看最近最多 240 帧的平均帧率、最长帧间隔和当前内部渲染尺寸。刚开跑时至少积累 20 帧才会显示。若你的设备经常出现超过 33 ms 的帧间隔，可在这个菜单直接切换到流畅档。

- **单机开跑**　无需账号。选择独自练习或 8、12、24 名车手，人数包含自己。单机由浏览器独立运行，最佳成绩按阵容留在本机。首次联网访问正式构建并完成缓存后，支持 Service Worker 的浏览器可离线重新打开。
- **在线竞速**　邮箱注册登录后，可快速匹配或创建 2–24 人好友房。把 8 位房间码告诉好友，至少两人后由房主发车。在同一台电脑上测试请用两个独立浏览器配置或普通窗口加隐身窗口，分别注册账号。
- **公路混斗**　21 人开始倒计时，最多 24 人。在线场次只接收登录玩家，不用 AI 补位。点右上角昵称可看最近 50 条联机战绩。

| 操作 | 按键 |
| --- | --- |
| 加速、刹车、左右转向 | W、S、A、D 或方向键 |
| 直行中指定方向 | Q 左拳，E 右拳，Z 左踢，C 右踢 |
| 就近出手 | J 拳击、K 脚踹。按住 A 或 D 可指定方向 |
| 拾取、使用道具 | 驶过彩色圆牌，按 L 使用 |
| 回看、打开菜单 | 按住空格、Esc。联机中比赛继续 |
| 静音、恢复声音 | M |
| 摔车后跑回摩托 | 按距离标记用 WASD 移动，Shift 加速跑 |
| 扶车、推行、重新上车 | 跑到停稳的摩托 1.5 m 内按住 E，扶正后按 W 推行 2 m 上车。滑过终点需先按 S 回推 |

### 摔车后如何继续比赛

摔车后镜头跟随车手，距离标记指向自己的摩托。车手按实际跑过的距离迈步，按住 Shift 可以加速跑。扶车时，车手会转向摩托倒下的一侧，屈膝抓住车把和鞍座，抬起车身后再握住两侧车把。扶正前松开 E 会放下摩托，可以重新按住 E 继续。推车时松开 W 会停下，按 S 可以倒推。

| 人车分离 | 跑回摩托 | 屈膝扶车 |
| --- | --- | --- |
| ![人车分离](docs/assets/seasons/tumble.jpg) | ![跑回摩托](docs/assets/seasons/run.jpg) | ![屈膝扶车](docs/assets/seasons/lift.jpg) |

### 交锋、路况与追击

开局保护 3 秒。上一招结束前的 0.3 秒内可以提前按下一招，系统记住这次按下的方向。每次携带一件道具。金色狼牙棒触发专属近身动作，蓝色护盾 6 秒内抵挡一次普通冲击，橙色加速配合油门持续 4.5 秒，绿色补给回满平衡，紫色脉冲影响 8 m 内的对手。护盾、加速、恢复和脉冲可以在拳脚动作中使用。摔倒时未用的道具会落在路上。

每两个路段换季。春雨积水、盛夏残水、秋风湿叶、冬雪薄冰会影响轮胎抓地力。看右上方预警，提前减速，湿滑路面上尽量回正。高速急转或急刹可能摔车。警车会追到身侧再向你的车道靠拢，可以换线、用护盾挡住碰撞，或在近距离释放脉冲。被追击时在警车旁连续静止 6 秒会被截停。

一路跑完通常需要十几分钟。每段长 5.12 km，普通极速约 220 km/h，短时加速可到 236 km/h。被截停或退赛会提前结束。整局上限 35 分钟，联机第一位冲线后其余车手最多再跑 6 分钟。单机不会因 AI 冲线而提前结束。

触屏有方向、油门、刹车、交锋及扶车按钮，建议横屏。桌面 Chrome 已实测，移动端真机性能待测。

## 本地启动

已测环境为 Node.js 24、Rust 1.100、PostgreSQL 17 和 Redis。使用具备建表权限的独立 PostgreSQL 数据库和单独的 Redis 逻辑库。无需重新部署已有数据库。

```sh
rustup target add wasm32-unknown-unknown
npm ci
# 首次安装且尚未配置时执行，已有 .env 会保留
test -f .env || cp .env.example .env
# 在 .env 中填写本地数据库连接
npm start
```

- 配置模板见 [.env.example](.env.example)。`npm start` 构建 WASM、网页和 release 服务。服务启动时在事务中执行[初始化 SQL](services/platform/src/schema.sql)，创建 `rro_users` 和 `rro_results`。Redis 键使用 `rro:` 前缀。用 [健康检查](http://127.0.0.1:3140/api/health) 查看两项连接。
- **Google 登录注册**　填入 Google Identity Services 的 Web 应用 `GOOGLE_CLIENT_ID`，把网页实际来源加入授权 JavaScript 来源，重启服务。留空时使用邮箱密码。后端校验 Google 签名、签发方、受众、有效期、已验证邮箱和一次性 nonce，按 Google sub 查找账号。已占用的同名邮箱不会自动合并。当前本机未配置有效 ID，尚未做真实账号端到端验证。
- **开发模式**　在一个终端运行 `APP_ORIGIN=http://127.0.0.1:5190 npm run server`，另一个终端运行 `npm run dev`，访问 [127.0.0.1:5190](http://127.0.0.1:5190/)。先停止占用 3140 的 release 进程。修改 Rust 后重新构建 WASM 并重启后端。开发模式不注册离线缓存。
- 默认只监听本机。公网访问需要独立部署、HTTPS 和对应域名配置。邮箱验证、找回密码、多节点调度和进程故障后的比赛恢复尚未实现。

## 实时架构

| 目录 | 当前运行方式 |
| --- | --- |
| [apps/web](apps/web) | Three.js 分块连续加载八个路段、湿路材质、骨骼动画、动态分辨率和 Web Audio。产品包不包含概念图。单机模拟在 Worker 里运行，联机由主线程解码并对本车做短时预测 |
| [crates/sim](crates/sim) | 原生服务和浏览器 WASM 共享 30 Hz Rust 模拟。车辆运动、双向车流、交锋、跌落、徒步、巡警、排名与冲线都在这里判定 |
| [services/game](services/game) | Axum 与 Tokio 承载 WebSocket。每房独立推进，输入 6 字节，15 Hz 广播 v3 二进制快照，同房每帧编码一次。骑行时每名车手 30 字节，包含侧滑、失控风险、离地高度和垂直速度。事件保留 12 个模拟步，客户端按事件所在步去重。输入超过 175 ms 后释放，断线保留席位 20 秒，主动退赛可立即重新排队 |
| [services/platform](services/platform) | Argon2id 密码、Redis 会话和请求限流、Google 登录、PostgreSQL 比赛结算和个人战绩。数据库不参与逐帧模拟 |

当前是**单进程版本**。每个进程最多接收 128 个等待或在赛房间，这是代码保护上限。已验证的并发规模和测试条件见[实测记录](docs/validation.md)。房间状态在进程内，重启会中断比赛。

## 验证和开发

```sh
npm test                            # Rust 测试、WASM、类型检查、正式构建、跨端回放、路面与动作测试
node scripts/recovery.mjs           # 单独检查跑步、左右扶车、中途松手、倒推和跨座
cargo clippy --workspace --all-targets -- -D warnings
cargo fmt --all --check
cargo run --release -p riot-sim --example bench
```

以下测试需要先启动本地正式构建，使用隔离的开发库。脚本会创建随机测试账号并保留比赛记录。浏览器用例需要本机安装 Chrome。可用 `SHOTS=/tmp/road-riot npm run test:browser` 保存截图。

```sh
npm run test:browser
npm run test:audio
npm run test:tour                   # 加速跑完 24 车手全程，验证战斗声音去重和八段渲染
REPLAY=1 SHOTS=/tmp/road-riot npm run test:tour
npm run test:frames                 # 实时，默认最多 900 秒
QUALITY=fast SECONDS_RUN=10 npm run test:frames
npm run smoke -- --players=24 --results
npm run smoke -- --finish
npm run test:rooms
```

## 设计稿与后续目标

[玩法与完整路线](docs/game-design.md) · [参考页实测与 3D 渲染](docs/rendering.md) · [分区架构提案](docs/architecture.md) · [容量估算表](docs/capacity.html) · [概念图来源](docs/assets/README.md)
