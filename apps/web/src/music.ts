// Original 148 BPM score. Short, generated instrument samples are shared by
// the sequencer. All note starts are scheduled against the Web Audio clock.
const stepDuration = 60 / 148 / 4
const tau = Math.PI * 2
const pitch = (semitones: number) => 2 ** (semitones / 12)
const saw = (phase: number) => phase - Math.floor(phase) - 0.5

function instruments(ctx: AudioContext) {
  let seed = 17
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) | 0) / 2147483648
  const sample = (seconds: number, wave: (t: number, n: number) => number) => {
    const hz = 32000,
      buffer = ctx.createBuffer(1, Math.ceil(hz * seconds), hz)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) {
      const t = i / hz
      data[i] = wave(t, rand()) * Math.min(1, 1200 * t, 100 * (seconds - t))
    }
    return buffer
  }
  const kick = sample(0.44, (t, n) =>
    Math.tanh(
      Math.sin(tau * (52 * t + 2.72 * (1 - Math.exp(-67 * t)))) * 2.8 * Math.exp(-12 * t) +
        0.45 * n * Math.exp(-270 * t),
    ),
  )
  let smooth = 0,
    bottom = 0
  const snare = sample(0.37, (t, n) => {
    smooth += 0.67 * (n - smooth)
    bottom += 0.23 * (smooth - bottom)
    const body = Math.sin(tau * (181 * t + 1.3 * (1 - Math.exp(-60 * t))))
    const slap = (smooth - bottom) * (1 + Math.exp(-((t - 0.018) ** 2) * 21000))
    return Math.tanh(1.6 * body * Math.exp(-26 * t) + 3.5 * slap * Math.exp(-13 * t))
  })
  let last = 0
  const brass = sample(1.68, (t, n) => {
    const h = n - last
    last = n
    const clang =
      Math.sin(tau * t * 3627) * Math.sin(tau * t * 5913) +
      Math.sin(tau * t * 6119) * Math.sin(tau * t * 8484)
    return (0.56 * h + 0.14 * clang) * Math.exp(-3.5 * t)
  })
  // D2 bass. A fast pitch drop and a moving cutoff give the attack some bite.
  let bassFilter = 0
  const bass = sample(0.75, (t) => {
    const f = 73.416 * t + 0.065 * (1 - Math.exp(-142 * t))
    const raw = Math.tanh(
      1.4 * Math.sin(tau * f) + 0.6 * saw(2.01 * f) + 0.46 * saw(0.994 * f) + 0.37 * Math.sin(0.5 * tau * f),
    )
    bassFilter += (raw - bassFilter) * (0.058 + 0.34 * Math.exp(-13 * t))
    return bassFilter
  })
  function rhythm(detune: number) {
    let hi = 0,
      lo = 0
    return sample(1.22, (t, n) => {
      const p = 146.83 * t * detune + 0.015 * Math.sin(tau * 5 * t) + 0.047 * (1 - Math.exp(-188 * t))
      const strings = saw(p) * 0.88 + saw(p * 1.498) + saw(p * 2.002) * 0.69 + 0.42 * Math.sin(tau * p)
      const grit = Math.tanh(3.2 * (strings + 0.32 * n * Math.exp(-44 * t)))
      hi += (grit - hi) * 0.43
      lo += (hi - lo) * 0.041
      return (hi - lo) * Math.exp(-1.55 * t)
    })
  }
  const left = rhythm(0.994),
    right = rhythm(1.006)
  const lead = sample(1.2, (t) => {
    const p = 293.66 * t + 0.045 * Math.sin(tau * 5.6 * t) * Math.min(t * 6, 1)
    return (
      (0.41 * Math.sin(tau * p) +
        0.25 * Math.sin(tau * p * 1.005) +
        0.23 * Math.sin(tau * 1.995 * p) +
        (0.3 * saw(p * 2.01) + 0.4 * saw(p)) * Math.exp(-4 * t)) *
      Math.exp(-1.98 * t)
    )
  })
  return { kick, snare, brass, bass, left, right, lead }
}

type Arrangement = 'menu' | 'race' | 'pause' | 'off'
const roots = [0, 0, -2, -2, -4, -4, -5, -2, 0, 0, 3, 3, -4, -4, -2, -2]
const riff = [0, 7, 10, 12, 14, 12, 10, 7, 5, 7, 10, 7, 5, 3, 2, -2]
const beats = [0, 3, 6, 8, 10, 14]
const pickup = [0, 2, 6, 9, 12, 14, 15]

export class Soundtrack {
  private kit: ReturnType<typeof instruments>
  private volume: GainNode
  private mix: DynamicsCompressorNode
  private echo: DelayNode
  private next = 0
  private step = 0
  private mode: Arrangement = 'off'
  private timer?: number
  constructor(
    private ctx: AudioContext,
    output: AudioNode,
  ) {
    this.kit = instruments(ctx)
    this.mix = ctx.createDynamicsCompressor()
    this.mix.threshold.value = -14
    this.mix.ratio.value = 4
    this.mix.attack.value = 0.002
    this.mix.release.value = 0.1
    this.volume = ctx.createGain()
    this.volume.gain.value = 0
    this.mix.connect(this.volume).connect(output)
    this.echo = ctx.createDelay(0.5)
    this.echo.delayTime.value = stepDuration * 3
    const send = ctx.createGain()
    send.gain.value = 0.23
    this.echo.connect(send)
    send.connect(this.echo)
    send.connect(this.mix)
  }

  set(mode: Arrangement) {
    if (this.mode === mode) return
    const t = this.ctx.currentTime
    this.mode = mode
    this.volume.gain.setTargetAtTime(
      { off: 0, menu: 0.46, race: 0.135, pause: 0.15 }[mode],
      t,
      mode === 'off' ? 0.012 : 0.07,
    )
    if (mode === 'off') {
      clearInterval(this.timer)
      this.timer = undefined
    } else if (!this.timer) {
      this.next = t + 0.006
      this.step -= this.step % 16
      this.schedule()
      this.timer = window.setInterval(() => this.schedule(), 55)
    }
  }
  private schedule() {
    const now = this.ctx.currentTime
    if (this.next < now) this.next = now + 0.005
    while (this.next < now + 0.245) {
      this.playStep(this.next, this.step++)
      this.next += stepDuration
    }
  }

  private note(
    sample: AudioBuffer,
    t: number,
    level: number,
    length: number,
    shift = 0,
    pan = 0,
    echo = false,
  ) {
    const voice = this.ctx.createBufferSource()
    voice.buffer = sample
    voice.playbackRate.value = pitch(shift)
    const gain = this.ctx.createGain(),
      stereo = this.ctx.createStereoPanner?.()
    if (stereo) stereo.pan.value = pan
    gain.gain.setValueAtTime(level, t)
    gain.gain.setValueAtTime(level, t + length * 0.72)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length)
    voice.connect(gain)
    const output = stereo ? gain.connect(stereo) : gain
    output.connect(this.mix)
    if (echo) output.connect(this.echo)
    voice.start(t)
    voice.stop(t + length + 0.005)
  }
  private playStep(t: number, i: number) {
    const k = this.kit,
      b = Math.floor(i / 16),
      s = i % 16,
      root = roots[b % 16]
    const race = this.mode === 'race'
    const fill = b % 4 === 3 && s >= 12
    const quiet = b % 32 >= 24 && b % 32 < 28
    if (s === 0 && b % 4 === 0) this.note(k.brass, t, 0.24, 1.18, -3, -0.33)
    if ((race && !quiet ? [0, 6, 8, 11] : [0, 8, 11]).includes(s) || (fill && s === 14))
      this.note(k.kick, t, 0.7, 0.34)
    if (s === 4 || s === 12 || (fill && s % 2 === 1))
      this.note(k.snare, t, s % 4 === 0 ? 0.54 : 0.27, 0.31, s % 4 === 0 ? 0 : 2, 0.09)
    if (s % 2 === 0 || (race && s === 15))
      this.note(k.brass, t, s % 4 === 2 ? 0.22 : 0.105, s === 14 ? 0.15 : 0.055, 2, -0.43)
    const pattern = b % 4 === 3 ? pickup : beats
    if (pattern.includes(s)) {
      const note = root + (fill && s === 15 ? 12 : 0)
      this.note(k.bass, t, 0.45, stepDuration * (s === 0 || s === 8 ? 2.8 : 1.8), note)
      if ((race && !quiet) || s === 0 || s === 8) {
        const duration = race ? (s === 0 || s === 8 ? 0.315 : 0.14) : 0.66
        const level = race ? 0.21 : 0.13
        this.note(k.left, t, level, duration, note, -0.78)
        this.note(k.right, t + 0.009, level, duration, note, 0.78)
      }
    }
    // Call and response, with a half-time middle eight.
    if ((!race || b % 8 >= 2) && (b % 2 === 0 ? [0, 6, 10, 14] : [2, 5, 8, 12]).includes(s)) {
      const note = riff[(Math.floor(s / 4) + 4 * (b % 4)) % 16]
      this.note(k.lead, t, 0.26, s === 0 || s === 8 ? 0.56 : 0.31, note, Math.sin(b) * 0.25, true)
    }
  }
}
