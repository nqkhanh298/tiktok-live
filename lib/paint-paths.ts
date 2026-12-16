import type { Stroke } from './strokes'

type Point = [number, number]
type Patch = { start: Point; end: Point; width: number; color: number[] }

export function planPaintStrokes(rgba: Uint8Array, size: number): Stroke[] {
  const patches: Patch[] = []
  const tile = 25
  const scale = 512 / size

  for (let top = 0; top < size; top += tile) {
    for (let left = 0; left < size; left += tile) {
      const points: Point[] = []
      const colors = [0, 0, 0]
      for (let y = top; y < Math.min(size, top + tile); y++) {
        for (let x = left; x < Math.min(size, left + tile); x++) {
          const index = (y * size + x) * 4
          if (!rgba[index + 3]) continue
          points.push([x + 0.5, y + 0.5])
          for (let channel = 0; channel < 3; channel++) colors[channel] += rgba[index + channel]
        }
      }
      if (!points.length) continue

      const xs = points.map(([x]) => x)
      const ys = points.map(([, y]) => y)
      const xRange = Math.max(...xs) - Math.min(...xs)
      const yRange = Math.max(...ys) - Math.min(...ys)
      const slope = ((left / tile + top / tile) % 2 ? 1 : -1) * 0.55
      const angle = Math.atan2(yRange > xRange * 1.5 ? 1 : slope, yRange > xRange * 1.5 ? 0.45 : 1)
      const dx = Math.cos(angle)
      const dy = Math.sin(angle)
      const along = points.map(([x, y]) => x * dx + y * dy)
      const across = points.map(([x, y]) => y * dx - x * dy)
      const low = Math.min(...along)
      const high = Math.max(...along)
      const near = Math.min(...across)
      const far = Math.max(...across)
      const center = (near + far) / 2
      const position = (a: number): Point => [
        Math.max(0, Math.min(512, (a * dx - center * dy) * scale)),
        Math.max(0, Math.min(512, (a * dy + center * dx) * scale)),
      ]
      // The round tip covers the projected width of this local patch.
      patches.push({
        start: position(low),
        end: position(Math.max(low + 1, high)),
        width: Math.ceil((far - near + 4) * scale),
        color: colors.map(channel => Math.round(channel / points.length)),
      })
    }
  }

  const strokes: Stroke[] = []
  let previous: Patch | undefined
  const distance = ([a, b]: Point, [c, d]: Point) => Math.hypot(a - c, b - d)
  while (patches.length) {
    let index = 0
    let best = Infinity
    if (previous) {
      for (const [i, candidate] of patches.entries()) {
        const travel = Math.min(distance(previous.end, candidate.start), distance(previous.end, candidate.end))
        const pigmentChange = candidate.color.reduce((sum, value, channel) => sum + Math.abs(value - previous!.color[channel]), 0)
        const score = travel + pigmentChange * 0.5
        if (score < best) {
          best = score
          index = i
        }
      }
    }
    const [patch] = patches.splice(index, 1)
    if (previous && distance(previous.end, patch.end) < distance(previous.end, patch.start)) {
      [patch.start, patch.end] = [patch.end, patch.start]
    }
    const [x1, y1] = patch.start.map(Math.round)
    const [x2, y2] = patch.end.map(Math.round)
    const endX = x1 === x2 && y1 === y2 ? x2 + (x2 === 512 ? -1 : 1) : x2
    strokes.push({
      d: `M ${x1} ${y1} L ${endX} ${y2}`,
      color: '#' + patch.color.map(channel => channel.toString(16).padStart(2, '0')).join(''),
      width: patch.width,
    })
    previous = patch
  }
  return strokes
}
