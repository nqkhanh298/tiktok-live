import sharp from 'sharp'
import { join } from 'node:path'
import { readLiveDrawing } from '../../../lib/strokes'

export const runtime = 'nodejs'
export const maxDuration = 30

const size = 512
const background = '#fff9ed'
const maxBodyBytes = 1_600_000
const uploadEndpoint = 'https://tmpfiles.org/api/v1/upload'
const sharedLink = /^https:\/\/tmpfiles\.org\/[a-z0-9]+\/ve-vui\.png$/i

export async function POST(request: Request) {
  if (Number(request.headers.get('content-length')) > maxBodyBytes) {
    return Response.json({ error: 'Tranh vượt kích thước xuất ảnh.' }, { status: 413 })
  }
  const input = await request.text()
  if (input.length > maxBodyBytes) return Response.json({ error: 'Tranh vượt kích thước xuất ảnh.' }, { status: 413 })
  const drawing = readLiveDrawing(input)
  if (!drawing || drawing.eraseStartedAt !== undefined) return Response.json({ error: 'Chưa có tranh hợp lệ để xuất.' }, { status: 400 })

  let png: Buffer
  try {
    const layers = []
    for (const source of [drawing.color, drawing.ink]) {
      if (!source) continue
      const image = sharp(Buffer.from(source.split(',')[1], 'base64'), { limitInputPixels: 1_048_576 })
      if ((await image.metadata()).format !== 'png') throw new Error('Invalid layer')
      layers.push({ input: await image.resize(size, size, { fit: 'fill' }).png().toBuffer() })
    }
    if (!drawing.ink) {
      const paths = drawing.strokes.map(({ d, color, width }) =>
        `<path d="${d}" stroke="${color}" stroke-width="${width}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`).join('')
      layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${paths}</svg>`) })
    }
    const image = await sharp({ create: {
      width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 },
    } }).composite(layers).png().toBuffer()
    const cropped = await sharp(image).trim({ background: '#00000000', threshold: 0 })
      .png().toBuffer({ resolveWithObject: true })
    const padding = Math.max(12, Math.round(Math.max(cropped.info.width, cropped.info.height) * 0.06))
    png = await sharp(cropped.data).flatten({ background })
      .extend({ top: padding, right: padding, bottom: padding, left: padding, background })
      .png().toBuffer()
    if (drawing.viewerName) {
      const name = drawing.viewerName.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      const signature = await sharp({ text: {
        text: `<span foreground="#374967">${name}</span>`,
        font: 'Patrick Hand 20',
        fontfile: join(process.cwd(), 'public/fonts/patrick-hand.ttf'),
        wrap: 'none',
        rgba: true,
      } }).png().toBuffer()
      const signedWidth = Math.max(160, cropped.info.width)
      const label = await sharp(signature).resize({ width: Math.min(280, signedWidth), withoutEnlargement: true })
        .png().toBuffer({ resolveWithObject: true })
      const withSpace = await sharp(png).extend({
        top: label.info.height + padding, left: 0, right: signedWidth - cropped.info.width,
        bottom: 0, background,
      }).png().toBuffer()
      png = await sharp(withSpace).composite([{
        input: label.data,
        left: signedWidth + padding - label.info.width,
        top: padding,
      }]).png().toBuffer()
    }
  } catch {
    return Response.json({ error: 'Không ghép được các lớp của tranh.' }, { status: 400 })
  }

  const form = new FormData()
  form.set('expire', '172800')
  form.set('file', new Blob([Uint8Array.from(png)], { type: 'image/png' }), 've-vui.png')
  try {
    const response = await fetch(uploadEndpoint, {
      method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(12_000),
    })
    const result = response.ok ? await response.json() : undefined
    const url = result?.data?.url
    if (result?.status === 'success' && typeof url === 'string' && sharedLink.test(url)) {
      return Response.json({ url }, { headers: { 'Cache-Control': 'no-store' } })
    }
  } catch {
    // A failed upload can still return the finished PNG to the browser.
  }
  return new Response(Uint8Array.from(png), {
    headers: {
      'Content-Type': 'image/png',
      'Content-Disposition': 'attachment; filename="ve-vui.png"',
      'Cache-Control': 'no-store',
    },
  })
}
