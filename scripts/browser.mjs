import { chromium } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const base = process.env.BASE_URL || 'http://127.0.0.1:3140'
const output = process.env.SHOTS
if (output) await mkdir(output, { recursive: true })
const browser = await chromium.launch({
  channel: 'chrome',
  chromiumSandbox: true,
  headless: true,
  args: ['--enable-gpu', '--mute-audio'],
})
const errors = []
async function open() {
  const p = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text())
  })
  await p.goto(base + '/?stats')
  await p.waitForSelector('#boot', { state: 'hidden', timeout: 40000 })
  return p
}
async function shot(p, name) {
  if (output) await p.screenshot({ path: join(output, name + '.jpg'), quality: 91 })
}
async function account(p) {
  await p.click('#account')
  await p.click('#toggle')
  await p.fill('[name=nickname]', '测试车手')
  await p.fill('[name=email]', 'browser-' + randomUUID() + '@example.test')
  await p.fill('[name=password]', randomUUID())
  await p.click('#submit')
  await p.waitForFunction(() => document.getElementById('who').textContent === '测试车手')
}
const stats = (p) => p.evaluate(() => window.raceStats)
let p
try {
  p = await open()
  await shot(p, 'home')
  await p.selectOption('#count', '24')
  await p.click('#solo')
  await p.waitForFunction(() => window.raceStats?.players === 24)
  await p.keyboard.down('w')
  await p.waitForFunction(() => window.raceStats.player.v > 10)
  await shot(p, 'riding')
  const perf = await p.evaluate(
    () =>
      new Promise((resolve) => {
        const frames = []
        function collect(t) {
          frames.push(t)
          if (t - frames[0] < 6000) return requestAnimationFrame(collect)
          const d = frames
            .slice(1)
            .map((f, i) => f - frames[i])
            .sort((a, b) => a - b)
          resolve({
            avgFPS: (d.length * 1000) / (t - frames[0]),
            p95: d[Math.floor(0.95 * d.length)],
            ...window.raceStats,
          })
        }
        requestAnimationFrame(collect)
      }),
  )
  console.log('24 slots local', perf)
  await p.keyboard.press('Escape')
  await p.keyboard.up('w')
  assert.match(await p.textContent('#perf'), /FPS/)
  await p.selectOption('#race-quality', 'fast')
  await p.click('#exit')
  assert.equal(await p.inputValue('#quality'), 'fast')
  await p.selectOption('#quality', 'auto')
  await p.selectOption('#count', '1')
  await p.click('#solo')
  await p.waitForFunction(() => window.raceStats?.players === 1)
  await p.keyboard.down('w')
  await p.keyboard.down('d')
  await p.waitForFunction(() => window.raceStats.player.mode === 'fall')
  await p.keyboard.up('d')
  await p.keyboard.up('w')
  await p.waitForFunction(() => window.raceStats.player.mode === 'run' && window.raceStats.player.v === 0)
  await shot(p, 'run')
  const { player: r } = await stats(p)
  console.log('recovery gap', r.s - r.rs, r.x - r.rx)
  if (Math.abs(r.x - r.rx) > 0.8) {
    const key = r.x > r.rx ? 'd' : 'a'
    await p.keyboard.down(key)
    await p.waitForFunction(() => Math.abs(window.raceStats.player.x - window.raceStats.player.rx) < 0.55)
    await p.keyboard.up(key)
  }
  await p.keyboard.down('e')
  await p.keyboard.down('w')
  await p.waitForFunction(() => window.raceStats.player.mode === 'ride')
  await p.keyboard.up('e')
  await p.keyboard.up('w')
  console.log('crash, on foot, remount passed')
  await p.keyboard.press('Escape')
  await p.click('#exit')
  await p.click('#solo')
  await p.waitForSelector('#lights', { state: 'visible' })
  await p.waitForFunction(() => window.raceStats.tick >= 92)
  await p.keyboard.press('q')
  await p.waitForFunction(() => {
    const r = window.raceStats.player
    return r.action === 'punch' && r.side === -1 && r.phase >= 0.28
  })
  await p.keyboard.press('c')
  await p.waitForFunction(() => {
    const r = window.raceStats.player
    return r.action === 'kick' && r.side === 1
  })
  await p.waitForFunction(() => !window.raceStats.player.action)
  await p.keyboard.press('e')
  await p.waitForFunction(() => {
    const r = window.raceStats.player
    return r.action === 'punch' && r.side === 1
  })
  await p.waitForFunction(() => !window.raceStats.player.action)
  await p.keyboard.press('z')
  await p.waitForFunction(() => {
    const r = window.raceStats.player
    return r.action === 'kick' && r.side === -1
  })
  console.log('solo countdown, manual sides and buffered kick passed')
  await p.keyboard.press('Escape')
  await p.click('#exit')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.waitForFunction(() => window.raceStats?.width === 390 && window.raceStats?.state === 'home')
  await shot(p, 'portrait')
  await p.setViewportSize({ width: 1280, height: 720 })
  await account(p)
  await p.click('#choose-route')
  await p.click('#empty')
  for (const n of [8, 6]) await p.click('[data-stage="' + n + '"]')
  await p.click('#confirm-route')
  await p.click('#shop')
  await p.click('[data-sku="1"]')
  await p.click('#purchase')
  await p.waitForSelector('[data-sku="1"]:disabled')
  await p.click('#pilots')
  await p.click('[data-sku="7"]')
  await p.click('#purchase')
  await p.waitForSelector('[data-sku="7"]:disabled')
  await p.click('#close')
  await p.click('#online')
  await p.click('#create')
  await p.waitForFunction(() => document.getElementById('room-code')?.textContent.length === 8)
  const room = await p.textContent('#room-code')
  const q = await open()
  await account(q)
  await q.click('#online')
  await q.fill('[name=room]', room)
  await q.click('#join button')
  await p.click('#start-room')
  await Promise.all([p, q].map((page) => page.waitForFunction(() => window.raceStats?.players === 2)))
  for (const page of [p, q]) {
    assert.match(await page.textContent('#sector'), /01 \/ 02.*霓虹海港/)
    assert.match(await page.textContent('#distance'), /10.2[4-9] KM/)
  }
  assert.equal((await stats(p)).player.kit, 13)
  assert.equal((await stats(q)).player.kit, 0)
  console.log('Private room shares host route and preserves individual loadouts')
  await q.keyboard.down('w')
  await q.waitForFunction(() => window.raceStats.player.v > 3 && window.raceStats.player.ack > 0)
  const [a, b] = await Promise.all([stats(p), stats(q)])
  assert.notEqual(a.player.id, b.player.id)
  assert(a.player.v < b.player.v)
  console.log('two browser sessions', a.tick, b.tick, 'seats', a.player.id, b.player.id)
  await shot(q, 'online')
  await p.waitForFunction(() => window.raceStats.tick >= 91)
  await p.keyboard.press('q')
  await p.waitForFunction(() => {
    const r = window.raceStats.player
    return r.action === 'punch' && r.side === -1
  })
  console.log('authoritative online left tap passed')
  for (let i = 0; i < 2; i++) {
    await p.waitForFunction(() => !window.raceStats.player.action)
    assert.match(await p.innerText('#item'), /铁链/)
    await p.keyboard.press('l')
    await p.waitForFunction(() => window.raceStats.player.action === 'item')
  }
  console.log('Repeated authoritative gear without a road pickup passed')
  await q.close()
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await p.context().setOffline(true)
  await p.reload()
  await p.waitForSelector('#boot', { state: 'hidden' })
  await p.click('#solo')
  await p.waitForFunction(() => window.raceStats?.state === 'play')
  await p.keyboard.down('w')
  await p.waitForFunction(() => window.raceStats.player.v > 3)
  console.log('offline reload and solo passed')
  assert.deepEqual(errors, [])
} catch (e) {
  console.error(errors)
  if (p) {
    console.error(await stats(p))
    await shot(p, 'failure')
  }
  throw e
} finally {
  await browser.close()
}
