export const STAGES = [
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
export const COURSE_LENGTH = STAGES.length * STAGE_LENGTH
export const stageAt = (s: number) => Math.max(0, Math.min(STAGES.length - 1, Math.floor(s / STAGE_LENGTH)))
export const courseTitle = '湾岸长途赛'
export const courseKm = (COURSE_LENGTH / 1000).toFixed(2) + ' KM'
export const powers = [
  { name: '', color: 0, icon: '' },
  { name: '狼牙棒', color: 0xffb335, icon: '✦' },
  { name: '护盾', color: 0x52d8ff, icon: '⬡' },
  { name: '加速', color: 0xfc602a, icon: '»' },
  { name: '平衡恢复', color: 0x5cf8a3, icon: '+' },
  { name: '脉冲', color: 0xd179ff, icon: '◎' },
]
