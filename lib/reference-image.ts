import sharp from 'sharp'
import { referenceSizeLimit } from './reference'

export async function prepareReference(file: File) {
  if (file.size === 0 || file.size > referenceSizeLimit) throw new Error('Invalid reference size')
  const image = sharp(await file.arrayBuffer(), { limitInputPixels: 40_000_000, failOn: 'warning' })
  const { format, pages } = await image.metadata()
  if (!format || !['jpeg', 'png', 'webp'].includes(format) || (pages ?? 1) > 1) {
    throw new Error('Invalid reference format')
  }
  const bytes = await image.rotate().resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer()
  return Uint8Array.from(bytes)
}
