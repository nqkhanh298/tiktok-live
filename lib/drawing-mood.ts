export const drawingMoods = {
  default: { label: 'Mặc định', direction: '' },
  chibi: {
    label: 'Chibi',
    direction: 'Vẽ chibi dễ thương với đầu lớn, thân nhỏ, dáng tròn và tay chân ngắn. Dùng mắt biểu cảm, bảng màu tươi và đường nét mềm. Giữ các đặc điểm giúp nhận ra từng chủ thể, như kiểu tóc, dáng tai, màu và hoa văn.',
  },
}

export type DrawingMood = keyof typeof drawingMoods

export function isDrawingMood(value: unknown): value is DrawingMood {
  return typeof value === 'string' && Object.hasOwn(drawingMoods, value)
}
