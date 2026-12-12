import type { Frame, Rider } from './state'
import { onFootStride } from './models'

const gears = [15, 24, 34, 44, 53, 62] // shift speeds (m/s)
const clamp = (x: number) => Math.min(1, Math.max(0, x))
const glide = (p: AudioParam | undefined, value: number, t: number, tau = 0.04) =>
  p?.setTargetAtTime(value, t, tau)

// A cycle is two crank revolutions. The 270°/450° firing intervals give the
// twin its uneven beat. Pipe resonances decay in *seconds*, independently of
// crank speed, so an idle needs its own recording instead of a slowed redline.
function exhaustLoop(ctx: AudioContext, rpm: number) {
  const rate = 24000
  const cycle = Math.round((120 * rate) / rpm)
  const buffer = ctx.createBuffer(1, cycle * 12, rate)
  const samples = buffer.getChannelData(0)
  const tau = Math.PI * 2
  const rev = rpm / 10500
  let seed = 6901
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) | 0) / 2147483648
  for (let c = 0; c < 12; c++) {
    for (const phase of [0, 0.375]) {
      const start = Math.round((c + phase + 0.006 * random()) * cycle)
      const level = (phase ? 0.84 : 1) * (1 + 0.11 * random())
      const pitch = (phase ? 1.04 : 0.97) + 0.025 * random()
      let hiss = 0
      for (let i = 0; i < Math.min(1440, cycle * 2); i++) {
        const u = i / cycle,
          t = i / rate
        const f = tau * t * pitch
        hiss += 0.45 * (random() - hiss)
        // Exhaust pressure, hot gas ringing in the headers, then valve noise.
        const stroke = Math.sin(tau * u * 2.84) * Math.exp(-5.2 * u)
        const pipe = Math.sin(f * (201 + 62 * rev + 43 * Math.exp(-230 * t))) * Math.exp(-112 * t)
        const bark = Math.sin(f * (418 + 55 * rev + 115 * Math.exp(-360 * t))) * Math.exp(-175 * t)
        const rasp = (0.48 * Math.sin(733 * f) + 0.26 * Math.sin(1282 * f) + hiss) * Math.exp(-318 * t)
        const pressure =
          stroke * (0.22 + 0.67 * rev) +
          (0.85 - 0.46 * rev) * pipe +
          (0.85 - 0.35 * rev) * bark +
          (0.98 + 0.68 * rev) * rasp
        const index = (start + i + samples.length) % samples.length
        samples[index] += pressure * level
      }
    }
  }
  // Remove DC and match the energy of the different speed ranges. The race
  // mix controls volume with throttle, rather than letting RPM decide it.
  let mean = 0
  for (let i = 0; i < samples.length; i++) {
    samples[i] = Math.tanh(samples[i] * 1.58)
    mean += samples[i] / samples.length
  }
  let power = 0
  for (let i = 0; i < samples.length; i++) {
    samples[i] -= mean
    power += samples[i] ** 2
  }
  const scale = 0.36 / Math.sqrt(power / samples.length)
  for (let i = 0; i < samples.length; i++) samples[i] *= scale
  return { buffer, rpm: (120 * rate) / cycle }
}

// Keep the four loops crank-synchronous. Crossfading neighbouring speed bands
// preserves the growl in the midrange while the firing rate follows road speed.
function engineVoice(ctx: AudioContext, destination: AudioNode, bank: ReturnType<typeof exhaustLoop>[]) {
  const exhaust = ctx.createBiquadFilter()
  exhaust.type = 'lowpass'
  exhaust.Q.value = -0.8
  exhaust.frequency.value = 850
  const level = ctx.createGain()
  level.gain.value = 0
  exhaust.connect(level).connect(destination)
  const at = ctx.currentTime
  const layers = bank.map(({ buffer, rpm }) => {
    const source = ctx.createBufferSource(),
      blend = ctx.createGain()
    blend.gain.value = 0
    source.buffer = buffer
    source.loop = true
    source.playbackRate.value = 1400 / rpm
    source.connect(blend).connect(exhaust)
    source.start(at)
    return { source, weight: blend.gain, rpm }
  })
  function rev(t: number, rpm: number, volume: number, power: boolean, shifting = false) {
    const tau = shifting ? 0.023 : 0.056
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i],
        next = layers[i + 1],
        prev = layers[i - 1]
      const weight = clamp(
        rpm < layer.rpm
          ? prev
            ? (rpm - prev.rpm) / (layer.rpm - prev.rpm)
            : 1
          : next
            ? (next.rpm - rpm) / (next.rpm - layer.rpm)
            : 1,
      )
      glide(layer.source.playbackRate, rpm / layer.rpm, t, tau)
      glide(layer.weight, weight * (1 + 0.52 * (1 - weight)), t, tau)
    }
    glide(exhaust.frequency, (power ? 1440 : 790) + rpm * 0.145, t, 0.045)
    // Mono centre compensation, matching the left/right spatial voices.
    glide(level.gain, volume * 0.707, t, shifting ? 0.013 : volume === 0 ? 0.095 : 0.035)
  }
  function end(t: number) {
    for (const { source } of layers) source.stop(t)
  }
  function fade() {
    level.gain.cancelScheduledValues(ctx.currentTime)
    glide(level.gain, 0, ctx.currentTime, 0.006)
  }
  return { rev, end, fade }
}

function makeMix(ctx: AudioContext, output: AudioNode) {
  // Only this branch is faded on pause. Other users of the context stay audible.
  const master = ctx.createGain()
  master.gain.value = 0
  const compressor = ctx.createDynamicsCompressor()
  compressor.threshold.value = -13
  compressor.knee.value = 10
  compressor.ratio.value = 5
  compressor.attack.value = 0.003
  compressor.release.value = 0.16
  const duck = ctx.createGain()
  master.connect(compressor).connect(duck).connect(output)
  const bank = [1500, 3300, 5900, 9300].map((rpm) => exhaustLoop(ctx, rpm))
  const motor = engineVoice(ctx, master, bank)
  // A separate voice shares the engine samples and compressor without
  // reopening paused traffic or sirens. Schedule on the audio clock.
  function preview() {
    const voice = engineVoice(ctx, compressor, bank)
    const now = ctx.currentTime
    voice.rev(now, 1430, 0.51, false)
    voice.rev(now + 0.22, 2700, 0.63, true)
    voice.rev(now + 0.32, 4300, 0.68, true)
    voice.rev(now + 0.43, 6100, 0.71, true)
    voice.rev(now + 0.57, 8050, 0.72, true)
    voice.rev(now + 0.71, 9370, 0.7, true)
    voice.rev(now + 0.79, 6900, 0.36, false, true)
    voice.rev(now + 0.9, 4540, 0.48, false)
    voice.rev(now + 1.03, 2900, 0.44, false)
    voice.rev(now + 1.19, 1450, 0.42, false)
    voice.rev(now + 1.32, 1400, 0, false)
    voice.end(now + 1.58)
    return voice.fade
  }
  const noise = ctx.createBuffer(1, 2 * ctx.sampleRate, ctx.sampleRate)
  const data = noise.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1

  function channel() {
    const level = ctx.createGain()
    const pan = ctx.createStereoPanner?.()
    level.gain.value = 0
    if (pan) level.connect(pan).connect(master)
    else level.connect(master)
    return { level, pan: pan?.pan }
  }
  function loop(buffer: AudioBuffer, type: BiquadFilterType, q: number) {
    const voice = channel(),
      source = ctx.createBufferSource(),
      filter = ctx.createBiquadFilter()
    source.buffer = buffer
    source.loop = true
    filter.type = type
    filter.Q.value = q
    source.connect(filter).connect(voice.level)
    source.start(0, Math.random() * buffer.duration)
    return { gain: voice.level.gain, pan: voice.pan, rate: source.playbackRate, hz: filter.frequency }
  }
  function tone(type: OscillatorType) {
    const voice = channel(),
      osc = ctx.createOscillator()
    osc.type = type
    osc.connect(voice.level)
    osc.start()
    return { gain: voice.level.gain, pan: voice.pan, hz: osc.frequency }
  }
  const engine = bank[2].buffer
  const others = [loop(engine, 'lowpass', 0), loop(engine, 'lowpass', 0)]
  const intake = loop(noise, 'bandpass', 1.9),
    wind = loop(noise, 'bandpass', 0.65)
  const rubber = loop(noise, 'bandpass', 0.9),
    pass = loop(noise, 'bandpass', 0.75)
  const drive = tone('triangle'),
    exhaust = tone('triangle'),
    siren = tone('triangle')

  // One-shot voices fall silent at the end of their envelope and release their source.
  function burst(
    type: 'noise' | 'sine' | 'triangle',
    start: number,
    end: number,
    volume: number,
    length: number,
    side = 0,
    delay = 0,
    attack = 0.005,
    hold = 0,
  ) {
    const t = ctx.currentTime + delay
    const { level, pan } = channel()
    if (pan) pan.value = side
    level.gain.setValueAtTime(0, t)
    level.gain.linearRampToValueAtTime(volume, t + attack)
    level.gain.setValueAtTime(volume, t + attack + hold)
    level.gain.exponentialRampToValueAtTime(0.0001, t + length)
    let pitch: AudioParam, source: AudioScheduledSourceNode
    if (type === 'noise') {
      const buffer = ctx.createBufferSource(),
        filter = ctx.createBiquadFilter()
      buffer.buffer = noise
      filter.type = 'bandpass'
      filter.Q.value = 0.85
      buffer.connect(filter).connect(level)
      buffer.start(t, Math.random())
      source = buffer
      pitch = filter.frequency
    } else {
      const osc = ctx.createOscillator()
      osc.type = type
      osc.connect(level)
      osc.start(t)
      source = osc
      pitch = osc.frequency
    }
    pitch.setValueAtTime(start, t)
    pitch.exponentialRampToValueAtTime(end, t + length)
    source.stop(t + length)
  }
  function knock(low: number, high: number, volume: number, length: number, side = 0, delay = 0) {
    burst('sine', low, low * 0.38, volume, length, side, delay)
    burst('noise', high, high * 0.48, volume * 1.65, length * 0.83, side, delay)
  }
  return {
    ctx,
    volume: master.gain,
    motor,
    others,
    intake,
    drive,
    wind,
    rubber,
    pass,
    exhaust,
    siren,
    knock,
    duck: duck.gain,
    preview,
    burst,
  }
}
type Mix = ReturnType<typeof makeMix>

export class RaceAudio {
  enabled = true
  lastError = ''
  private ctx?: AudioContext
  private bus?: GainNode
  private mix?: Mix
  private active = false
  private gear = 0
  private shiftUntil = 0
  private lastTime = -1
  private lastTick = -1
  private lastMode = ''
  private load = false
  private openedAt = 0
  private cancelPreview?: () => void
  private nextStep = 0
  private nextHorn = 0
  private nextPop = 0
  private foot = 1
  private gripped = false

  get context(): AudioContext | undefined {
    return this.ctx
  }
  get output() {
    return this.bus
  }
  get running(): boolean {
    return this.ctx?.state === 'running'
  }

  private report(error: unknown) {
    this.lastError = error instanceof Error ? error.message : String(error)
  }
  unlock(): void {
    try {
      if (!this.ctx || this.ctx.state === 'closed') {
        const Audio =
          globalThis.AudioContext ??
          (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Audio) throw Error('当前浏览器不支持 Web Audio')
        this.ctx = new Audio()
        this.bus = this.ctx.createGain()
        this.bus.gain.value = 0.76
        // Preserve headroom when a kick, engine and collision coincide.
        const guard = this.ctx.createWaveShaper()
        const curve = new Float32Array(2049)
        for (let i = 0; i < curve.length; i++) {
          const x = i / 1024 - 1
          curve[i] =
            Math.abs(x) < 0.65 ? x : Math.sign(x) * (0.65 + 0.29 * Math.tanh((Math.abs(x) - 0.65) / 0.29))
        }
        guard.curve = curve
        this.bus.connect(guard).connect(this.ctx.destination)
        this.mix = undefined
        this.active = false
        document.addEventListener('visibilitychange', this.visibility)
      }
      const ctx = this.ctx
      this.lastError = ''
      // Resume directly in the gesture handler before any asynchronous game setup.
      if (ctx.state !== 'running') {
        void ctx.resume().catch((error) => this.report(error))
        const silent = ctx.createBufferSource()
        silent.buffer = ctx.createBuffer(1, 1, ctx.sampleRate)
        silent.connect(ctx.destination)
        silent.start()
      }
      this.mix ??= makeMix(ctx, this.bus!)
    } catch (error) {
      this.report(error)
    }
  }

  private visibility = () => {
    if (document.hidden) this.stop()
    else if (this.ctx && !this.running) this.unlock()
  }

  mute(value: boolean): void {
    this.enabled = !value
    if (value) this.stop()
    else this.unlock()
  }
  preview(): void {
    if (!this.enabled || this.active || document.hidden) return
    this.unlock()
    this.cancelPreview?.()
    this.cancelPreview = this.mix?.preview()
  }

  duck(): void {
    if (!this.mix || !this.active) return
    const { ctx, duck } = this.mix
    const t = ctx.currentTime
    duck.cancelScheduledValues(t)
    glide(duck, 0.39, t, 0.005)
    glide(duck, 1, t + 0.105, 0.078)
  }

  private stopPreview() {
    this.cancelPreview?.()
    this.cancelPreview = undefined
  }

  stop(): void {
    this.stopPreview()
    if (!this.mix || !this.active) return
    this.active = false
    glide(this.mix.volume, 0, this.mix.ctx.currentTime, 0.01)
  }

  play(frame: Frame, seat: number, mask: number): void {
    this.stopPreview()
    const r = frame.riders[seat]
    if (
      !this.enabled ||
      !r ||
      document.hidden ||
      frame.done ||
      ['finish', 'busted', 'retired'].includes(r.mode)
    ) {
      this.stop()
      return
    }
    if (!this.mix || !this.running) return
    const m = this.mix,
      t = m.ctx.currentTime
    if (!this.active || frame.tick < this.lastTick) {
      this.active = true
      this.lastTime = -1
      this.lastMode = r.mode
      this.load = false
      this.gear = 0
      this.shiftUntil = this.nextStep = this.nextHorn = this.nextPop = t
      glide(m.volume, 0.87, t, 0.022)
      if (frame.tick < 12 && this.lastTick !== frame.tick) {
        m.knock(92, 700, 0.34, 0.26, 0, 0.04)
        m.burst('triangle', 85, 185, 0.19, 0.36, 0, 0.08, 0.055)
      }
    }
    if (t - this.lastTime < 0.014 && this.lastTick === frame.tick) return
    this.motor(m, r, mask, t)
    this.nearby(m, frame, r, t)
    this.steps(m, r, t)
    this.lastTime = t
    this.lastTick = frame.tick
    this.lastMode = r.mode
  }

  private motor(m: Mix, r: Rider, mask: number, t: number) {
    const riding = r.mode === 'ride',
      speed = Math.max(0, r.v)
    const throttle = riding && (mask & 3) === 1
    const gear = this.gear
    while (this.gear < gears.length - 1 && speed > gears[this.gear]) this.gear++
    while (this.gear > 0 && speed < gears[this.gear - 1] * 0.83) this.gear--
    const rev = clamp(speed / gears[this.gear])
    if (riding && gear !== this.gear && this.lastMode === 'ride' && t - this.lastTime < 0.1) {
      this.shiftUntil = t + 0.105
      m.knock(123, 1120, 0.25, 0.1)
      if (gear < this.gear && throttle) {
        m.knock(168, 1850, 0.34, 0.16, -0.08, 0.042)
        m.knock(105, 715, 0.19, 0.13, 0.1, 0.106)
      }
    }
    if (throttle && !this.load && speed < 2 && t >= this.nextPop) {
      m.knock(98, 560, 0.26, 0.22)
      m.burst('noise', 500, 1690, 0.28, 0.31, 0, 0, 0.06)
      this.nextPop = t + 0.45
    } else if (this.load && !throttle && riding && rev > 0.58 && t >= this.nextPop) {
      m.knock(162, 1080, 0.27, 0.19, 0, 0.052)
      this.nextPop = t + 0.42
    }
    if (throttle && !this.load) this.openedAt = t
    this.load = throttle
    const shifting = t < this.shiftUntil
    const power = throttle && !shifting
    // Brief clutch flare on a standing start, a dry ignition cut when shifting,
    // and a short overrun when the rider rolls off the throttle.
    const clutch = power ? (1390 + 1220 * Math.exp(-5 * (t - this.openedAt))) * (1 - rev) ** 2 : 0
    const flutter = Math.sin(31 * t) * 44 + Math.sin(13 * t) * 28
    const rpm = 1420 + 8900 * rev + clutch + flutter + (power ? 220 : 0)
    const volume = !riding ? 0 : shifting ? 0.19 : power ? 0.77 + 0.05 * rev : 0.52 - 0.09 * rev
    m.motor.rev(t, rpm, volume, power, shifting)
    // The drive whine and airbox sit above the exhaust on small speakers.
    glide(m.drive.hz, rpm / 30, t, 0.055)
    glide(m.drive.gain, riding ? (power ? 0.065 : 0.037) : 0, t)
    glide(m.intake.hz, 390 + rev * 1470, t)
    glide(m.intake.gain, riding ? (power ? 0.21 : 0.045) * (0.5 + rev) : 0, t)
    const airflow = clamp(Math.abs(r.rv) / 61)
    glide(m.wind.hz, 240 + 590 * airflow, t)
    glide(m.wind.gain, 0.3 * airflow ** 1.55 + (riding && Math.abs(r.x) > 8 ? 0.22 * airflow : 0), t)
    const braking = riding && (mask & 2) !== 0
    const scrub = riding ? clamp((Math.abs(r.lean) - 0.72) / 0.28) * airflow : 0
    glide(m.rubber.pan, r.lean * 0.25, t)
    glide(m.rubber.hz, braking ? 1380 : 905, t)
    glide(m.rubber.gain, braking ? 0.31 * airflow : 0.16 * scrub, t)
  }

  private nearby(m: Mix, frame: Frame, r: Rider, t: number) {
    // Two independent engines, one per side. Voice cost stays fixed for a 32-rider grid.
    const nearest: (Rider | undefined)[] = [undefined, undefined]
    const distance = [45, 45]
    for (const p of frame.riders) {
      if (p.id === r.id) continue
      const ds = p.s - r.rs,
        dx = p.x - r.rx,
        d = Math.hypot(ds, dx, 1)
      const index = dx < 0 ? 0 : 1
      if (p.mode === 'ride' && d < distance[index]) {
        distance[index] = d
        nearest[index] = p
      }
    }
    for (let index = 0; index < 2; index++) {
      const voice = m.others[index]
      const d = distance[index]
      const gain = (1 - d / 45) / (1 + d / 7)
      glide(voice.gain, gain * (r.mode === 'ride' ? 0.24 : 0.37), t, 0.066)
      const p = nearest[index]
      if (!p) continue
      const dx = p.x - r.rx,
        ds = p.s - r.rs
      const ratio = 343 / (343 + ((p.v - r.rv) * ds) / d)
      const limit = gears.find((n) => n >= p.v) ?? 62
      const rpm = (1420 + (8750 * p.v) / limit) * (1 + ((p.id % 7) - 3) * 0.012)
      glide(voice.rate, (rpm / 5900) * ratio, t, 0.07)
      glide(voice.pan, dx / Math.hypot(dx, ds * 0.23, 1.3), t)
      glide(voice.hz, 520 + 1050 * gain, t)
    }
    let loudest = 0,
      pitch = 1,
      side = 0,
      motorHz = 150
    let police = 0,
      policePan = 0,
      policePitch = 1
    const pursuit = frame.riders.some((p) => p.police)
    for (const car of frame.traffic) {
      const ds = car.s - r.rs,
        dx = car.x - r.rx
      const d = Math.hypot(ds, dx, 2.5),
        dv = car.v - r.rv
      const doppler = 343 / (343 + (dv * ds) / d)
      const pan = dx / Math.hypot(dx, ds * 0.18, 1.5)
      if (car.kind === 'police' && pursuit) {
        police = ((r.police ? 1 : 0.5) * clamp(1 - d / 260)) / (1 + d / 56)
        policePan = pan
        policePitch = doppler
      } else if (
        car.kind !== 'police' &&
        t >= this.nextHorn &&
        Math.abs(dx) < 3.1 &&
        dv < -16 &&
        ds > 3 &&
        ds < -0.65 * dv
      ) {
        const hz = (car.kind === 'truck' ? 224 : 340) * doppler
        m.burst('triangle', hz, hz * 0.92, 0.17, 0.37, pan, 0, 0.016, 0.19)
        m.burst('triangle', hz * 1.24, hz * 1.13, 0.14, 0.36, pan, 0, 0.015, 0.18)
        this.nextHorn = t + 2.4
      }
      const gain = (clamp((62 - d) / 54) * clamp((Math.abs(dv) + 8) / 60)) / (1 + d / 10)
      if (gain > loudest) {
        loudest = gain
        side = pan
        pitch = doppler
        motorHz = car.kind === 'truck' ? 86 : 130 + Math.abs(car.v)
      }
    }
    glide(m.exhaust.pan, side, t)
    glide(m.exhaust.hz, motorHz * pitch, t, 0.025)
    glide(m.exhaust.gain, loudest * 0.24, t)
    glide(m.pass.pan, side, t)
    glide(m.pass.hz, 985 * pitch, t, 0.025)
    glide(m.pass.gain, loudest * 0.68, t, 0.025)
    glide(m.siren.pan, policePan, t)
    glide(m.siren.hz, (665 + Math.sin(t * 4.2) * 188) * policePitch, t)
    glide(m.siren.gain, 0.2 * police, t, 0.11)
  }

  private steps(m: Mix, r: Rider, t: number) {
    if (r.mode !== 'lift') this.gripped = false
    if (r.mode === 'lift' && r.phase >= 0.36 && !this.gripped) {
      this.gripped = true
      m.knock(208, 1700, 0.18, 0.17)
    } else if (r.mode === 'push' && this.lastMode === 'lift') {
      m.knock(125, 880, 0.24, 0.19)
    } else if (r.mode === 'ride' && this.lastMode === 'push') {
      m.knock(95, 640, 0.32, 0.3)
    }
    const running = r.mode === 'run'
    if (r.mode !== this.lastMode) this.nextStep = t
    if (
      (running || (r.mode === 'push' && (r.v < 0 || r.phase < 0.46))) &&
      Math.abs(r.rv) > 0.5 &&
      t >= this.nextStep
    ) {
      this.foot *= -1
      m.knock(106 + this.foot * 9, 1440, 0.22, 0.18, this.foot * 0.15)
      this.nextStep = t + (running ? onFootStride(r.rv) * 0.5 : 1.06) / Math.abs(r.rv)
    }
  }
}
