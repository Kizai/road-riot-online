import './style.css'
import { touch } from './touch'
import { NetPlay } from './netplay'
import { FramePacer, MAX_FPS } from './pacing'
import { tunnelDepth } from './tunnel'
import { leaderboard } from './leaderboard'
import { kit, setupGarage, syncGarage, restoreCourse, tool } from './garage'
import { request, signedIn } from './account'
import { createScene } from './scene'
import { GameSound } from './sound'
import { climates, hazards, seasonAt, surfaceAt, patchAt } from './surface'
import { updateGauges } from './cluster'
import { STAGES, STAGE_LENGTH, sectionAt, routeCode, useRoute, powers, courseTitle, courseKm } from './course'
import {
  aheadOf,
  flightTicks,
  ACTION_MASK,
  UTILITY,
  Cue,
  engine,
  unpack,
  type Rider,
  type Frame,
  type Engine,
} from './state'
import { click, el, formatTime, hide, panel, setupAccount, signIn, text } from './account'

type Race = 'solo' | 'quick' | 'private' | 'riot'
type Screen = 'home' | 'lobby' | 'play' | 'pause' | 'end'
type Lobby = { mode: Race; code: string; count: number; min: number; seconds: number | null }
const names: Record<Race, string> = {
  solo: '单机竞速',
  quick: '快速匹配',
  private: '好友房',
  riot: '公路混斗',
}
const synth = new GameSound()
const count = el('count') as HTMLSelectElement
const quality = el('quality') as HTMLSelectElement
quality.value = localStorage.getItem('rro.quality') || 'auto'
quality.onchange = () => {
  localStorage.setItem('rro.quality', quality.value)
  view.setQuality(quality.value)
}
const worker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' })
const debug = location.search.includes('stats')
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => console.warn('无法缓存离线资源'))
}
let state: Screen = 'home',
  race: Race = 'solo',
  seat = 0,
  room = '',
  paused = false
let socket: WebSocket | null = null,
  seq = 0,
  mask = 0,
  buffered = 0,
  lookBack = false
let sim: Engine
let current: Frame | null = null
let stoppedAt: number | null = null
const history: Frame[] = []
let renderTick = 0,
  anchor = 0
// Keep recent presentation intervals for the pause menu without updating the HUD every frame.
const intervals = new Float32Array(240)
let presented = 0
function performanceNote() {
  if (presented < 20) return ''
  const sample = intervals.slice(0, Math.min(presented, intervals.length)).sort()
  const avg = sample.reduce((a, b) => a + b, 0) / sample.length
  const { width, height } = view.stats()
  return `<small id="perf">最近 ${sample.length} 帧　${Math.round(1000 / avg)} FPS　最长 ${Math.round(sample.at(-1)!)} ms　${width} × ${height}</small>`
}
let net = new NetPlay()
let lastSent = -Infinity
let delayedInput: number | undefined
let onlineSince = 0,
  runId = 0,
  ready = false
const keys: Record<string, number> = {
  KeyW: 1,
  ArrowUp: 1,
  KeyS: 2,
  ArrowDown: 2,
  KeyA: 4,
  ArrowLeft: 4,
  KeyD: 8,
  ArrowRight: 8,
  KeyJ: 16,
  KeyK: 32,
  KeyL: 64,
  KeyU: UTILITY,
  KeyQ: 512 | 16,
  KeyE: 1024 | 16,
  KeyZ: 512 | 32,
  KeyC: 1024 | 32,
  ShiftLeft: 256,
  ShiftRight: 256,
}
const held = new Map<string, number>()
let windup: { action: string; side: number; at: number } | null = null
function sendInput() {
  let next = 0
  for (const value of held.values()) next |= value
  if (next === mask) return
  const edge = next & ~mask & ACTION_MASK
  if (edge) {
    if (!(next & 1536)) {
      if ((next & 12) === 4) next |= 512
      if ((next & 12) === 8) next |= 1024
    }
    buffered = (buffered & ACTION_MASK) | edge | (next & 1536)
    const rider = current?.riders[seat]
    if (rider && rider.mode === 'ride') {
      const dir = next & 512 ? '左' : next & 1024 ? '右' : ''
      const gear = tool(rider.kit)
      const usingGear = gear && edge & 64
      const usingPickup = edge & (gear ? UTILITY : 64)
      const label = usingGear
        ? gear
        : usingPickup
          ? powers[rider.power].name || '未拾取道具'
          : dir + (edge & 32 ? '踢' : '拳')
      text('input-cue', (current?.tick ?? 0) < 81 ? '起步保护中' : label)
      el('input-cue').classList.toggle('left', !!(next & 512))
      el('input-cue').classList.toggle('right', !!(next & 1024))
      inputUntil = performance.now() + 265
      // Render only anticipation on the local rider. Never predict contacts,
      // pickups or damage. The authoritative state takes over on confirmation.
      if (current && current.tick >= 90 && !rider.action && (!usingPickup || rider.power === 1)) {
        let best = Infinity,
          side = rider.side
        for (const other of current.riders) {
          const dx = other.x - rider.x,
            ds = other.s - rider.s,
            d2 = dx * dx + ds * ds
          if (
            other.id !== seat &&
            other.mode === 'ride' &&
            Math.abs(dx) < 3.5 &&
            Math.abs(ds) < 2.8 &&
            d2 < best
          ) {
            best = d2
            side = dx < 0 ? -1 : 1
          }
        }
        windup = {
          action: edge & 64 ? 'item' : edge & 32 ? 'kick' : 'punch',
          side: next & 512 ? -1 : next & 1024 ? 1 : side,
          at: performance.now(),
        }
      }
    }
  }
  mask = next
  if (race === 'solo') worker.postMessage({ mask })
  else flushNetworkInput(true)
}
function clearInput() {
  windup = null
  held.clear()
  touch.clear()
  lookBack = false
  sendInput()
  buffered = 0
  document.querySelectorAll('.pressed').forEach((n) => n.classList.remove('pressed'))
}
function reset() {
  runId++
  clearInput()
  synth.stop()
  worker.postMessage({ paused: true })
  const old = socket
  socket = null
  if (old?.readyState === WebSocket.OPEN && (state !== 'end' || stoppedAt !== null)) old.send('leave')
  stoppedAt = null
  old?.close()
  clearTimeout(delayedInput)
  delayedInput = undefined
  lastSent = -Infinity
  net = new NetPlay()
  seq = 0
  paused = false
  inputUntil = 0
  stage = feedbackTick = -1
  stageUntil = feedbackUntil = 0
  current = null
  history.length = 0
  anchor = renderTick = 0
  presented = 0
  hudAt = -Infinity
  seat = 0
  room = ''
  onlineSince = 0
  el('hud').hidden = true
  el('home').hidden = el('shade').hidden = false
  state = 'home'
  restoreCourse()
  best()
  hide()
}
let activeKit = 0
let ticket = ''
const recordKey = (n: number) => 'rro.best.v4.' + routeCode + '.' + count.value + '.' + n
function best() {
  const value = Number(localStorage.getItem(recordKey(kit())))
  text('best', value ? '最佳 ' + formatTime(value) : '')
  if (ready) text('solo-desc', count.value === '1' ? '自由练习' : Number(count.value) - 1 + ' 名 AI 对手')
}
function display(frame: Frame) {
  if (!current) {
    state = 'play'
    gridAt = performance.now()
    el('hud').hidden = false
    el('home').hidden = el('shade').hidden = true
    hide()
    const equipped = !!tool(frame.riders[seat].kit)
    el('touch-utility').hidden = !equipped
    text('touch-item', equipped ? '专属' : '道具')
    text('use-label', equipped ? '专属' : '道具')
    el('use-utility').hidden = !equipped
    text('game-mode', names[race])
    text('of', '/ ' + frame.riders.length)
    text('hint', '')
  }
  // Follow the fixed simulation clock rather than restarting interpolation
  // whenever a worker message or network packet arrives.
  const time = performance.now()
  const sample = frame.tick - time * 0.03
  if (race !== 'solo') {
    if (net.receive(frame.tick, frame.riders[seat], time)) {
      history.length = 0
      renderTick = frame.tick
    }
  } else if (!current || frame.tick <= current.tick || Math.abs(sample - anchor) > 6) {
    history.length = 0
    anchor = sample
    renderTick = frame.tick
  } else {
    anchor += Math.max(-0.05, Math.min(0.05, (sample - anchor) * 0.08))
  }
  history.push(frame)
  if (history.length > 10) history.shift()
  current = frame
  const p = frame.riders[seat]
  touch.frame(p)
  if (p.mode === 'busted' || (race === 'solo' && (p.finish || frame.done)))
    end(p.finish, p.rank, p.mode === 'busted', true)
}
async function playSolo() {
  if (!ready) return
  reset()
  race = 'solo'
  state = 'lobby'
  synth.unlock()
  const id = runId,
    grid = Number(count.value)
  ticket = ''
  activeKit = 0
  let seed = crypto.getRandomValues(new Uint32Array(1))[0]
  if (signedIn() && navigator.onLine) {
    panel('单机开跑', '<p>正在同步车手和车辆…</p>', reset)
    try {
      const start = await request<{ ticket: string; kit: number; seed: number }>('solo/start', {
        route: Number(routeCode),
        grid,
      })
      if (id !== runId) return
      ticket = start.ticket
      activeKit = start.kit
      seed = start.seed
    } catch (e) {
      if (id !== runId) return
      panel(
        '无法同步账号',
        '<p id="offline-reason"></p><button id="practice" class="hot">使用基础车手离线练习</button>',
        reset,
      )
      text('offline-reason', (e as Error).message)
      click('practice', () => launch(grid, seed))
      return
    }
  }
  launch(grid, seed)
}
function launch(grid: number, seed: number) {
  hide()
  worker.postMessage({
    init: true,
    runId,
    count: grid,
    seed,
    kit: activeKit,
    route: Number(routeCode),
    scored: !!ticket,
  })
  worker.postMessage({ paused: false })
}
worker.onmessage = ({ data }) => {
  if (data.failed) {
    text('loading', '模拟核心加载失败，请刷新页面')
    return
  }
  if (data.ready) {
    ready = true
    best()
    ;(el('solo') as HTMLButtonElement).disabled = false
    if (view) el('boot').hidden = true
    return
  }
  if (data.runId === runId && race === 'solo' && (state === 'play' || state === 'lobby')) {
    display(data.frame)
    if (ticket && data.inputs && data.frame.riders[0].finish) {
      const line = el('rewards')
      line.textContent = '正在核验比赛…'
      void request<{ reward: number; credits: number }>('solo/finish', { ticket, inputs: data.inputs })
        .then((result) => {
          line.textContent = '完赛 +' + result.reward + ' 积分 · 余额 ' + result.credits
          void syncGarage()
        })
        .catch((e) => {
          line.textContent = '未获得积分 · ' + e.message
        })
    }
  }
}
worker.onerror = () => text('loading', '模拟线程启动失败，请刷新')
function end(time: number, rank: number, busted: boolean, saved: boolean) {
  state = 'end'
  el('hud').hidden = true
  synth.stop()
  clearInput()
  worker.postMessage({ paused: true })
  if (race === 'solo' && time) {
    const k = recordKey(activeKit)
    localStorage.setItem(k, String(Math.min(Number(localStorage.getItem(k)) || Infinity, time)))
    best()
  }
  if (busted && current) {
    stoppedAt = performance.now()
    const distance = Math.max(0, Math.min(current.length, current.riders[seat].rs))
    const solo = race === 'solo'
    const segment = sectionAt(distance)
    panel(
      '被捕',
      `<section id="stop-result">
       <div class="stop-tag"><i></i>${STAGES[segment]} <b>/</b> ${names[race]}</div>
       <div class="stop-title" aria-hidden="true">被捕</div>
       <div class="stop-sub">BUSTED</div>
       <div class="stop-stats">
         <div><small>已行驶</small><strong>${distance < 1000 ? Math.round(distance) : (distance / 1000).toFixed(2)} <em>${distance < 1000 ? 'M' : 'KM'}</em></strong></div>
         <div><small>比赛用时</small><strong>${formatTime(current.tick / 30)}</strong></div>
       </div>
       <div class="stop-actions">
       ${solo ? '<button id="again"><svg viewBox="0 0 24 24"><path d="M4 11a8 8 0 1 1 1.4 6M4 4v7h7"/></svg>再跑一局</button>' : ''}
       <button id="exit">返回主菜单<svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg></button>
       </div>
    </section>`,
      reset,
    )
    click('exit', reset)
    if (solo) click('again', playSolo)
    return
  }
  const title = time ? '第 ' + rank + ' 名完赛' : '未能完赛'
  panel(
    title,
    `<p>${courseTitle}　/　${names[race]}</p>
    <strong class="code">${time ? formatTime(time) : 'DNF'}</strong>
    <p id="rewards">${race === 'solo' ? '单机成绩保存在本机' : saved ? (time ? '完赛 +' + (rank <= 3 ? 300 : 200) + ' 积分' : '战绩已保存') : '战绩写入失败'}</p>
    ${race === 'solo' ? '<button id="again" class="hot">再跑一局</button>' : ''}
    <button id="exit" class="dark">返回主菜单</button>`,
    reset,
  )
  if (race !== 'solo' && saved) void syncGarage()
  click('exit', reset)
  if (race === 'solo') click('again', playSolo)
}
function fail(message: string) {
  reset()
  panel('连接未完成', '<p id="reason"></p><button id="ok" class="hot">返回</button>')
  text('reason', message)
  click('ok', hide)
}
function lobby(info: Lobby) {
  if (state !== 'lobby') return
  race = info.mode
  if (!document.getElementById('room-count')) {
    panel(
      names[race],
      `<p>${courseTitle} · ${courseKm} · ${STAGES.length} 段</p><div id="room-code" class="code"></div>
    <p id="room-count"></p><p id="room-status"></p><button id="start-room" class="hot" hidden>开始比赛</button>
    <button id="cancel" class="dark">离开房间</button>`,
      reset,
    )
    click('cancel', reset)
    click('start-room', () => socket?.send('start'))
  }
  text('room-code', info.mode === 'private' ? info.code : '')
  text('room-count', '真人车手 ' + info.count + ' / 24　·　至少 ' + info.min + ' 人')
  text(
    'room-status',
    info.seconds !== null
      ? info.seconds + ' 秒后发车'
      : info.mode === 'private'
        ? seat === 0
          ? '分享房码，邀请好友加入'
          : '等待房主开始比赛'
        : '正在等待其他车手…',
  )
  el('start-room').hidden = info.mode !== 'private' || seat !== 0 || info.count < 2 || info.seconds !== null
}
async function join(mode: Race, code = '') {
  reset()
  synth.unlock()
  race = mode
  state = 'lobby'
  room = code
  panel(names[mode], '<p>正在连接赛场…</p>', reset)
  const id = runId
  try {
    sim ??= await engine()
    if (runId === id) connect()
  } catch {
    fail('模拟核心不可用，请刷新页面')
  }
}
function connect() {
  const url = new URL('/api/race', location.href)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('mode', race)
  url.searchParams.set('route', routeCode)
  if (room) url.searchParams.set('room', room)
  const ws = (socket = new WebSocket(url))
  ws.binaryType = 'arraybuffer'
  clearTimeout(delayedInput)
  delayedInput = undefined
  lastSent = -Infinity
  net = new NetPlay()
  seq = 0
  ws.onmessage = ({ data }) => {
    if (ws !== socket || stoppedAt !== null) return
    if (data instanceof ArrayBuffer) {
      let frame: Frame
      try {
        frame = unpack(data, seat)
      } catch {
        fail('比赛数据或版本不兼容，请刷新后重新入场')
        return
      }
      if (current && frame.tick <= current.tick) return
      onlineSince = performance.now()
      display(frame)
      if (!seq) flushNetworkInput()
    } else {
      const message = JSON.parse(data)
      if (message.error) {
        fail(message.error)
        return
      }
      if (message.type === 'seat') {
        useRoute(String(message.route))
        document.documentElement.style.setProperty('--segment', 100 / STAGES.length + '%')
        sim.configure(message.route, message.kit)
        seat = message.index
        room = message.code
      }
      if (message.type === 'lobby') lobby(message)
      if (message.type === 'end') {
        const [rank, time] = message.results[seat]
        end(time, rank, current?.riders[seat].mode === 'busted', message.saved)
      }
    }
  }
  ws.onclose = () => {
    if (ws !== socket || state === 'end') return
    if (onlineSince && performance.now() - onlineSince < 19000) {
      text('hint', '连接中断，正在重连…')
      setTimeout(() => {
        if (ws === socket) connect()
      }, 1000)
    } else fail('连接中断，请检查网络和登录状态')
  }
}
function flushNetworkInput(immediate = false) {
  if (
    state !== 'play' ||
    race === 'solo' ||
    socket?.readyState !== WebSocket.OPEN ||
    socket.bufferedAmount > 36
  )
    return
  // Send each control transition promptly. Coalesce rapid key chords and
  // keep periodic refreshes below the server's per-connection message limit.
  const now = performance.now()
  const wait = 14 - (now - lastSent)
  if (wait > 0) {
    if (immediate && delayedInput === undefined)
      delayedInput = window.setTimeout(() => {
        delayedInput = undefined
        flushNetworkInput(true)
      }, Math.ceil(wait))
    return
  }
  clearTimeout(delayedInput)
  delayedInput = undefined
  const data = new DataView(new ArrayBuffer(6)),
    m = mask | buffered
  buffered = 0
  data.setUint32(0, ++seq, true)
  data.setUint16(4, m, true)
  socket.send(data)
  lastSent = now
  net.sentInput(seq, m, now)
}
setInterval(() => flushNetworkInput(), 1000 / 30)
function multiplayer() {
  panel(
    '在线竞速',
    `<p>2–24 名车手 · 双向车流 · 巡警追逐</p>
    <button id="match" class="hot">快速匹配</button><button id="create" class="dark">创建好友房</button>
    <form id="join"><input aria-label="房间码" name="room" placeholder="输入 8 位房间码" required maxlength="8" pattern="[a-fA-F0-9]{8}"><button class="dark">加入好友房</button></form>`,
  )
  click('match', () => join('quick'))
  click('create', () => join('private'))
  el('join').onsubmit = (e) => {
    e.preventDefault()
    join('private', String(new FormData(e.target as HTMLFormElement).get('room')).trim())
  }
}
function help(returnTo: () => void = hide) {
  if (touch.enabled) {
    panel(
      '触屏操作',
      `
      <p>左手按住左右箭头转向，左右滑动可直接换向。松手或滑到中间回正。</p>
      <p>右手点「加速」保持油门，再点「收油」滑行。按住刹车减速，松开恢复。比赛菜单可改为按住加速。</p>
      <p>点「出拳」或「踢击」自动选择附近对手，转向时朝该侧出招。需要单独选边时，可在比赛菜单切到四键。</p>
      <p>点亮的道具键可使用拾取物，有专属装备时另有补给键。按住「回看」观察身后。</p>
      <p>摔车后一直按住「扶车」，车手会跑回摩托、扶正并推车起步。重新上车后再加速。</p>
      <button id="got" class="hot">知道了</button>`,
      returnTo,
    )
    click('got', returnTo)
    return
  }
  panel(
    '操作说明',
    `<div class="line">油门 / 刹车 <span><kbd>W</kbd> <kbd>S</kbd></span></div>
    <div class="line">左转 / 右转 <span><kbd>A</kbd> <kbd>D</kbd></span></div>
    <div class="line">左拳 / 右拳　左踢 / 右踢 <span><kbd>Q</kbd> <kbd>E</kbd>　<kbd>Z</kbd> <kbd>C</kbd></span></div>
    <div class="line">就近拳击 / 脚踹 / 道具 <span><kbd>J</kbd> <kbd>K</kbd> <kbd>L</kbd></span></div>
    <div class="line">回看 / 菜单 <span><kbd>Space</kbd> <kbd>Esc</kbd></span></div>
    <div class="line">静音 / 恢复声音 <span><kbd>M</kbd></span></div>
    <p>首页可选择 1–8 段路线。村镇与街区会有行人横穿，请提前减速。登录后可用完赛积分解锁车手和车辆。</p>
    <p>全程 ${courseKm}，途经 ${STAGES.join('、')}。双黄线左侧的迎面车流会逐段增多。</p>
    <p>起步保护 3 秒。J / K 默认朝近处对手出手，按住 A / D 可指定方向。Q / E、Z / C 可直行交锋。上一招结束前可提前 0.3 秒输入下一招。并排高速命中会进入缠斗，持续给油能跟住对手，1 秒内接招可连击，第三击打破平衡。对手可反击抢回主动权，或刹车、拉开距离脱离。专属装备按 L 反复使用，摔车保留。蓝色护盾、橙色加速、绿色平衡恢复和紫色脉冲按 U 使用。基础车手按 L 使用拾取的道具，还能拾取金色狼牙棒。护盾持续 6 秒，可连续格挡交锋、撞车与路障。加速需配合油门。倒刺带、星爆弹和冰霜场在车后保留 8 秒，分别中断加速并短暂封锁补给、震飞附近车手和引发横滑。粉色追击弹锁定前一名，2 秒后命中会使对方摔车。护盾可格挡，超车后追击失效。领跑时可用其他补给替换追击弹。命中对手会提高通缉等级，被巡警近距离控制 3 秒会遭拘留。</p>
    <p>春雨积水、秋天湿叶和冬天冰面会打滑。提前减速，经过时收油回正，避免急刹。警车并行时会挤向你的车道，及时换线。停在警车旁超过 6 秒会被截停。</p>
    <p>摔倒后用 WASD 跑回车旁，Shift 加速跑。按住 E 扶正，再按 W 推车起步。</p>
    <button id="got" class="hot">知道了</button>`,
    returnTo,
  )
  click('got', returnTo)
}
function menu() {
  if (!current || state === 'end') return
  clearInput()
  if (race === 'solo') {
    paused = true
    state = 'pause'
    worker.postMessage({ paused: true })
    synth.stop()
  }
  const resume = () => {
    hide()
    state = 'play'
    paused = false
    if (race === 'solo') {
      if (current) anchor = current.tick - performance.now() * 0.03
      worker.postMessage({ paused: false })
    }
  }
  const link = net.stats()
  panel(
    race === 'solo' ? '比赛暂停' : '比赛仍在进行',
    `
    <button id="resume" class="hot">继续比赛</button>
    <button id="guide" class="dark">操作说明</button>
    ${touch.options()}
    <div class="mixer"><button id="mix" class="dark"></button><button id="music" class="dark"></button></div>
    ${race === 'solo' ? '<button id="audition" class="dark">试听引擎和打斗</button>' : ''}
    <label class="line">渲染画质<select id="race-quality">${quality.innerHTML}</select></label>
    <small>帧率跟随屏幕刷新率，最高 ${MAX_FPS} FPS</small>
    ${performanceNote()}
    ${race === 'solo' ? '' : `<small id="network-stats">输入确认 ${link.ackMs || '–'} ms　快照抖动 ${link.jitterMs} ms　插值缓冲 ${link.bufferMs} ms</small>`}
    ${race === 'solo' ? '<button id="again" class="dark">重新开跑</button>' : ''}
    <button id="exit" class="dark">返回主菜单</button>`,
    resume,
  )
  touch.bindOptions()
  click('guide', () => help(menu))
  click('exit', reset)
  click('resume', resume)
  synth.bindMenu()
  const preset = el('race-quality') as HTMLSelectElement
  preset.value = quality.value
  preset.onchange = () => {
    quality.value = preset.value
    quality.dispatchEvent(new Event('change'))
  }
  if (race === 'solo') click('again', playSolo)
}
click('solo', playSolo)
click('online', () => signIn(multiplayer))
click('riot', () => signIn(() => join('riot')))
click('pause', menu)
click('help', () => help())
count.onchange = best
setupGarage()
click('ranking', leaderboard)
window.addEventListener('kitchange', best)
setupAccount()
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && !e.repeat) {
    if (!el('modal').hidden) el('close').click()
    else if (state === 'play') menu()
    return
  }
  if (!el('modal').hidden || state !== 'play') return
  if (e.code === 'Space') {
    e.preventDefault()
    lookBack = true
  }
  if (e.code === 'KeyU' && !tool(current?.riders[seat]?.kit ?? 0)) return
  if (keys[e.code]) {
    e.preventDefault()
    if (e.repeat) return
    held.set(e.code, e.code === 'KeyE' && current?.riders[seat]?.mode !== 'ride' ? 128 : keys[e.code])
    sendInput()
  }
})
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') lookBack = false
  held.delete(e.code)
  sendInput()
})
window.addEventListener('blur', () => {
  clearInput()
  if (state === 'play' && race === 'solo') menu()
})
touch.init(
  () => state === 'play' && el('modal').hidden && !document.hidden,
  (bits) => {
    if (bits) held.set('touch', bits)
    else held.delete('touch')
    sendInput()
  },
)

let inputUntil = 0,
  gridAt = 0,
  stage = -1,
  stageUntil = 0,
  feedbackTick = -1,
  feedbackUntil = 0
function showCourse(f: Frame) {
  const p = f.riders[seat],
    i = sectionAt(p.s)
  if (i !== stage) {
    stageUntil = stage < 0 ? 0 : f.tick + 93
    stage = i
    text('sector-banner', '第 ' + (i + 1) + ' 段　' + STAGES[i])
  }
  const toNext = Math.max(0, Math.ceil((i + 1) * STAGE_LENGTH - p.s))
  const next = toNext < 600 && i < STAGES.length - 1
  text(
    'sector',
    next ? toNext + ' m 后进入 ' + STAGES[i + 1] : '0' + (i + 1) + ' / 0' + STAGES.length + '　' + STAGES[i],
  )
  el('sector-banner').hidden = f.tick >= stageUntil
  el('sector').hidden = f.tick < stageUntil
  updateGauges(f, seat)
  const now = performance.now()
  el('input-cue').hidden = now >= inputUntil || p.mode !== 'ride'
  const grid = race === 'solo' && f.tick === 0 && now - gridAt < 3000
  el('lights').hidden = !grid
  if (grid) text('lights', String(Math.ceil((3000 - now + gridAt) / 1000)))
  const season = seasonAt(p.s)
  const currentRoad = surfaceAt(p.s, p.x)
  const patch = patchAt(Math.floor((p.s + 48) / 96))
  const ahead =
    patch && patch.s > p.s && patch.s - p.s < 83 && Math.abs(patch.x - p.x) < patch.halfWidth + 0.42
      ? patch.kind
      : 0
  const slipping = Math.abs(p.skid) > 0.31 || p.risk > 0.18
  const trap = f.hazards.find((h) => h.s >= p.s && h.s - p.s < 100 && Math.abs(h.x - p.x) < 2.1)
  const crossing = f.walkers.some((w) => w.s >= p.s - 2 && w.s - p.s < 115)
  const roadNote =
    p.air > 0.2
      ? '腾空'
      : slipping
        ? '打滑 · 收油回正'
        : crossing
          ? '行人横穿 · 减速'
          : currentRoad
            ? hazards[currentRoad]
            : ahead
              ? '前方' + hazards[ahead]
              : ['湿滑', '干燥', '落叶', '积雪'][season]
  text(
    'surface',
    (tunnelDepth(p.s) > 0 ? '海底隧道' : climates[season]) +
      ' · ' +
      (trap ? '前方' + powers[trap.power].name : roadNote),
  )
  el('surface').classList.toggle('hazard', !!(trap || crossing || slipping || ahead || currentRoad))
  if (p.police) {
    const car = f.traffic.find((t) => t.kind === 'police')
    const dist = car ? Math.abs(car.s - p.rs) : 999
    const near = dist < 6
    text(
      'police',
      near
        ? p.mode === 'ride' && p.v > 3
          ? car!.x < p.rx
            ? '左侧警车 · 向右避让'
            : '右侧警车 · 向左避让'
          : '巡警逼近 · 保持移动'
        : '追击中' + (car ? '　' + Math.round(dist) + ' m' : ''),
    )
  }
  if (p.custody > 0) text('police', '拘留进度　' + p.custody + '%')
  else if (p.wanted > 0)
    text(
      'police',
      '★'.repeat(p.wanted) + '　' + (p.police ? '斗殴追捕　' + el('police').textContent : '斗殴通缉'),
    )
  el('police').classList.toggle('wanted', p.wanted > 0)
  el('hud').classList.toggle('pursuit', p.police && p.wanted > 0)
  el('police').style.setProperty('--custody', p.custody + '%')
  const buff = [
    p.shield ? '护盾 ' + Math.ceil(p.shield / 30) + 's' : '',
    p.boost ? '加速 ' + Math.ceil(p.boost / 30) + 's' : '',
  ].filter(Boolean)
  text('buffs', buff.join('　'))
  const gear = tool(p.kit)
  const suffix = touch.enabled ? '' : gear ? ' · U' : ' · L'
  const power = powers[p.power]
  text('item', gear ? gear + (touch.enabled ? '' : ' · L') : '')
  const rival = p.power === 9 ? aheadOf(f, p) : undefined
  text(
    'pickup',
    p.power === 9
      ? rival
        ? '➤ 追击第 ' + rival.rank + ' 名 · ' + (gear ? 'U' : 'L')
        : '➤ 暂无目标 · 可换补给'
      : p.power
        ? power.icon + ' ' + power.name + suffix
        : '',
  )
  if (p.power) el('pickup').style.color = '#' + power.color.toString(16).padStart(6, '0')
  let link
  for (let i = f.events.length - 1; i >= 0; i--) {
    const e = f.events[i]
    if (e.kind >= Cue.Duel && e.kind <= Cue.Counter && (e.actor === seat || e.target === seat)) {
      link = e
      break
    }
  }
  const duel = el('exchange')
  const chase =
    f.events.find((e) => e.kind === Cue.Chase && e.target === seat) ??
    f.events.find((e) => e.kind === Cue.Chase && e.actor === seat)
  duel.hidden = (!link && !chase) || p.mode !== 'ride'
  if (chase) {
    const incoming = chase.target === seat
    const remaining = Math.max(0, flightTicks - f.tick + chase.tick)
    const target = f.riders[chase.target]
    duel.classList.toggle('defending', incoming)
    text(
      'chain',
      incoming
        ? '追击弹来袭'
        : '锁定 #' + target.rank + ' · ' + Math.round(Math.max(0, target.s - p.s)) + ' m',
    )
    text(
      'response',
      (incoming
        ? p.shield > remaining
          ? '护盾防御'
          : p.power === 2
            ? touch.enabled
              ? '点按开盾'
              : '按 ' + (gear ? 'U' : 'L') + ' 开盾'
            : '即将命中'
        : '追击中') +
        '  ' +
        (remaining / 30).toFixed(1) +
        ' s',
    )
    duel.style.setProperty('--window', String(remaining / flightTicks))
  } else if (link) {
    const mine = link.actor === seat
    duel.classList.toggle('defending', !mine)
    text(
      'chain',
      link.kind === Cue.Finisher
        ? '终结'
        : link.kind === Cue.Counter
          ? '反击'
          : link.kind === Cue.Double
            ? '连击 ×2'
            : '缠斗',
    )
    text('response', link.kind === Cue.Finisher ? 'BREAK' : mine ? '继续出招' : '反击 / 刹车脱离')
    duel.style.setProperty(
      '--window',
      String(Math.max(0, 1 - (f.tick - link.tick) / (link.kind === Cue.Finisher ? 12 : 30))),
    )
  }
  if (f.tick > feedbackTick) {
    let msg = '',
      down = false
    for (const e of f.events) {
      if (e.tick <= feedbackTick || (seat !== e.actor && seat !== e.target)) continue
      if (e.kind === Cue.Down && e.actor !== seat) {
        down = true
        msg = msg === '追击命中' ? '追击命中 · 击倒对手' : '击倒对手'
      }
      if (down) continue
      if (e.kind === Cue.ChaseHit) msg = e.actor === seat ? '追击命中' : '被追击弹击中'
      else if (e.kind === Cue.ChaseLost && e.actor === seat)
        msg = f.riders[e.target].shield ? '对手护盾格挡' : '追击解除'
      else if (e.kind === Cue.PoliceHit) msg = '警车碰撞'
      else if (e.kind === Cue.Bump && f.walkers.some((w) => w.down > 96 && Math.abs(w.s - p.s) < 14))
        msg = '碰到行人 · 减速'
      else if (e.kind === Cue.Escape) msg = '摆脱追击'
      else if (e.kind === Cue.SlideOut) msg = '失去抓地力'
      else if (e.kind === Cue.Restore) msg = '平衡恢复'
      else if (e.kind === Cue.Pulse) msg = '脉冲释放'
      else if (e.kind === Cue.Boost) msg = '加速启动'
      else if (e.kind === Cue.Shield) msg = '护盾开启'
      else if (e.kind === Cue.Block) msg = '护盾格挡'
      else if (e.kind >= Cue.Spikes && e.kind <= Cue.Frost)
        msg = '已布设 ' + powers[e.kind - Cue.Spikes + 6].name
      else if (e.kind >= Cue.SpikesHit && e.kind <= Cue.FrostHit)
        msg =
          (e.actor === seat ? '命中 · ' : '') + ['倒刺断能', '星爆腾空', '冰面横滑'][e.kind - Cue.SpikesHit]
      else if (e.kind === Cue.ItemHit && f.riders[e.actor].kit >= 3)
        msg =
          (e.actor === seat ? '' : '受到') +
          ['', '烈焰横扫', '电弧断能', '破甲重击', '引力牵引'][Math.floor(f.riders[e.actor].kit / 3)]
      else if (e.kind === Cue.Pickup && p.power) msg = '拾取 ' + power.name
      else if ([Cue.PunchHit, Cue.KickHit, Cue.ItemHit, Cue.PulseHit].includes(e.kind))
        msg = e.actor === seat ? '命中' : '受到冲击'
    }
    if (msg) {
      text('feedback', msg)
      el('feedback').classList.toggle('down', down)
      feedbackUntil = f.tick + (down ? 42 : 21)
    }
    feedbackTick = f.tick
  }
  el('feedback').hidden = f.tick >= feedbackUntil || p.mode === 'fall'
  el('moves').hidden = p.mode !== 'ride'
  el('hud').classList.toggle('on-foot', p.mode !== 'ride')
}
function renderHud(f: Frame) {
  const p = f.riders[seat]
  text('speed', Math.round(Math.abs(p.mode === 'ride' ? p.v : p.rv) * 3.6).toString())
  text('rank', String(p.rank).padStart(2, '0'))
  text('clock', formatTime(f.tick / 30))
  showCourse(f)
  text('distance', (Math.max(0, f.length - Math.max(0, p.s)) / 1000).toFixed(2) + ' KM')
  el('bar').style.width = Math.min(100, Math.max(0, (p.s / f.length) * 100)) + '%'
  el('balance-fill').style.width = p.stability + '%'
  el('police').hidden = !p.police && !p.wanted
  el('bike-marker').hidden = !['run', 'fall'].includes(p.mode)
  const target = aheadOf(f, p)
  const full =
    p.mode === 'ride' &&
    p.item &&
    (p.power !== 9 || !!target) &&
    f.items.some(
      (it) =>
        it.s > p.s &&
        it.s - p.s < Math.max(22, p.v * 1.15) &&
        Math.abs(it.x - p.x) < 2.4 &&
        (it.power !== 9 || target) &&
        (it.power !== 1 || p.kit < 3),
    )
  text('hint', ridingHint(f, p, full))
}

function ridingHint(f: Frame, p: Rider, full: boolean) {
  const phone = touch.enabled
  switch (p.mode) {
    case 'run':
      if (phone) return '按住扶车 · 自动跑回摩托'
      if (Math.hypot(p.s - p.rs, p.x - p.rx) <= 1.5 && p.v < 0.1) return '按住 E 扶车'
      return (
        '跑回摩托　' +
        (p.rs > p.s ? '向后 S' : '向前 W') +
        (Math.abs(p.rx - p.x) > 1 ? '　' + (p.rx > p.x ? '向左 A' : '向右 D') : '')
      )
    case 'fall':
      if (p.phase >= 0.75) return '正在起身'
      if (f.events.some((e) => e.actor === seat && e.kind === Cue.SlideOut)) return '打滑摔车'
      return f.events.some((e) => e.kind === Cue.ChaseHit && e.target === seat) ? '追击弹命中' : '摔车！'
    case 'lift':
      return (phone ? '继续按住 · 扶车 ' : '保持按住 E　') + Math.floor(p.phase * 100) + '%'
    case 'push':
      if (phone) return '继续按住 · 推车起步'
      return p.back ? '按 S 回推至线前' : '按 W 推车起步'
    case 'busted':
      return '已被截停 · 等待结算'
    case 'finish':
      return '已冲线 · 等待结算'
  }
  if (!phone && race === 'solo' && f.tick === 0) return '按 W 立即发车'
  if (f.tick < 320 && p.v < 1) {
    if (!phone) return '按 W 加速　A / D 转向'
    return touch.toggle ? '点加速保持油门 · 左手滑动转向' : '按住加速 · 左手滑动转向'
  }
  if (f.tick < 90) return '起步保护　' + Math.ceil(3 - f.tick / 30) + ' s'
  if (!full) return ''
  if (phone) return '补给已满 · 点' + (p.kit >= 3 ? '补给' : '道具') + '使用'
  return '补给槽已满 · 先用 ' + (p.kit >= 3 ? 'U' : 'L') + ' 释放' + powers[p.power].name
}
function interpolate(a: Frame, b: Frame, t: number, projection?: ReturnType<NetPlay['project']>) {
  const lead = projection?.seconds ?? 0
  const lerp = (x: number, y: number) => x + (y - x) * t
  return {
    ...b,
    riders: b.riders.map((p, i) => {
      if (projection && i === seat) return projection.rider
      const q = a.riders[i]
      if (!q || q.mode !== p.mode) return p
      const v = lerp(q.v, p.v)
      const travel = p.mode === 'ride' ? v * lead : 0
      return {
        ...p,
        s: lerp(q.s, p.s) + travel,
        x: lerp(q.x, p.x),
        rs: lerp(q.rs, p.rs) + travel,
        rx: lerp(q.rx, p.rx),
        lean: lerp(q.lean, p.lean),
        air: lerp(q.air, p.air),
        vy: lerp(q.vy, p.vy),
        skid: lerp(q.skid, p.skid),
        risk: lerp(q.risk, p.risk),
        phase: q.action === p.action && p.phase >= q.phase ? lerp(q.phase, p.phase) : p.phase,
        v,
        rv: lerp(q.rv, p.rv),
      }
    }),
    walkers: b.walkers.map((w) => {
      const prev = a.walkers.find((old) => old.id === w.id)
      return prev ? { ...w, x: lerp(prev.x, w.x) } : w
    }),
    traffic: b.traffic.map((v, i) => {
      const q = a.traffic[i]?.id === v.id ? a.traffic[i] : a.traffic.find((o) => o.id === v.id)
      return q && Math.abs(q.s - v.s) < 15 ? { ...v, s: lerp(q.s, v.s) + v.v * lead, x: lerp(q.x, v.x) } : v
    }),
  }
}
let view: ReturnType<typeof createScene>
let last = performance.now()
let gameTime = 0
let lastRaceFrame = 0
let hudAt = -Infinity
const pacing = new FramePacer()
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearInput()
  pacing.reset()
  lastRaceFrame = 0
  last = performance.now()
})
function loop(now: number) {
  requestAnimationFrame(loop)
  if (document.hidden || !pacing.present(now)) return
  if (state !== 'play') lastRaceFrame = 0
  else {
    if (lastRaceFrame) intervals[presented++ % intervals.length] = now - lastRaceFrame
    lastRaceFrame = now
  }
  const dt = Math.max(0.001, Math.min(0.1, (now - last) / 1000))
  last = now
  if (!paused && state !== 'end') gameTime += dt
  let f = current
  if (current && history.length && state !== 'end' && (history.length > 1 || race !== 'solo')) {
    if (!paused)
      renderTick =
        race === 'solo'
          ? Math.max(renderTick, Math.min(current.tick, now * 0.03 + anchor - 1.25))
          : net.playback(now, renderTick)
    while (history.length > 2 && history[1].tick <= renderTick) history.shift()
    const [a, b = a] = history
    const fraction = b === a ? 1 : Math.min(1, Math.max(0, (renderTick - a.tick) / (b.tick - a.tick)))
    const me = current.riders[seat]
    const local = race === 'solo' ? undefined : net.project(sim, me, now, mask, renderTick)
    f = interpolate(a, b, fraction, local)
    if (race !== 'solo') {
      // A delayed frame must never restore an already used pickup or
      // display a riding pose after the authoritative crash arrived.
      if (f.riders[seat].mode !== me.mode) f = current
      else {
        f.items = current.items
        f.hazards = current.hazards
        f.events = current.events
        f.tick = current.tick
      }
    }
  }
  let visual = f
  if (f && current && windup) {
    const rider = f.riders[seat]
    const age = Math.max(0, now - windup.at)
    if (age > 145 || rider.mode !== 'ride' || rider.action) windup = null
    else {
      const newest = current.riders[seat]
      const riders = f.riders.slice()
      riders[seat] = newest.action
        ? { ...rider, action: newest.action, phase: newest.phase, side: newest.side }
        : {
            ...rider,
            action: windup.action,
            side: windup.side,
            phase: Math.min(0.125, 0.045 + age * 0.00115),
          }
      visual = { ...f, riders }
    }
  }
  view.draw(
    visual,
    seat,
    gameTime,
    dt,
    mask,
    lookBack || touch.lookingBack,
    pacing.budget,
    stoppedAt === null ? null : Math.max(0, (now - stoppedAt) / 1000),
  )
  synth.update(state)
  if (f && state === 'play') {
    // DOM work (gauges, status labels, warnings) need not run 240 times/s.
    if (now - hudAt >= 1000 / 60 - 0.3) {
      renderHud(f)
      hudAt = now
    }
    synth.play(f, seat, mask)
  }
  if (debug)
    Object.assign(window, {
      raceStats: {
        ...view.stats(),
        state,
        mask,
        renderTick,
        network: race === 'solo' ? undefined : net.stats(),
        tick: f?.tick,
        player: f?.riders[seat],
        players: f?.riders.length,
      },
    })
}
try {
  view = createScene(el('view') as HTMLCanvasElement, quality.value)
  view.draw(null, 0, 0, 0.016, 0)
  if (ready) el('boot').hidden = true
  requestAnimationFrame(loop)
} catch (e) {
  text('loading', '无法启动 3D 场景，请确认浏览器支持 WebGL 2')
  console.error(e)
}
