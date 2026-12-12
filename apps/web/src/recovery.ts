import * as T from 'three'
import { pos, yaw, pitch } from './road-frame'
import { poseOnFoot, onFootStride, solveLimb } from './models'
import type { Rider } from './state'

const { clamp, damp, lerp, smoothstep } = T.MathUtils
const arc = (d: number) => Math.atan2(Math.sin(d), Math.cos(d))
const hip = new T.Vector3(),
  start = new T.Vector3(),
  end = new T.Vector3(),
  pole = new T.Vector3()
const target = new T.Vector3(),
  upright = new T.Quaternion(),
  torso = new T.Quaternion()
const axis = new T.Euler(),
  roll = new T.Quaternion()

// The root follows the unrolled motorcycle frame. All grip targets below
// therefore follow both its heading on the road and its rotation during lift.
function pickUp(
  rider: T.Group,
  bike: T.Group,
  side: number,
  progress: number,
  rise: number,
  mount: number,
  travel: number,
  walking: number,
) {
  const bones: T.Bone[] = rider.userData.joints
  const contact = smoothstep(progress, 0.16, 0.38)
  const heave = smoothstep(rise, 0, 0.7)
  const step = smoothstep(rise, 0.35, 1)
  const turn = side * lerp(1.44, 0.36, step) * (1 - mount)
  const low = contact * (1 - heave)
  const seat = smoothstep(mount, 0.12, 0.87)
  const bend = -0.22 - 0.8 * low - 0.59 * heave + 0.115 * seat
  const over = Math.sin(Math.PI * seat)
  const x = side * lerp(1.41, 0.43, smoothstep(rise, 0.12, 0.99)) * (1 - seat)
  const z = lerp(0.025, 0.135, step) + 0.073 * seat
  hip.set(x, 0.892 - 0.316 * low - 0.055 * heave + 0.044 * seat + 0.077 * over - 0.038 * walking, z)
  const bank = side * 0.31 * step * (1 - seat)
  upright.setFromEuler(axis.set(0, turn, 0, 'YXZ'))
  torso.setFromEuler(axis.set(bend, turn, bank, 'YXZ'))
  bones[0].position.copy(hip)
  bones[0].quaternion.copy(upright)
  bones[1].position.copy(hip)
  bones[1].quaternion.copy(torso)
  bones[2].position.set(0, 0.701, -0.019).applyQuaternion(torso).add(hip)
  bones[2].rotation.set(0.12 + 0.35 * bend - 0.29 * low, turn * 0.84, bank * 0.55, 'YXZ')
  bones[15].scale.setScalar(0.00001)
  const chassis: T.Bone = bike.userData.joints[0]
  roll.setFromAxisAngle(pole.set(0, 0, 1), bike.rotation.z)
  const handle = (v: T.Vector3, b: number, y: number, a: number) => {
    v.set(b, y, a).applyQuaternion(chassis.quaternion).add(chassis.position).applyQuaternion(roll)
    v.y += 0.235 * (1 - rise)
    return v
  }
  for (let i = 0; i < 2; i++) {
    const s = i * 2 - 1,
      base = 3 + i * 6,
      near = s === side
    start
      .set(s * 0.2, 0.466, 0)
      .applyQuaternion(torso)
      .add(hip)
    // One hand takes the high bar, the other braces against the tail. As
    // the tyres take the load, transfer one glove at a time to riding grip.
    if (near) {
      handle(end, -side * 0.307, 0.936, -0.378)
      end.lerp(handle(target, side * 0.307, 0.936, -0.378), smoothstep(rise, 0.27, 0.77))
    } else {
      handle(end, -side * 0.115, 0.845, 0.386)
      const reach = smoothstep(rise, 0.48, 0.98)
      end.lerp(handle(target, -side * 0.307, 0.936, -0.378), reach)
      end.y += Math.sin(reach * Math.PI) * 0.19
    }
    end.lerp(target.set(0, -0.47, -0.18).applyQuaternion(upright).add(start), 1 - contact)
    pole.set(s * 0.59, -0.66, 1).applyQuaternion(upright)
    solveLimb(bones, base, start, end, pole, false)
    bones[base + 2].rotation.set(-0.17 - 0.31 * low, turn * 0.42, bike.rotation.z * (1 - step), 'YXZ')

    start
      .set(s * 0.116, 0, 0)
      .applyQuaternion(upright)
      .add(hip)
    // The two boots move in staggered steps while bringing the bike upright.
    const plant = near ? smoothstep(rise, 0.36, 0.95) : smoothstep(rise, 0.04, 0.59)
    const transfer = Math.sin(Math.PI * plant)
    const stepPhase = (travel * Math.PI) / 1.06 + (near ? Math.PI : 0)
    const swing = Math.sin(stepPhase) * walking
    const heel = Math.max(0, -Math.cos(stepPhase)) * walking
    const footX = side * lerp(1.295 + (near ? 0.08 : 0), near ? 0.56 : 0.342, plant)
    end.set(
      footX,
      0.103 + 0.118 * transfer + 0.167 * heel + (near ? 0.084 * over : 0),
      lerp(near ? -0.27 : 0.32, near ? -0.055 : 0.296, plant) + 0.34 * swing,
    )
    if (!near) {
      // Clear the high rear fairing before swinging the boot to the far peg.
      const lift = smoothstep(mount, 0.0, 0.34),
        cross = smoothstep(mount, 0.26, 0.73)
      const down = smoothstep(mount, 0.72, 1)
      end.x = lerp(end.x, side * (0.49 - 0.89 * cross), lift)
      end.y = lerp(end.y, 1.14, lift)
      end.z = lerp(end.z, 0.73, lift)
      end.lerp(target.set(s * 0.224, 0.37, 0.246), down)
    } else {
      end.lerp(target.set(s * 0.224, 0.37, 0.246), smoothstep(mount, 0.59, 1))
    }
    pole.set(s * 0.32, 0, -1).applyQuaternion(upright)
    if (!near) pole.x += s * Math.sin(mount * Math.PI) * 1.55
    solveLimb(bones, base + 3, start, end, pole, true)
    bones[base + 5].rotation.set(-0.27 * mount - 0.38 * heel, side * 1.18 * (1 - plant) - s * 0.095, 0, 'YXZ')
  }
}

// Per rider, not per frame. Capturing the outgoing pose also handles releasing
// E halfway through a lift, and turning around to recover a bike behind us.
export class Recovery {
  mode = ''
  private time = 0
  private since = 0
  private phase = 0
  private lastS = 0
  private lastX = 0
  private bearing = 0
  private turn = 0
  private effort = 0
  private speed = 0
  private mount = 0
  private travel = 0
  private walking = 0
  private side = 1
  private rise = 0
  private startRise = 0
  private blend = 0
  private duration = 0
  private previous: T.Object3D[] = []
  private origin = new T.Object3D()
  private save(group: T.Group) {
    const bones: T.Bone[] = group.userData.joints
    if (!this.previous.length) this.previous = bones.slice(0, 15).map(() => new T.Object3D())
    for (let i = 0; i < 15; i++) {
      this.previous[i].position.copy(bones[i].position)
      this.previous[i].quaternion.copy(bones[i].quaternion)
      this.previous[i].scale.copy(bones[i].scale)
    }
    this.origin.position.copy(group.position)
    this.origin.quaternion.copy(group.quaternion)
  }
  update(r: Rider, group: T.Group, time: number) {
    const dt = clamp(time - this.time, 0, 0.07)
    const changed = r.mode !== this.mode
    const reset = !this.mode || time - this.time > 0.28 || Math.abs(r.rs - this.lastS) > 6
    if (changed || reset) {
      this.startRise = reset ? 0 : this.rise
      if ((this.mode === 'push' || this.mode === 'lift') && changed) {
        for (const bone of group.userData.joints as T.Bone[]) bone.rotation.reorder('XYZ')
      }
      this.since = time
      this.duration = 0
      if (
        !reset &&
        ((r.mode === 'lift' && this.mode === 'run') || (r.mode === 'run' && this.mode === 'lift'))
      ) {
        this.save(group)
        this.duration = r.mode === 'lift' ? 0.3 : 0.21
      }
      if (r.mode === 'run') {
        this.phase = this.turn = this.effort = this.speed = 0
        this.bearing = this.mode === 'lift' ? this.side * 1.18 : 0
      }
      if (r.mode === 'push') {
        this.mount = this.travel = this.walking = 0
        if (reset || this.mode !== 'lift') this.side = Math.sign(r.rx - r.x) || 1
      }
    }
    const elapsed = time - this.since
    this.blend = this.duration > 0 ? 1 - smoothstep(elapsed, 0, this.duration) : 0
    if (r.mode === 'run') {
      const ds = r.rs - this.lastS,
        dx = r.rx - this.lastX
      const dist = changed || reset ? 0 : Math.hypot(ds, dx)
      const moving = dist > 0.0001 && r.rv > 0.1
      const angle = moving ? arc(Math.atan2(-dx, ds) - this.bearing) : 0
      this.bearing += clamp(angle, -dt * 13, dt * 13)
      this.turn = damp(this.turn, clamp(-angle * 1.4, -1, 1), 12, dt)
      this.speed = damp(this.speed, r.rv, 18, dt)
      this.effort = damp(this.effort, moving ? 1 : 0, 18, dt)
      this.phase =
        (this.phase + (2 * Math.PI * dist) / onFootStride(Math.max(this.speed, r.rv))) % (2 * Math.PI)
    }
    if (r.mode === 'push') {
      this.travel += changed || reset ? 0 : r.rs - this.lastS
      this.walking = damp(
        this.walking,
        Math.min(1, Math.abs(r.v) / 3) * (1 - smoothstep(r.phase, 0.04, 0.46)),
        28,
        dt,
      )
      // On a stopped or reversing bike, return to the supported stance.
      // Resume from the actual pose even if the next step crosses mid-seat.
      const mounting = r.v > 0 ? smoothstep(r.phase, 0.04, 0.96) : 0
      this.mount = reset ? mounting : this.mount + clamp(mounting - this.mount, -dt * 3.65, dt * 3.65)
    }
    this.time = time
    this.mode = r.mode
    this.lastS = r.rs
    this.lastX = r.rx
    if (r.mode === 'lift' || r.mode === 'run' || r.mode === 'fall') this.side = Math.sign(r.lean) || this.side
    this.rise =
      r.mode === 'lift'
        ? Math.max(this.startRise * this.blend, smoothstep(r.phase, 0.36, 0.99))
        : r.mode === 'push'
          ? 1
          : r.mode === 'run' && !reset
            ? this.startRise * this.blend
            : 0
    return r.mode === 'fall'
      ? Math.min(1, r.phase * 3)
      : r.mode === 'lift' || r.mode === 'run'
        ? 1 - this.rise
        : 0
  }
  pose(r: Rider, group: T.Group, bike: T.Group) {
    if (r.mode === 'run') {
      group.position.copy(pos(r.rs, r.rx))
      group.rotation.set(pitch(r.rs), yaw(r.rs), 0, 'YXZ')
      group.rotateY(this.bearing)
      poseOnFoot(
        group,
        this.phase,
        this.speed,
        this.turn,
        this.effort,
        smoothstep(this.time - this.since, 0, 0.18),
      )
    } else {
      group.position.copy(pos(r.s, r.x))
      group.rotation.set(pitch(r.s), bike.rotation.y, 0, 'YXZ')
      pickUp(
        group,
        bike,
        this.side,
        r.mode === 'lift' ? r.phase : 1,
        this.rise,
        this.mount,
        this.travel,
        this.walking,
      )
    }
    if (this.blend > 0) {
      const bones: T.Bone[] = group.userData.joints
      group.position.lerp(this.origin.position, this.blend)
      group.quaternion.slerp(this.origin.quaternion, this.blend)
      for (let i = 0; i < 15; i++) {
        const bone = bones[i],
          from = this.previous[i]
        bone.position.lerp(from.position, this.blend)
        bone.quaternion.slerp(from.quaternion, this.blend)
        bone.scale.lerp(from.scale, this.blend)
      }
      // During the approach the feet land in succession. Resolve the knees
      // again after blending so the shins never separate from the ankles.
      if (this.blend < 1) {
        const progress = 1 - this.blend
        for (let i = 0; i < 2; i++) {
          const s = i * 2 - 1,
            leg = 6 + 6 * i
          const lead = s === this.side
          const foot = lead ? smoothstep(progress, 0, 0.68) : smoothstep(progress, 0.29, 1)
          const step = Math.sin(Math.PI * foot)
          start.copy(bones[leg].position)
          end.copy(bones[leg + 2].position)
          end.y += step * 0.145
          end.x += this.side * (foot - progress) * 0.39
          end.z += step * (lead ? -0.08 : 0.11)
          pole.set(s * 0.25, 0, -1).applyQuaternion(bones[0].quaternion)
          solveLimb(bones, leg, start, end, pole, true)
        }
      }
    }
  }
}
