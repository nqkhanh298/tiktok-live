import { reserveGeneration } from '../../../lib/generation-limit'
import { drawingMoods, isDrawingMood } from '../../../lib/drawing-mood'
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
      '<path fill="#b8dce5" d="M0 0 H512 V512 H0Z"/>',
      '<path fill="#ceddaa" d="M0 338 Q127 315 251 342 T512 334 V512 H0Z"/>',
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
  const mood = form?.get('mood') ?? input?.mood ?? 'default'
  if (!isDrawingMood(mood)) {
    return Response.json({ error: 'Phong cách vẽ không hợp lệ.' }, { status: 400 })
  }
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
    const moodDirection = drawingMoods[mood].direction
    const idea = description && !redraw ? await buildSketchIdea(description, Boolean(reference), mood) : undefined
    const prompt = [
      moodDirection
        ? 'Phong cách được chọn: ' + moodDirection
        : 'Vẽ tranh phác tay vui nhộn. Nét mực than mềm và hơi lệch, có chỗ nhấn tay đậm, chỗ nhấc bút hở nhẹ. Tạo chất hài bằng cách phóng đại có chọn lọc một hoặc hai chi tiết dễ nhận ra, như tay áo rộng hơn, búi tóc to hơn, dáng ngồi co ro hơn hoặc đồ vật quá khổ. Giữ biểu cảm hợp với tình huống. Không tự thêm cười lệch, nhe răng hoặc ánh mắt ranh mãnh.',
      (mood === 'default' ? 'Trò đùa phải đọc được chỉ bằng hình. ' : '') +
        'Giữ một cảnh rõ ràng, nhân vật, hành động và đồ vật chính đúng với yêu cầu.',
      'Giữ nét vẽ phác tay. Tô màu phủ toàn bộ khung vuông tới mép ảnh, kể cả nền. Dùng vài mảng nền lớn, sáng và đơn giản hợp với cảnh để làm nổi chủ thể. Không chừa lề trắng, không vẽ quyển sổ, dòng kẻ, viền khung, chữ, bong bóng thoại hay hiệu ứng 3D.',
      'Dùng nét đậm dễ tách, tránh gạch bóng dày và vân hạt li ti. Tô kín thân, lông, quần áo và đạo cụ bằng các mảng màu phẳng, đặc và rõ. Chủ thể ở tiền cảnh phải che kín màu, họa tiết và đường nét của hậu cảnh phía sau. Tránh lớp màu loãng hoặc hiệu ứng xuyên thấu trên da, lông và quần áo. Giữ màu trắng hoặc kem ở những chi tiết vốn có màu đó, và chừa trắng cho các điểm sáng nhỏ.',
      !redraw && description && 'Bình luận gốc: ' + JSON.stringify(description),
      reference && (redraw
        ? 'VẼ LẠI CẢNH TRONG ẢNH. Giữ biểu cảm, hướng nhìn, tư thế, góc máy, bố cục, vật dụng và đặc điểm nhận diện của từng chủ thể. ' + (moodDirection
          ? 'Áp dụng phong cách đã chọn cho tỷ lệ, nét và bảng màu của cảnh.'
          : 'Giữ màu nền. Tạo chất hài bằng cách phóng đại một hoặc hai chi tiết vốn có. Nếu gợi ý phong cách xung đột với ảnh, ưu tiên ảnh.')
        : 'DỰNG CẢNH THEO BÌNH LUẬN. Dùng ảnh để giữ đặc điểm nhận diện riêng của các chủ thể, như màu và vân lông, dáng tai và gương mặt. Bình luận quyết định hành động. Tự đổi tư thế, hướng nhìn, vị trí, góc máy hoặc bối cảnh khi cần để hành động hiện rõ. Ưu tiên đúng hành động trong bình luận nếu nó khác ảnh. Mỗi chủ thể tham gia phải có cử chỉ cụ thể và thấy được điểm tiếp xúc với vật hoặc với nhau. Chọn khoảnh khắc hành động rõ nhất. Ví dụ hai nhân vật tranh một món đồ thì mỗi bên giằng một đầu của cùng món đồ, thân nghiêng về hai phía; đặt món đồ cạnh họ là chưa đủ. Giữ vẻ tự nhiên, biểu cảm theo tình huống.' + (moodDirection ? '' : ' Phóng đại chuyển động để tạo chất hài.')),
      idea && 'Ý tưởng hình đã diễn giải: ' + JSON.stringify(idea),
      !reference && !idea && !moodDirection && 'Tự chọn một chi tiết buồn cười phù hợp với cảnh, chẳng hạn phóng đại dáng, kích thước hoặc tương quan giữa các đồ vật.',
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
