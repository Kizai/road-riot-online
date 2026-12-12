// Node 24. Run only against the local development server. Creates disposable accounts.
// node scripts/rooms.mjs [--rooms=3] [--players=24] [--seconds=12]
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { WebSocket } from 'ws'

const origin = 'http://127.0.0.1:3140'
const { values } = parseArgs({
  options: {
    rooms: { type: 'string', default: '3' },
    players: { type: 'string', default: '24' },
    seconds: { type: 'string', default: '12' },
  },
})
const [rooms, players, seconds] = ['rooms', 'players', 'seconds'].map((k) => Number(values[k]))
assert([rooms, players, seconds].every(Number.isInteger))
assert(
  rooms >= 1 && rooms <= 3 && players >= 2 && players <= 24 && seconds >= 3 && seconds <= 60,
  '支持 1–3 房，每房 2–24 名玩家，3–60 秒',
)
const total = rooms * players
const peers = []
let failed

async function register(i) {
  const response = await fetch(origin + '/api/auth/register', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'rooms-' + randomUUID() + '@example.test',
      password: randomUUID(),
      nickname: '港湾测试' + i,
    }),
    signal: AbortSignal.timeout(12000),
    redirect: 'error',
  })
  assert(response.ok, '注册失败 HTTP ' + response.status)
  const cookie = response.headers.getSetCookie().find((h) => h.startsWith('rro_session='))
  const { user } = await response.json()
  assert(cookie && user?.id, '未获得账号或会话')
  return { id: user.id, cookie: cookie.split(';')[0] }
}

async function until(test, label, timeout = 8000) {
  const end = performance.now() + timeout
  while (!test()) {
    if (failed) throw failed
    if (performance.now() > end) throw Error('等待超时：' + label)
    await sleep(20)
  }
  if (failed) throw failed
}

// Reserve a disjoint input sequence range for every (room, seat). The server echoes
// each seat's ack in every snapshot. A cross-room frame cannot pass these checks.
const base = (room, seat) => (1 + room * 32 + seat) * 100000
let sequence = 0
function observe(p, bytes) {
  const now = performance.now()
  assert.equal(bytes[0], 3)
  assert.equal(bytes[1], players)
  const tick = bytes.readUInt32LE(3)
  assert(tick > p.tick && tick % 2 === 0, '二进制快照 tick 倒退或重复')
  let offset = 15
  for (let i = 0; i < players; i++) {
    const ack = bytes.readUInt32LE(offset + 19) - base(p.room, i)
    assert(ack > 0 && ack <= sequence && ack >= p.acks[i], '房间、席位或输入序号不匹配')
    p.acks[i] = ack
    offset += 30 + (bytes[offset + 9] ? 8 : 0)
  }
  assert.equal(
    bytes.length,
    offset + bytes.readUInt16LE(9) * 11 + bytes.readUInt16LE(11) * 10 + bytes.readUInt16LE(13) * 4,
  )
  if (p.tick) {
    p.gaps.push(now - p.last)
    p.skipped += (tick - p.tick) / 2 - 1
  } else {
    p.first = now
    p.initial = tick
    p.firstAck = p.acks[p.seat]
  }
  p.last = now
  p.tick = tick
}

function join(account, room, code) {
  const url = new URL('/api/race?mode=private', origin)
  url.protocol = 'ws:'
  if (code) url.searchParams.set('room', code)
  const ws = new WebSocket(url, { origin, headers: { Cookie: account.cookie }, handshakeTimeout: 7000 })
  const p = { room, ws, tick: 0, acks: Array(players).fill(0), gaps: [], skipped: 0 }
  peers.push(p)
  ws.on('error', (e) => {
    failed ??= e
  })
  ws.on('close', () => {
    if (!p.leaving) failed ??= Error('比赛连接意外断开')
  })
  ws.on('message', (data, binary) => {
    if (p.leaving) return
    try {
      if (binary) return observe(p, data)
      const msg = JSON.parse(data.toString())
      if (msg.error) throw Error(msg.error)
      if (msg.type === 'seat') {
        assert.equal(msg.code, code ?? msg.code)
        assert(Number.isInteger(msg.index) && msg.index >= 0 && msg.index < players)
        if (!code) assert.equal(msg.index, 0)
        p.code = msg.code
        p.seat = msg.index
      } else if (msg.type === 'lobby') {
        assert.equal(msg.code, p.code)
        assert.equal(msg.mode, 'private')
        p.count = msg.count
      } else throw Error('比赛提前结束')
    } catch (e) {
      failed ??= e
    }
  })
  return p
}

async function leave(group) {
  for (const p of group) {
    p.leaving = true
    p.ws.send('leave')
  }
  await until(() => group.every((p) => p.ws.readyState === WebSocket.CLOSED), '服务端释放连接')
}

function report(label, group) {
  const gaps = group.flatMap((p) => p.gaps).sort((a, b) => a - b)
  const percentile = (q) => gaps[Math.ceil(q * gaps.length) - 1].toFixed(2)
  const hz = group.map((p) => ((p.tick - p.initial) * 1000) / (p.last - p.first))
  const skipped = group.reduce((sum, p) => sum + p.skipped, 0)
  console.log(
    label,
    group.length +
      ' 席，' +
      (gaps.length + group.length) +
      ' 份快照，跳过 ' +
      skipped +
      ' 份，权威步频 ' +
      Math.min(...hz).toFixed(2) +
      '–' +
      Math.max(...hz).toFixed(2) +
      ' Hz，接收间隔 p50/p95/p99/max ' +
      [0.5, 0.95, 0.99, 1].map(percentile).join('/') +
      ' ms',
  )
  assert(
    hz.every((h) => h >= 28.5 && h <= 31.5),
    '权威步频偏离 30 Hz 超过 5%',
  )
  assert(
    group.every((p) => p.acks[p.seat] > p.firstAck && p.gaps.length >= 13 * seconds),
    '输入未确认或快照接收速率过低',
  )
}

const health = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(4000), redirect: 'error' })
assert(health.ok && (await health.json()).ok, '服务未就绪')
console.log('本机多房验证，' + rooms + ' 房 × ' + players + ' 名独立账号，采样 ' + seconds + ' 秒')
const accounts = []
// Three concurrent hashes, at least two seconds between batches, no retry storm.
while (accounts.length < total) {
  const n = accounts.length
  const batch = Array.from({ length: Math.min(3, total - n) }, (_, i) => register(n + i))
  const start = performance.now()
  accounts.push(...(await Promise.all(batch)))
  if (accounts.length < total) await sleep(Math.max(0, 2010 - (performance.now() - start)))
}
assert.equal(new Set(accounts.map((a) => a.id)).size, total)

let timer
try {
  const hosts = Array.from({ length: rooms }, (_, i) => join(accounts[i * players], i))
  await until(() => hosts.every((h) => h.code), '房主入座')
  assert.equal(new Set(hosts.map((h) => h.code)).size, rooms)
  const groups = hosts.map((host, r) => [
    host,
    ...Array.from({ length: players - 1 }, (_, i) => join(accounts[r * players + i + 1], r, host.code)),
  ])
  await until(() => peers.every((p) => p.count === players), '所有房间满员')
  for (const group of groups) assert.equal(new Set(group.map((p) => p.seat)).size, players)
  const racing = [...peers]
  timer = setInterval(() => {
    sequence++
    for (const p of racing) {
      if (p.ws.readyState !== WebSocket.OPEN) continue
      const packet = Buffer.alloc(6)
      packet.writeUInt32LE(base(p.room, p.seat) + sequence)
      packet.writeUInt16LE(1, 4)
      p.ws.send(packet)
    }
  }, 33)
  hosts.forEach((h) => h.ws.send('start'))
  await until(() => racing.every((p) => p.tick > 0), '同步发车')
  console.log('所有房间已发车，开始统计各连接接收间隔')
  await until(() => racing.every((p) => p.last - p.first >= seconds * 1000), '采样', seconds * 1000 + 5000)
  clearInterval(timer)
  groups.forEach((group, i) => report('房间 ' + (i + 1), group))
  report('总计', racing)
  await leave(racing)
  const fresh = hosts.map((_, i) => join(accounts[i * players], i))
  await until(() => fresh.every((h) => h.code && h.count === 1), '原房主立即重新创建好友房')
  assert(fresh.every((h) => !hosts.some((old) => old.code === h.code)))
  await leave(fresh)
  console.log('房间隔离、全员退出、各房主立即重新入房并退出通过。')
} finally {
  clearInterval(timer)
  for (const p of peers) {
    p.leaving = true
    if (p.ws.readyState === WebSocket.OPEN) {
      p.ws.send('leave')
      p.ws.close()
    } else if (p.ws.readyState === WebSocket.CONNECTING) p.ws.terminate()
  }
}
