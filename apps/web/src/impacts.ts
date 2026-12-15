import { Cue, type Frame } from './state'
import { sectionAt } from './course'

// All layers are pre-mixed once per cue. One BufferSource per event even for a pileup.
const checkpoint = Cue.ChaseLost + 1
const special = checkpoint + 1
const rate = 24000
const tau = Math.PI * 2
function sample(ctx: AudioContext, cue: number) {
  const out = ctx.createBuffer(1, rate * (cue === Cue.Down ? 1.4 : 0.78), rate)
  const data = out.getChannelData(0)
  let seed = 31415 + cue
  function layer(
    start: number,
    duration: number,
    level: number,
    attack: number,
    decay: number,
    fn: (t: number, f: number) => number,
  ) {
    const offset = Math.round(start * rate),
      count = Math.min(data.length - offset, Math.round(duration * rate))
    for (let i = 0; i < count; i++) {
      const t = i / rate,
        f = i / count
      const amp = Math.min(1, t / attack, (count - i) / 160) * Math.exp(-decay * f)
      data[offset + i] += level * amp * fn(t, f)
    }
  }
  function note(start: number, from: number, to: number, length: number, level: number, decay = 5) {
    // Fast pitch drop at contact, then the longer ringing fundamental.
    const k = 6 / length
    layer(start, length, level, 0.002, decay, (t) =>
      Math.sin(tau * (to * t + ((from - to) * (1 - Math.exp(-k * t))) / k)),
    )
  }
  function grit(
    start: number,
    length: number,
    edge: number,
    end: number,
    level: number,
    attack = 0.002,
    decay = 5,
    shudder = 0,
  ) {
    let low = 0,
      bass = 0
    layer(start, length, level, attack, decay, (t, f) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const noise = seed / 2147483648 - 1
      const cutoff = edge + (end - edge) * f
      low += Math.min(0.97, (cutoff * 4) / rate) * (noise - low)
      bass += Math.min(0.4, (cutoff * 0.53) / rate) * (low - bass)
      return (low - bass) * (1 + shudder * Math.sin(tau * (32 * t - 8 * t * t)))
    })
  }
  function clang(at: number, pitch: number, level: number) {
    grit(at, 0.1, 8000, 1200, level)
    for (const [ratio, gain] of [
      [1, 1],
      [1.52, 0.71],
      [2.37, 0.53],
      [3.8, 0.32],
    ])
      note(at, pitch * ratio * 1.02, pitch * ratio, 0.42, level * gain * 0.55)
  }
  function slam(at: number, pitch: number, level: number) {
    note(at, pitch * 3.9, pitch, 0.19, 0.64 * level)
    note(at + 0.009, pitch * 6, pitch * 1.87, 0.145, 0.41 * level)
    grit(at, 0.091, 6400, 1100, 0.97 * level)
    grit(at + 0.017, 0.22, 1850, 310, 0.82 * level)
    grit(at + 0.048, 0.074, 4850, 900, 0.45 * level)
  }
  switch (cue) {
    case Cue.Punch:
    case Cue.Kick:
    case Cue.Item: {
      const d = cue === Cue.Punch ? 0.19 : 0.29
      grit(0, d, 3600, 460, 1.7, d * 0.36, 2.9)
      grit(0.04, d * 0.74, 1050, 340, 1.2, d * 0.21, 3.5)
      if (cue === Cue.Item) clang(0.042, 1040, 0.17)
      break
    }
    case Cue.PunchHit:
      slam(0, 124, 1.12)
      break
    case Cue.KickHit:
      slam(0, 88, 1.2)
      slam(0.046, 126, 0.55)
      break
    case Cue.Counter:
    case Cue.Double:
    case Cue.Finisher:
      note(0, 300, 640, 0.15, 0.26)
      note(0.065, 600, cue === Cue.Finisher ? 1650 : 990, 0.26, 0.29)
      break
    case special:
      slam(0, 84, 1.16)
      grit(0.02, 0.19, 4100, 490, 0.7)
      break
    case special + 1:
      note(0, 1800, 145, 0.23, 0.46)
      grit(0.01, 0.28, 8000, 2200, 0.77, 0.002, 4, 0.86)
      break
    case special + 2:
      slam(0, 70, 1.21)
      clang(0.022, 422, 0.78)
      break
    case special + 3:
      for (let j = 0; j < 5; j++) clang(j * 0.041, 746 + j * 118, 0.31)
      break
    case Cue.ItemHit:
      slam(0, 111, 1.1)
      clang(0.012, 609, 0.54)
      break
    case Cue.Down:
      slam(0, 83, 1.2)
      clang(0.033, 362, 0.44)
      slam(0.215, 112, 0.68)
      clang(0.29, 544, 0.32)
      clang(0.47, 421, 0.24)
      clang(0.6, 520, 0.12)
      grit(0.126, 1.25, 5100, 630, 0.72, 0.095, 2.75, 0.48)
      grit(0.19, 1.16, 1160, 196, 0.85, 0.21, 2.56, 0.42)
      note(0.17, 725, 122, 0.81, 0.115, 3)
      break
    case Cue.Skid:
      grit(0, 0.6, 7300, 1540, 0.49, 0.026, 3.5, 0.36)
      note(0.06, 1270, 595, 0.36, 0.092)
      break
    case Cue.SlideOut:
      grit(0, 0.7, 1700, 4200, 0.64, 0.02, 3.6, 0.57)
      break
    case Cue.PoliceHit:
      slam(0, 110, 0.97)
      clang(0.031, 570, 0.41)
      break
    case Cue.Siren:
      note(0, 620, 905, 0.25, 0.19, 1.75)
      note(0.19, 915, 564, 0.32, 0.18, 1.72)
      break
    case Cue.Escape:
      note(0, 440, 587, 0.26, 0.24)
      note(0.094, 587, 880, 0.28, 0.21)
      break
    case Cue.Bump:
      slam(0, 95, 0.64)
      grit(0.04, 0.32, 1700, 710, 0.65)
      break
    case Cue.Block:
      clang(0, 825, 0.6)
      note(0.018, 1370, 285, 0.27, 0.31)
      break
    case Cue.Shield:
      note(0, 320, 1020, 0.46, 0.21)
      clang(0.1, 1015, 0.33)
      break
    case Cue.Boost:
      grit(0, 0.75, 860, 5800, 0.99, 0.2, 3.4)
      note(0, 109, 468, 0.59, 0.25)
      break
    case Cue.SpikesHit:
      for (let i = 0; i < 4; i++) grit(i * 0.046, 0.17, 6000, 550, 0.72, 0.063)
      slam(0, 193, 0.75)
      break
    case Cue.Chase:
      note(0, 580, 1260, 0.18, 0.28)
      note(0.16, 580, 1260, 0.18, 0.28)
      grit(0.04, 0.69, 300, 5600, 0.86, 0.14, 2.1)
      break
    case Cue.ChaseLost:
      note(0, 740, 210, 0.31, 0.2)
      break
    case Cue.ChaseHit:
      slam(0, 100, 1)
      note(0.06, 310, 44, 0.64, 0.5)
      grit(0.03, 0.71, 5600, 90, 0.78, 0.23)
      break
    case Cue.NovaHit:
      slam(0, 88, 1)
      grit(0.01, 0.62, 4700, 110, 0.92, 0.18)
      break
    case Cue.FrostHit:
      for (let i = 0; i < 6; i++) note(i * 0.036, 1900 + i * 215, 580, 0.32, 0.22)
      break
    case Cue.Spikes:
    case Cue.Nova:
    case Cue.Frost:
      note(0, 810, 240, 0.25, 0.5)
      note(0.09, 415, 140, 0.33, 0.32)
      break
    case Cue.PulseHit:
      slam(0, 152, 0.84)
      break
    case Cue.Pulse:
      note(0, 1260, 67, 0.62, 0.32, 2.85)
      grit(0, 0.6, 3700, 260, 0.86, 0.058)
      break
    default: {
      const notes =
        cue === Cue.Restore ? [440, 554, 659, 880] : cue === checkpoint ? [392, 587, 784] : [729, 1093]
      notes.forEach((hz, i) => {
        note(i * 0.095, hz * 0.95, hz, 0.35, 0.32)
        note(i * 0.095, hz * 2, hz * 2, 0.24, 0.098)
      })
    }
  }
  for (let i = 0; i < data.length; i++) data[i] = Math.tanh(data[i] * 1.55)
  return out
}

export class Impacts {
  private bank = new Map<number, AudioBuffer>()
  private playing = new Set<AudioBufferSourceNode>()
  private tick = -1
  private stage = -1
  constructor(
    private ctx: AudioContext,
    private bus: AudioNode,
    private duck: () => void,
  ) {
    // Prepare short effects one at a time between frames. An immediate
    // audition can still request a sample synchronously on the first click.
    let kind = 1
    const warm = () => {
      if (this.ctx.state === 'closed') return
      if (!this.bank.has(kind)) this.bank.set(kind, sample(this.ctx, kind))
      if (++kind <= special + 3) queue()
    }
    const queue = () => {
      if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(warm, { timeout: 130 })
      else window.setTimeout(warm, 55)
    }
    queue()
  }
  stop() {
    for (const source of this.playing) source.stop()
    this.playing.clear()
  }
  sound(kind: number, volume = 0.86, pan = 0, delay = 0) {
    let buffer = this.bank.get(kind)
    if (!buffer) {
      buffer = sample(this.ctx, kind)
      this.bank.set(kind, buffer)
    }
    const src = this.ctx.createBufferSource(),
      gain = this.ctx.createGain()
    src.buffer = buffer
    gain.gain.value = volume
    const stereo = this.ctx.createStereoPanner?.()
    if (stereo) {
      stereo.pan.value = pan
      src.connect(gain).connect(stereo).connect(this.bus)
    } else src.connect(gain).connect(this.bus)
    this.playing.add(src)
    src.onended = () => this.playing.delete(src)
    src.start(this.ctx.currentTime + delay)
  }
  play(f: Frame, seat: number, on: boolean) {
    const me = f.riders[seat]
    if (!me || this.tick === f.tick) return
    const last = f.tick < this.tick ? -1 : this.tick
    this.tick = f.tick
    const stage = sectionAt(me.s)
    if (on && last >= 0 && stage > this.stage) this.sound(checkpoint, 0.52)
    this.stage = stage
    if (!on) return
    let ambient = 0
    let pulse = false
    for (const e of f.events) {
      if (e.tick <= last || e.kind === Cue.Duel) continue
      const near = f.riders[e.actor]
      const own = e.actor === seat || e.target === seat
      if (!near) continue
      const d = Math.hypot(near.rs - me.rs, near.rx - me.rx)
      if (!own && (d > 23 || ambient++ >= 4 || e.kind === Cue.Pickup)) continue
      // One local pulse can hit an entire pack on the same tick.
      if (e.kind === Cue.PulseHit && e.actor === seat) {
        if (pulse) continue
        pulse = true
      }
      const hit =
        (e.kind >= Cue.PunchHit && e.kind <= Cue.Down) ||
        (e.kind >= Cue.PulseHit && e.kind <= Cue.Bump) ||
        (e.kind >= Cue.SpikesHit && e.kind <= Cue.FrostHit) ||
        e.kind === Cue.PoliceHit
      if (own && hit) this.duck()
      const level = own ? (hit ? 0.92 : 0.78) : 0.34 / (1 + d * 0.16)
      const pan = Math.max(-0.72, Math.min(0.72, (near.rx - me.rx) * 0.135))
      const role = Math.floor(near.kit / 3)
      this.sound(
        e.kind === Cue.ItemHit && role ? special + role - 1 : e.kind,
        level,
        pan,
        e.kind === Cue.Down ? 0.07 : 0,
      )
    }
  }
}
