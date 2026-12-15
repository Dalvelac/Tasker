import assert from 'node:assert/strict'
import test from 'node:test'
import { fuzzyScore } from '../src/features/actions/fuzzy.ts'
import {
  detectBindingConflicts,
  lintBrowserBinding,
  matchKeySequence,
} from '../src/features/actions/keyEngine.ts'
import { resolveEffectiveBindings } from '../src/features/actions/registry.ts'
import { createDefaultConfig, validateConfig } from '../src/features/config/store.ts'
import { buildUpdatedSmartFilters, MULTIPLE_SECTIONS_VALUE } from '../src/features/workspaces/smartFilter.ts'

test('all built-in keybinding profiles have zero internal conflicts or browser-reserved defaults', () => {
  for (const profile of ['default', 'vim', 'i3'] as const) {
    const bindings = resolveEffectiveBindings(profile, {})
    const conflicts = detectBindingConflicts(bindings)
    assert.deepEqual(conflicts, [], `Profile ${profile} should have no conflicts`)
    for (const [id, binding] of Object.entries(bindings)) {
      const warning = lintBrowserBinding(binding)
      assert.equal(warning, null, `Profile ${profile} action ${id} has browser-reserved default ${binding}`)
    }
    assert.equal(bindings['task.moveSection'], 'S')
    assert.equal(bindings['sidebar.toggle'], 'Alt+S')
  }
})

test('detects exact duplicate, prefix conflict, digit collision, and browser warnings', () => {
  const bindings = resolveEffectiveBindings('default', {
    'task.quickAdd': 'T', // duplicates task.moveToday
    'task.undo': 'G', // prefix conflict with G D, G T, etc.
    'task.delete': '1', // collides with quick view digit 1
  })
  const conflicts = detectBindingConflicts(bindings)
  assert.ok(conflicts.some((c) => c.actionId === 'task.quickAdd' && c.kind === 'exact'))
  assert.ok(conflicts.some((c) => c.actionId === 'task.undo' && c.kind === 'prefix'))
  assert.ok(conflicts.some((c) => c.actionId === 'task.delete' && c.conflictingActionId === 'navigation-digit'))

  assert.ok(lintBrowserBinding('Ctrl+W'))
  assert.ok(lintBrowserBinding('Ctrl+Shift+A'))
  assert.ok(lintBrowserBinding('Ctrl+R'))
  assert.equal(lintBrowserBinding('Ctrl+K'), null)
})

test('multi-key sequence matcher yields prefix candidates then exact action', () => {
  const bindings = resolveEffectiveBindings('default', {})
  const prefix = matchKeySequence(['G'], bindings)
  assert.equal(prefix.status, 'prefix')
  if (prefix.status === 'prefix') {
    assert.ok(prefix.candidates.some((c) => c.actionId === 'nav.today' && c.nextKey === 'T'))
    assert.ok(prefix.candidates.some((c) => c.actionId === 'nav.settings' && c.nextKey === ','))
  }

  const exact = matchKeySequence(['G', 'T'], bindings)
  assert.deepEqual(exact, { status: 'exact', actionId: 'nav.today' })

  const disabledBindings = resolveEffectiveBindings('default', { 'nav.today': null })
  assert.equal(matchKeySequence(['G', 'T'], disabledBindings).status, 'none')
})

test('fuzzyScore ranks exact > prefix > acronym > scattered', () => {
  const exact = fuzzyScore('today', 'Today')
  const prefix = fuzzyScore('tod', 'Today Command Center')
  const acronym = fuzzyScore('tcc', 'Today Command Center')
  const scattered = fuzzyScore('tdc', 'Today Command Center')
  assert.ok(exact > prefix && prefix > acronym && acronym > scattered && scattered > 0)
  assert.equal(fuzzyScore('zzz', 'Today'), 0)
})

test('config validator accepts valid config, clamps splitRatio, and rejects invalid inputs', () => {
  const base = createDefaultConfig()
  const ok = validateConfig({ ...base, theme: 'light', workspace: { ...base.workspace, splitRatio: 0.99 } })
  assert.equal(ok.ok, true)
  if (ok.ok) {
    assert.equal(ok.config.theme, 'light')
    assert.equal(ok.config.workspace.splitRatio, 0.75)
  }

  const badTheme = validateConfig({ version: 1, theme: 'neon' })
  assert.equal(badTheme.ok, false)

  const badColor = validateConfig({ version: 1, accentColor: 'not-a-hex' })
  assert.equal(badColor.ok, false)

  const badVersion = validateConfig({ version: 99 })
  assert.equal(badVersion.ok, false)
})

test('config validator rejects malformed smartWorkspaces and invalid keybindings values', () => {
  const nonArrayWorkspaces = validateConfig({ version: 1, smartWorkspaces: 'not-an-array' })
  assert.equal(nonArrayWorkspaces.ok, false)

  const missingFilters = validateConfig({
    version: 1,
    smartWorkspaces: [{ id: 'broken', name: 'Missing filters' }],
  })
  assert.equal(missingFilters.ok, false)

  for (const badFilters of [null, [], 'invalid', 42]) {
    const res = validateConfig({
      version: 1,
      smartWorkspaces: [{ id: 'broken', name: 'Bad filters', filters: badFilters }],
    })
    assert.equal(res.ok, false)
  }

  for (const badBinding of [123, true, ['Q'], { key: 'Q' }, '', '   ']) {
    const res = validateConfig({
      version: 1,
      keybindings: { 'task.quickAdd': badBinding },
    })
    assert.equal(res.ok, false)

    const withOtherValid = validateConfig({
      version: 1,
      theme: 'light',
      keybindings: { 'task.moveToday': 'T', 'task.quickAdd': badBinding },
    })
    assert.equal(withOtherValid.ok, false)
  }

  const validOverrides = validateConfig({
    version: 1,
    keybindings: { 'task.quickAdd': ' Q ', 'task.delete': null },
    smartWorkspaces: [
      {
        id: 'today-urgent',
        name: 'Today Urgent',
        icon: '⚡',
        color: '#38bdf8',
        filters: { priorities: ['urgent'], dateWindow: 'today' },
        sortBy: 'priority',
        groupBy: 'none',
      },
    ],
  })
  assert.equal(validOverrides.ok, true)
  if (validOverrides.ok) {
    assert.equal(validOverrides.config.keybindings['task.quickAdd'], 'Q')
    assert.equal(validOverrides.config.keybindings['task.delete'], null)
    assert.equal(validOverrides.config.smartWorkspaces.length, 1)
  }
})

test('smart workspace filter editor and config validator preserve hasLinkedNote, statuses, multiple sections, and config-only properties', () => {
  const original = {
    dateWindow: 'all' as const,
    hasLinkedNote: true,
    statuses: ['pending' as const, 'in_progress' as const],
    sectionIds: [2, 5, 8],
    customTagFlag: 'keep-me',
  }

  // Round-trip through validateConfig preserves custom config-only properties
  const validated = validateConfig({
    version: 1,
    smartWorkspaces: [
      {
        id: 'custom-smart',
        name: 'Custom',
        icon: '⊞',
        color: '#38BDF8',
        filters: original,
        sortBy: 'date',
        groupBy: 'section',
      },
    ],
  })
  assert.equal(validated.ok, true)
  if (validated.ok) {
    assert.deepEqual(validated.config.smartWorkspaces[0].filters, original)
  }

  // Round-trip through SmartWorkspaceView save logic without changes preserves every filter property
  const unchanged = buildUpdatedSmartFilters(original, {
    dateWindow: 'all',
    priorities: [],
    sectionSelection: MULTIPLE_SECTIONS_VALUE,
    maxDurationMinutes: '',
    query: '',
    hasLinkedNote: true,
  })
  assert.deepEqual(unchanged, original)
})
