export function fuzzyScore(query: string, text: string, keywords: string[] = []): number {
  const q = query.trim().toLowerCase()
  if (!q) return 1
  const target = text.toLowerCase()
  if (target === q) return 1000
  if (target.startsWith(q)) return 800 - (target.length - q.length)

  const words = target.split(/[\s\-_/]+/).filter(Boolean)
  const acronym = words.map((w) => w[0]).join('')
  if (acronym.startsWith(q)) return 700

  const idx = target.indexOf(q)
  if (idx !== -1) return 600 - idx * 2

  for (const kw of keywords) {
    const k = kw.toLowerCase()
    if (k === q) return 550
    if (k.startsWith(q)) return 480
    if (k.includes(q)) return 420
  }

  // Scattered fuzzy subsequence match
  let qi = 0
  let streak = 0
  let score = 0
  for (let ti = 0; ti < target.length && qi < q.length; ti++) {
    if (target[ti] === q[qi]) {
      qi++
      streak++
      score += 10 + streak * 5
    } else {
      streak = 0
    }
  }
  return qi === q.length ? 100 + score : 0
}

const frecencyKey = 'tasker.palette.frecency.v1'

type FrecencyEntry = { count: number; lastUsed: number }

export function loadFrecency(): Record<string, FrecencyEntry> {
  try {
    const raw = localStorage.getItem(frecencyKey)
    if (!raw) return {}
    return JSON.parse(raw) as Record<string, FrecencyEntry>
  } catch {
    return {}
  }
}

export function recordCommandUse(id: string) {
  try {
    const map = loadFrecency()
    const prev = map[id] ?? { count: 0, lastUsed: 0 }
    map[id] = { count: prev.count + 1, lastUsed: Date.now() }
    localStorage.setItem(frecencyKey, JSON.stringify(map))
  } catch {
    /* ignore storage failures */
  }
}

export function frecencyBoost(id: string, map: Record<string, FrecencyEntry>): number {
  const entry = map[id]
  if (!entry) return 0
  const ageHours = Math.max(0, (Date.now() - entry.lastUsed) / 3600000)
  const recencyWeight = ageHours < 1 ? 40 : ageHours < 24 ? 25 : ageHours < 168 ? 12 : 4
  return Math.min(80, entry.count * 6 + recencyWeight)
}
