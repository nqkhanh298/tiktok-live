export type Stroke = { d: string; color: string; width: number }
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
    strokes.push({ d: stroke.d, color: stroke.color, width: stroke.width })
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
}

export const liveDrawingKey = 've-vui-live-v1'

export function parseInk(value: unknown): string | undefined {
  if (typeof value === 'string' && value.length < 450_000 && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return value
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
      || ![12, 20, 35].includes(value.seconds)) return null
    const strokes = parseStrokes(value.strokes)
    const ink = parseInk(value.ink)
    const color = parseInk(value.color)
    if (!strokes || (value.ink !== undefined && !ink) || (value.color !== undefined && !color)) return null
    return { id: value.id, startedAt: value.startedAt, seconds: value.seconds, strokes, ink, color, colorSweeps: parseColorSweeps(value.colorSweeps), paintStrokes: parseStrokes(value.paintStrokes, 96) }
  } catch {
    return null
  }
}
