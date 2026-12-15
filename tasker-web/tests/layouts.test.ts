import assert from 'node:assert/strict'
import test from 'node:test'
import { createDefaultConfig, validateConfig } from '../src/features/config/store.ts'

const defaults = createDefaultConfig()
const layout = {
  id: 'a', name: 'Code', view: 'section', params: { id: '24' },
  workspace: { ...defaults.workspace, splitEnabled: true, secondaryView: 'smart', secondaryParams: { id: 'urgent-week' } },
  sidebar: { ...defaults.sidebar, hiddenSectionIds: [9], hiddenViews: ['dashboard'] },
  activePane: 'secondary', showCompleted: false,
}

test('layout snapshots round trip with multiple views and migrate existing preferences', () => {
  const saved = { ...defaults, layouts: [layout], activeLayoutId: 'a' }
  assert.deepEqual(validateConfig(JSON.parse(JSON.stringify(saved))), { ok: true, config: saved })
  const legacy = validateConfig({ version: 1, sidebar: { collapsed: true } })
  assert.ok(legacy.ok)
  assert.deepEqual(legacy.config.layouts, [])
  assert.deepEqual(legacy.config.sidebar.hiddenSectionIds, [])
  assert.equal(legacy.config.sidebar.collapsed, true)
})

test('layout imports reject ambiguity and strip transient editors and nested query data', () => {
  for (const layouts of [[layout, { ...layout, id: 'b', name: ' CODE ' }], [{ ...layout, view: 'bad' }],
    [layout, { ...layout, name: 'same id' }], [{ ...layout, name: '   ' }], Array(33).fill(layout)]) {
    assert.equal(validateConfig({ ...defaults, layouts }).ok, false)
  }
  assert.equal(validateConfig({ ...defaults, activeLayoutId: 'missing' }).ok, false)
  const result = validateConfig({ ...defaults, layouts: [{ ...layout, params: { id: '3', task: '4', foo: {} } }] })
  assert.ok(result.ok)
  assert.deepEqual(result.config.layouts[0].params, { id: '3' })
})
