import 'server-only'

function readLimit(name: string, fallback: number) {
  const limit = Number(process.env[name])
  return Number.isSafeInteger(limit) && limit > 0 ? limit : fallback
}

let minute = 0
let day = 0
let dailyCount = 0
const minuteCounts = new Map<string, number>()
const pending = new Set<string>()

export function reserveGeneration(client: string, now = Date.now()) {
  const currentMinute = Math.floor(now / 60_000)
  const currentDay = Math.floor(now / 86_400_000)
  if (currentMinute !== minute) {
    minute = currentMinute
    minuteCounts.clear()
  }
  if (currentDay !== day) {
    day = currentDay
    dailyCount = 0
  }
  const count = minuteCounts.get(client) ?? 0
  if (pending.has(client)) return { reason: 'pending' as const, retryAfter: 5 }
  if (dailyCount >= readLimit('GENERATION_DAILY_LIMIT', 50)) {
    return { reason: 'daily' as const, retryAfter: Math.ceil(((day + 1) * 86_400_000 - now) / 1000) }
  }
  if (count >= readLimit('GENERATION_LIMIT_PER_MINUTE', 3)) {
    return { reason: 'minute' as const, retryAfter: Math.ceil(((minute + 1) * 60_000 - now) / 1000) }
  }
  dailyCount++
  minuteCounts.set(client, count + 1)
  pending.add(client)
  return { release: () => { pending.delete(client) } }
}
