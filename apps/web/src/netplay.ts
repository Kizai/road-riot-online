import type { Engine, Rider } from './state'

const step = 1000 / 30
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
type Command = { seq: number; mask: number; at: number }

// All clocks are client-local, in milliseconds. A packet is a key state,
// not a physics tick. Several transitions can be acknowledged by one step.
export class NetPlay {
  private sent: Command[] = []
  private ack: Command | undefined
  private inputOrigin: number | undefined
  private arrivalOrigin = 0
  private lastTick = -1
  private lastAt = 0
  private jitter = 0
  private interval = 1
  private response = 0
  private shown: Rider | undefined
  private lastDraw = 0
  private data?: Float32Array
  private lead = 0

  sentInput(seq: number, mask: number, at: number) {
    this.sent.push({ seq, mask, at })
    if (this.sent.length > 48) this.sent.shift()
  }

  receive(tick: number, player: Rider, now: number) {
    const gap = tick - this.lastTick
    const reset = this.lastTick < 0 || gap <= 0 || gap > 15 || now - this.lastAt > 500
    const origin = now - tick * step
    if (reset) {
      this.shown = undefined
      this.arrivalOrigin = origin
      this.inputOrigin = undefined
      this.jitter = 0
      this.response = 0
      this.ack = undefined
      this.interval = 1
    } else {
      const error = origin - this.arrivalOrigin
      // Follow clock drift but don't move the race backwards on a slow frame.
      this.arrivalOrigin += clamp(error * 0.08, -1.5, 1.5)
      this.jitter += 0.12 * (Math.min(90, Math.abs(now - this.lastAt - gap * step)) - this.jitter)
      if (gap <= 2) this.interval += 0.15 * (gap - this.interval)
    }
    this.lastTick = tick
    this.lastAt = now
    while (this.sent.length && this.sent[0].seq <= (player.ack ?? 0)) {
      const cmd = this.sent.shift()!
      if (cmd.seq !== player.ack) continue
      this.ack = cmd
      const delay = now - cmd.at
      if (delay > 500) continue
      this.response = this.response ? this.response + 0.12 * (delay - this.response) : delay
      // The last input sampled by a tick is up to one send period old.
      const estimate = cmd.at + step / 2 - tick * step
      if (this.inputOrigin === undefined) this.inputOrigin = estimate
      else this.inputOrigin += clamp((estimate - this.inputOrigin) * 0.12, -2, 2)
    }
    if (player.mode !== 'ride') this.shown = undefined
    return reset
  }

  private get buffer() {
    return clamp(this.interval + 0.1 + (1.35 * this.jitter) / step, 1.1, 3.5)
  }

  playback(now: number, previous: number) {
    return Math.max(previous, Math.min(this.lastTick, (now - this.arrivalOrigin) / step - this.buffer))
  }

  stats() {
    return {
      ackMs: Math.round(this.response),
      jitterMs: Math.round(this.jitter),
      bufferMs: Math.round(this.buffer * step),
      predictionMs: Math.round(this.lead),
      ageMs: Math.max(0, Math.round(performance.now() - this.lastAt)),
    }
  }

  // Rebuild the short unconfirmed interval from an immutable server snapshot.
  // Stop after a network stall. Never predict inventory, collisions or race results.
  private predict(sim: Engine, p: Rider, now: number, held: number) {
    const start =
      this.inputOrigin === undefined
        ? (this.sent[0]?.at ?? this.lastAt)
        : Math.min(this.lastAt, this.inputOrigin + this.lastTick * step)
    if (this.shown && this.lastDraw >= this.lastAt + 120) return this.shown
    this.lead = clamp(now - start, 0, Math.min(300, Math.max(120, this.lastAt - start + 120)))
    const count = this.lead / step
    sim.predict_reset(p.s, p.x, p.v, p.lean, p.boost, p.skid, p.risk, p.air, p.vy)
    const ptr = sim.predict_ptr()
    if (!this.data || this.data.buffer !== sim.memory.buffer)
      this.data = new Float32Array(sim.memory.buffer, ptr, 4)
    const a = this.data
    let mask = this.ack?.mask ?? 0,
      index = 0
    let s = p.s,
      x = p.x,
      v = p.v,
      lean = p.lean
    for (let i = 0; i < count; i++) {
      const until = Math.min(now, start + (i + 1) * step)
      while (index < this.sent.length && this.sent[index].at <= until) mask = this.sent[index++].mask
      sim.predict_step(i + 1 >= count ? held : mask)
      sim.predict_ptr()
      const t = Math.min(1, count - i)
      s += (a[0] - s) * t
      x += (a[1] - x) * t
      v += (a[2] - v) * t
      lean += (a[3] - lean) * t
    }
    // Reconcile in the moving frame so small quantization and ACK differences
    // don't become alternating stopped and double-speed frames at highway speeds.
    const prev = this.shown
    const dt = (Math.min(now, this.lastAt + 120) - this.lastDraw) / 1000
    if (prev && dt > 0 && dt < 0.15 && Math.abs(s - prev.s) < 12 && Math.abs(x - prev.x) < 1.8) {
      const distance = (prev.v + v) * 0.5 * dt
      const error = s - prev.s - distance
      const correction = error * (1 - Math.exp(-dt * 11))
      s = prev.s + distance + clamp(correction, -distance, Math.max(0.03, distance * 0.4))
      x = prev.x + (x - prev.x) * (1 - Math.exp(-dt * 43))
    }
    this.lastDraw = Math.min(now, this.lastAt + 120)
    return (this.shown = { ...p, s, rs: s, x, rx: x, v, rv: v, lean })
  }

  project(sim: Engine, me: Rider, now: number, held: number, tick: number) {
    if (me.mode !== 'ride' || this.lastTick < 0) {
      this.shown = undefined
      this.lead = 0
      return undefined
    }
    const rider = this.predict(sim, me, now, held)
    // Bring moving neighbours forward by the same time, keeping pairs
    // together even while their steering is buffered and interpolated.
    const seconds = clamp(this.lead + (this.lastTick - tick) * step, 0, 300) / 1000
    return { rider, seconds }
  }
}
