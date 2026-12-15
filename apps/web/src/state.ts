import simUrl from './sim.wasm?url'
export const UTILITY = 2048
export const ACTION_MASK = 16 | 32 | 64 | UTILITY
export type Vehicle = { id: number; s: number; x: number; v: number }
export type Rider = Vehicle & {
  kit: number
  lean: number
  mode: string
  rs: number
  rx: number
  rv: number
  stability: number
  action: string
  phase: number
  rank: number
  item: boolean
  power: number
  shield: number
  boost: number
  air: number
  vy: number
  skid: number
  risk: number
  police: boolean
  wanted: number
  custody: number
  back: boolean
  braking: boolean
  side: number
  finish: number
  ack?: number
}
export type Frame = {
  tick: number
  length: number
  done: boolean
  riders: Rider[]
  traffic: (Vehicle & { kind: string })[]
  items: { id: number; s: number; x: number; power: number }[]
  hazards: { id: number; s: number; x: number; power: number; ticks: number }[]
  walkers: { id: number; s: number; x: number; dir: number; down: number }[]
  events: RaceEvent[]
}
export interface RaceEvent {
  tick: number
  kind: number
  actor: number
  target: number
}
// Matches crates/sim/src/events.rs
export enum Cue {
  Punch = 1,
  Kick,
  Item,
  PunchHit,
  KickHit,
  ItemHit,
  Down,
  Pickup,
  Shield,
  Boost,
  Restore,
  Pulse,
  PulseHit,
  Block,
  Bump,
  Siren,
  PoliceHit,
  Escape,
  Skid,
  SlideOut,
  Spikes,
  Nova,
  Frost,
  SpikesHit,
  NovaHit,
  FrostHit,
  Detained,
  Duel,
  Double,
  Finisher,
  Counter,
  Chase,
  ChaseHit,
  ChaseLost,
}
export const flightTicks = 60
export function aheadOf(f: Frame, r: Rider) {
  return f.riders.find((t) => t.rank + 1 === r.rank && t.mode === 'ride' && t.s > r.s && t.s < f.length)
}
const modes = ['ride', 'fall', 'run', 'lift', 'push', 'busted', 'finish', 'retired']
const actions = ['', 'punch', 'kick', 'item']
const kinds = ['car', 'van', 'truck', 'police']

// Matches services/game/src/wire.rs. Each frame is independent of previous packets.
export function unpack(packet: ArrayBuffer, seat: number): Frame {
  const data = new DataView(packet)
  let offset = 0
  const byte = () => data.getUint8(offset++)
  const short = () => {
    offset += 2
    return data.getUint16(offset - 2, true)
  }
  const int = () => {
    offset += 4
    return data.getUint32(offset - 4, true)
  }
  function point() {
    offset += 8
    return {
      s: data.getInt32(offset - 8, true) / 100,
      x: data.getInt16(offset - 4, true) / 100,
      v: data.getInt16(offset - 2, true) / 100,
    }
  }
  if (byte() !== 4) throw Error('比赛版本不兼容，请刷新')
  const count = byte(),
    done = !!byte(),
    tick = int(),
    length = short(),
    cars = short(),
    drops = short(),
    eventCount = short()
  const riders = Array.from({ length: count }, (_, id) => {
    const p = point(),
      lean = data.getInt8(offset++) / 127,
      mode = modes[byte()],
      stability = byte(),
      action = actions[byte()],
      phase = byte() / 255,
      rank = byte(),
      flags = byte()
    const finish = data.getFloat32(offset, true)
    offset += 4
    const ack = int(),
      power = byte(),
      shield = byte(),
      boost = byte(),
      skid = data.getInt8(offset++) / 20,
      risk = byte() / 255,
      air = byte() / 20,
      vy = data.getInt8(offset++) / 6,
      wanted = byte(),
      custody = byte(),
      r = mode === 'ride' ? p : point()
    return {
      id,
      ...p,
      wanted,
      custody,
      kit: flags >> 4,
      lean,
      mode,
      stability,
      action,
      phase,
      rank,
      finish,
      ack,
      power,
      shield,
      boost,
      skid,
      risk,
      air,
      vy,
      rs: r.s,
      rx: r.x,
      rv: r.v,
      item: !!(flags & 1),
      police: !!(flags & 2),
      back: mode !== 'ride' && !!(flags & 4),
      braking: mode === 'ride' && !!(flags & 4),
      side: flags & 8 ? 1 : -1,
    }
  })
  // A room sends the union of all riders' surroundings. As the field
  // spreads out, discard distant records before interpolation or audio.
  const me = riders[seat]
  if (!me) throw Error('席位与比赛数据不符')
  const visible = () => {
    const s = data.getInt32(offset, true) / 100
    return Math.abs(s - me.s) < 480 || Math.abs(s - me.rs) < 480
  }
  const hazards: Frame['hazards'] = []
  const walkers: Frame['walkers'] = []
  const traffic: Frame['traffic'] = [],
    items: Frame['items'] = []
  for (let i = 0; i < cars; i++) {
    const id = short(),
      type = byte(),
      kind = kinds[type]
    if (visible() && type >= 6 && type <= 8) {
      const { s, x, v } = point()
      hazards.push({ id, s, x, power: type, ticks: v })
    } else if (visible() && type === 4) {
      const { s, x, v } = point()
      walkers.push({ id, s, x, dir: Math.sign(v), down: Math.abs(v) - 1 })
    } else if (visible()) traffic.push({ id, kind, ...point() })
    else offset += 8
  }
  for (let i = 0; i < drops; i++) {
    const id = short()
    if (visible()) {
      const { s, x, v } = point()
      items.push({ id, s, x, power: v })
    } else offset += 8
  }
  const events = Array.from({ length: eventCount }, () => ({
    tick: tick - byte(),
    kind: byte(),
    actor: byte(),
    target: byte(),
  }))
  if (offset !== data.byteLength) throw Error('比赛数据异常，请刷新')
  return { tick, length, done, riders, traffic, items, hazards, walkers, events }
}
export type Engine = {
  memory: WebAssembly.Memory
  reset(count: number, humans: number, seed: number): void
  configure(route: number, kit: number): void
  advance(mask: number): void
  snapshot_ptr(): number
  snapshot_len(): number
  predict_reset(
    s: number,
    x: number,
    v: number,
    lean: number,
    boost: number,
    skid: number,
    risk: number,
    air: number,
    vy: number,
  ): void
  predict_step(mask: number): void
  predict_ptr(): number
}
export async function engine() {
  const { instance } = await WebAssembly.instantiateStreaming(fetch(simUrl), {})
  return instance.exports as unknown as Engine
}
