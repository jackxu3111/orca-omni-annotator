import type { Point } from '../../shared/types'

export const pinIcon = 'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0ZM14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0'

// Local origin is the tip. Only mirror the outline, never the number.
export const pinRadius = 11
const offset = 16
export const pinOutline = 'M0 0C-2 -3 -11 -9 -11 -16a11 11 0 1 1 22 0C11 -9 2 -3 0 0Z'

export function pinDirection(y: number, top: number, unit: number) {
  return y - top < (offset + pinRadius + 1) * unit ? -1 : 1
}

export function pinCenter(y: number, top: number, unit: number) {
  return y - offset * unit * pinDirection(y, top, unit)
}

export function hitPin(pin: Point, point: Point, top: number) {
  const dx = pin.x - point.x
  return Math.hypot(dx, pinCenter(pin.y, top, 1) - point.y) <= pinRadius + 1 ||
    Math.hypot(dx, pin.y - point.y) <= 7
}
