import type { Point } from '../../shared/types'

// Shared 24 × 24 toolbar and canvas geometry. The tip is (12, 21).
export const pinOutline = 'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z'
export const pinIcon = pinOutline + 'M14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0'

export function pinDirection(y: number, top: number, unit: number) {
  return y - top < 19 * unit ? -1 : 1
}

export function hitPin(pin: Point, point: Point, top: number) {
  const dy = (pin.y - point.y) * pinDirection(pin.y, top, 1)
  return Math.hypot(pin.x - point.x, dy - 11) <= 10 || Math.hypot(pin.x - point.x, dy) <= 7
}
