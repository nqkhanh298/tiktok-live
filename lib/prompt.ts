export const descriptionLimit = 300

export function validateDescription(input: unknown): string | undefined {
  if (typeof input !== 'string' || input.length > descriptionLimit) return
  return input.trim() || undefined
}

export function buildCartoonPrompt(description: string): string {
  return [
    'Vẽ một tranh hoạt hình 2D vui nhộn, một khung vuông, nét viền đậm, màu phẳng, nền ít chi tiết.',
    'Giữ đúng nhân vật, đồ vật và hành động của cảnh. Đặt các nhân vật và đồ vật liên quan ở vị trí dễ thấy.',
    'Tạo chất hài qua nét mặt hoặc tư thế. Không thêm chữ, bong bóng thoại hay nhiều khung.',
    'Cảnh cần vẽ: ' + JSON.stringify(description),
  ].join('\n')
}
