import { NetPlay } from '../apps/web/src/netplay.ts'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const sim = (await WebAssembly.instantiate(await readFile('apps/web/src/sim.wasm'))).instance.exports
sim.configure(3, 0)
const state = Object.freeze({
  s: 120,
  x: 2,
  lean: 0,
  v: 60,
  mode: 'ride',
  ack: 1,
  power: 0,
  item: false,
  boost: 0,
  skid: 0,
  risk: 0,
  air: 0,
  vy: 0,
})
const plain = new NetPlay(),
  burst = new NetPlay()
for (const race of [plain, burst]) {
  race.sentInput(1, 1, 100)
  assert(race.receive(60, state, 220))
  race.sentInput(2, 9, 200)
}
burst.sentInput(3, 25, 201)
burst.sentInput(4, 9, 202)
let previous = state.s
for (let t = 221; t <= 340; t += 7) {
  const a = plain.project(sim, state, t, 9, 60)
  const b = burst.project(sim, state, t, 9, 60)
  assert.deepEqual(a, b, 'additional action packets must not advance travel')
  assert(a.rider.s >= previous && a.rider.lean > 0 && !a.rider.item)
  previous = a.rider.s
}
const stopped = plain.project(sim, state, 341, 9, 60)
assert.deepEqual(stopped, plain.project(sim, state, 1500, 0, 60), 'stop after the extrapolation window')
assert(plain.stats().predictionMs <= 300)
assert(plain.receive(105, { ...state, ack: 2 }, 1600))
assert.equal(plain.project(sim, { ...state, mode: 'fall' }, 1601, 9, 105), undefined)
assert.equal(plain.stats().predictionMs, 0)
const full = { ...state, s: 188, ack: 2, power: 2, item: true }
plain.receive(106, full, 1633)
assert.equal(plain.project(sim, full, 1640, 1, 105).rider.power, 2)
const link = new NetPlay()
let tick = 0
for (let i = 0; i < 300; i++) {
  const at = (i * 1000) / 30 + (i % 2 ? 15 : -15)
  link.receive(i, state, at)
  const next = link.playback(at, tick)
  assert(next >= tick && next <= i)
  tick = next
}
assert(link.stats().bufferMs > 60)
for (let i = 300; i < 420; i++) link.receive(i, state, (i * 1000) / 30)
assert(link.stats().bufferMs < 40)
console.log('WASM prediction, jitter, input bursts, stale snapshots and pickup authority passed')
