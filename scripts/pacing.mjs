import { FramePacer, MAX_FPS } from '../apps/web/src/pacing.ts'
import assert from 'node:assert/strict'
const clock = new FramePacer()
assert.equal(MAX_FPS, 240)
let now = 0
for (const hz of [60, 75, 90, 120, 144, 165, 180, 200, 240, 250, 300, 360, 480, 144, 60]) {
  let count = 0
  for (let i = 0; i < hz * 10; i++) {
    now += 1000 / hz
    if (clock.present(Math.round(now * 10) / 10)) count++
  }
  assert(Math.abs(count - 10 * Math.min(hz, 240)) <= 1, hz + ' Hz: ' + count + ' frames')
  if (hz <= 240) assert(clock.budget > 1 / hz && clock.budget < 1.8 / hz)
  console.log(hz + ' Hz -> ' + count / 10 + ' FPS')
}
assert(clock.present(now + 3000))
assert(!clock.present(now + 3001))
clock.reset()
assert(clock.present(0))

// A compositor can bunch two callbacks together after a late refresh.
for (let i = 0; i < 100; i++) {
  assert(clock.present(i * 20 + 17))
  assert(clock.present(i * 20 + 20))
}
clock.reset()
let draws = 0
for (let i = 0; i < 10000; i++) if (clock.present(i)) draws++
assert.equal(draws, 2400)
