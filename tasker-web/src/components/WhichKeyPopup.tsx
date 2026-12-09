import type { ActionId } from '../features/actions/registry'

type WhichKeyPopupProps = {
  pending: string[]
  candidates: Array<{ nextKey: string; actionId: ActionId; title: string }>
}

export function WhichKeyPopup({ pending, candidates }: WhichKeyPopupProps) {
  if (!pending.length || !candidates.length) return null

  return (
    <aside className="which-key" role="status" aria-live="polite" aria-label="Pending key sequence">
      <div className="which-key__header">
        <strong>
          Sequence <kbd>{pending.join(' ')}</kbd> …
        </strong>
        <span>Esc to cancel</span>
      </div>
      <div className="which-key__grid">
        {candidates.slice(0, 16).map((item) => (
          <div className="which-key__item" key={item.actionId}>
            <kbd>{item.nextKey}</kbd>
            <span>{item.title}</span>
          </div>
        ))}
      </div>
    </aside>
  )
}
