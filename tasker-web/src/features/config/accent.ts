import type { ThemeMode } from './types'

export type Rgb = [number, number, number]

export type AccentPalette = {
  accent: string
  hover: string
  strong: string
  fg: string
  onSolid: string
}

const THEME_SURFACES: Record<ThemeMode, readonly string[]> = {
  light: ['#ffffff', '#f8fafc', '#f4f6f9', '#f1f5f9'],
  dark: ['#0b0f14', '#0d121a', '#101620', '#131a26', '#192233'],
}

const SOFT_ALPHAS = [0.13, 0.22] as const

export function parseHex(hex: string): Rgb {
  const clean = hex.trim().replace(/^#/, '')
  const normalized = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) return [56, 189, 248]
  return [
    parseInt(normalized.slice(0, 2), 16),
    parseInt(normalized.slice(2, 4), 16),
    parseInt(normalized.slice(4, 6), 16),
  ]
}

export function formatHex([r, g, b]: Rgb): string {
  const clamp = (n: number) => Math.min(255, Math.max(0, Math.round(n)))
  return `#${[clamp(r), clamp(g), clamp(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

export function relativeLuminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const s = value / 255
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const l1 = relativeLuminance(a)
  const l2 = relativeLuminance(b)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

export function compositeOver(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ]
}

function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h =
    max === rn
      ? ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6
      : max === gn
        ? ((bn - rn) / d + 2) / 6
        : ((rn - gn) / d + 4) / 6
  return [h, s, l]
}

function hslToRgb([h, s, l]: [number, number, number]): Rgb {
  if (s === 0) {
    const v = Math.round(l * 255)
    return [v, v, v]
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hue2rgb = (t: number) => {
    let x = t
    if (x < 0) x += 1
    if (x > 1) x -= 1
    if (x < 1 / 6) return p + (q - p) * 6 * x
    if (x < 1 / 2) return q
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6
    return p
  }
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255),
  ]
}

function minContrast(color: Rgb, backgrounds: readonly Rgb[]): number {
  let lowest = Infinity
  for (const bg of backgrounds) {
    const ratio = contrastRatio(color, bg)
    if (ratio < lowest) lowest = ratio
  }
  return lowest
}

function tuneForContrast(base: Rgb, theme: ThemeMode, backgrounds: readonly Rgb[], minRatio: number): Rgb {
  if (minContrast(base, backgrounds) >= minRatio) return base
  const [h, s, l] = rgbToHsl(base)
  if (theme === 'light') {
    let low = 0
    let high = l
    let best: Rgb = [15, 23, 42]
    for (let i = 0; i < 18; i++) {
      const mid = (low + high) / 2
      const candidate = hslToRgb([h, s, mid])
      if (minContrast(candidate, backgrounds) >= minRatio) {
        best = candidate
        low = mid
      } else {
        high = mid
      }
    }
    return best
  }
  let low = l
  let high = 1
  let best: Rgb = [229, 231, 235]
  for (let i = 0; i < 18; i++) {
    const mid = (low + high) / 2
    const candidate = hslToRgb([h, s, mid])
    if (minContrast(candidate, backgrounds) >= minRatio) {
      best = candidate
      high = mid
    } else {
      low = mid
    }
  }
  return best
}

function darkenHex(rgb: Rgb, amount = 0.14): string {
  return formatHex([rgb[0] * (1 - amount), rgb[1] * (1 - amount), rgb[2] * (1 - amount)])
}

export function deriveAccentPalette(accentHex: string, theme: ThemeMode): AccentPalette {
  const baseRgb = parseHex(accentHex)
  const accent = formatHex(baseRgb)
  const surfaceRgbs = THEME_SURFACES[theme].map(parseHex)

  // Non-text UI controls & focus indicators target >= 3.2:1 (above WCAG 2.2 AA 3:1).
  const strongRgb = tuneForContrast(baseRgb, theme, surfaceRgbs, 3.25)

  // Foreground accent text must pass WCAG 2.2 AA (>= 4.5:1; target >= 4.8:1 headroom)
  // across bare theme surfaces AND composited soft/hover accent tints.
  const textBackgrounds: Rgb[] = [...surfaceRgbs]
  for (const surface of surfaceRgbs) {
    for (const alpha of SOFT_ALPHAS) {
      textBackgrounds.push(compositeOver(strongRgb, alpha, surface))
    }
  }
  const fgRgb = tuneForContrast(baseRgb, theme, textBackgrounds, 4.8)

  // Solid accent badges (e.g. Vim mode pill) pick dark or white text with >= 4.5:1 contrast.
  const darkInk: Rgb = [11, 15, 20]
  const pureBlack: Rgb = [0, 0, 0]
  const whiteInk: Rgb = [255, 255, 255]
  const darkRatio = contrastRatio(darkInk, baseRgb)
  const whiteRatio = contrastRatio(whiteInk, baseRgb)
  const onSolid =
    darkRatio >= whiteRatio
      ? darkRatio >= 4.5
        ? '#0b0f14'
        : '#000000'
      : whiteRatio >= 4.5
        ? '#ffffff'
        : contrastRatio(pureBlack, baseRgb) >= whiteRatio
          ? '#000000'
          : '#ffffff'

  return {
    accent,
    hover: darkenHex(strongRgb),
    strong: formatHex(strongRgb),
    fg: formatHex(fgRgb),
    onSolid,
  }
}
