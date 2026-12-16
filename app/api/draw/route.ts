import { reserveGeneration } from '../../../lib/generation-limit'
import { generateImage, imageConfig, ImageError } from '../../../lib/images'
import { sampleStrokes } from '../../../lib/live-example'
import { validateDescription } from '../../../lib/prompt'
import { buildSketchIdea } from '../../../lib/sketch-idea'
import { isRedrawRequest, referenceFileError, referenceSizeLimit } from '../../../lib/reference'
import { prepareReference } from '../../../lib/reference-image'
import { traceImage } from '../../../lib/trace-image'

export const runtime = 'nodejs'
export const maxDuration = 120

export async function POST(request: Request) {
  const multipart = request.headers.get('content-type')?.startsWith('multipart/form-data')
  if (Number(request.headers.get('content-length')) > referenceSizeLimit + 16_384) {
    return Response.json({ error: referenceFileError }, { status: 413 })
  }
  const form = multipart ? await request.formData().catch(() => null) : null
  if (multipart && !form) return Response.json({ error: 'Không đọc được dữ liệu tải lên.' }, { status: 400 })
  const input = multipart ? null : await request.json().catch(() => null)
  if (input?.sample === true) {
    const paths = sampleStrokes.map(({ d, color, width }) =>
      `<path d="${d}" stroke="${color}" stroke-width="${width}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`).join('')
    const fills = [
      '<path fill="#e9ad73" d="M175 373 C148 351 146 303 176 275 Q211 246 255 267 Q281 300 264 354 Q254 374 263 390 L180 389 Q155 382 175 373Z"/>',
      '<path fill="#f3bb78" d="M239 226 C235 171 278 142 330 147 C377 150 401 178 405 209 Q449 211 431 230 Q415 251 387 258 Q371 287 337 281 Q286 275 268 242Z"/>',
      '<path fill="#d18a60" d="M257 167 C227 156 202 192 206 228 C209 254 233 260 249 240 Q264 215 267 185Z"/>',
      '<path fill="#8bd0bc" d="M388 254 C414 261 441 286 458 310 C474 338 447 350 422 335 C402 323 390 299 371 284 Q366 276 372 270Z"/>',
    ].join('')
    const fixture = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">${fills}${paths}</svg>`)
    const drawing = await traceImage(fixture)
    return Response.json(drawing, { headers: { 'Cache-Control': 'no-store' } })
  }
  const rawDescription = form?.get('description') ?? input?.description ?? ''
  const description = validateDescription(rawDescription)
  const upload = form?.get('reference')
  if ((rawDescription !== '' && !description) || (upload != null && !(upload instanceof File))) {
    return Response.json({ error: 'Hãy nhập mô tả tối đa 300 ký tự hoặc chọn ảnh hợp lệ.' }, { status: 400 })
  }
  if (!description && !upload) return Response.json({ error: 'Hãy nhập mô tả hoặc chọn một ảnh tham chiếu.' }, { status: 400 })
  let reference: Uint8Array<ArrayBuffer> | undefined
  if (upload instanceof File) {
    reference = await prepareReference(upload).catch(() => undefined)
    if (!reference) return Response.json({ error: referenceFileError }, { status: 400 })
  }

  const provider = process.env.IMAGE_PROVIDER || 'gemini'
  if ((provider !== 'gemini' && provider !== 'openai') || !imageConfig(provider).key) {
    return Response.json(
      { error: 'Chưa có API key cho model tạo ảnh. Bạn vẫn có thể chạy bài vẽ mẫu.' },
      { status: 503 },
    )
  }

  const client = process.env.VERCEL === '1'
    ? request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
    : 'local'
  const reservation = reserveGeneration(client)
  if (!reservation.release) {
    const messages = {
      pending: 'Một lượt vẽ đang được chuẩn bị. Hãy đợi lượt đó xong.',
      daily: 'Vẽ Vui đã đạt giới hạn lượt trong ngày.',
      minute: `Vẽ Vui đang giới hạn lượt theo phút. Thử lại sau ${reservation.retryAfter} giây.`,
    }
    return Response.json(
      { error: messages[reservation.reason] },
      { status: 429, headers: { 'Retry-After': String(reservation.retryAfter) } },
    )
  }

  try {
    const redraw = Boolean(reference && (!description || isRedrawRequest(description)))
    const idea = description && !redraw ? await buildSketchIdea(description, Boolean(reference)) : undefined
    const prompt = [
      'Vẽ một doodle phác nhanh bằng tay trên giấy sổ tay, kiểu người ngồi vẽ nghịch để chọc bạn cười. Nét mực than mềm và hơi lệch, có chỗ nhấn tay đậm, chỗ nhấc bút hở nhẹ. Hình cố tình không cân đối, phóng đại một biểu cảm hoặc một cử chỉ, mắt nhìn láu lỉnh hoặc miệng cười lệch khi phù hợp.',
      'Trò đùa phải đọc được chỉ bằng hình. Bố cục một cảnh, một trò đùa cụ thể, tối đa hai đạo cụ. Ưu tiên một tư thế ngốc nghếch và một gương mặt dễ đọc ở cỡ nhỏ. Nhân vật, hành động và đồ vật chính phải đúng câu gốc.',
      'Đây là hình phác sổ tay, không phải trang truyện tranh, sticker, logo hay hình minh họa vector. Bối cảnh đầu ra là nền trắng thuần, không có hình cuốn sổ, gáy lò xo, mép giấy hay bề mặt bàn. Chừa lề trắng. Không viền khung, chữ, bong bóng thoại, hiệu ứng 3D hay bóng đổ.',
      'Dùng nét đậm dễ tách, tránh gạch bóng dày và vân hạt li ti. Tô kín các mảng của chủ thể và đạo cụ bằng màu rõ ràng, phẳng, có thể chừa điểm sáng nhỏ. Giữ cả mảng xám, kem và trắng ngà. Nền trống màu trắng; không bỏ trống phần thân, lông hay quần áo như tranh chưa tô xong.',
      !redraw && description && 'Bình luận gốc: ' + JSON.stringify(description),
      reference && (redraw
        ? 'NHIỆM VỤ VẼ LẠI ẢNH GỐC: Vẽ trực tiếp cảnh trong ảnh tham chiếu thành tranh phác tay có màu. Giữ nguyên số lượng chủ thể, đặc điểm và màu nhận diện của từng chủ thể (kể cả vân lông), tư thế, hướng nhìn, góc máy, vị trí tương đối và các vật chính. Chất hài đến từ nét mặt hoặc tỷ lệ hơi phóng đại ngay trên các chủ thể sẵn có. Không thêm người vẽ, bút, tranh, giá vẽ hay nhân vật mới trừ khi có trong ảnh gốc. Không dựng một cảnh khác. Nếu phong cách gợi ý xung đột với bố cục gốc, ưu tiên ảnh gốc.'
        : 'Lấy ảnh đính kèm làm cảnh gốc. Giữ số lượng và đặc điểm nhận diện của các chủ thể, bố cục và màu gốc ở mọi phần mà bình luận không yêu cầu đổi. Chỉ chỉnh các chi tiết được yêu cầu và cách điệu nhẹ nét mặt cho vui.'),
      idea && 'Ý tưởng hình đã diễn giải: ' + JSON.stringify(idea),
      !reference && !idea && 'Tự chọn một chi tiết buồn cười phù hợp với cảnh và diễn tả bằng nét mặt, tư thế hoặc một đạo cụ hơi quá khổ.',
    ].filter(Boolean).join('\n')
    const image = await generateImage(provider, prompt, reference)
    const drawing = await traceImage(image.bytes)
    return Response.json({ ...drawing, idea }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof ImageError) {
      if (error.kind === 'blocked') return Response.json({ error: 'Model từ chối tạo tranh từ mô tả này.' }, { status: 422 })
      if (error.kind === 'timeout') return Response.json({ error: 'Model mất quá nhiều thời gian để tạo tranh.' }, { status: 504 })
      if (error.kind === 'busy') return Response.json({
        error: 'Model tạo ảnh đang giới hạn lượt hoặc project chưa có hạn mức tạo ảnh. Kiểm tra quota và Billing của nhà cung cấp.',
      }, { status: 503 })
      console.warn('live_image_provider_error', { provider, failure: error.message })
      return Response.json({ error: 'Model tạo ảnh chưa trả được tranh.' }, { status: 502 })
    }
    console.warn('live_image_trace_error', { provider, failure: error instanceof Error ? error.message : 'unknown' })
    return Response.json({ error: 'Ảnh vừa tạo không chuyển được thành nét đủ rõ. Hãy thử lại.' }, { status: 502 })
  } finally {
    reservation.release()
  }
}
