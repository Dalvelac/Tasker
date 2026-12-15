type QuickstartStripProps = {
  quickAddKey: string | null
  paletteKey: string | null
  splitKey: string | null
  helpKey: string | null
  onQuickAdd: () => void
  onDismiss: () => void
}

export function QuickstartStrip({ quickAddKey, paletteKey, splitKey, helpKey, onQuickAdd, onDismiss }: QuickstartStripProps) {
  return (
    <section className="quickstart" aria-label="Quickstart">
      <div className="quickstart__keys">
        <button className="button button--primary" type="button" onClick={onQuickAdd}>
          Add first task {quickAddKey && <kbd aria-hidden="true">{quickAddKey}</kbd>}
        </button>
        {paletteKey && <span><kbd>{paletteKey}</kbd> palette</span>}
        {splitKey && <span><kbd>{splitKey}</kbd> split panes</span>}
        {helpKey && <span><kbd>{helpKey}</kbd> all shortcuts</span>}
        <span>
          try <code>Review PR tomorrow 14:00 30m !high</code>
        </span>
      </div>
      <button className="icon-button" type="button" aria-label="Dismiss quickstart" title="Dismiss" onClick={onDismiss}>
        ×
      </button>
    </section>
  )
}
