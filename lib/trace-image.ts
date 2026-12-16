import sharp from 'sharp'
import type { PaintMask, Stroke } from './strokes'
import { planPaintStrokes } from './paint-paths'

const size = 384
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
      while (current !== start) {
        const previous = path[path.length - 2]
        const dx = current % size - previous % size
        const dy = Math.floor(current / size) - Math.floor(previous / size)
        let next: number | undefined
        const neighbors = graph.get(current) ?? []
        let alignment = neighbors.length === 2 ? -Infinity : 0
        for (const point of neighbors) {
          if (visited.has(edge(current, point))) continue
          const x = point % size - current % size
          const y = Math.floor(point / size) - Math.floor(current / size)
          const score = (dx * x + dy * y) / Math.hypot(x, y)
          // At a junction, continue in the closest forward direction.
          if (score > alignment) {
            alignment = score
            next = point
          }
        }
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

function orderPaths(paths: number[][]) {
  const pending = paths.sort((a, b) => b.length - a.length).slice(0, 700)
  const ordered = [pending.shift()!]
  const distance = (a: number, b: number) =>
    Math.hypot(a % size - b % size, Math.floor(a / size) - Math.floor(b / size))
  while (pending.length) {
    const end = ordered[ordered.length - 1].at(-1)!
    let best = Infinity
    let chosen = 0
    let reverse = false
    for (const [index, path] of pending.entries()) {
      const forward = distance(end, path[0])
      const backward = distance(end, path.at(-1)!)
      const gap = Math.min(forward, backward)
      // Keep connected strokes first, then favor nearby contours over distant details.
      const score = gap === 0 ? -1 : gap / (1 + Math.min(0.5, path.length / 200))
      if (score >= best) continue
      best = score
      chosen = index
      reverse = backward < forward
    }
    const [path] = pending.splice(chosen, 1)
    ordered.push(reverse ? path.reverse() : path)
  }
  return ordered
}

function replaceInkWithNearbyColor(colors: Buffer, inkLayer: Buffer) {
  const queue = new Int32Array(size * size)
  const filled = new Uint8Array(queue.length)
  let head = 0
  let tail = 0
  for (let i = 0; i < queue.length; i++) {
    if (inkLayer[i * 4 + 3]) continue
    const x = i % size
    if (x > 0 && x < size - 1 && i >= size && i < queue.length - size
      && offsets.some(offset => inkLayer[(i + offset) * 4 + 3])) continue
    filled[i] = 1
    queue[tail++] = i
  }
  const extend = (from: number, to: number) => {
    if (filled[to]) return
    filled[to] = 1
    colors.copy(colors, to * 4, from * 4, from * 4 + 4)
    queue[tail++] = to
  }
  while (head < tail) {
    const i = queue[head++]
    if (i % size > 0) extend(i, i - 1)
    if (i % size < size - 1) extend(i, i + 1)
    if (i >= size) extend(i, i - size)
    if (i < queue.length - size) extend(i, i + size)
  }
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

function addColorContours(colors: Buffer, ink: Uint8Array) {
  const contours = new Uint8Array(ink.length)
  const contrast = (a: number, b: number) => {
    const i = a * 4
    const j = b * 4
    return Math.abs(colors[i] - colors[j]) + Math.abs(colors[i + 1] - colors[j + 1]) + Math.abs(colors[i + 2] - colors[j + 2])
  }
  for (let y = 3; y < size - 3; y++) {
    for (let x = 3; x < size - 3; x++) {
      const i = y * size + x
      if (ink[i] || offsets.some(offset => ink[i + offset])) continue
      // Keep crisp boundaries between color regions, including light-on-light edges.
      const horizontal = contrast(i, i + size) >= 84 &&
        (contrast(i - 1, i + size - 1) >= 60 || contrast(i + 1, i + size + 1) >= 60)
      const vertical = contrast(i, i + 1) >= 84 &&
        (contrast(i - size, i - size + 1) >= 60 || contrast(i + size, i + size + 1) >= 60)
      if (horizontal || vertical) contours[i] = 1
    }
  }
  return contours
}

export async function traceImage(bytes: Uint8Array): Promise<{ strokes: Stroke[]; ink: string; color?: string; paintStrokes?: Stroke[]; paintMasks?: PaintMask[] }> {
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
    const luminance = Math.round(0.2126 * red + 0.7152 * green + 0.0722 * blue)
    const fill = chroma >= 18 && luminance >= 115
    pixels[i] = fill ? 255 : luminance
    // Give exposed white paper a soft tint while keeping enclosed whites and source colors.
    colors[i * 4] = paper[i] ? Math.round(red * 0.35 + 223 * 0.65) : red
    colors[i * 4 + 1] = paper[i] ? Math.round(green * 0.35 + 234 * 0.65) : green
    colors[i * 4 + 2] = paper[i] ? Math.round(blue * 0.35 + 228 * 0.65) : blue
    colors[i * 4 + 3] = 255
    if (fill || luminance >= 155) coloredPixels++
  }

  const dark = Uint8Array.from(pixels, (value, index) => {
    const x = index % size
    const y = Math.floor(index / size)
    return value < 155 && x > 1 && x < size - 2 && y > 1 && y < size - 2 ? 1 : 0
  })
  // Wide dark areas are paint, even when their color is close to graphite.
  // Find their interiors, then recover the dark area around them before tracing.
  const fillRadius = 5 * size / 288
  const darkDepth = measureInk(dark)
  const distanceToFill = measureInk(Uint8Array.from(darkDepth, depth => depth >= fillRadius ? 0 : 1))
  const ink = Uint8Array.from(dark, (value, index) => value && distanceToFill[index] >= fillRadius ? 1 : 0)
  const rgba = Buffer.alloc(ink.length * 4)
  for (let point = 0; point < ink.length; point++) {
    const x = point % size
    if (point < size || point >= ink.length - size || x === 0 || x === size - 1) continue
    if (!ink[point] && !offsets.some(offset => ink[point + offset])) continue
    rgba[point * 4] = 37
    rgba[point * 4 + 1] = 45
    rgba[point * 4 + 2] = 40
    rgba[point * 4 + 3] = Math.max(0, Math.min(255, Math.round((238 - pixels[point]) * 1.3)))
  }
  // Keep graphite separate from the color revealed by the marker.
  replaceInkWithNearbyColor(colors, rgba)
  // Use color edges only when the source lacks enough actual ink to trace.
  const outline = ink.reduce((sum, value) => sum + value, 0) >= 100 ? ink : addColorContours(colors, ink)
  if (outline !== ink) {
    for (let point = 0; point < outline.length; point++) {
      if (ink[point]) outline[point] = 1
      else if (outline[point]) rgba.set([37, 45, 40, 110], point * 4)
    }
  }
  const inkCount = outline.reduce((sum, value) => sum + value, 0)
  if (inkCount < 100 || inkCount > ink.length * 0.55) throw new Error('Image has insufficient line contrast')

  const distances = measureInk(outline)
  const paths = tracePaths(thin(outline))
  if (paths.length === 0) throw new Error('Image has no traceable lines')
  const strokes: Stroke[] = []
  for (const path of orderPaths(paths)) {
    if (strokes.length >= 700) break
    for (let start = 0; start < path.length; start += 90) {
      if (strokes.length >= 700) break
      const chunk = path.slice(start, start + 91)
      if (start > 0 && chunk.length === 1) break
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

  const toPng = async (pixels: Buffer, softenInk = false) => {
    const layer = () => sharp(pixels, { raw: { width: size, height: size, channels: 4 } })
    let png = await (softenInk ? layer().blur(0.45) : layer()).png().toBuffer()
    // Keep detailed images within the existing data URL budget.
    if (png.length > 330_000) png = await layer().resize(272, 272).png().toBuffer()
    return 'data:image/png;base64,' + png.toString('base64')
  }
  const [inkLayer, color] = await Promise.all([toPng(rgba, true), coloredPixels >= 50 ? toPng(colors) : undefined])
  return { strokes, ink: inkLayer, color, ...(color ? await planPaintStrokes(colors, size) : undefined) }
}
