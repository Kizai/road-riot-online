// From the workspace root: node crates/sim/tests/parity.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const target = resolve(process.env.CARGO_TARGET_DIR ?? 'target')
const wasm = 'wasm32-unknown-unknown'
const build = (...args) => execFileSync('cargo', ['build', '-p', 'riot-sim', '--release', ...args], { stdio: 'inherit' })
build('--target', wasm)
build('--example', 'replay')
const { instance } = await WebAssembly.instantiate(readFileSync(resolve(target, wasm, 'release/riot_sim.wasm')))
const sim = instance.exports
const decoder = new TextDecoder()
const snapshot = () => {
  const ptr = sim.snapshot_ptr()
  return decoder.decode(new Uint8Array(sim.memory.buffer, ptr, sim.snapshot_len()))
}

for (const [count, seed] of [[1, 0], [8, 123], [24, 42], [32, 2026]]) {
  const inputs = Array.from({length: 2500}, (_, i) => {
    // Accelerate to the first collision. The next segments exercise walking,
    // holding E, reversing and attacking. Bots always generate their own inputs.
    if (i < 480) return [1 | (i % 131 < 8 ? 16 : 0)]
    return [[0, 257, 257, 128, 128, 1, 9, 5, 33, 65, 2, 4, 8][Math.floor((i - 480) / 32) % 13]]
  })
  const native = execFileSync(resolve(target, 'release/examples/replay'), {
    input: JSON.stringify({ count, seed, humans: 1, inputs }),
    maxBuffer: 128 << 20,
    encoding: 'utf8'
  }).trimEnd().split('\n')
  sim.reset(count, 1, seed)
  for (const [i, [keys]] of inputs.entries()) {
    sim.advance(keys)
    const actual = snapshot()
    if (actual !== native[i]) {
      assert.equal(actual, native[i], 'replay mismatch at seed ' + seed + ', tick ' + (i + 1))
    }
    if (i === inputs.length - 1) assert.equal(JSON.parse(actual).tick, inputs.length)
  }
}

sim.reset(1, 1, 0)
sim.predict_reset(0, 2, 0, 0, 0, 0, 0, 0, 0)
for (let i = 0; i < 150; i++) {
  const keys = i < 90 ? 1 : i < 105 ? 5 : 9
  sim.advance(keys)
  sim.predict_step(keys)
  const { s, x, v, lean } = JSON.parse(snapshot()).riders[0]
  const ptr = sim.predict_ptr()
  assert.deepEqual(new Float32Array(sim.memory.buffer, ptr, 4), Float32Array.of(s, x, v, lean))
}
console.log('Matched 10,000 native/WASM ticks and 150 unobstructed prediction ticks.')
