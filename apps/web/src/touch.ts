import { el, text } from './account'
import type { Rider } from './state'

const surface = matchMedia('(any-pointer: coarse)')
const steer = el('steer')
const gas = el('gas')
const root = el('touch')
const recover = el('recover')
const gear = el('touch-item')
const utility = el('touch-utility')
const left = el('steer-left')
const right = el('steer-right')
const up = 1,
  down = 2,
  lift = 128,
  sprint = 256
const fingers = new Map<number, { button: HTMLElement; bit: number }>()
let latched = false
let toggle = localStorage.getItem('rro.touch.gas') !== 'hold'
let split = localStorage.getItem('rro.touch.actions') === 'split'
let riding = true
let offBike = false
let mask = 0
let rear = false
let current: Rider | undefined
let publish: (mask: number) => void
const held = (button: HTMLElement) => {
  for (const finger of fingers.values()) if (finger.button === button) return true
  return false
}

// Use normal inputs and the current authoritative snapshot. Holding the assist
// never teleports the rider or bypasses the game's lift / push timings.
function recoveryInput(p: Rider) {
  if (p.mode === 'push') return p.back ? down : up
  if (p.mode === 'lift') return lift
  if (p.mode !== 'run') return 0
  const dx = p.x - p.rx,
    ds = p.s - p.rs
  if (dx * dx + ds * ds < 1.15) return lift
  return sprint | (ds > 0.22 ? up : ds < -0.22 ? down : 0) | (dx > 0.22 ? 8 : dx < -0.22 ? 4 : 0)
}

function update() {
  let next = 0
  for (const finger of fingers.values()) {
    if (finger.button === gas && riding && toggle) continue
    if (finger.button === steer) next &= ~12
    next |= finger.bit
  }
  if (riding && latched) next |= up
  if (next & down) next &= ~up
  if (offBike && current && held(recover)) next = recoveryInput(current)
  rear = held(el('rear-view'))
  left.classList.toggle('pressed', !!(next & 4))
  right.classList.toggle('pressed', !!(next & 8))
  gas.classList.toggle('pressed', !!(next & up))
  text('gas-label', !riding ? '前进' : latched ? '收油' : '加速')
  text('gas-mode', !riding || !toggle ? '按住' : latched ? (next & down ? '刹车中' : '给油中') : '点按保持')
  if (mask !== next) {
    mask = next
    publish(next)
  }
}

function release(id: number) {
  const finger = fingers.get(id)
  if (!finger) return
  fingers.delete(id)
  if (finger.button !== steer && !held(finger.button)) finger.button.classList.remove('pressed')
}

function clear() {
  for (const id of fingers.keys()) release(id)
  latched = false
  update()
}

function direction(x: number) {
  const rect = steer.getBoundingClientRect()
  const delta = x - rect.left - rect.width / 2
  return Math.abs(delta) < rect.width * 0.06 ? 0 : delta < 0 ? 4 : 8
}

function layout() {
  root.classList.toggle('split', split)
  update()
}

export const touch = {
  get enabled() {
    return surface.matches
  },
  get lookingBack() {
    return rear
  },
  get toggle() {
    return toggle
  },
  clear,
  init(active: () => boolean, changed: (mask: number) => void) {
    publish = changed
    layout()
    root.oncontextmenu = (event) => event.preventDefault()
    root.onpointerdown = (event) => {
      if (!active() || event.button !== 0 || !(event.target instanceof Element)) return
      const button = steer.contains(event.target) ? steer : event.target.closest<HTMLButtonElement>('button')
      if (!button) return
      event.preventDefault()
      // Capture at the common root: crossing a divider or changing the
      // recovery layout must not strand a held pointer on a hidden button.
      root.setPointerCapture(event.pointerId)
      if (button === gas && riding && toggle && !held(gas)) latched = !latched
      const bit = button === steer ? direction(event.clientX) : Number(button.dataset.bit || 0)
      fingers.set(event.pointerId, { button, bit })
      if (button !== steer) button.classList.add('pressed')
      update()
    }
    root.onpointermove = (event) => {
      const finger = fingers.get(event.pointerId)
      if (finger?.button !== steer) return
      const bit = direction(event.clientX)
      if (bit !== finger.bit) {
        finger.bit = bit
        update()
      }
    }
    const end = (event: PointerEvent) => {
      if (!fingers.has(event.pointerId)) return
      if (event.type !== 'pointerup') latched = false
      release(event.pointerId)
      update()
    }
    root.onpointerup = root.onpointercancel = root.onlostpointercapture = end
    surface.addEventListener('change', clear)
    matchMedia('(orientation: portrait)').addEventListener('change', clear)
    window.addEventListener('pagehide', clear)
  },
  frame(p: Rider) {
    current = p
    if (!surface.matches) return
    const ride = p.mode === 'ride'
    const foot = ['fall', 'run', 'lift', 'push'].includes(p.mode)
    if (riding !== ride || offBike !== foot) {
      riding = ride
      offBike = foot
      root.classList.toggle('recovering', foot)
      root.hidden = !(ride || foot)
      text('brake', ride ? '刹车' : '后退')
      clear()
    }
    if (foot) {
      text('recover-label', p.mode === 'push' ? '推车起步' : p.mode === 'lift' ? '扶车中' : '按住扶车')
      if (held(recover)) update()
    } else {
      gear.classList.toggle('ready', utility.hidden ? p.item : true)
      utility.classList.toggle('ready', p.item)
    }
  },
  options() {
    return surface.matches
      ? `
      <label class="line">触屏油门<select id="gas-control"><option value="toggle">点按保持</option><option value="hold">按住加速</option></select></label>
      <label class="line">交锋按键<select id="action-control"><option value="pair">双键 · 就近</option><option value="split">四键 · 分左右</option></select></label>`
      : ''
  },
  bindOptions() {
    const throttle = el('gas-control') as HTMLSelectElement
    if (!throttle) return
    const actions = el('action-control') as HTMLSelectElement
    throttle.value = toggle ? 'toggle' : 'hold'
    actions.value = split ? 'split' : 'pair'
    throttle.onchange = () => {
      toggle = throttle.value === 'toggle'
      localStorage.setItem('rro.touch.gas', throttle.value)
      layout()
    }
    actions.onchange = () => {
      split = actions.value === 'split'
      localStorage.setItem('rro.touch.actions', actions.value)
      layout()
    }
  },
}
