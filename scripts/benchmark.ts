import { mkdir, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { generateImage, imageConfig, ImageError, type Provider } from '../lib/images.ts'
import { buildCartoonPrompt } from '../lib/prompt.ts'
import { scenes } from './scenes.ts'

const { values } = parseArgs({
  options: {
    run: { type: 'boolean' },
    provider: { type: 'string', default: 'both' },
    limit: { type: 'string', default: String(scenes.length) },
  },
})
const provider = values.provider
if (provider !== 'both' && provider !== 'gemini' && provider !== 'openai') throw new Error('--provider: both, gemini hoặc openai')
const providers: Provider[] = provider === 'both' ? ['gemini', 'openai'] : [provider]
const limit = Number(values.limit)
if (!Number.isInteger(limit) || limit < 1 || limit > scenes.length) throw new Error('--limit: 1–' + scenes.length)
const cases = scenes.slice(0, limit)
console.log(`${cases.length} mô tả × ${providers.length} model = ${cases.length * providers.length} lượt`)
if (!values.run) {
  console.table(cases.map((description, index) => ({ id: index + 1, description })))
  console.log('Thêm --run để gửi yêu cầu tính phí.')
} else {
  const missing = providers.filter(name => !imageConfig(name).key)
  if (missing.length) throw new Error('Thiếu API key: ' + missing.join(', '))

  const folder = 'benchmark-results/' + new Date().toISOString().replaceAll(':', '-')
  await mkdir(folder, { recursive: true })
  const report = []
  const review = [['file', 'provider', 'scene', 'correct_scene_0_or_1', 'humor_1_to_5', 'notes']]
  for (const [index, description] of cases.entries()) {
    for (const name of providers) {
      const started = performance.now()
      const prompt = buildCartoonPrompt(description)
      const entry = { id: index + 1, provider: name, model: imageConfig(name).model, description, prompt }
      try {
        const image = await generateImage(name, prompt)
        const durationMs = Math.round(performance.now() - started)
        const file = `${index + 1}-${name}.${image.mime.split('/')[1]}`
        await writeFile(folder + '/' + file, image.bytes)
        report.push({ ...entry, file, durationMs, usage: image.usage })
        review.push([file, name, description, '', '', ''])
        console.log(file, durationMs + ' ms')
      } catch (error) {
        const failure = error instanceof ImageError ? error.message : 'Unexpected failure'
        report.push({ ...entry, durationMs: Math.round(performance.now() - started), error: failure })
        console.error(name, index + 1, failure)
      }
      await writeFile(folder + '/results.json', JSON.stringify(report, null, 2))
      const csv = review.map(row => row.map(cell => '"' + cell.replaceAll('"', '""') + '"').join(',')).join('\n')
      await writeFile(folder + '/review.csv', '\uFEFF' + csv + '\n')
    }
  }
  console.log(folder)
  if (report.some(entry => 'error' in entry)) process.exitCode = 1
}
