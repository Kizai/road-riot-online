// From the workspace root: node crates/sim/tests/surface.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { runnerImport } from 'vite'

const load = async (name) =>
  (await runnerImport(resolve('apps/web/src', name + '.ts'), { configFile: false })).module
const { COURSE_LENGTH, STAGE_LENGTH } = await load('course')
const { patchAt, surfaceAt, crestHeight } = await load('surface')
const rust = JSON.parse(
  execFileSync('cargo', ['run', '--quiet', '-p', 'riot-sim', '--example', 'surface_probe'], {
    encoding: 'utf8',
    maxBuffer: 8 << 20,
    stdio: ['ignore', 'pipe', 'inherit'],
  }),
)
assert.equal(rust.length, COURSE_LENGTH)
assert.equal(rust.stageLength, STAGE_LENGTH)
assert.equal(rust.patches.length, Math.floor(COURSE_LENGTH / 96) + 2)
const kinds = new Set()
for (const [index, patch] of rust.patches.entries()) {
  assert.deepEqual(patchAt(index), patch, `Surface mismatch in cell ${index} at ${index * 96 + 48} m`)
  if (!patch) continue
  const { s, x, kind, halfLength, halfWidth } = patch
  kinds.add(kind)
  assert.equal(surfaceAt(s, x), kind, `Missing patch at (${s}, ${x})`)
  for (const side of [-1, 1]) {
    assert.equal(surfaceAt(s + side * halfLength, x), 0, `Longitudinal edge in cell ${index}`)
    assert.equal(surfaceAt(s, x + side * halfWidth), 0, `Lateral edge in cell ${index}`)
  }
}
assert.deepEqual(kinds, new Set([1, 2, 3]))

assert.equal(rust.crests.length, COURSE_LENGTH * 4 + 1)
let maxError = 0
for (const [i, height] of rust.crests.entries()) {
  const s = i / 4
  const rendered = crestHeight(s)
  // Rust uses f32 arithmetic. Require exact agreement on each flat/raised
  // boundary and allow two micrometres of rounding error on the profile.
  assert.equal(rendered === 0, height === 0, `Crest extent mismatch at ${s} m`)
  const error = Math.abs(rendered - height)
  assert(error <= 2e-6, `Crest at ${s} m: TS=${rendered}, Rust=${height}`)
  maxError = Math.max(maxError, error)
}
assert(
  rust.crests.some((height) => height > 0),
  'No active crests',
)
console.log(
  `Matched ${rust.patches.length} cells and ${rust.crests.length} crest samples. Maximum height error ${maxError.toExponential(3)} m.`,
)
