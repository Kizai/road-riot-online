import { runnerImport } from 'vite'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import * as T from 'three'

const load = async (name) =>
  (await runnerImport(resolve('apps/web/src', name + '.ts'), { configFile: false })).module
const { Recovery } = await load('recovery')
const { poseOnFoot, onFootStride } = await load('models')
const { yaw, pitch } = await load('road-frame')
const rider = new T.Group(),
  bike = new T.Group()
const bones = (rider.userData.joints = Array.from({ length: 16 }, () => new T.Bone()))
bike.userData.joints = [new T.Bone()]
let stretch = 1,
  jump = 0
function checkLength() {
  for (const index of [3, 4, 6, 7, 9, 10, 12, 13]) {
    const scale = bones[index].scale.y
    assert(Number.isFinite(scale))
    stretch = Math.max(stretch, scale)
  }
}
// When the left boot lands, the left glove should trail the right one.
// During support the boot must move backwards by the distance travelled.
for (const speed of [5.5, 7.5]) {
  const stride = onFootStride(speed)
  for (let i = 0; i < 240; i++) {
    poseOnFoot(rider, (i * Math.PI) / 120, speed, 0, 1, 1)
    checkLength()
    if (i === 0 || i === 120) {
      assert((bones[5].position.z - bones[11].position.z) * (bones[8].position.z - bones[14].position.z) < 0)
    }
  }
  const z = (phase) => {
    poseOnFoot(rider, phase * Math.PI * 2, speed, 0, 1, 1)
    return bones[8].position.z
  }
  assert(Math.abs(z(0.12) - z(0.05) - 0.07 * stride) < 0.005)
}
assert(stretch < 1.001)

for (const side of [-1, 1]) {
  const rec = new Recovery()
  const r = { x: 2, s: 500, rx: 2 - 0.2 * side, rs: 498.6, lean: side, phase: 0, mode: 'run', rv: 0, v: 0 }
  let time = 0
  const pelvis = () => bones[0].position.clone().applyQuaternion(rider.quaternion).add(rider.position)
  const draw = () => {
    time += 1 / 60
    const drop = rec.update(r, rider, time)
    bike.rotation.set(pitch(r.s), yaw(r.s) - Math.sin(drop * 1.6) * side * 0.34, -side * drop * 1.31, 'YXZ')
    rec.pose(r, rider, bike)
    checkLength()
    return drop
  }
  draw()
  const lift = (n) => {
    r.mode = 'lift'
    for (let i = 0; i <= n; i++) {
      const before = pelvis()
      r.phase = i / 48
      const drop = draw()
      jump = Math.max(jump, before.distanceTo(pelvis()))
      if (i === 19) {
        assert.equal(Math.sign(bones[0].position.x), side)
        const bar = new T.Vector3(-side * 0.307, 0.936, -0.378)
        bar.applyAxisAngle(new T.Vector3(0, 0, 1), -side * 1.31 * drop)
        bar.y += 0.235 * drop
        assert(bones[side === 1 ? 11 : 5].position.distanceTo(bar) < 0.001)
      }
    }
  }
  lift(40)
  r.mode = 'run'
  const before = pelvis()
  assert(draw() < 0.4)
  assert(before.distanceTo(pelvis()) < 0.001)
  for (let i = 0; i < 14; i++) draw()
  assert.equal(draw(), 1)
  lift(47)
  r.mode = 'push'
  r.lean = 0
  r.v = r.rv = 3.5
  for (let i = 0; i <= 19; i++) {
    r.phase = i / 34
    r.s += 3.5 / 60
    r.rs = r.s - 0.4
    draw()
  }
  const swinging = bones[side === 1 ? 8 : 14]
  assert(swinging.position.y > 1.07)
  r.v = r.rv = 0
  for (let i = 0; i < 42; i++) draw()
  assert(swinging.position.y < 0.13)
  r.v = r.rv = -3
  for (let i = 0; i < 24; i++) {
    r.s -= 0.05
    r.rs -= 0.05
    r.phase = Math.max(0, r.phase - 0.025)
    draw()
    assert(swinging.position.y < 0.4)
  }
  r.v = r.rv = 3.5
  for (let i = 0; i <= 34; i++) {
    r.phase = i / 34
    r.s += 3.5 / 60
    r.rs = r.s - 0.4
    draw()
  }
  for (const s of [-1, 1]) {
    assert(bones[s === 1 ? 11 : 5].position.distanceTo(new T.Vector3(s * 0.307, 0.936, -0.378)) < 0.001)
    assert(bones[s === 1 ? 14 : 8].position.distanceTo(new T.Vector3(s * 0.224, 0.37, 0.246)) < 0.001)
  }
}
console.log('Recovery: maximum lift displacement per frame (m)', jump, 'maximum segment scale', stretch)
assert(jump < 0.32)
assert(stretch < 1.1)
