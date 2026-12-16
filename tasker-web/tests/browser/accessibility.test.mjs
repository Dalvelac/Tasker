import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { visit } from './fixtures.mjs'

const BUILTIN_ACCENTS = [
  ['sky', '#38bdf8'],
  ['emerald', '#22c55e'],
  ['violet', '#a78bfa'],
  ['amber', '#f59e0b'],
  ['rose', '#fb7185'],
  ['cyan', '#06b6d4'],
]

const EXTREME_ACCENTS = [
  ['very-light', '#fef08a'],
  ['pure-white', '#ffffff'],
  ['very-dark', '#111827'],
  ['pure-black', '#000000'],
]

// Measures real rendered WCAG 2.2 contrast ratios in Chromium, accurately compositing
// semi-transparent CSS backgrounds (including color-mix()) over the actual ancestor stack.
async function measureElementContrast(page, selector, { hover = false, focus = false } = {}) {
  const loc = page.locator(selector).first()
  await loc.waitFor()
  if (hover) await loc.hover()
  if (focus) await loc.focus()
  await loc.evaluate((el) => Promise.all(el.getAnimations().map((anim) => anim.finished.catch(() => {}))))
  return loc.evaluate((el) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true })

    function parseCssColor(cssColor) {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = '#000000'
      ctx.fillStyle = cssColor
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
      return { r, g, b, a: a / 255 }
    }

    function composite(fg, bg) {
      const a = fg.a
      return {
        r: fg.r * a + bg.r * (1 - a),
        g: fg.g * a + bg.g * (1 - a),
        b: fg.b * a + bg.b * (1 - a),
        a: 1,
      }
    }

    function luminance({ r, g, b }) {
      const c = (v) => {
        const s = v / 255
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
      }
      return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b)
    }

    function ratio(a, b) {
      const l1 = luminance(a)
      const l2 = luminance(b)
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    }

    const chain = []
    let node = el
    while (node && node.nodeType === 1) {
      chain.unshift(node)
      node = node.parentElement
    }

    let bg = parseCssColor(getComputedStyle(document.documentElement).backgroundColor)
    if (bg.a < 1) bg = composite(bg, { r: 255, g: 255, b: 255, a: 1 })
    for (const item of chain) {
      const raw = getComputedStyle(item).backgroundColor
      if (!raw || raw === 'rgba(0, 0, 0, 0)' || raw === 'transparent') continue
      const layer = parseCssColor(raw)
      if (layer.a > 0) bg = composite(layer, bg)
    }

    const style = getComputedStyle(el)
    const fgRaw = parseCssColor(style.color)
    const fg = fgRaw.a < 1 ? composite(fgRaw, bg) : fgRaw
    const outlineRaw = parseCssColor(style.outlineColor)
    const outline = outlineRaw.a < 1 ? composite(outlineRaw, bg) : outlineRaw

    return {
      textRatio: ratio(fg, bg),
      outlineRatio: ratio(outline, bg),
      color: style.color,
      background: style.backgroundColor,
      outlineColor: style.outlineColor,
      outlineStyle: style.outlineStyle,
      text: el.textContent?.trim() ?? '',
    }
  })
}

async function applyTheme(page, theme, accentColor) {
  await page.evaluate(
    ({ nextTheme, nextAccent }) => {
      const raw = localStorage.getItem('tasker.config.v1')
      const config = raw ? JSON.parse(raw) : { version: 1 }
      config.theme = nextTheme
      config.accentColor = nextAccent
      localStorage.setItem('tasker.config.v1', JSON.stringify(config))
    },
    { nextTheme: theme, nextAccent: accentColor },
  )
  await page.reload()
  await page.getByRole('heading', { name: 'Settings' }).waitFor()
}

test('all built-in and extreme custom accents meet WCAG 2.2 AA contrast in light and dark themes', async (t) => {
  const shotDir = process.env.TASKER_CONTRAST_SHOTS || ''
  if (shotDir) await mkdir(shotDir, { recursive: true })

  const page = await visit(t, '#/settings')
  await page.getByRole('heading', { name: 'Settings' }).waitFor()

  for (const theme of ['light', 'dark']) {
    for (const [slug, hex] of [...BUILTIN_ACCENTS, ...EXTREME_ACCENTS]) {
      await applyTheme(page, theme, hex)

      // Exact user-selected accent hex stays preserved on --accent.
      const accentVar = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase())
      assert.equal(accentVar, hex, `${theme}/${slug}: --accent should preserve ${hex}`)

      // Primary Quick add button (normal + hover)
      const quickAdd = await measureElementContrast(page, '.hotkey-status .button--primary')
      assert.ok(
        quickAdd.textRatio >= 4.5,
        `${theme}/${slug} Quick add contrast ${quickAdd.textRatio.toFixed(2)} < 4.5 (${quickAdd.color} on ${quickAdd.background})`,
      )
      const quickAddHover = await measureElementContrast(page, '.hotkey-status .button--primary', { hover: true })
      assert.ok(
        quickAddHover.textRatio >= 4.5,
        `${theme}/${slug} Quick add hover contrast ${quickAddHover.textRatio.toFixed(2)} < 4.5`,
      )

      // Selected Settings tab
      const selectedTab = await measureElementContrast(page, '[role="tab"][aria-selected="true"]')
      assert.ok(
        selectedTab.textRatio >= 4.5,
        `${theme}/${slug} Selected tab contrast ${selectedTab.textRatio.toFixed(2)} < 4.5`,
      )

      // Accent eyebrow text and statusbar badge
      const eyebrow = await measureElementContrast(page, '.view-eyebrow')
      assert.ok(
        eyebrow.textRatio >= 4.5,
        `${theme}/${slug} View eyebrow contrast ${eyebrow.textRatio.toFixed(2)} < 4.5`,
      )
      const badge = await measureElementContrast(page, '.statusbar__badge')
      assert.ok(
        badge.textRatio >= 4.5,
        `${theme}/${slug} Statusbar badge contrast ${badge.textRatio.toFixed(2)} < 4.5`,
      )

      // Keyboard focus outline >= 3.0:1 non-text contrast
      await page.locator('[role="tab"][aria-selected="true"]').focus()
      await page.keyboard.press('Tab')
      const focused = await measureElementContrast(page, ':focus-visible')
      assert.ok(
        focused.outlineRatio >= 3.0,
        `${theme}/${slug} Focus indicator contrast ${focused.outlineRatio.toFixed(2)} < 3.0 (${focused.outlineColor})`,
      )

      if (shotDir && (BUILTIN_ACCENTS.some(([s]) => s === slug) || slug === 'very-light' || slug === 'very-dark')) {
        await page.screenshot({ path: join(shotDir, `${theme}-${slug}-desktop.png`), fullPage: false })
      }
    }
  }

  // Mobile layout check (375x812) in Light and Dark modes
  await page.setViewportSize({ width: 375, height: 812 })
  for (const [theme, slug, hex] of [
    ['light', 'sky', '#38bdf8'],
    ['light', 'amber', '#f59e0b'],
    ['dark', 'very-dark', '#111827'],
  ]) {
    await applyTheme(page, theme, hex)
    const quickAdd = await measureElementContrast(page, '.hotkey-status .button--primary')
    assert.ok(quickAdd.textRatio >= 4.5, `mobile ${theme}/${slug} Quick add contrast ${quickAdd.textRatio.toFixed(2)} < 4.5`)
    const selectedTab = await measureElementContrast(page, '[role="tab"][aria-selected="true"]')
    assert.ok(selectedTab.textRatio >= 4.5, `mobile ${theme}/${slug} Selected tab contrast ${selectedTab.textRatio.toFixed(2)} < 4.5`)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    assert.equal(overflow, false, `mobile ${theme}/${slug} should not overflow horizontally`)
    if (shotDir) {
      await page.screenshot({ path: join(shotDir, `${theme}-${slug}-mobile.png`), fullPage: false })
    }
  }
})
