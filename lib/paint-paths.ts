import sharp from 'sharp'
import type { PaintMask, Stroke } from './strokes'

function planPigmentStrokes(mask: Uint8Array, size: number, color: string, angle: number): Stroke[] {
  const bandWidth = size / 24
  const scale = 512 / size
  const dx = Math.cos(angle)
  const dy = Math.sin(angle)
  const bands = new Map<number, number[]>()
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const x = i % size + 0.5
    const y = Math.floor(i / size) + 0.5
    const band = Math.floor((y * dx - x * dy) / bandWidth)
    const along = x * dx + y * dy
    const points = bands.get(band)
    if (points) points.push(along)
    else bands.set(band, [along])
  }

  const strokes: Stroke[] = []
  for (const [band, points] of [...bands].sort(([a], [b]) => a - b)) {
    points.sort((a, b) => a - b)
    // Lift the marker across the two longest gaps, keeping the path count bounded.
    const breaks = points.map((point, index) => ({ index, gap: point - points[index - 1] }))
      .filter(({ gap }) => gap > bandWidth)
      .sort((a, b) => b.gap - a.gap)
      .slice(0, 2)
      .map(({ index }) => index)
      .sort((a, b) => a - b)
    const runs = [...breaks, points.length].map((end, index) => {
      const start = index === 0 ? 0 : breaks[index - 1]
      return { first: points[start] - 1, last: points[end - 1] + 1, pixels: end - start }
    })
    const reverse = band % 2 !== 0
    if (reverse) runs.reverse()

    const center = (band + 0.5) * bandWidth
    const position = (along: number, across: number) => {
      const x = (along * dx - across * dy) * scale
      const y = (along * dy + across * dx) * scale
      return [x, y].map(value => Math.round(Math.max(0, Math.min(512, value)))).join(' ')
    }
    for (const { first, last, pixels } of runs) {
      const start = reverse ? last : first
      const end = reverse ? first : last
      const bend = Math.min(2, (last - first) / 20) * (reverse ? -1 : 1)
      // A shallow arc and round caps keep the advancing edge close to the marker tip.
      strokes.push({
        d: `M ${position(start, center)} Q ${position((start + end) / 2, center + bend)} ${position(end, center)}`,
        color,
        width: Math.ceil(bandWidth * scale + 10),
        paintPixels: pixels,
      })
    }
  }
  return strokes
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
  const paintMasks = await Promise.all(ordered.map(async ([color, { pixels }]) => {
    const mask = await sharp(pixels, { raw: { width: size, height: size, channels: 1 } })
      .png().toBuffer()
    return { color, mask: 'data:image/png;base64,' + mask.toString('base64') }
  }))
  const angles = [-0.32, 0.28, -0.48, 0.4, -0.21, 0.2]
  const paintStrokes = ordered.flatMap(([color, { pixels }], index) =>
    planPigmentStrokes(pixels, size, color, angles[index]))
  return { paintStrokes, paintMasks }
}
