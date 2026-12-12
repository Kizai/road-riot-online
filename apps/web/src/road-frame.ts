import { crestHeight } from './surface'
import * as T from 'three'
export const bend = (s: number) => 35 * Math.sin(s / 160) + 18 * Math.sin(s / 95)
export const height = (s: number) =>
  3.2 * Math.sin(s / 108) + 1.4 * Math.sin(s / 61) + 6 * Math.sin(s / 370) + crestHeight(s)
export function yaw(s: number) {
  return -Math.atan((bend(s + 1) - bend(s - 1)) / 2)
}
export function pitch(s: number) {
  return Math.atan((height(s + 1) - height(s - 1)) / 2)
}
export function pos(s: number, x: number, h = 0) {
  const a = yaw(s)
  return new T.Vector3(bend(s) + x * Math.cos(a), height(s) + h, -s - x * Math.sin(a))
}
