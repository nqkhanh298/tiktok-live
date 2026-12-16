export type Provider = 'gemini' | 'openai'
export type ImageMime = 'image/png' | 'image/jpeg' | 'image/webp'
export type GeneratedImage = {
  bytes: Uint8Array<ArrayBuffer>
  mime: ImageMime
  model: string
  usage: unknown
}

export class ImageError extends Error {
  constructor(public kind: 'blocked' | 'busy' | 'timeout' | 'upstream', message: string) {
    super(message)
  }
}

export function imageConfig(provider: Provider) {
  if (provider === 'gemini') return {
    key: process.env.GEMINI_API_KEY,
    model: process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-lite-image',
  }
  return {
    key: process.env.OPENAI_API_KEY,
    model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.6-flare',
  }
}

type ProviderResponse = {
  error?: { code?: string }
  data?: { b64_json?: string }[]
  usage?: unknown
  usageMetadata?: unknown
  promptFeedback?: { blockReason?: string }
  candidates?: {
    finishReason?: string
    content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] }
  }[]
}

export async function generateImage(provider: Provider, prompt: string, reference?: Uint8Array<ArrayBuffer>): Promise<GeneratedImage> {
  const { key, model } = imageConfig(provider)
  if (!key) throw new Error('Missing API key for ' + provider)
  const isGemini = provider === 'gemini'
  const url = isGemini
    ? 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent'
    : 'https://api.openai.com/v1/images/' + (reference ? 'edits' : 'generations')
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (isGemini) headers.set('x-goog-api-key', key)
  else headers.set('Authorization', 'Bearer ' + key)
  const body = isGemini
    ? {
        contents: [{ parts: reference
          ? [{ inlineData: { mimeType: 'image/jpeg', data: Buffer.from(reference).toString('base64') } }, { text: prompt }]
          : [{ text: prompt }] }],
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '1:1', imageSize: '1K' } },
      }
    : {
        model, prompt, n: 1, size: '1024x1024', output_format: 'webp',
        quality: process.env.OPENAI_IMAGE_QUALITY || 'low',
      }
  let requestBody: string | FormData = JSON.stringify(body)
  if (!isGemini && reference) {
    const form = new FormData()
    for (const [name, value] of Object.entries(body)) form.append(name, String(value))
    form.append('image[]', new Blob([reference], { type: 'image/jpeg' }), 'reference.jpg')
    headers.delete('Content-Type')
    requestBody = form
  }
  const signal = AbortSignal.timeout(90_000)
  let response: Response
  let data: ProviderResponse
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: requestBody,
      signal,
    })
    data = await response.json()
  } catch {
    if (signal.aborted) throw new ImageError('timeout', 'Provider timed out')
    throw new ImageError('upstream', 'Provider returned an invalid response')
  }

  if (response.status === 429) throw new ImageError('busy', 'Provider rate limited the request')
  const blocked = data.error?.code === 'moderation_blocked' || data.error?.code === 'content_policy_violation'
    || data.promptFeedback?.blockReason
    || data.candidates?.some(({ finishReason }) =>
      finishReason && ['SAFETY', 'IMAGE_SAFETY', 'PROHIBITED_CONTENT', 'IMAGE_PROHIBITED_CONTENT', 'BLOCKLIST'].includes(finishReason))
  if (blocked) throw new ImageError('blocked', 'Provider declined the image')
  if (!response.ok) throw new ImageError('upstream', 'Provider returned HTTP ' + response.status)

  const parts = data.candidates?.flatMap(candidate => candidate.content?.parts ?? [])
  const inline = parts?.find(part => part.inlineData?.data)?.inlineData
  const encoded = isGemini ? inline?.data : data.data?.[0]?.b64_json
  const mime = isGemini ? inline?.mimeType : 'image/webp'
  if (!encoded || (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp')) {
    throw new ImageError('upstream', 'Provider returned no supported image')
  }
  const bytes = Uint8Array.from(Buffer.from(encoded, 'base64'))
  if (!bytes.length) throw new ImageError('upstream', 'Provider returned an empty image')
  return { bytes, mime, model, usage: isGemini ? data.usageMetadata : data.usage }
}
