import { chromium } from 'playwright-core'
import { writeFile } from 'node:fs/promises'
const browser = await chromium.launch({
  channel: 'chrome',
  chromiumSandbox: true,
  headless: true,
  args: [
    '--enable-gpu',
    '--mute-audio',
    // Headless stress test only. The shipping game always uses browser vsync.
    ...(process.env.UNLOCK_BROWSER === '1' ? ['--disable-frame-rate-limit', '--disable-gpu-vsync'] : []),
  ],
})
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  p.on('pageerror', (error) => console.error(error.message))
  p.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 500))
  })
  await p.addInitScript(() => {
    localStorage.setItem('rro.route', '12345678')
    // Keep the AI and road layout stable across repeated runs.
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (data, ...rest) {
      if (data?.init) data.seed = 87211
      return post.call(this, data, ...rest)
    }
  })
  const url = process.env.BASE_URL || 'http://127.0.0.1:3140'
  await p.goto(url + '/?stats')
  await p.waitForSelector('#boot', { state: 'hidden', timeout: 45000 })
  if (process.env.QUALITY) await p.selectOption('#quality', process.env.QUALITY)
  await p.selectOption('#count', process.env.PLAYERS || '24')
  await p.click('#solo')
  await p.waitForFunction(() => window.raceStats?.state === 'play')
  const result = await p.evaluate(
    (ms) =>
      new Promise((resolve) => {
        let lastFrame = -1
        const samples = []
        const keys = new Set()
        const key = (code, active) => {
          if (keys.has(code) === active) return
          window.dispatchEvent(new KeyboardEvent(active ? 'keydown' : 'keyup', { code: 'Key' + code }))
          if (active) keys.add(code)
          else keys.delete(code)
        }
        let last = 0,
          begin = performance.now(),
          prev
        function drive(t) {
          const f = window.raceStats,
            r = f.player
          const mode = r.mode,
            x = r.x + 0.65 * r.lean
          const ride = mode === 'ride'
          key('W', ride || (mode === 'run' && r.s - r.rs > 0.4) || mode === 'push')
          key('S', mode === 'run' && r.rs - r.s > 0.4)
          key('E', mode === 'run' || mode === 'lift')
          key('A', ride ? x > 4.15 : mode === 'run' && r.rx > r.x + 0.4)
          key('D', ride ? x < 3.85 : mode === 'run' && r.rx < r.x - 0.4)
          // A stable RAF alone can hide short stalls in snapshot playback.
          if (prev && lastFrame === f.frames) {
            requestAnimationFrame(drive)
            return
          }
          lastFrame = f.frames
          const motion =
            prev?.mode === 'ride' && ride && r.v > 30 && Math.abs(r.v - prev.v) < 0.6
              ? ((r.s - prev.s) * 2000) / ((r.v + prev.v) * (t - last))
              : null
          if (last > 0)
            samples.push({
              t: Math.round(t - begin),
              dt: Math.round(10 * (t - last)) / 10,
              s: Math.round(r.s),
              width: f.width,
              mode,
              calls: f.calls,
              tri: f.triangles,
              tick: f.tick,
              motion,
            })
          prev = r
          last = t
          if (t - begin >= ms || f.state === 'end') return resolve(samples)
          requestAnimationFrame(drive)
        }
        requestAnimationFrame(drive)
      }),
    Number(process.env.SECONDS_RUN || 900) * 1000,
  )
  if (process.env.OUT) await writeFile(process.env.OUT, JSON.stringify(result))
  function summary(label, a) {
    if (!a.length) return
    const d = a.map((f) => f.dt).sort((a, b) => a - b)
    const p = (n) => d[Math.floor((d.length - 1) * n)]
    const fps = ((1000 * d.length) / d.reduce((s, x) => s + x, 0)).toFixed(1)
    console.log(label, {
      frames: d.length,
      fps,
      p95: p(0.95),
      p99: p(0.99),
      max: p(1),
      over25: d.filter((v) => v > 25).length,
      over50: d.filter((v) => v > 50).length,
      widths: [...new Set(a.map((x) => x.width))],
      maxCalls: Math.max(...a.map((x) => x.calls)),
      maxTris: Math.max(...a.map((x) => x.tri)),
      distance: a.at(-1).s,
    })
  }
  summary('all', result)
  const motion = result
    .filter((x) => x.motion != null)
    .map((x) => Math.abs(1 - x.motion))
    .sort((a, b) => a - b)
  console.log('distance step relative error', {
    samples: motion.length,
    p95: motion[Math.floor(motion.length * 0.95)],
    over25pct: motion.filter((x) => x > 0.25).length,
  })
  for (let s = 0; s < 40960; s += 5120)
    summary(
      s + 'm',
      result.filter((x) => (s === 0 || x.s >= s) && x.s < s + 5120),
    )
  console.log('worst', result.sort((a, b) => b.dt - a.dt).slice(0, 4))
} finally {
  await browser.close()
}
