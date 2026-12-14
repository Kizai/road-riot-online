import { chromium } from 'playwright-core'
import { readFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'

const wasm = (await WebAssembly.instantiate(await readFile('apps/web/src/sim.wasm'))).instance.exports
const decoder = new TextDecoder()
function read() {
  const ptr = wasm.snapshot_ptr()
  return JSON.parse(decoder.decode(new Uint8Array(wasm.memory.buffer, ptr, wasm.snapshot_len())))
}
// Run the real simulation to a patrol stop, then replay the last frames in Chrome.
wasm.reset(2, 2, 42)
wasm.configure(1, 0)
const frames = []
for (let i = 1; i <= 500; i++) {
  wasm.advance(i <= 16 ? 9 : i <= 40 ? 2 : i === 91 ? 16 : 0)
  const frame = read()
  if (frame.riders[0].custody > 90) frames.push(frame)
  if (frame.riders[0].mode === 'busted') break
}
assert.equal(frames.at(-1)?.riders[0].mode, 'busted')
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
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await p.addInitScript(() => {
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (data, ...args) {
      if (data?.init) {
        window.deliver = (frame) =>
          this.dispatchEvent(new MessageEvent('message', { data: { runId: data.runId, frame } }))
        return
      }
      if (data?.paused === false) return
      return post.call(this, data, ...args)
    }
  })
  await p.goto((process.env.BASE_URL || 'http://127.0.0.1:3140') + '/play/?stats')
  await p.waitForSelector('#boot', { state: 'hidden' })
  await p.waitForFunction(() => window.raceStats?.frames > 1)
  const sample = await p.evaluate(async () => {
    const next = () => new Promise(requestAnimationFrame)
    let last = await next(),
      start = window.raceStats.frames,
      fast = 0
    for (let i = 0; i < 15; i++) {
      const now = await next()
      if (now - last < 4) fast++
      last = now
    }
    return { draws: window.raceStats.frames - start, fast }
  })
  assert(sample.draws >= 15 - sample.fast, 'Menu should draw at browser refresh up to 240 Hz')
  await p.click('#solo')
  await p.waitForFunction(() => !!window.deliver)
  await p.evaluate(async (frames) => {
    for (const f of frames) {
      window.deliver(f)
      await new Promise((r) => setTimeout(r, 34))
    }
  }, frames)
  await p.waitForFunction(() => window.raceStats?.state === 'end')
  await p.waitForSelector('#stop-result')
  await p.waitForTimeout(500)
  assert((await p.locator('#stop-result').boundingBox()).x < 192)
  assert.equal(await p.locator('.stop-stats em').innerText(), 'M')
  if (process.env.SHOTS) {
    await mkdir(process.env.SHOTS, { recursive: true })
    for (const [width, height] of [
      [1280, 720],
      [390, 844],
      [844, 390],
    ]) {
      await p.setViewportSize({ width, height })
      await p.waitForTimeout(width === 1280 ? 1550 : 330)
      await p.screenshot({ path: process.env.SHOTS + '/' + width + '.jpg', quality: 92 })
    }
  }
  await p.click('#again')
  await p.evaluate((f) => window.deliver(f), frames[0])
  await p.waitForFunction(() => window.raceStats.state === 'play')
  await p.evaluate((f) => window.deliver(f), frames.at(-1))
  await p.waitForSelector('#exit')
  await p.click('#exit')
  await p.waitForFunction(() => window.raceStats.state === 'home')
  assert.deepEqual(errors, [])
  console.log('Patrol stop, retry, return to menu passed')
} finally {
  await b.close()
}
