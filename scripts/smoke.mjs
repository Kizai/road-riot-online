// Node 24. Run against an isolated development environment. This creates test accounts.
// npm run smoke -- --players=24 [--results]
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { WebSocket } from 'ws'

const { values } = parseArgs({
  options: {
    players: { type: 'string', default: '2' },
    results: { type: 'boolean' },
    finish: { type: 'boolean' },
    short: { type: 'boolean' },
  },
})
const count = Number(values.players)
assert([2, 4, 24].includes(count), '--players 支持 2、4 或 24')
if (values.finish) assert(count === 2 && !values.results, '--finish 单独验证两人房完赛')
const mode = count === 24 ? 'riot' : 'private'
const origin = new URL(process.env.BASE_URL || 'http://127.0.0.1:3140').origin

async function api(path, cookie, data) {
  const headers = { Origin: origin, 'Content-Type': 'application/json' }
  if (cookie) headers.Cookie = cookie
  const response = await fetch(origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers,
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  })
  assert(response.ok, path + ' HTTP ' + response.status)
  const session = response.headers.getSetCookie().find((h) => /^(?:__Host-session|rro_session)=/.test(h))
  if (session) assert(session.includes('HttpOnly'), '会话必须使用 HttpOnly')
  return { body: await response.json(), cookie: session?.split(';')[0] }
}

async function register(i) {
  const email = 'smoke-' + randomUUID() + '@example.test'
  const password = randomUUID()
  const account = await api('auth/register', null, { email, password, nickname: '测试车手' + i })
  assert(account.cookie && account.body.user.id)
  if (i > 0) return account.cookie
  await api('auth/logout', account.cookie, {})
  assert.equal((await api('auth/me', account.cookie)).body.user, null)
  const login = await api('auth/login', null, { email, password })
  assert(login.cookie && login.cookie !== account.cookie, '登录未轮换会话')
  assert.equal((await api('auth/me', login.cookie)).body.user.id, account.body.user.id)
  assert.deepEqual((await api('results', login.cookie)).body.results, [])
  return login.cookie
}

const peers = []
let failure
async function waitFor(test, label, timeout = 12000) {
  const end = Date.now() + timeout
  while (!test()) {
    if (failure) throw failure
    if (Date.now() > end) throw new Error('等待超时：' + label)
    await sleep(30)
  }
  if (failure) throw failure
}

// Wire v4. Validate the frame, including variable-size dismounted rider records.
function snapshot(peer, bytes) {
  assert.equal(bytes[0], 4)
  assert.equal(bytes[1], count)
  assert.equal(bytes.readUInt16LE(7), values.short ? 5120 : 40960)
  const tick = bytes.readUInt32LE(3)
  assert(tick > peer.tick, '权威 tick 未推进')
  peer.tick = tick
  let cursor = 15
  for (let i = 0; i < count; i++) {
    if (peer.index === i) {
      if (values.finish && i === 0) {
        // Correct the racing line using only received positions and ordinary keys.
        const x = bytes.readInt16LE(cursor + 4) / 100 + (0.68 * bytes.readInt8(cursor + 8)) / 127
        peer.turn = x < 3.84 ? 8 : x > 4.16 ? 4 : 0
        if (bytes[cursor + 14] & 2) peer.chased = true
      }
      const ack = bytes.readUInt32LE(cursor + 19)
      // First frame after reconnect can be the previous connection's cached frame.
      if (ack > 0 && ack <= peer.seq) peer.ack = ack
    }
    cursor += 32 + (bytes[cursor + 9] ? 8 : 0)
  }
  cursor += bytes.readUInt16LE(9) * 11
  for (let i = 0; i < bytes.readUInt16LE(11); i++, cursor += 10) {
    assert([100, 200, 300, 400, 500, 600, 700, 800, 900].includes(bytes.readInt16LE(cursor + 8)))
  }
  assert.equal(bytes.length, cursor + bytes.readUInt16LE(13) * 4)
  for (; cursor < bytes.length; cursor += 4) {
    assert(
      bytes[cursor] < (bytes[cursor + 1] === 32 ? 60 : [28, 29, 31].includes(bytes[cursor + 1]) ? 30 : 12) &&
        bytes[cursor + 2] < count &&
        bytes[cursor + 3] < count,
    )
    if (bytes[cursor + 1] === 2) peer.kick = true
    if (bytes[cursor + 1] === 5) peer.hit = true
  }
}

function join(cookie, room) {
  const url = new URL('/api/race', origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('mode', mode)
  if (values.short) url.searchParams.set('route', '3')
  if (room) url.searchParams.set('room', room)
  const ws = new WebSocket(url, { origin, headers: { Cookie: cookie }, handshakeTimeout: 6000 })
  const peer = { ws, tick: 0, seq: 0, ack: 0 }
  peers.push(peer)
  ws.on('error', (error) => {
    failure ??= error
  })
  ws.on('close', () => {
    if (!peer.leaving) failure ??= new Error('比赛连接意外中断')
  })
  ws.on('message', (payload, binary) => {
    try {
      if (binary) return snapshot(peer, payload)
      const data = JSON.parse(payload.toString())
      if (data.error) throw new Error(data.error)
      if (data.type === 'seat') {
        if (room) assert.equal(data.code, room)
        peer.code = data.code
        peer.index = data.index
      }
      if (data.type === 'lobby') peer.count = data.count
      if (data.type === 'end') {
        peer.leaving = true
        peer.end = data
      }
    } catch (error) {
      failure ??= error
    }
  })
  return peer
}

function leave(peer) {
  peer.leaving = true
  peer.ws.close()
}

const input = setInterval(() => {
  for (const peer of peers) {
    if (peer.ws.readyState !== WebSocket.OPEN || peer.leaving) continue
    const packet = Buffer.alloc(6)
    packet.writeUInt32LE(++peer.seq)
    packet.writeUInt16LE(1 | (peer.turn || 0) | (count === 24 && peer.tick >= 90 ? 32 : 0), 4)
    peer.ws.send(packet)
  }
}, 40)

try {
  const { body } = await api('health')
  assert(body.ok && body.postgres && body.redis, '存储服务未就绪')
  // Leave headroom for the bounded password hashing pool.
  const cookies = [await register(0)]
  while (cookies.length < count) {
    const start = cookies.length
    const batch = Array.from({ length: Math.min(3, count - start) }, (_, i) => register(start + i))
    cookies.push(...(await Promise.all(batch)))
  }
  console.log('健康检查、注册、会话撤销与重新登录通过')
  const host = join(cookies[0])
  await waitFor(() => host.code, '首个席位')
  assert.equal(host.index, 0)
  const players = [host, ...cookies.slice(1).map((cookie) => join(cookie, host.code))]
  await waitFor(() => host.count === count && players.every((p) => p.code), '所有车手入房')
  assert.equal(new Set(players.map((p) => p.index)).size, count)
  if (mode === 'private') host.ws.send('start')
  await waitFor(() => players.every((p) => p.tick >= 60 && p.ack > 0), '二进制快照和输入确认', 18000)
  const old = players[1]
  const before = old.tick
  leave(old)
  await waitFor(() => old.ws.readyState === WebSocket.CLOSED && host.tick >= before + 12, '断线后继续比赛')
  const next = join(cookies[1], host.code)
  players[1] = next
  await waitFor(() => players.every((p) => p.tick >= before + 45) && next.ack > 0, '重连并确认新输入')
  assert.equal(next.index, old.index)
  console.log(count + ' 人 ' + mode + ' 同场通过，原席位重连，权威 tick ' + before + ' → ' + next.tick)
  if (count === 24) {
    await waitFor(() => players.every((p) => p.kick && p.hit), '全房收到权威出手和命中事件', 4500)
    console.log('24 个客户端均收到出手和命中事件')
  }
  if (values.finish) {
    next.leaving = true
    next.ws.send('leave')
    await waitFor(() => host.end, '冲线后结算', 2105000)
    assert(host.chased && host.end.saved && host.end.results[0][0] === 1)
    const finish = host.end.results[0][1]
    assert(finish > (values.short ? 70 : 600) && finish < 2100)
    for (const [i, cookie] of cookies.entries()) {
      const { body } = await api('results', cookie)
      assert.equal(body.results.length, 1)
      const [row] = body.results
      assert.equal(row.matchId, host.end.matchId)
      assert.equal(row.rank, i + 1)
      assert.equal(row.finishSeconds, i === 0 ? finish : 0)
      const best = (
        await api('leaderboard?route=' + (values.short ? '3' : '12345678'), cookie)
      ).body.entries.find((e) => e.mine)
      if (i === 0) {
        assert.equal(best.online, true)
        assert.equal(best.value, Math.round(finish * 1000))
      } else assert.equal(best, undefined)
      assert.equal((await api('garage', cookie)).body.credits, i === 0 ? 1500 : 1200)
    }
    console.log('巡警追逐、冲线和退出者的战绩一致，首名用时', finish.toFixed(3), '秒')
  } else players.forEach(leave)
  if (values.results) {
    // Once all reconnect windows close, the server records each rider as DNF.
    await sleep(21000)
    const histories = await Promise.all(
      cookies.map(async (cookie) => (await api('results', cookie)).body.results),
    )
    for (const rows of histories) {
      assert.equal(rows.length, 1)
      assert(rows[0].matchId && rows[0].rank > 0 && rows[0].finishSeconds === 0)
    }
    assert.equal(new Set(histories.map((rows) => rows[0].matchId)).size, 1)
    console.log('全员断线后的单局结算与个人战绩通过')
  }
} finally {
  clearInterval(input)
  for (const peer of peers) {
    peer.leaving = true
    if (peer.ws.readyState !== WebSocket.CLOSED) peer.ws.terminate()
  }
}
