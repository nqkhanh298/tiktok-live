import { buildCartoonPrompt, validateDescription } from '../../../lib/prompt'
import { generateImage, imageConfig, ImageError } from '../../../lib/images'
import { reserveGeneration } from '../../../lib/generation-limit'

export const runtime = 'nodejs'
export const maxDuration = 120

export async function POST(request: Request) {
  const raw = await request.json().catch(() => null)
  const description = validateDescription(raw?.description)
  if (!description) return Response.json({ error: 'Hãy nhập mô tả từ 1 đến 300 ký tự.' }, { status: 400 })

  const provider = process.env.IMAGE_PROVIDER || 'gemini'
  if ((provider !== 'gemini' && provider !== 'openai') || !imageConfig(provider).key) {
    return Response.json({ error: 'Máy chủ chưa được cấu hình để vẽ tranh.' }, { status: 503 })
  }
  const client = process.env.VERCEL === '1'
    ? request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    : 'local'
  const reservation = reserveGeneration(client)
  if (!reservation.release) return Response.json(
    { error: 'Bạn đã hết lượt tạm thời. Hãy thử lại sau.' },
    { status: 429, headers: { 'Retry-After': String(reservation.retryAfter) } },
  )

  const started = Date.now()
  try {
    const image = await generateImage(provider, buildCartoonPrompt(description))
    console.info('image_generated', { provider, model: image.model, elapsedMs: Date.now() - started, usage: image.usage })
    return new Response(image.bytes, { headers: { 'Content-Type': image.mime, 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.warn('image_generation_failed', { provider, elapsedMs: Date.now() - started, reason: error instanceof ImageError ? error.message : 'unexpected' })
    if (error instanceof ImageError) {
      if (error.kind === 'blocked') return Response.json({ error: 'Mô tả này không thể chuyển thành tranh. Hãy thử một cảnh khác.' }, { status: 422 })
      if (error.kind === 'timeout') return Response.json({ error: 'Vẽ tranh mất quá nhiều thời gian. Bạn có thể thử lại sau.' }, { status: 504 })
      if (error.kind === 'busy') return Response.json({ error: 'Dịch vụ vẽ tranh đang bận. Hãy thử lại sau.' }, { status: 503 })
    }
    return Response.json({ error: 'Chưa nhận được tranh. Hãy thử lại sau.' }, { status: 502 })
  } finally {
    reservation.release()
  }
}
