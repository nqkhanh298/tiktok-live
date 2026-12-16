export const referenceTypes = ['image/jpeg', 'image/png', 'image/webp']
export const referenceSizeLimit = 4 * 1024 * 1024
export const referenceFileError = 'Hãy chọn ảnh JPG, PNG hoặc WebP tối đa 4 MB.'

export function isRedrawRequest(description: string) {
  const words = description.toLowerCase().normalize('NFC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/^(hãy |vui lòng |giúp (tôi |mình )?)+/u, '')
    .replace(/(?: (?:giúp (?:tôi|mình|em)|nha|nhé|ạ|đi))+$/u, '')
  return /^(?:vẽ(?: lại)?(?: theo)?|phác(?: lại)?|redraw|draw) (?:the |bức |tấm )?(?:ảnh|hình|image|photo)(?: (?:đính kèm|gửi kèm|này|trên|attached|above|nha|nhé|ạ|đi|một cách hài hước|theo phong cách hài hước))*$/u.test(words)
    || /^(?:draw|redraw) (?:the )?attached (?:image|photo)$/u.test(words)
}
