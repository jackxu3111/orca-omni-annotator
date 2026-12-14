export type DockPosition = 'right' | 'bottom'
export type DockSizes = Partial<Record<DockPosition, number>>

export const NARROW_BREAKPOINT = 560
export const DOCK_STORAGE_KEY = 'ui:dock'
export const DOCK_SIZE_STORAGE_KEY = 'ui:dockSize'

/** Checks whether a stored or user-supplied value is a supported dock position. */
export function isDockPosition(value: unknown): value is DockPosition {
  return value === 'right' || value === 'bottom'
}

/** Chooses the initial dock position from the available viewport width. */
export function defaultDock(viewportWidth: number): DockPosition {
  return viewportWidth <= NARROW_BREAKPOINT ? 'bottom' : 'right'
}

/** Toggles between right-docked and bottom-docked annotation panel positions. */
export function toggleDockPosition(current: DockPosition): DockPosition {
  return current === 'right' ? 'bottom' : 'right'
}

/** Clamps a dragged panel size while keeping a minimum canvas/document stage span. */
export function clampDockSize(dock: DockPosition, raw: number, containerSpan: number): number {
  const min = dock === 'right' ? 200 : 140
  const minStage = dock === 'right' ? 160 : 140
  const cap = dock === 'right' ? 640 : 680
  const max = Math.max(min, Math.min(cap, Math.floor(containerSpan - minStage)))
  return Math.round(Math.min(max, Math.max(min, raw)))
}

/** Extracts valid positive numeric dock sizes from persisted storage JSON. */
export function parseDockSizes(value: unknown): DockSizes {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const record = value as Record<string, unknown>
  const parsed: DockSizes = {}
  for (const key of ['right', 'bottom'] as const) {
    const raw = record[key]
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      parsed[key] = Math.round(raw)
    }
  }
  return parsed
}

/** Serializes defined positive numeric dock sizes into a strict JsonValue record. */
export function serializeDockSizes(sizes: DockSizes): Record<string, number> {
  const out: Record<string, number> = {}
  for (const key of ['right', 'bottom'] as const) {
    const raw = sizes[key]
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      out[key] = Math.round(raw)
    }
  }
  return out
}
