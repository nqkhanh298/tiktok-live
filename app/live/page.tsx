'use client'

import { useEffect, useRef, useState } from 'react'
import { liveDrawingKey, readLiveDrawing, type LiveDrawing } from '../../lib/strokes'

function prepareTrack(paths: (SVGPathElement | null)[]) {
  const segments: {
    path: SVGPathElement; length: number; end: number; weight: number; lift: number;
    start: DOMPoint; previousEnd?: DOMPoint;
  }[] = []
  let totalWeight = 0
  let previousEnd: DOMPoint | undefined
  for (const path of paths) {
    if (!path) continue
    let length = 0
    try {
      length = path.getTotalLength()
    } catch {
      continue
    }
    if (!Number.isFinite(length) || length <= 0) continue
    const start = path.getPointAtLength(0)
    const gap = previousEnd ? Math.hypot(start.x - previousEnd.x, start.y - previousEnd.y) : 0
    const lift = gap > 12 ? Math.min(18, gap * 0.16) : 0
    const weight = Math.max(length, 12) + lift
    totalWeight += weight
    segments.push({ path, length, end: totalWeight, weight, lift, start, previousEnd })
    previousEnd = path.getPointAtLength(length)
  }
  let cursor = 0

  return (progress: number, tool: SVGGElement | null, coloring = false) => {
    const position = Math.min(1, progress) * totalWeight
    while (cursor < segments.length && position >= segments[cursor].end) {
      const { path } = segments[cursor++]
      path.style.visibility = 'visible'
      path.style.strokeDashoffset = '0'
    }
    const segment = segments[cursor]
    if (!segment || !tool || progress >= 1) return

    if (coloring) tool.style.setProperty('--pigment', segment.path.dataset.pigment ?? '#26766d')
    const elapsed = Math.max(0, segment.weight - (segment.end - position))
    if (segment.previousEnd && elapsed < segment.lift) {
      const t = elapsed / segment.lift
      const x = segment.previousEnd.x + (segment.start.x - segment.previousEnd.x) * t
      const y = segment.previousEnd.y + (segment.start.y - segment.previousEnd.y) * t
      placeTool(tool, x, y - Math.sin(t * Math.PI) * 9, 145, true)
      return
    }
    const t = (elapsed - segment.lift) / (segment.weight - segment.lift)
    const fraction = t * t * (3 - 2 * t)
    segment.path.style.visibility = fraction > 0 ? 'visible' : 'hidden'
    segment.path.style.strokeDashoffset = String(1 - fraction)
    const point = segment.path.getPointAtLength(segment.length * fraction)
    placeTool(tool, point.x, point.y, 132 + Math.sin(t * Math.PI * 2) * (coloring ? 12 : 6))
  }
}

function placeTool(tool: SVGGElement | null, x: number, y: number, angle: number, lifted = false) {
  tool?.setAttribute('transform', `translate(${x} ${y}) rotate(${angle})`)
  tool?.setAttribute('visibility', 'visible')
  tool?.setAttribute('opacity', lifted ? '0.66' : '1')
}

function AnimatedDrawing({ drawing }: { drawing: LiveDrawing }) {
  const paths = useRef<(SVGPathElement | null)[]>([])
  const paintPaths = useRef<(SVGPathElement | null)[]>([])
  const pencil = useRef<SVGGElement>(null)
  const marker = useRef<SVGGElement>(null)
  const painted = useRef<SVGRectElement>(null)
  const activeSweep = useRef<SVGRectElement>(null)

  useEffect(() => {
    const pencilTool = pencil.current
    const markerTool = marker.current
    const paintedArea = painted.current
    const sweepArea = activeSweep.current
    const drawOutline = prepareTrack(paths.current)
    const paint = prepareTrack(paintPaths.current)
    const sweeps = drawing.colorSweeps ?? Array.from({ length: 8 }, (_, index) => ({
      x: index * 64, y: 0, width: 64, height: 512,
    }))
    let frame = 0
    const outlineEnd = drawing.color ? (drawing.paintStrokes ? 0.65 : 0.78) : 1
    const started = performance.now() - Math.max(0, Date.now() - drawing.startedAt)
    const drawFrame = () => {
      const progress = Math.min(1, (performance.now() - started) / (drawing.seconds * 1000))
      pencilTool?.setAttribute('visibility', 'hidden')
      markerTool?.setAttribute('visibility', 'hidden')
      drawOutline(progress / outlineEnd, pencilTool)
      if (drawing.color && drawing.paintStrokes && progress >= outlineEnd) {
        paint((progress - outlineEnd) / (1 - outlineEnd), markerTool, true)
      }
      if (drawing.color && paintedArea && sweepArea && progress >= outlineEnd) {
        if (progress === 1) {
          paintedArea.setAttribute('width', '512')
          sweepArea.setAttribute('height', '0')
        } else {
          const phase = ((progress - outlineEnd) / (1 - outlineEnd)) * sweeps.length
          const index = Math.min(sweeps.length - 1, Math.floor(phase))
          const sweep = sweeps[index]
          const t = phase - index
          const height = t * t * (3 - 2 * t) * sweep.height
          const down = index % 2 === 0
          const y = down ? sweep.y : sweep.y + sweep.height - height
          paintedArea.setAttribute('width', String(sweep.x))
          sweepArea.setAttribute('x', String(sweep.x))
          sweepArea.setAttribute('y', String(y))
          sweepArea.setAttribute('width', String(sweep.width))
          sweepArea.setAttribute('height', String(height))
          placeTool(markerTool, sweep.x + sweep.width / 2, down ? y + height : y, down ? 124 : 139)
        }
      }
      if (progress < 1) frame = requestAnimationFrame(drawFrame)
    }
    drawFrame()
    return () => cancelAnimationFrame(frame)
  }, [drawing])

  const inkPaths = drawing.strokes.map((stroke, index) => (
        <path key={index} ref={element => { paths.current[index] = element }}
          d={stroke.d} stroke={stroke.color} strokeWidth={stroke.width} fill="none"
          pathLength={1} strokeDasharray="1 1" strokeDashoffset={1}
          strokeLinecap="round" strokeLinejoin="round" visibility="hidden" />
  ))

  return (
    <svg className="drawing" viewBox="0 0 512 512" role="img" aria-label="Tranh hoạt hình vẽ từng nét">
      {drawing.color && (
        drawing.paintStrokes ? (
          <>
            <defs>
              <mask id="live-paint-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                {drawing.paintStrokes.map((stroke, index) => (
                  <path key={index} ref={element => { paintPaths.current[index] = element }}
                    d={stroke.d} data-pigment={stroke.color} stroke="white" strokeWidth={stroke.width}
                    fill="none" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1}
                    strokeLinecap="round" visibility="hidden" />
                ))}
              </mask>
            </defs>
            <image href={drawing.color} width="512" height="512" mask="url(#live-paint-mask)" />
          </>
        ) : (
          <>
            <defs>
              <clipPath id="live-color-reveal" clipPathUnits="userSpaceOnUse">
                <rect ref={painted} x="0" y="0" width="0" height="512" />
                <rect ref={activeSweep} width="0" height="0" />
              </clipPath>
            </defs>
            <image href={drawing.color} width="512" height="512" clipPath="url(#live-color-reveal)" />
          </>
        )
      )}
      {drawing.ink ? (
        <>
          <defs>
            <mask id="live-ink-reveal" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
              {inkPaths}
            </mask>
          </defs>
          <image href={drawing.ink} width="512" height="512" mask="url(#live-ink-reveal)" />
        </>
      ) : inkPaths}
      <g ref={pencil} data-tool="pencil" visibility="hidden" aria-hidden="true" stroke="#252d28" strokeWidth="1.4" strokeLinejoin="round">
        <path d="M0 0 L-13 -5 H-48 V5 H-13Z" fill="#efb94e" />
        <path d="M0 0 L-13 -5 V5Z" fill="#f3d1a3" />
        <path d="M0 0 L-4 -1.6 V1.6Z" fill="#252d28" />
        <path d="M-47 -4 V4 M-16 -2 H-44" fill="none" stroke="#a1622a" />
        <path d="M-48 -5 H-54 Q-59 -5 -59 0 Q-59 5 -54 5 H-48Z" fill="#e78e88" />
        <path d="M-49 -5 V5 H-45 V-5Z" fill="#d8d8c3" />
      </g>
      <g ref={marker} data-tool="marker" visibility="hidden" aria-hidden="true" stroke="#205c53" strokeWidth="1.4" strokeLinejoin="round">
        <path d="M0 0 V3 H-10 V-3 H-3Z" fill="var(--pigment, #26766d)" />
        <path d="M-10 -4 L-16 -7 H-49 Q-54 -7 -54 -2 V2 Q-54 7 -49 7 H-16 L-10 4Z" fill="var(--pigment, #8bd0bc)" />
        <path d="M-45 -3 H-20 M-44 -6 V6 M-17 -6 V6" fill="none" />
      </g>
    </svg>
  )
}

export default function LiveScreen() {
  const [drawing, setDrawing] = useState<LiveDrawing | null>(null)

  useEffect(() => {
    const sync = () => {
      try {
        setDrawing(readLiveDrawing(localStorage.getItem(liveDrawingKey)))
      } catch {
        setDrawing(null)
      }
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === liveDrawingKey || event.key === null) sync()
    }
    window.addEventListener('storage', onStorage)
    sync()
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  return (
    <main className="live-screen">
      <div className="live-frame" aria-label="Khung phát dọc 9:16">
        {drawing && <AnimatedDrawing key={drawing.id} drawing={drawing} />}
      </div>
    </main>
  )
}
