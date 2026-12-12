import { COURSE_LENGTH, STAGE_LENGTH } from './course'
export const climates = ['春雨', '盛夏', '秋风', '冬雪']
export const hazards = ['', '积水', '湿叶', '冰面']
export const seasonAt = (s: number) => Math.min(3, Math.max(0, Math.floor(s / (2 * STAGE_LENGTH))))
// Mirrors sim::surface::patch. The renderer needs these coordinates before
// the worker has started. crates/sim/tests/surface.mjs checks all cells
// and the crest profile against native Rust.
export function patchAt(index: number) {
  const s = index * 96 + 48
  if (index < 1 || s > COURSE_LENGTH - 60) return null
  const season = seasonAt(s)
  const key = (index * 73 + index * index * 19 + 31) % 997
  if (key % 10 >= [7, 1, 5, 8][season]) return null
  const x = [-6, -3, -1, 2, 4, 6, 1, 5, -4][(key + index) % 9]
  return { s, x, halfLength: 10 + (key % 7), halfWidth: 1.75 + (key % 5) * 0.25, kind: [1, 1, 2, 3][season] }
}
export function surfaceAt(s: number, x: number) {
  const area = patchAt(Math.floor(s / 96))
  if (!area) return 0
  return ((s - area.s) / area.halfLength) ** 2 + ((x - area.x) / area.halfWidth) ** 2 < 1 ? area.kind : 0
}

// Low rounded rises on land, never on the suspension bridge.
export function crestHeight(s: number) {
  const index = Math.floor(Math.max(0, s) / 768),
    centre = index * 768 + 384
  const stage = Math.floor(centre / STAGE_LENGTH)
  if (centre < 1024 || stage === 6 || centre > COURSE_LENGTH - 150 || (stage !== 5 && index % 2 === 0))
    return 0
  const d = (s - centre) / 79
  const f = Math.max(0, 1 - d * d)
  return 5.2 * f * f * f
}
