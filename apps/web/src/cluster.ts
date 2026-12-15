import type { Frame } from './state'
import { el, text } from './account'

// Printed faces are static. Only the needles, lamps and text move while riding.
function dial(max: number, step: number, unit: string) {
  const angle = (i: number) => (((i / max) * 264 - 132) * Math.PI) / 180
  let strokes = ''
  for (let i = 0; i <= max; i += step / 4) {
    const a = angle(i),
      major = i % step === 0
    const point = (r: number) => `${64 + Math.sin(a) * r},${64 - Math.cos(a) * r}`
    strokes += `<path d="M${point(50)} L${point(major ? 41 : 46)}" stroke="${i >= max * 0.85 ? '#ea3d18' : '#52d8ff'}" stroke-width="${major ? 2 : 1}"/>`
    if (major) strokes += `<text x="${64 + Math.sin(a) * 34}" y="${67 - Math.cos(a) * 34}">${i}</text>`
  }
  return `<svg viewBox="0 0 128 128" class="dial">
    <circle cx="64" cy="64" r="58" fill="#0b1d2b" stroke="#296382" stroke-width="2"/>
    <circle cx="64" cy="64" r="54" fill="#07111d" stroke="#39d4f8" stroke-width="2"/>
    <circle cx="64" cy="64" r="28" fill="none" stroke="#245369" stroke-dasharray="1 4"/>
    <g text-anchor="middle" fill="#e5faff" font-family="Arial,sans-serif" font-size="8" font-weight="800">${strokes}
    <text x="64" y="92" font-size="8">${unit}</text></g>
    <g class="needle"><path d="M62 72 L63 16 H65 L67 72Z" fill="#ff6633"/><circle cx="64" cy="64" r="5" fill="#a2faff"/></g>
  </svg>`
}
const cluster = el('cluster')
cluster.innerHTML = `<div class="cowl"></div>
  <div class="flank"><span id="self-name"></span><div><i id="my-hp"></i></div><em id="local-state">平衡</em></div>
  ${dial(280, 40, 'KM/H')}
  <div class="gear"><div class="tacho"><i id="revs"></i></div><strong id="gear"></strong><span id="digital"></span><em>KM/H</em></div>
  ${dial(12, 2, 'RPM × 1000')}
  <div class="flank"><span id="opponent"></span><div><i id="their-hp"></i></div><em id="gap"></em></div>`
const [speed, rpm] = cluster.querySelectorAll<SVGGElement>('.needle')
const limits = [15, 24, 34, 44, 53, 62]
let gear = 0
export function updateGauges(f: Frame, seat: number) {
  const me = f.riders[seat]
  const v = me.mode === 'ride' ? me.v : 0,
    kph = Math.round(v * 3.6)
  while (gear < 5 && v > limits[gear]) gear++
  while (gear > 0 && v < limits[gear - 1] * 0.83) gear--
  const revs = me.mode === 'ride' ? 1.42 + 8.9 * Math.min(1, v / limits[gear]) : 0
  speed.style.transform = `rotate(${(kph / 280) * 264 - 132}deg)`
  rpm.style.transform = `rotate(${(revs / 12) * 264 - 132}deg)`
  text('digital', String(kph).padStart(3, '0'))
  text('gear', v < 0.1 ? 'N' : String(gear + 1))
  el('revs').style.transform = 'scaleX(' + Math.round((revs / 11) * 12) / 12 + ')'
  text('self-name', '我　#' + String(me.rank).padStart(2, '0'))
  text('local-state', me.air > 0.12 ? '腾空' : me.risk > 0.22 ? '打滑' : '平衡')
  el('my-hp').style.transform = 'scaleX(' + me.stability / 100 + ')'
  let best = Infinity,
    other
  for (const r of f.riders) {
    if (r.id === seat || r.mode !== 'ride') continue
    const d = (r.s - me.s) ** 2 + (r.x - me.x) ** 2
    if (d < best) {
      best = d
      other = r
    }
  }
  const close = other && Math.abs(other.s - me.s) < 2.05 && Math.abs(other.x - me.x) < 2.7
  const delta = other ? other.s - me.s : 0
  cluster.classList.toggle('within', !!close)
  text('opponent', other ? '对手 #' + String(other.rank).padStart(2, '0') : '独自骑行')
  el('their-hp').style.transform = 'scaleX(' + (other ? other.stability / 100 : 0) + ')'
  text(
    'gap',
    !other
      ? '—'
      : close
        ? other.x < me.x
          ? '◀ 左侧'
          : '右侧 ▶'
        : (delta >= 0 ? '前 ' : '后 ') + Math.round(Math.abs(delta)) + 'm',
  )
}
