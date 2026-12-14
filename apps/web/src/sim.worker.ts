import { ACTION_MASK, engine, type Engine } from './state'

let sim: Engine,
  paused = true,
  mask = 0,
  edges = 0,
  at = 0,
  gridUntil = 0,
  runId = 0
let log: number[] | null = null
const decoder = new TextDecoder()
function emit() {
  const ptr = sim.snapshot_ptr()
  const frame = JSON.parse(decoder.decode(new Uint8Array(sim.memory.buffer, ptr, sim.snapshot_len())))
  const complete = frame.done || frame.riders[0].finish || frame.riders[0].mode === 'busted'
  postMessage({ runId, frame, inputs: complete ? log : null })
  if (complete) paused = true
}
onmessage = ({ data }) => {
  if (data.init) {
    runId = data.runId
    sim.reset(data.count, 1, data.seed)
    sim.configure(data.route, data.kit)
    log = data.scored ? [] : null
    gridUntil = performance.now() + 3000
    mask = edges = 0
    paused = true
    emit()
  } else if ('paused' in data) {
    paused = data.paused
    at = performance.now()
    mask = edges = 0
  } else {
    const fresh = data.mask & ~mask & ACTION_MASK
    if (fresh) edges = (edges & ACTION_MASK) | fresh | (data.mask & 1536)
    mask = data.mask
  }
}
engine()
  .then((w) => {
    sim = w
    postMessage({ ready: true })
    setInterval(() => {
      if (paused) return
      const now = performance.now()
      if (now < gridUntil && !(mask & 1)) {
        at = now
        return
      }
      gridUntil = 0
      let steps = 0
      while (now - at >= 1000 / 30 && steps < 4) {
        log?.push(mask | edges)
        sim.advance(mask | edges)
        edges = 0
        at += 1000 / 30
        steps++
      }
      if (steps === 4) at = now
      if (steps) emit()
    }, 8)
  })
  .catch(() => postMessage({ failed: true }))
