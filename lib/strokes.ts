export type Stroke = { d: string; color: string; width: number; paintTile?: ColorSweep; paintPixels?: number }
export type PaintMask = { color: string; mask: string }
export type ColorSweep = { x: number; y: number; width: number; height: number }

export function parseStrokes(value: unknown, maxWidth = 64): Stroke[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > 700) return
  const strokes: Stroke[] = []
  for (const stroke of value) {
    if (!stroke || typeof stroke.d !== 'string' || stroke.d.length > 850
      || !/^M[\d\s.,+\-CLQZHV]+$/.test(stroke.d)
      || typeof stroke.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(stroke.color)
      || typeof stroke.width !== 'number' || !Number.isFinite(stroke.width)
      || stroke.width < 1 || stroke.width > maxWidth) return
    strokes.push({
      d: stroke.d, color: stroke.color, width: stroke.width,
      paintTile: parseColorSweeps([stroke.paintTile])?.[0],
      paintPixels: Number.isSafeInteger(stroke.paintPixels) && stroke.paintPixels > 0 ? stroke.paintPixels : undefined,
    })
  }
  return strokes
}

export type LiveDrawing = {
  id: string
  startedAt: number
  seconds: number
  strokes: Stroke[]
  ink?: string
  color?: string
  colorSweeps?: ColorSweep[]
  paintStrokes?: Stroke[]
  paintMasks?: PaintMask[]
  viewerName?: string
  eraseStartedAt?: number
}

export const liveDrawingKey = 've-vui-live-v1'
export const drawingDurations = [10, 60, 120] as const
const supportedDrawingDurations: readonly number[] = [...drawingDurations, 12, 20, 35]
export const eraseDurationMs = 2500
export const viewerNameLimit = 40

export function parseViewerName(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, viewerNameLimit).trim() || undefined
}

export function parseInk(value: unknown): string | undefined {
  if (typeof value === 'string' && value.length < 450_000 && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return value
}

export function parsePaintMasks(value: unknown): PaintMask[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > 6) return
  const masks: PaintMask[] = []
  for (const entry of value) {
    const mask = parseInk(entry?.mask)
    if (!mask || typeof entry.color !== 'string' || !/^#[0-9a-f]{6}$/.test(entry.color)) return
    masks.push({ color: entry.color, mask })
  }
  if (masks.reduce((sum, mask) => sum + mask.mask.length, 0) <= 450_000) return masks
}

export function parseColorSweeps(value: unknown): ColorSweep[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > 24) return
  const sweeps: ColorSweep[] = []
  for (const rect of value) {
    if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)
      || rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0
      || rect.x + rect.width > 512 || rect.y + rect.height > 512) return
    sweeps.push({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })
  }
  return sweeps
}

export function readLiveDrawing(raw: string | null): LiveDrawing | null {
  try {
    const value = JSON.parse(raw ?? 'null')
    if (!value || typeof value.id !== 'string' || !Number.isFinite(value.startedAt)
      || !supportedDrawingDurations.includes(value.seconds)) return null
    const strokes = parseStrokes(value.strokes)
    const ink = parseInk(value.ink)
    const color = parseInk(value.color)
    if (!strokes || (value.ink !== undefined && !ink) || (value.color !== undefined && !color)) return null
    const eraseStartedAt = Number.isFinite(value.eraseStartedAt) ? value.eraseStartedAt as number : undefined
    return { id: value.id, startedAt: value.startedAt, seconds: value.seconds, strokes, ink, color, colorSweeps: parseColorSweeps(value.colorSweeps), paintStrokes: parseStrokes(value.paintStrokes, 96), paintMasks: parsePaintMasks(value.paintMasks), viewerName: parseViewerName(value.viewerName), eraseStartedAt }
  } catch {
    return null
  }
}
