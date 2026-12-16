export async function buildSketchIdea(description: string, hasReference = false): Promise<string | undefined> {
  const key = process.env.GEMINI_API_KEY
  if (!key) return
  try {
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
        'Api-Revision': '2026-05-20',
      },
      body: JSON.stringify({
        model: process.env.GEMINI_IDEA_MODEL || 'gemini-3.5-flash-lite',
        store: false,
        generation_config: { thinking_level: 'low', max_output_tokens: 360 },
        input: [
          'Bạn nghĩ trò đùa bằng hình cho một tranh phác nhanh trên livestream. Hãy viết lại bình luận ngắn bên dưới thành chỉ dẫn 2 câu cho người vẽ, tối đa 90 từ tiếng Việt.',
          'Giữ nguyên nhân vật, hành động và đồ vật chính. Vật trong lời bình phải xuất hiện rõ và nhận ra được, kể cả khi phóng đại hoặc thu nhỏ. Chọn đúng một tình tiết ngớ ngẩn cụ thể nhìn thấy được: phóng đại tỉ lệ, làm ra vẻ chuyên nghiệp quá mức, phản ứng tỉnh bơ, hoặc một chi tiết vạch trần sự tự mãn.',
          'Nêu rõ nét mặt nhăn nhở, hướng nhìn hoặc tư thế ngộ nghĩnh cần vẽ. Tình tiết phải tự hiểu được bằng hình và phải hợp với câu gốc. Không dùng chữ trong tranh, hội thoại hay giải thích trò đùa.',
          'Ví dụ "mèo ngủ trên bàn phím": Mèo nằm ngủ há miệng vắt ngang bàn phím, một chân ôm luôn cụm phím như ôm gối. Người bên cạnh nhón một ngón tay tìm đúng chiếc phím duy nhất còn lộ ra.',
          'Chỉ trả hai câu mô tả cảnh. Bình luận: ' + JSON.stringify(description),
          hasReference && 'Người vẽ có ảnh tham chiếu. Để các đặc điểm ngoại hình, màu sắc, số lượng và vật chưa được bình luận mô tả cho ảnh quyết định.',
        ].filter(Boolean).join('\n'),
      }),
      signal: AbortSignal.timeout(12_000),
    })
    if (!response.ok) {
      console.warn('sketch_idea_provider_error', { status: response.status })
      return
    }
    const result = await response.json()
    const text = result.steps?.filter((step: { type?: string }) => step.type === 'model_output')
      .flatMap((step: { content?: { type?: string; text?: string }[] }) => step.content ?? [])
      .filter((part: { type?: string }) => part.type === 'text')
      .map((part: { text?: string }) => part.text).join(' ').trim()
    if (typeof text === 'string' && text.length >= 10 && text.length <= 850) return text
  } catch {
    console.warn('sketch_idea_unavailable')
  }
}
