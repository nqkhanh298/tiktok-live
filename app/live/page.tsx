'use client'

import Image from 'next/image'
import { useEffect, useRef, useState } from 'react'
import { liveQueueKey, queueActions, readLiveQueue } from '../../lib/live-queue'
import { eraseDurationMs, liveDrawingKey, readLiveDrawing, type ColorSweep, type LiveDrawing } from '../../lib/strokes'

const giftRules = [
  {
    gifts: [
      { icon: 'rose', name: 'Hoa hồng' },
      { icon: 'heart', name: 'Trái tim' },
      { icon: 'tiktok', name: 'TikTok' },
      { icon: 'ice-cream', name: 'Kem ốc quế' },
      { icon: 'gg', name: 'GG' },
    ],
    action: 'Chọn ngẫu nhiên để vẽ avatar',
  },
  { gifts: [{ icon: 'perfume', name: 'Nước hoa' }], action: queueActions.avatar },
  { gifts: [{ icon: 'doughnut', name: 'Donut' }], action: queueActions.chibi },
  {
    gifts: [{ icon: 'cap', name: 'Mũ lưỡi trai' }, { icon: 'paper-crane', name: 'Hạc giấy' }],
    action: queueActions.comment,
  },
  {
    gifts: [{ icon: 'hand-heart', name: 'Thả tim' }, { icon: 'flowers', name: 'Bó hoa' }],
    action: queueActions.combined,
  },
]

function prepareTrack(paths: (SVGPathElement | null)[], detailed: boolean, coloring = false) {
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
    const pixels = Number(path.dataset.paintPixels)
    const drawWeight = coloring && pixels > 0 ? Math.max(2, pixels / 12) : Math.max(length, 12)
    const travel = gap > 2 ? Math.max(3, gap * (detailed ? 0.32 : 0.24)) : 0
    const lift = coloring ? Math.min(travel, drawWeight * 0.2) : travel
    const weight = drawWeight + lift
    totalWeight += weight
    segments.push({ path, length, end: totalWeight, weight, lift, start, previousEnd })
    previousEnd = path.getPointAtLength(length)
  }
  if (detailed && !coloring && segments.length) {
    // Reserve some time per stroke so tiny details remain visible beside long contours.
    const extraPerStroke = totalWeight / segments.length * 0.5
    segments.forEach((segment, index) => {
      segment.weight += extraPerStroke
      segment.end += (index + 1) * extraPerStroke
    })
    totalWeight = segments[segments.length - 1].end
  }
  let cursor = 0

  return (progress: number, tool: SVGGElement | null) => {
    const position = Math.min(1, progress) * totalWeight
    while (cursor < segments.length && position >= segments[cursor].end) {
      const { path } = segments[cursor++]
      path.style.visibility = 'visible'
      path.style.strokeDashoffset = '0'
    }
    const segment = segments[cursor]
    if (!segment || progress >= 1) {
      tool?.setAttribute('visibility', 'hidden')
      return
    }

    if (coloring) tool?.style.setProperty('--pigment', segment.path.dataset.pigment ?? '#26766d')
    const elapsed = Math.max(0, segment.weight - (segment.end - position))
    if (segment.previousEnd && elapsed < segment.lift) {
      const t = elapsed / segment.lift
      const x = segment.previousEnd.x + (segment.start.x - segment.previousEnd.x) * t
      const y = segment.previousEnd.y + (segment.start.y - segment.previousEnd.y) * t
      placeTool(tool, x, y - Math.sin(t * Math.PI) * 9, coloring ? markerAngle(x, y) : 145, true)
      return
    }
    const t = (elapsed - segment.lift) / (segment.weight - segment.lift)
    const eased = t * t * (3 - 2 * t)
    const fraction = detailed ? (t + eased) / 2 : eased
    segment.path.style.visibility = fraction > 0 ? 'visible' : 'hidden'
    segment.path.style.strokeDashoffset = String(1 - fraction)
    const point = segment.path.getPointAtLength(segment.length * fraction)
    placeTool(tool, point.x, point.y, (coloring ? markerAngle(point.x, point.y) : 132) + Math.sin(t * Math.PI * 2) * 6)
  }
}

function markerAngle(x: number, y: number) {
  const rightEdge = x > 440
  if (y < 65) return rightEdge ? -45 : -135
  return rightEdge ? 45 : 135
}

function placeTool(tool: SVGGElement | null, x: number, y: number, angle: number, lifted = false) {
  tool?.setAttribute('transform', `translate(${x} ${y}) rotate(${angle})`)
  tool?.setAttribute('visibility', 'visible')
  tool?.setAttribute('opacity', lifted ? '0.94' : '1')
}

function paintTileId(tile: ColorSweep) {
  return `live-tile-${tile.x}-${tile.y}-${tile.width}-${tile.height}`
}

function AnimatedDrawing({ drawing }: { drawing: LiveDrawing }) {
  const paths = useRef<(SVGPathElement | null)[]>([])
  const paintPaths = useRef<(SVGPathElement | null)[]>([])
  const pencil = useRef<SVGGElement>(null)
  const marker = useRef<SVGGElement>(null)
  const colorLayer = useRef<SVGImageElement>(null)
  const inkLayer = useRef<SVGImageElement>(null)
  const signature = useRef<SVGTextElement>(null)
  const erasePath = useRef<SVGPathElement>(null)
  const eraser = useRef<SVGGElement>(null)
  const eraseStartedAt = drawing.eraseStartedAt
  const paintTiles = new Map<string, ColorSweep>()
  for (const stroke of drawing.paintStrokes ?? []) {
    if (stroke.paintTile) paintTiles.set(paintTileId(stroke.paintTile), stroke.paintTile)
  }

  useEffect(() => {
    const pencilTool = pencil.current
    const markerTool = marker.current
    const colorImage = colorLayer.current
    const inkImage = inkLayer.current
    const detailed = drawing.seconds >= 60
    const drawOutline = prepareTrack(paths.current, detailed)
    const paint = prepareTrack(paintPaths.current, detailed, true)
    let frame = 0
    const duration = drawing.seconds * 1000
    const outlineEnd = drawing.color ? duration * 0.76 : duration
    const paintStart = drawing.color ? outlineEnd + 1200 : duration
    const paintDuration = drawing.color ? Math.max(4000, duration - outlineEnd + (detailed ? duration * 0.06 : 0)) : 0
    const finish = paintStart + paintDuration
    pencilTool?.setAttribute('visibility', 'hidden')
    markerTool?.setAttribute('visibility', 'hidden')
    const started = performance.now() - Math.max(0, Date.now() - drawing.startedAt)
    const drawFrame = () => {
      const elapsed = eraseStartedAt === undefined ? performance.now() - started : eraseStartedAt - drawing.startedAt
      const complete = elapsed >= finish
      const colorProgress = drawing.color ? Math.min(1, Math.max(0, (elapsed - paintStart) / (finish - paintStart))) : 0
      signature.current?.setAttribute('visibility', complete ? 'visible' : 'hidden')
      drawOutline(Math.max(0, elapsed / outlineEnd), eraseStartedAt === undefined ? pencilTool : null)
      if (elapsed >= outlineEnd) inkImage?.removeAttribute('mask')
      else inkImage?.setAttribute('mask', 'url(#live-ink-reveal)')
      if (drawing.color && drawing.paintStrokes && elapsed >= paintStart) {
        paint(colorProgress, eraseStartedAt === undefined ? markerTool : null)
        if (complete) colorImage?.removeAttribute('mask')
      }
      if (drawing.color && !drawing.paintStrokes) colorImage?.setAttribute('opacity', String(colorProgress))
      if (!complete && eraseStartedAt === undefined) frame = requestAnimationFrame(drawFrame)
    }
    drawFrame()
    return () => cancelAnimationFrame(frame)
  }, [drawing, eraseStartedAt])

  useEffect(() => {
    const path = erasePath.current
    const tool = eraser.current
    if (eraseStartedAt === undefined || !path || !tool) return
    const started = performance.now() - Math.max(0, Date.now() - eraseStartedAt)
    const distance = path.getTotalLength()
    let frame = 0
    const erase = () => {
      const progress = Math.min(1, (performance.now() - started) / eraseDurationMs)
      path.style.visibility = progress > 0 ? 'visible' : 'hidden'
      path.style.strokeDashoffset = String(1 - progress)
      if (progress === 1) {
        tool.setAttribute('visibility', 'hidden')
        return
      }
      const point = path.getPointAtLength(distance * progress)
      placeTool(tool, point.x, point.y, -12 + Math.sin(progress * 8 * Math.PI) * 5)
      frame = requestAnimationFrame(erase)
    }
    erase()
    return () => cancelAnimationFrame(frame)
  }, [eraseStartedAt])

  const inkPaths = drawing.strokes.map((stroke, index) => (
        <path key={index} ref={element => { paths.current[index] = element }}
          d={stroke.d} stroke={stroke.color} strokeWidth={stroke.width} fill="none"
          pathLength={1} strokeDasharray="1 1" strokeDashoffset={1}
          strokeLinecap="round" strokeLinejoin="round" visibility="hidden" />
  ))

  return (
    <svg className="drawing" viewBox="0 0 512 512" role="img" aria-label="Tranh hoạt hình vẽ từng nét">
      {eraseStartedAt !== undefined && (
        <defs>
          <mask id="live-erase-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
            <rect width="512" height="512" fill="white" />
            <path ref={erasePath} d="M 0 56 H 512 V 185 H 0 V 314 H 512 V 443 H 0"
              fill="none" stroke="black" strokeWidth="142" strokeLinecap="round" strokeLinejoin="round"
              pathLength={1} strokeDasharray="1 1" strokeDashoffset={1} visibility="hidden" />
          </mask>
        </defs>
      )}
      <g mask={eraseStartedAt !== undefined ? 'url(#live-erase-mask)' : undefined}>
        {drawing.color && (
          drawing.paintStrokes ? (
            <>
              <defs>
                {[...paintTiles].map(([id, tile]) => (
                  <clipPath key={id} id={id} clipPathUnits="userSpaceOnUse">
                    <rect x={tile.x} y={tile.y} width={tile.width} height={tile.height} />
                  </clipPath>
                ))}
                {drawing.paintMasks?.map(({ color, mask }) => (
                  <mask key={color} id={`live-pigment-${color.slice(1)}`} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                    <image href={mask} width="512" height="512" />
                  </mask>
                ))}
                <mask id="live-paint-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                  {drawing.paintStrokes.map((stroke, index) => (
                    <path key={index} ref={element => { paintPaths.current[index] = element }}
                      d={stroke.d} data-pigment={stroke.color} stroke="white" strokeWidth={stroke.width}
                      data-paint-pixels={stroke.paintPixels}
                      mask={drawing.paintMasks?.some(({ color }) => color === stroke.color) ? `url(#live-pigment-${stroke.color.slice(1)})` : undefined}
                      clipPath={stroke.paintTile ? `url(#${paintTileId(stroke.paintTile)})` : undefined}
                      fill="none" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1}
                      strokeLinecap={stroke.paintTile ? 'butt' : 'round'} visibility="hidden" />
                  ))}
                </mask>
              </defs>
              <image ref={colorLayer} href={drawing.color} width="512" height="512" mask="url(#live-paint-mask)" />
            </>
          ) : (
            <image ref={colorLayer} href={drawing.color} width="512" height="512" opacity="0" />
          )
        )}
        {drawing.ink ? (
          <>
            <defs>
              <mask id="live-ink-reveal" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                {inkPaths}
              </mask>
            </defs>
            <image ref={inkLayer} href={drawing.ink} width="512" height="512" mask="url(#live-ink-reveal)" />
          </>
        ) : inkPaths}
        {drawing.viewerName && (
          <text ref={signature} className="drawing-signature" x="492" y="27" visibility="hidden"
            textAnchor="end" fontSize={Math.min(22, 280 / drawing.viewerName.length)}
            transform="rotate(-4 492 27)" stroke="#fff9ed" strokeWidth=".65" strokeLinejoin="round" paintOrder="stroke">
            {drawing.viewerName}
          </text>
        )}
      </g>
      {eraseStartedAt !== undefined && (
        <g ref={eraser} data-tool="eraser" visibility="hidden" aria-hidden="true">
          <rect x="-42" y="-60" width="84" height="120" rx="17" fill="#e78f88" stroke="#623d35" strokeWidth="2" />
          <path d="M -42 -23 H 42 V 29 H -42 Z" fill="#fff2d6" stroke="#623d35" strokeWidth="2" />
          <path d="M -32 -8 H 31 M -32 3 H 18" fill="none" stroke="#be8472" strokeWidth="3" strokeLinecap="round" />
          <path d="M -33 -38 V -44 Q -33 -51 -25 -51 H 10" fill="none" stroke="#ffc2b7" strokeWidth="3" strokeLinecap="round" />
        </g>
      )}
      <g ref={pencil} data-tool="pencil" visibility="hidden" aria-hidden="true" stroke="#252d28" strokeWidth="1.4" strokeLinejoin="round">
        <path d="M0 0 L-13 -5 H-48 V5 H-13Z" fill="#efb94e" />
        <path d="M0 0 L-13 -5 V5Z" fill="#f3d1a3" />
        <path d="M0 0 L-4 -1.6 V1.6Z" fill="#252d28" />
        <path d="M-47 -4 V4 M-16 -2 H-44" fill="none" stroke="#a1622a" />
        <path d="M-48 -5 H-54 Q-59 -5 -59 0 Q-59 5 -54 5 H-48Z" fill="#e78e88" />
        <path d="M-49 -5 V5 H-45 V-5Z" fill="#d8d8c3" />
      </g>
      <g ref={marker} data-tool="marker" visibility="hidden" aria-hidden="true" stroke="#263831" strokeWidth="2.1" strokeLinejoin="round">
        <path d="M0 0 V3 H-10 V-3 H-3Z" fill="var(--pigment, #26766d)" />
        <path d="M-10 -4 L-16 -7 H-49 Q-54 -7 -54 -2 V2 Q-54 7 -49 7 H-16 L-10 4Z" fill="var(--pigment, #8bd0bc)" />
        <path d="M-45 -3 H-20 M-44 -6 V6 M-17 -6 V6" fill="none" />
      </g>
    </svg>
  )
}

export default function LiveScreen() {
  const [drawing, setDrawing] = useState<LiveDrawing | null>(null)
  const [queue, setQueue] = useState<string[]>([])

  useEffect(() => {
    const sync = () => {
      try {
        const stored = readLiveDrawing(localStorage.getItem(liveDrawingKey))
        const erased = stored?.eraseStartedAt !== undefined && Date.now() - stored.eraseStartedAt >= eraseDurationMs
        setDrawing(erased ? null : stored)
      } catch {
        setDrawing(null)
      }
    }
    const syncQueue = () => {
      try {
        setQueue(readLiveQueue(localStorage.getItem(liveQueueKey)))
      } catch {
        setQueue([])
      }
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === liveDrawingKey || event.key === null) sync()
      if (event.key === liveQueueKey || event.key === null) syncQueue()
    }
    window.addEventListener('storage', onStorage)
    sync()
    syncQueue()
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  return (
    <main className="live-screen">
      <div className="live-frame" aria-label="Khung phát dọc 9:16">
        <ul className="live-gift-rules" aria-label="Quà TikTok và phần vẽ">
          {giftRules.map(({ gifts, action }) => (
            <li key={action} aria-label={`${gifts.map(({ name }) => name).join(' hoặc ')}. ${action}`}>
              {gifts.map(({ icon, name }) => (
                <Image key={icon} src={`/gifts/tiktok-${icon}.webp`} alt={name} width={195} height={195} unoptimized />
              ))}
              <span>{' → '}{action}</span>
            </li>
          ))}
        </ul>
        <div className="live-art">
          {drawing && <AnimatedDrawing key={drawing.id} drawing={drawing} />}
        </div>
        {queue.length > 0 && (
          <section className="live-queue" aria-labelledby="live-queue-title">
            <h2 id="live-queue-title">Danh sách chờ</h2>
            <ul>
              {queue.slice(0, 5).map((line, index) => <li key={index}>{line}</li>)}
            </ul>
            {queue.length > 5 && <p>+ {queue.length - 5} yêu cầu khác</p>}
          </section>
        )}
      </div>
    </main>
  )
}
