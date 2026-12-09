import { Dialog } from './Dialog'
import { navigationShortcuts } from '../app/navigation'
import { actionRegistry, type ActionCategory, type ActionId } from '../features/actions/registry'

type ShortcutsOverlayProps = {
  bindings: Record<ActionId, string | null>
  onClose: () => void
}

const categories: ActionCategory[] = ['Global', 'Task', 'Selection', 'Navigation', 'Workspace', 'System']

export function ShortcutsOverlay({ bindings, onClose }: ShortcutsOverlayProps) {
  return (
    <Dialog label="Keyboard shortcuts" onClose={onClose} wide>
      <div className="modal-header">
        <div>
          <h2 className="modal-title">Shortcuts</h2>
        </div>
        <button className="button" onClick={onClose} type="button">
          Close
        </button>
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
