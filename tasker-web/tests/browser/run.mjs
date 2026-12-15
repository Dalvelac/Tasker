import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Load all browser test files in a single process so they share the Wrangler + Playwright
// fixture cleanly on every supported Node.js version (22.19+, 24+, 26+) without requiring
// the Node 23+/24+ --test-isolation=none flag.
const dir = fileURLToPath(new URL('.', import.meta.url))
const files = readdirSync(dir)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()

for (const file of files) {
  await import(new URL(file, import.meta.url))
}
