import { drawingMoods, type DrawingMood } from './drawing-mood'

export async function buildSketchIdea(description: string, hasReference = false, mood: DrawingMood = 'default'): Promise<string | undefined> {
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
          'Hãy viết lại bình luận ngắn bên dưới thành chỉ dẫn 2 câu cho người vẽ trên livestream, tối đa 90 từ tiếng Việt.',
          'Giữ nguyên nhân vật, hành động và đồ vật chính. Biểu cảm phải hợp với tình huống, không mặc định thêm cười lệch, nhe răng hay vẻ ranh mãnh.',
          drawingMoods[mood].direction || 'Nghĩ một trò đùa bằng hình. Chọn một chi tiết cụ thể đã có trong bình luận để phóng đại về kích thước, tỷ lệ hoặc cử chỉ.',
          'Tình tiết phải tự hiểu được bằng hình và phải hợp với câu gốc. Không dùng chữ trong tranh, hội thoại hay giải thích trò đùa.',
          hasReference && 'Người vẽ có ảnh tham chiếu mà bạn chưa thấy để nhận diện chủ thể. Đừng đoán ngoại hình hay tư thế gốc. Dựng khoảnh khắc hành động theo bình luận: nói rõ từng chủ thể làm gì, nhìn về đâu, chạm vào vật gì và tác động qua lại ra sao. Tự chọn vị trí và tư thế giúp thấy rõ hành động. Ví dụ hai nhân vật giành một món đồ thì cả hai cùng bám vào hai đầu và kéo về phía mình.',
          'Chỉ trả hai câu mô tả cảnh. Bình luận: ' + JSON.stringify(description),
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
