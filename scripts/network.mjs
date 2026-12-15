// Local-only two-seat race with ordered, delayed WebSocket delivery.
import { chromium } from 'playwright-core'
import { WebSocket } from 'ws'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
const base = 'http://127.0.0.1:3140'
const browser = await chromium.launch({
  channel: 'chrome',
  chromiumSandbox: true,
  headless: true,
  args: ['--enable-gpu', '--mute-audio'],
})
let peer,
  stopped = false
try {
  const p = await browser.newPage({ viewport: { width: 1120, height: 700 } })
  const errors = []
  p.on('console', (msg) => {
    if (msg.text().startsWith('reverse')) console.log(msg.text())
  })
  p.on('pageerror', (e) => errors.push(e.message))
  await p.routeWebSocket('**/api/race*', (ws) => {
    const server = ws.connectToServer()
    const pipe = (from, to) => {
      let until = 0,
        i = 0
      from.onMessage((data) => {
        const now = performance.now()
        const latency = 60 + Math.sin(++i * 2.4) * 10 + (i % 37 === 0 ? 85 : 0)
        until = Math.max(until + 2, now + latency)
        setTimeout(() => {
          if (!stopped) to.send(data)
        }, until - now)
      })
    }
    pipe(server, ws)
    pipe(ws, server)
  })
  const creds = () => ({
    email: 'lag-' + randomUUID() + '@example.test',
    password: randomUUID(),
    nickname: '网络测试',
  })
  const register = () =>
    fetch(base + '/api/auth/register', {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify(creds()),
    })
  const guest = await register()
  assert.equal(guest.status, 200)
  const cookie = guest.headers.getSetCookie()[0].split(';')[0]
  const host = await p.request.post(base + '/api/auth/register', { headers: { origin: base }, data: creds() })
  assert.equal(host.status(), 200)
  await p.addInitScript(() => {
    localStorage.setItem('rro.route', '3')
    localStorage.setItem('rro.quality', 'fast')
  })
  await p.goto(base + '/play/?stats')
  await p.waitForFunction(() => document.getElementById('who').textContent === '网络测试')
  await p.click('#online')
  await p.click('#create')
  await p.waitForFunction(() => document.getElementById('room-code')?.textContent.length === 8)
  const code = await p.textContent('#room-code')
  peer = new WebSocket('ws://127.0.0.1:3140/api/race?mode=private&room=' + code, {
    origin: base,
    headers: { Cookie: cookie },
  })
  await p.click('#start-room')
  await p.waitForFunction(() => window.raceStats?.state === 'play' && window.raceStats.tick >= 36)
  const report = await p.evaluate(
    () =>
      new Promise((resolve) => {
        const key = (code, on) => window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code }))
        const start = performance.now(),
          delays = [],
          steps = []
        key('KeyW', true)
        let last = 0,
          prev,
          first = 0,
          turn = 0,
          at = 0,
          pickup = false,
          pressed = false,
          release = 0
        function frame(timestamp) {
          const now = performance.now(),
            elapsed = now - start
          const { player: r, network } = window.raceStats
          if (prev && r.mode === 'ride' && r.s < prev.s)
            console.log('reverse', window.raceStats.tick, prev.s, r.s, network?.predictionMs)
          if (!first && r.v > 0.01) first = now - start
          if (r.power === 1) pickup = true
          if (prev && r.mode === 'ride' && prev.mode === 'ride' && r.v > 18 && timestamp - last > 2) {
            steps.push((2000 * (r.s - prev.s)) / ((r.v + prev.v) * (timestamp - last)))
          }
          if (!pressed && r.s > 135 && turn < 5 && now - release > 600) {
            pressed = true
            at = now
            key(turn % 2 ? 'KeyA' : 'KeyD', true)
          }
          if (pressed && at && r.lean * (turn % 2 ? -1 : 1) > 0.05) {
            delays.push(now - at)
            at = 0
          }
          if (pressed && !at && Math.abs(r.lean) > 0.38) {
            key(turn % 2 ? 'KeyA' : 'KeyD', false)
            turn++
            pressed = false
            release = now
          }
          last = timestamp
          prev = r
          if (elapsed < 11500) return requestAnimationFrame(frame)
          const errors = steps.map((x) => Math.abs(1 - x)).sort((a, b) => a - b)
          resolve({
            first: Math.round(first),
            steer: delays.map((v) => Math.round(v)),
            pickup,
            stepSamples: steps.length,
            p95StepError: +errors[Math.floor(errors.length * 0.95)]?.toFixed(3),
            stalls: steps.filter((x) => x < 0.15).length,
            reverse: steps.filter((x) => x < 0).length,
            network,
          })
        }
        requestAnimationFrame(frame)
      }),
  )
  console.log(JSON.stringify(report))
  assert.deepEqual(errors, [])
  assert(report.pickup, 'Missed first pickup')
  assert(report.stepSamples > 120 && report.steer.length >= 4)
  assert(report.first < 100 && report.steer.filter((ms) => ms < 100).length >= 4)
  assert(report.p95StepError < 0.25 && !report.reverse)
} finally {
  stopped = true
  if (peer?.readyState === WebSocket.OPEN) peer.send('leave')
  peer?.close()
  await browser.close()
}
