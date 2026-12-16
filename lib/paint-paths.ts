import sharp from 'sharp'
import type { ColorSweep, PaintMask, Stroke } from './strokes'

type Point = [number, number]
type Pass = { start: Point; end: Point }
type Patch = Pass & { passes: Pass[]; width: number; bounds: ColorSweep; pixels: number }

function paintPatches(mask: Uint8Array, size: number): Patch[] {
  const patches: Patch[] = []
  const tile = 30
  const scale = 512 / size

  for (let top = 0; top < size; top += tile) {
    for (let left = 0; left < size; left += tile) {
      const points: Point[] = []
      for (let y = top; y < Math.min(size, top + tile); y++) {
        for (let x = left; x < Math.min(size, left + tile); x++) {
          if (!mask[y * size + x]) continue
          points.push([x + 0.5, y + 0.5])
        }
      }
      if (!points.length) continue

      const angle = ((left / tile + top / tile) % 2 ? 1 : -1) * Math.PI / 7
      const dx = Math.cos(angle)
      const dy = Math.sin(angle)
      const along = points.map(([x, y]) => x * dx + y * dy)
      const across = points.map(([x, y]) => y * dx - x * dy)
      const low = Math.min(...along)
      const high = Math.max(...along)
      const near = Math.min(...across)
      const far = Math.max(...across)
      const position = (along: number, across: number): Point => [
        Math.max(0, Math.min(512, (along * dx - across * dy) * scale)),
        Math.max(0, Math.min(512, (along * dy + across * dx) * scale)),
      ]
      const passCount = Math.max(1, Math.ceil((far - near) / 13))
      const interval = (far - near) / passCount
      const passes = Array.from({ length: passCount }, (_, index) => {
        const center = near + (index + 0.5) * interval
        const first = position(low - 2, center)
        const last = position(high + 2, center)
        return index % 2 === 0 ? { start: first, end: last } : { start: last, end: first }
      })
      patches.push({
        start: passes[0].start,
        end: passes[passes.length - 1].end,
        passes,
        width: Math.ceil((interval + 4) * scale),
        pixels: points.length,
        bounds: {
          x: left * scale, y: top * scale,
          width: Math.min(size - left, tile) * scale,
          height: Math.min(size - top, tile) * scale,
        },
      })
    }
  }
  return patches
}

export async function planPaintStrokes(rgba: Uint8Array, size: number): Promise<{ paintStrokes: Stroke[]; paintMasks: PaintMask[] }> {
  // Quantize only the reveal masks. The canvas and exports still use the original RGB image.
  const indexed = await sharp(rgba, { raw: { width: size, height: size, channels: 4 } })
    .png({ palette: true, colours: 6, dither: 0 }).toBuffer()
  const palettePixels = await sharp(indexed).ensureAlpha().raw().toBuffer()
  const groups = new Map<string, { pixels: Uint8Array; count: number }>()
  for (let i = 0; i < size * size; i++) {
    const offset = i * 4
    if (!rgba[offset + 3]) continue
    const color = '#' + palettePixels.subarray(offset, offset + 3).toString('hex')
    let group = groups.get(color)
    if (!group) {
      group = { pixels: new Uint8Array(size * size), count: 0 }
      groups.set(color, group)
    }
    group.pixels[i] = 255
    group.count++
  }
  const ranked = [...groups.entries()].sort((a, b) => b[1].count - a[1].count)
  const ordered = ranked.slice(0, 6)
  // PNG palettes can round up to a supported bit depth. Merge any extra shades
  // so the mask count and the maximum stroke count stay within the live format.
  for (const [color, group] of ranked.slice(6)) {
    const rgb = Buffer.from(color.slice(1), 'hex')
    let nearest = ordered[0][1]
    let best = Infinity
    for (const [candidate, target] of ordered) {
      const channels = Buffer.from(candidate.slice(1), 'hex')
      const difference = rgb.reduce((sum, channel, i) => sum + (channel - channels[i]) ** 2, 0)
      if (difference < best) {
        best = difference
        nearest = target
      }
    }
    for (let i = 0; i < group.pixels.length; i++) {
      if (group.pixels[i]) nearest.pixels[i] = 255
    }
    nearest.count += group.count
  }
  ordered.sort((a, b) => b[1].count - a[1].count)
  const paintStrokes: Stroke[] = []
  const paintMasks = await Promise.all(ordered.map(async ([color, { pixels }]) => {
    const mask = await sharp(pixels, { raw: { width: size, height: size, channels: 1 } })
      .png().toBuffer()
    return { color, mask: 'data:image/png;base64,' + mask.toString('base64') }
  }))
  let end: Point | undefined
  const distance = ([a, b]: Point, [c, d]: Point) => Math.hypot(a - c, b - d)
  for (const [color, { pixels }] of ordered) {
    const patches = paintPatches(pixels, size)
    while (patches.length) {
      let index = 0
      let best = Infinity
      if (end) {
        for (const [i, candidate] of patches.entries()) {
          const travel = Math.min(distance(end, candidate.start), distance(end, candidate.end))
          if (travel < best) {
            best = travel
            index = i
          }
        }
      }
      const [patch] = patches.splice(index, 1)
      const reverse = end && distance(end, patch.end) < distance(end, patch.start)
      const passes = reverse ? patch.passes.slice().reverse().map(pass => ({ start: pass.end, end: pass.start })) : patch.passes
      const pair = (point: Point) => point.map(Math.round).join(' ')
      let d = `M ${pair(passes[0].start)}`
      for (const [index, pass] of passes.entries()) {
        if (index > 0) {
          const previous = passes[index - 1]
          const control: Point = [
            (previous.end[0] + pass.start[0]) / 2 + 5 * Math.sign(previous.end[0] - previous.start[0]),
            (previous.end[1] + pass.start[1]) / 2,
          ]
          d += ` Q ${pair(control)} ${pair(pass.start)}`
        }
        d += ` L ${pair(pass.end)}`
      }
      paintStrokes.push({
        d, color, width: patch.width,
        paintTile: patch.bounds, paintPixels: patch.pixels,
      })
      end = passes[passes.length - 1].end
    }
  }
  return { paintStrokes, paintMasks }
}
