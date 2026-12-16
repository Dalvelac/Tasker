import assert from 'node:assert/strict'
import test from 'node:test'
import { compositeOver, contrastRatio, deriveAccentPalette, parseHex } from '../src/features/config/accent.ts'

const BUILTIN_ACCENTS = [
  ['Sky', '#38bdf8'],
  ['Emerald', '#22c55e'],
  ['Violet', '#a78bfa'],
  ['Amber', '#f59e0b'],
  ['Rose', '#fb7185'],
  ['Cyan', '#06b6d4'],
] as const

const CUSTOM_ACCENTS = [
  ['Pure white', '#ffffff'],
  ['Pale yellow', '#fef08a'],
  ['Ice blue', '#e0f2fe'],
  ['Mid gray', '#767676'],
  ['Deep navy', '#111827'],
  ['Pure black', '#000000'],
] as const

const SURFACES = {
  light: ['#ffffff', '#f8fafc', '#f4f6f9', '#f1f5f9'],
  dark: ['#0b0f14', '#0d121a', '#101620', '#131a26', '#192233'],
} as const

test('derived accent tokens meet WCAG 2.2 AA contrast for all built-in and extreme custom accents in light and dark themes', () => {
  for (const theme of ['light', 'dark'] as const) {
    const surfaceRgbs = SURFACES[theme].map(parseHex)
    for (const [name, hex] of [...BUILTIN_ACCENTS, ...CUSTOM_ACCENTS]) {
      const palette = deriveAccentPalette(hex, theme)
      assert.equal(palette.accent, hex.toLowerCase(), `${name} preserves exact accent hex`)

      const accentRgb = parseHex(palette.accent)
      const strongRgb = parseHex(palette.strong)
      const fgRgb = parseHex(palette.fg)
      const onSolidRgb = parseHex(palette.onSolid)

      // Solid accent badge foreground >= 4.5:1
      const solidContrast = contrastRatio(onSolidRgb, accentRgb)
      assert.ok(
        solidContrast >= 4.5,
        `${theme}/${name}: onSolid (${palette.onSolid}) on ${palette.accent} contrast ${solidContrast.toFixed(2)} < 4.5`,
      )

      for (const surface of surfaceRgbs) {
        // Non-text focus indicator & control border >= 3.0:1
        const strongContrast = contrastRatio(strongRgb, surface)
        assert.ok(
          strongContrast >= 3.0,
          `${theme}/${name}: strong (${palette.strong}) contrast ${strongContrast.toFixed(2)} < 3.0`,
        )

        // Bare surface text contrast >= 4.5:1
        const bareContrast = contrastRatio(fgRgb, surface)
        assert.ok(
          bareContrast >= 4.5,
          `${theme}/${name}: fg (${palette.fg}) on bare surface contrast ${bareContrast.toFixed(2)} < 4.5`,
        )

        // Composited soft (13%) and hover (20%/22%) surface text contrast >= 4.5:1
        for (const alpha of [0.13, 0.2, 0.22]) {
          const composited = compositeOver(strongRgb, alpha, surface)
          const softContrast = contrastRatio(fgRgb, composited)
          assert.ok(
            softContrast >= 4.5,
            `${theme}/${name}: fg (${palette.fg}) on ${Math.round(alpha * 100)}% soft surface contrast ${softContrast.toFixed(2)} < 4.5`,
          )
        }
      }
    }
  }
})
