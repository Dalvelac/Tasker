import { Dialog } from './Dialog'
import { navigationShortcuts } from '../app/navigation'
import { actionRegistry, type ActionCategory, type ActionId } from '../features/actions/registry'
import type { KeybindingProfile } from '../features/config/types'

type ShortcutsOverlayProps = {
  bindings: Record<ActionId, string | null>
  profile?: KeybindingProfile
  onSwitchProfile?: (profile: KeybindingProfile) => void
  onOpenShortcutsView?: () => void
  onClose: () => void
}

const categories: ActionCategory[] = ['Global', 'Task', 'Selection', 'Navigation', 'Workspace', 'System']
const profiles: Array<{ id: KeybindingProfile; label: string }> = [
  { id: 'default', label: 'Default' },
  { id: 'vim', label: 'Vim' },
  { id: 'i3', label: 'i3' },
]

export function ShortcutsOverlay({
  bindings,
  profile = 'default',
  onSwitchProfile,
  onOpenShortcutsView,
  onClose,
}: ShortcutsOverlayProps) {
  return (
    <Dialog label="Keyboard shortcuts" onClose={onClose} wide>
      <div className="modal-header shortcut-help__header">
        <div>
          <h2 className="modal-title">Shortcuts</h2>
          <p className="field-hint" style={{ margin: '4px 0 0' }}>
            Active keymap profile: <strong>{profile}</strong>
          </p>
        </div>
        <div className="inline-actions">
          {onSwitchProfile && (
            <div className="inline-actions" role="group" aria-label="Switch keymap profile">
              {profiles.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`button ${profile === item.id ? 'button--primary' : ''}`}
                  aria-pressed={profile === item.id}
                  onClick={() => onSwitchProfile(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
          {onOpenShortcutsView && (
            <button
              className="button"
              type="button"
              onClick={() => {
                onClose()
                onOpenShortcutsView()
              }}
            >
              Customize
            </button>
          )}
          <button className="button" onClick={onClose} type="button">
            Close
          </button>
        </div>
      </div>
      <div className="shortcut-grid">
        {categories.map((category) => {
          const items = actionRegistry
            .filter((action) => action.category === category && bindings[action.id])
            .map((action) => [bindings[action.id]!, action.title])
          if (!items.length) return null
          return <ShortcutGroup key={category} title={category} items={items} />
        })}
        <ShortcutGroup
          title="Calendar · focus a day"
          items={[['← / →', 'Previous / next day'], ['↑ / ↓', 'Previous / next week']]}
        />
        <ShortcutGroup
          title="Quick views (1–0)"
          items={navigationShortcuts.map(({ item, key }) => [key, item.label])}
        />
      </div>
    </Dialog>
  )
}

function ShortcutGroup({ title, items }: { title: string; items: string[][] }) {
  return (
    <section className="shortcut-group">
      <h3 className="card-title">{title}</h3>
      <div className="shortcut-list">
        {items.map(([keys, label]) => (
          <div className="shortcut-row" key={`${keys}-${label}`}>
            <kbd>{keys}</kbd>
            <span>{label}</span>
          </div>
        ))}
      </div>
    </section>
  )
}
