export const LOCATIONS = [
  '晚潮港',
  '滨海渔镇',
  '赤岩峡谷',
  '松岭山道',
  '风电高原',
  '旧城高架',
  '长湾跨海桥',
  '霓虹海港',
] as const
export const STAGE_LENGTH = 5120
export const FULL = '12345678'
export let routeCode = FULL
export let STAGES: readonly string[] = LOCATIONS
export let COURSE_LENGTH: number = STAGES.length * STAGE_LENGTH
export let courseTitle = '湾岸长途赛'
export let courseKm = '40.96 KM'
export const frost = new Float32Array([0, 0, 0, 0, 0, 0, 1, 1])
export function validRoute(code: string) {
  return /^[1-8]{1,8}$/.test(code) && new Set(code).size === code.length
}
export function useRoute(code: string) {
  if (!validRoute(code)) throw Error('无效路线')
  routeCode = code
  STAGES = Array.from(code, (n) => LOCATIONS[Number(n) - 1])
  COURSE_LENGTH = STAGES.length * STAGE_LENGTH
  courseTitle =
    code === FULL ? '湾岸长途赛' : code.length === 1 ? STAGES[0] : STAGES[0] + ' → ' + STAGES.at(-1)
  courseKm = (COURSE_LENGTH / 1000).toFixed(2) + ' KM'
  for (let i = 0; i < 8; i++) frost[i] = Number(stageAt(i * STAGE_LENGTH) >= 6)
}
export const sectionAt = (s: number) => Math.max(0, Math.min(STAGES.length - 1, Math.floor(s / STAGE_LENGTH)))
export const stageAt = (s: number) => Number(routeCode[sectionAt(s)]) - 1
export const powers = [
  { name: '', color: 0, icon: '' },
  { name: '狼牙棒', color: 0xffb335, icon: '✦' },
  { name: '护盾', color: 0x52d8ff, icon: '⬡' },
  { name: '加速', color: 0xfc602a, icon: '»' },
  { name: '平衡恢复', color: 0x5cf8a3, icon: '+' },
  { name: '脉冲', color: 0xd179ff, icon: '◎' },
  { name: '倒刺带', color: 0xff5259, icon: '▲' },
  { name: '星爆弹', color: 0xff942a, icon: '✹' },
  { name: '冰霜场', color: 0x72dfff, icon: '❄' },
  { name: '追击弹', color: 0xff438b, icon: '➤' },
]
