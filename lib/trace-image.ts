import sharp from 'sharp'
import type { Stroke } from './strokes'
import { planPaintStrokes } from './paint-paths'

const size = 288
const scale = 512 / size
const offsets = [-size, 1 - size, 1, size + 1, size, size - 1, -1, -size - 1]

function thin(ink: Uint8Array): Uint8Array {
  const skeleton = ink.slice()
  const removals: number[] = []
  let changed = true
  while (changed) {
    changed = false
    for (let phase = 0; phase < 2; phase++) {
      for (let index = size + 1; index < skeleton.length - size - 1; index++) {
        if (!skeleton[index]) continue
        const neighbors = offsets.map(offset => skeleton[index + offset])
        const count = neighbors.reduce((sum, value) => sum + value, 0)
        if (count < 2 || count > 6) continue
        const transitions = neighbors.filter((value, position) => !value && neighbors[(position + 1) % 8]).length
        if (transitions !== 1) continue
        const [north, , east, , south, , west] = neighbors
        const blocked = phase === 0
          ? north * east * south || east * south * west
          : north * east * west || north * south * west
        if (!blocked) removals.push(index)
      }
      if (removals.length) changed = true
      for (const index of removals) skeleton[index] = 0
      removals.length = 0
    }
  }
  return skeleton
}

function measureInk(ink: Uint8Array) {
  const distance = Float32Array.from(ink, value => value ? size : 0)
  const diagonal = Math.SQRT2
  for (let i = size + 1; i < ink.length - size - 1; i++) {
    if (ink[i]) distance[i] = Math.min(distance[i - 1] + 1, distance[i - size] + 1,
      distance[i - size - 1] + diagonal, distance[i - size + 1] + diagonal)
  }
  for (let i = ink.length - size - 2; i > size; i--) {
    if (ink[i]) distance[i] = Math.min(distance[i], distance[i + 1] + 1, distance[i + size] + 1,
      distance[i + size - 1] + diagonal, distance[i + size + 1] + diagonal)
  }
  return distance
}

function tracePaths(skeleton: Uint8Array) {
  const links = [...skeleton.keys()].filter(index => skeleton[index])
  const graph = new Map<number, number[]>()
  for (const index of links) {
    graph.set(index, offsets.flatMap((offset, direction) => {
      if (!skeleton[index + offset]) return []
      if (direction % 2 && (skeleton[index + offsets[direction - 1]] || skeleton[index + offsets[(direction + 1) % 8]])) return []
      return [index + offset]
    }))
  }

  const visited = new Set<number>()
  const edge = (from: number, to: number) => Math.min(from, to) * skeleton.length + Math.max(from, to)
  const paths: number[][] = []
  for (const start of links.filter(index => graph.get(index)?.length !== 2).concat(links)) {
    const neighbors = graph.get(start) ?? []
    if (!neighbors.length) {
      if (graph.has(start)) paths.push([start])
      graph.delete(start)
      continue
    }
    for (const neighbor of neighbors) {
      if (visited.has(edge(start, neighbor))) continue
      const path = [start, neighbor]
      visited.add(edge(start, neighbor))
      let current = neighbor
      while (graph.get(current)?.length === 2 && current !== start) {
        const next = graph.get(current)?.find(point => !visited.has(edge(current, point)))
        if (next === undefined) break
        visited.add(edge(current, next))
        path.push(next)
        current = next
      }
      paths.push(path)
    }
  }
  return paths
}

function exteriorPaper(rgb: Buffer) {
  const exterior = new Uint8Array(size * size)
  const queue = new Uint32Array(exterior.length)
  let next = 0
  let end = 0
  function visit(index: number) {
    if (exterior[index]) return
    const red = rgb[index * 3]
    const green = rgb[index * 3 + 1]
    const blue = rgb[index * 3 + 2]
    const low = Math.min(red, green, blue)
    if (low < 224 || Math.max(red, green, blue) - low > 20) return
    exterior[index] = 1
    queue[end++] = index
  }
  for (let i = 0; i < size; i++) {
    visit(i)
    visit((size - 1) * size + i)
    visit(i * size)
    visit(i * size + size - 1)
  }
  while (next < end) {
    const point = queue[next++]
    const x = point % size
    if (x > 0) visit(point - 1)
    if (x + 1 < size) visit(point + 1)
    if (point >= size) visit(point - size)
    if (point < exterior.length - size) visit(point + size)
  }
  return exterior
}

export async function traceImage(bytes: Uint8Array): Promise<{ strokes: Stroke[]; ink: string; color?: string; paintStrokes?: Stroke[] }> {
  const rgb = await sharp(bytes, { limitInputPixels: 16_000_000 })
    .flatten({ background: '#ffffff' })
    .resize(size, size, { fit: 'contain', background: '#ffffff' })
    .toColourspace('srgb').removeAlpha().raw().toBuffer()
  const colors = Buffer.alloc(size * size * 4)
  const paper = exteriorPaper(rgb)
  const pixels = new Uint8Array(size * size)
  let coloredPixels = 0
  for (let i = 0; i < pixels.length; i++) {
    const red = rgb[i * 3]
    const green = rgb[i * 3 + 1]
    const blue = rgb[i * 3 + 2]
    const brightest = Math.max(red, green, blue)
    const chroma = brightest - Math.min(red, green, blue)
    // Trace the dark outline separately from medium-value chromatic paint.
    const fill = chroma >= 18 && brightest >= 116
    const luminance = Math.round(0.2126 * red + 0.7152 * green + 0.0722 * blue)
    pixels[i] = fill ? 255 : luminance
    if (paper[i]) continue
    colors[i * 4] = red
    colors[i * 4 + 1] = green
    colors[i * 4 + 2] = blue
    // Keep neutral fills as well, including white fur enclosed by the outline.
    colors[i * 4 + 3] = 255
    if (fill || luminance >= 155) coloredPixels++
  }

  const ink = Uint8Array.from(pixels, (value, index) => {
    const x = index % size
    const y = Math.floor(index / size)
    return value < 155 && x > 1 && x < size - 2 && y > 1 && y < size - 2 ? 1 : 0
  })
  const inkCount = ink.reduce((sum, value) => sum + value, 0)
  if (inkCount < 100 || inkCount > ink.length * 0.55) throw new Error('Image has insufficient line contrast')

  const distances = measureInk(ink)
  const paths = tracePaths(thin(ink))
  // Longer contours usually establish the recognizable forms before details.
  paths.sort((a, b) => b.length - a.length)
  const strokes: Stroke[] = []
  for (const path of paths) {
    if (strokes.length >= 700) break
    for (let start = 0; start < path.length; start += 90) {
      if (strokes.length >= 700) break
      const chunk = path.slice(Math.max(0, start - 1), start + 91)
      const positions = chunk.filter((_, index) => index % 2 === 0 || index === chunk.length - 1)
      const points = positions.map(point => [
        Math.round((point % size + 0.5) * scale),
        Math.round((Math.floor(point / size) + 0.5) * scale),
      ])
      if (points.length === 1) points.push([points[0][0] + 1, points[0][1]])
      const d = 'M ' + points[0].join(' ') + points.slice(1).map(point => ' L ' + point.join(' ')).join('')
      const width = Math.min(64, Math.max(4, Math.ceil(Math.max(...chunk.map(point => distances[point])) * 2 * scale + 5)))
      strokes.push({ d, color: '#ffffff', width })
    }
  }
  if (strokes.length < 2) throw new Error('Image has too few traceable lines')

  const rgba = Buffer.alloc(ink.length * 4)
  for (let point = 0; point < ink.length; point++) {
    const x = point % size
    if (point < size || point >= ink.length - size || x === 0 || x === size - 1) continue
    if (!ink[point] && !offsets.some(offset => ink[point + offset])) continue
    rgba[point * 4] = 37
    rgba[point * 4 + 1] = 45
    rgba[point * 4 + 2] = 40
    // Preserve the source image's light edge pixels without revealing distant background noise.
    rgba[point * 4 + 3] = Math.max(0, Math.min(255, Math.round((238 - pixels[point]) * 1.3)))
  }
  const toPng = async (pixels: Buffer) => {
    const png = await sharp(pixels, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer()
    return 'data:image/png;base64,' + png.toString('base64')
  }
  const [inkLayer, color] = await Promise.all([toPng(rgba), coloredPixels >= 50 ? toPng(colors) : undefined])
  return { strokes, ink: inkLayer, color, paintStrokes: color ? planPaintStrokes(colors, size) : undefined }
}
