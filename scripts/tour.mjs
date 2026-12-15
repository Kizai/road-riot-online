import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

// Reuse the shipped simulator without 11 minutes of wall time. Only the
// delivery clock of the worker is replaced in the isolated browser test.
const wasm = await readFile('apps/web/src/sim.wasm')
const sim = (await WebAssembly.instantiate(wasm)).instance.exports
const decoder = new TextDecoder()
function read() {
  const ptr = sim.snapshot_ptr()
  return JSON.parse(decoder.decode(new Uint8Array(sim.memory.buffer, ptr, sim.snapshot_len())))
}
const fight = []
sim.reset(2, 2, 42)
for (let i = 1; i <= 161; i++) {
  sim.advance(i <= 16 ? 9 : i <= 40 ? 2 : [91, 115].includes(i) ? 16 : i === 139 ? 32 : 0)
  // Discard every odd tick to test event delivery under snapshot loss.
  if (i >= 86 && !(i % 2)) fight.push(read())
}
const events = new Set(fight.flatMap((f) => f.events.map((e) => e.tick + '=' + e.kind)))
assert.deepEqual([...events], ['91=1', '93=4', '94=16', '115=1', '117=4', '139=2', '143=5', '143=7'])
const entries = Array.from({ length: 8 }, () => [])
const poses = [],
  stages = new Set(),
  pursuits = new Set(),
  powers = new Set()
let lastPolice = false,
  crashes = 0,
  besideTicks = 0,
  liveHits = 0
sim.reset(24, 1, 87211)
const moments = new Map()
let f = read()
while (!f.done && f.tick < 63000) {
  const p = f.riders[0],
    dx = p.x + p.lean * 0.54
  const stage = Math.min(7, Math.max(0, Math.floor(p.s / 5120)))
  stages.add(stage)
  const start = Math.min(7, Math.max(0, Math.floor((p.s + 82) / 5120)))
  if (p.s >= start * 5120 - 82 && entries[start].length < 129) entries[start].push(f)
  if (p.police && !lastPolice) pursuits.add(stage)
  lastPolice = p.police
  if (p.power) powers.add(p.power)
  if (
    f.riders.some(
      (r) => r.id !== 0 && r.mode === 'ride' && Math.abs(r.s - p.s) < 2 && Math.abs(r.x - p.x) < 2.55,
    )
  )
    besideTicks++
  liveHits += f.events.filter(
    (e) => e.tick === f.tick && (e.actor === 0 || e.target === 0) && [4, 5, 6, 13].includes(e.kind),
  ).length
  const patrol = f.traffic.find((t) => t.kind === 'police')
  for (const [name, keep] of [
    ['crosswalk', f.walkers.some((w) => w.s - p.s > 14 && w.s - p.s < 18 && Math.abs(w.x) < 5 && !w.down)],
    ['tunnel', p.s > 2160 && p.s < 2400 && p.mode === 'ride'],
    ['shield', p.shield > 90],
    ['boost', p.boost > 90],
    ['hazard', f.hazards.some((h) => h.s > p.s + 8 && h.s < p.s + 13)],
    ['air', p.air > 2],
    ['slip', Math.abs(p.skid) > 0.52],
    ['tumble', p.mode === 'fall' && p.phase > 0.29 && p.phase < 0.41],
    ['patrol', p.police && patrol && Math.abs(patrol.s - p.s) < 1.1 && Math.abs(patrol.x - p.x) > 2],
    ['contact', f.events.some((e) => e.tick === f.tick && e.kind === 17 && e.actor === 0)],
    ['skill', f.events.some((e) => e.tick === f.tick - 3 && e.kind === 12 && e.actor === 0)],
    ['duel', f.events.some((e) => e.tick === f.tick && e.target === 0 && [4, 5, 6].includes(e.kind))],
  ])
    if (keep && !moments.has(name)) moments.set(name, f)
  // When wanted and low on stability, avoid a close patrol instead of riding the
  // centre line into the intercept. Use only information visible to the rider.
  const avoid = p.wanted && p.stability < 70 && p.police && patrol && Math.abs(patrol.s - p.s) < 6
  const lane = avoid ? (patrol.x < p.x ? 6.5 : 1.5) : 4
  const mask =
    p.mode === 'ride'
      ? 1 | (dx < lane - 0.13 ? 8 : dx > lane + 0.13 ? 4 : 0) | (p.power && f.tick % 23 === 0 ? 64 : 0)
      : p.mode === 'run'
        ? 256 |
          128 |
          (p.s - p.rs > 0.4 ? 1 : p.s - p.rs < -0.4 ? 2 : 0) |
          (p.x - p.rx > 0.4 ? 8 : p.x - p.rx < -0.4 ? 4 : 0)
        : p.mode === 'lift'
          ? 128
          : 1
  if (p.s >= poses.length * 5120 + 640 && poses.length < 8 && p.mode === 'ride') poses.push(f)
  sim.advance(mask)
  f = read()
  if (p.mode === 'ride' && f.riders[0].mode === 'fall') crashes++
  if (f.riders[0].finish) break
}
// Separate driving scenarios keep coverage of close contact and hazards even
// when the full-distance run avoids crashes or outruns the rival pack.
sim.reset(24, 1, 1)
sim.configure(0, 7)
for (let i = 1; i <= 680; i++) {
  sim.advance(1 | (i >= 89 && i <= 240 ? 64 : 0))
  const snap = read(),
    p = snap.riders[0]
  if (!moments.has('link') && snap.events.some((e) => e.actor === 0 && e.kind === 28 && e.tick === i - 4))
    moments.set('link', snap)
  if (!moments.has('tumble') && p.mode === 'fall' && p.phase > 0.29 && p.phase < 0.41)
    moments.set('tumble', snap)
}
sim.reset(24, 1, 87213)
let follow = 1
for (let i = 1; i <= 1200 && !moments.has('hazard'); i++) {
  sim.advance(follow)
  if (i % 3 !== 1) continue
  const snap = read(),
    p = snap.riders[0],
    dx = p.x + p.lean * 0.54
  if (snap.hazards.some((h) => h.s > p.s + 8 && h.s < p.s + 13)) moments.set('hazard', snap)
  follow = (p.v < 54 ? 1 : 0) | (dx < 3.84 ? 8 : dx > 4.16 ? 4 : 0)
}
// Trail the pack into the first catch-up pickup with a permanent kit.
sim.reset(24, 1, 7)
sim.configure(0, 7)
let mask = 0,
  locked = -1,
  launched = 0
for (let i = 0; i < 700; i++) {
  sim.advance(mask)
  const snap = read(),
    rider = snap.riders[0],
    dx = rider.x + rider.lean * 0.54
  mask = (i > 30 ? 1 : 0) | (dx < 3.85 ? 8 : dx > 4.15 ? 4 : 0) | (rider.power ? 2048 : 0)
  if (rider.power === 9) powers.add(9)
  for (const e of snap.events) {
    if (e.actor !== 0) continue
    if (e.kind === 32) {
      if (!launched) {
        launched = e.tick
        locked = e.target
        assert.equal(snap.riders[locked].rank, rider.rank - 1)
      }
      if (snap.tick - e.tick === 13) moments.set('chase', snap)
    }
    if (e.kind === 33 && e.tick === snap.tick) {
      assert.equal(e.tick - launched, 60)
      assert.equal(e.target, locked)
      assert.equal(snap.riders[locked].mode, 'fall')
      moments.set('chase-hit', snap)
    }
  }
}
const finish = f.riders[0].finish
console.log({
  moments: [...moments.keys()],
  stages: [...stages],
  pursuits: [...pursuits],
  powers: [...powers],
  crashes,
  besideTicks,
  liveHits,
  finish,
  ticks: f.tick,
  mode: f.riders[0].mode,
  s: f.riders[0].s,
})
assert.equal(f.length, 40960)
assert.equal(poses.length, 8)
for (const name of [
  'chase',
  'chase-hit',
  'link',
  'tunnel',
  'hazard',
  'shield',
  'boost',
  'crosswalk',
  'duel',
  'tumble',
  'air',
  'patrol',
  'slip',
  'contact',
  'skill',
])
  assert(moments.has(name), 'Missing gameplay moment: ' + name)
// Patrols can now pursue other aggressors instead of always following the player.
assert(pursuits.size >= 2)
assert.equal(powers.size, 9)
assert(finish > 600 && finish < 2100)
assert.equal(f.riders[0].mode, 'finish')
if (!process.env.SIM_ONLY) {
  const url = process.env.BASE_URL || 'http://127.0.0.1:3140'
  const dir = process.env.SHOTS
  if (dir) await mkdir(dir, { recursive: true })
  const b = await chromium.launch({
    channel: 'chrome',
    chromiumSandbox: true,
    headless: true,
    args: ['--enable-gpu', '--mute-audio'],
  })
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 720 } })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (e) => {
      if (e.type() === 'error') errors.push(e.text())
    })
    await p.addInitScript(() => {
      localStorage.setItem('rro.music', '0')
      localStorage.setItem('rro.route', '12345678')
      const post = Worker.prototype.postMessage
      Worker.prototype.postMessage = function (data, ...args) {
        if (data?.init) {
          const runId = data.runId
          window.deliver = (frame) =>
            this.dispatchEvent(new MessageEvent('message', { data: { runId, frame } }))
          return
        }
        if (data?.paused === false) return
        return post.call(this, data, ...args)
      }
      const start = AudioBufferSourceNode.prototype.start
      window.contacts = []
      AudioBufferSourceNode.prototype.start = function (...args) {
        if (this.buffer?.sampleRate === 24000 && [0.78, 1.4].includes(this.buffer.duration))
          window.contacts.push(this.buffer.duration)
        return start.apply(this, args)
      }
    })
    await p.goto(url + '/play/?stats')
    await p.waitForSelector('#boot', { state: 'hidden', timeout: 40000 })
    await p.click('#ranking')
    await p.selectOption('#board-route', '3')
    await p.waitForFunction(() => !document.getElementById('standings').textContent.includes('读取'))
    assert(!/失败|不可用/.test(await p.innerText('#standings')))
    if (dir) await p.screenshot({ path: join(dir, 'board.jpg') })
    await p.click('#points')
    await p.waitForFunction(() => !document.getElementById('standings').textContent.includes('读取'))
    assert(await p.isHidden('#board-route'))
    if (dir) await p.screenshot({ path: join(dir, 'points.jpg') })
    await p.click('#close')
    await p.click('#solo')
    await p.evaluate(async (frames) => {
      for (const frame of frames) {
        window.deliver(frame)
        await new Promise((r) => setTimeout(r, 67))
      }
    }, fight)
    assert.deepEqual(await p.evaluate(() => window.contacts), [0.78, 0.78, 0.78, 0.78, 0.78, 0.78, 0.78, 1.4])
    assert.equal(await p.innerText('#feedback'), '击倒对手')
    console.log('15 Hz delivery: six swings or impacts, one siren and one knockdown, each played once.')
    await p.click('#pause')
    await p.click('#exit')
    await p.selectOption('#count', '24')
    await p.click('#solo')
    for (const [index, frame] of poses.entries()) {
      if (process.env.REPLAY) {
        // Play a short real-time window through each course boundary. Skip the
        // initial teleport while timing. This measures drawing, not worker cost.
        const frames = entries[index]
        await p.evaluate((frame) => window.deliver(frame), frames[0])
        await p.waitForTimeout(235)
        const stats = await p.evaluate(
          (frames) =>
            new Promise((resolve) => {
              let begin = 0,
                last = 0,
                delivered = 0
              const times = [],
                slow = []
              function step(t) {
                if (last && t - last > 25)
                  slow.push([Math.round(t - last), Math.round(frames[delivered].riders[0].s)])
                if (!begin) begin = t
                if (last) times.push(t - last)
                last = t
                const next = Math.min(frames.length - 1, Math.floor((t - begin) * 0.03))
                while (delivered < next) window.deliver(frames[++delivered])
                if (next < frames.length - 1) return requestAnimationFrame(step)
                times.sort((a, b) => a - b)
                resolve({
                  fps: +((1000 * times.length) / (t - begin)).toFixed(1),
                  p99: +times[Math.floor(times.length * 0.99)].toFixed(1),
                  max: +times.at(-1).toFixed(1),
                  slow,
                })
              }
              requestAnimationFrame(step)
            }),
          frames,
        )
        console.log('transition', index + 1, stats)
      }
      await p.evaluate((frame) => window.deliver(frame), frame)
      await p.waitForFunction((t) => window.raceStats.tick === t, frame.tick, { timeout: 5000 })
      await p.waitForTimeout(160)
      const title = await p.innerText('#sector')
      assert(title.startsWith('0' + (index + 1)), title)
      if (dir) await p.screenshot({ path: join(dir, 'stage-' + (index + 1) + '.jpg'), quality: 91 })
      if (dir && index === 7) {
        await p.keyboard.down('s')
        await p.waitForTimeout(150)
        await p.screenshot({ path: join(dir, 'braking.jpg'), quality: 91 })
        await p.keyboard.up('s')
      }
      console.log(title, frame.tick, frame.traffic.length)
    }
    await p.evaluate((frame) => window.deliver(frame), f)
    await p.waitForFunction(() => window.raceStats.state === 'end')
    assert(await p.isHidden('#hud'))
    assert.equal(await p.evaluate(() => Number(localStorage.getItem('rro.best.v4.12345678.24.0'))), finish)
    if (dir) await p.screenshot({ path: join(dir, 'finish.jpg'), quality: 91 })
    if (dir) {
      await p.click('#again')
      for (const [name, snap] of [...moments].sort((a, b) => a[1].tick - b[1].tick)) {
        await p.evaluate((frame) => window.deliver(frame), snap)
        await p.waitForFunction((t) => window.raceStats.tick === t, snap.tick, { timeout: 5000 })
        await p.waitForTimeout(130)
        if (name === 'chase') assert.match(await p.innerText('#chain'), /锁定/)
        if (name === 'link') assert.equal(await p.innerText('#chain'), '缠斗')
        await p.screenshot({ path: join(dir, name + '.jpg'), quality: 92 })
      }
    }
    assert.deepEqual(errors, [])
  } finally {
    await b.close()
  }
}
