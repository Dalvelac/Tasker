import { useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { navigationItems, type ViewId } from '../app/navigation'

type SplitWorkspaceProps = {
  splitEnabled: boolean
  orientation: 'horizontal' | 'vertical'
  ratio: number
  activePane: 'primary' | 'secondary'
  primaryLabel: string
  secondaryView: ViewId
  primaryContent: ReactNode
  secondaryContent: ReactNode
  onActivatePane: (pane: 'primary' | 'secondary') => void
  onChangeSecondaryView: (view: ViewId) => void
  onFlipOrientation: () => void
  onResize: (delta: number) => void
  onSetRatio?: (ratio: number) => void
  onCloseSplit: () => void
}

export function SplitWorkspace({
  splitEnabled,
  orientation,
  ratio,
  activePane,
  primaryLabel,
  secondaryView,
  primaryContent,
  secondaryContent,
  onActivatePane,
  onChangeSecondaryView,
  onFlipOrientation,
  onResize,
  onSetRatio,
  onCloseSplit,
}: SplitWorkspaceProps) {
  const containerRef = useRef<HTMLDivElement>(null)

  if (!splitEnabled) {
    return (
      <div className="workspace-single" data-pane="primary" tabIndex={-1}>
        {primaryContent}
      </div>
    )
  }

  const pct = Math.round(ratio * 100)
  const gridTemplate =
    orientation === 'horizontal'
      ? { gridTemplateColumns: `minmax(280px, ${pct}%) 10px minmax(280px, ${100 - pct}%)` }
      : { gridTemplateRows: `minmax(240px, ${pct}%) 10px minmax(240px, ${100 - pct}%)` }

  function handleDividerPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!onSetRatio || !containerRef.current) return
    event.preventDefault()
    const target = event.currentTarget
    target.setPointerCapture?.(event.pointerId)
    const rect = containerRef.current.getBoundingClientRect()
    const updateFromPointer = (clientX: number, clientY: number) => {
      const next =
        orientation === 'horizontal'
          ? (clientX - rect.left) / Math.max(1, rect.width)
          : (clientY - rect.top) / Math.max(1, rect.height)
      onSetRatio(next)
    }
    const onMove = (moveEvent: PointerEvent) => updateFromPointer(moveEvent.clientX, moveEvent.clientY)
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  return (
    <div ref={containerRef} className={`split-workspace split-workspace--${orientation}`} style={gridTemplate}>
      <section
        className={`split-pane ${activePane === 'primary' ? 'is-active-pane' : ''}`}
        data-pane="primary"
        tabIndex={-1}
        aria-label="Primary workspace pane"
        onFocus={() => onActivatePane('primary')}
        onMouseDown={() => onActivatePane('primary')}
      >
        <div className="split-pane__bar">
          <span className="split-pane__title">Pane 1 · {primaryLabel}</span>
          <div className="split-pane__controls">
            <button
              type="button"
              className="split-pane__btn"
              title="Shrink pane 1 (Alt+Shift+H)"
              onClick={() => onResize(-0.05)}
            >
              −
            </button>
            <button
              type="button"
              className="split-pane__btn"
              title="Grow pane 1 (Alt+Shift+L)"
              onClick={() => onResize(0.05)}
            >
              +
            </button>
            <button
              type="button"
              className="split-pane__btn"
              title="Flip horizontal / vertical split (Alt+E)"
              onClick={onFlipOrientation}
            >
              {orientation === 'horizontal' ? '⇅' : '⇄'}
            </button>
          </div>
        </div>
        <div className="split-pane__body">{primaryContent}</div>
      </section>

      <div
        className={`split-divider split-divider--${orientation}`}
        role="separator"
        aria-orientation={orientation === 'horizontal' ? 'vertical' : 'horizontal'}
        aria-valuenow={pct}
        aria-valuemin={25}
        aria-valuemax={75}
        title="Drag to resize or use Alt+Shift+H / Alt+Shift+L"
        onPointerDown={handleDividerPointerDown}
      />

      <section
        className={`split-pane ${activePane === 'secondary' ? 'is-active-pane' : ''}`}
        data-pane="secondary"
        tabIndex={-1}
        aria-label="Secondary workspace pane"
        onFocus={() => onActivatePane('secondary')}
        onMouseDown={() => onActivatePane('secondary')}
      >
        <div className="split-pane__bar">
          <label className="split-pane__picker">
            <span>Pane 2</span>
            <select
              aria-label="Secondary pane view"
              className="select split-pane__select"
              value={secondaryView}
              onChange={(e) => onChangeSecondaryView(e.target.value as ViewId)}
            >
              {navigationItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="split-pane__btn"
            aria-label="Close split pane"
            title="Close split pane (Alt+V)"
            onClick={onCloseSplit}
          >
            ×
          </button>
        </div>
        <div className="split-pane__body">{secondaryContent}</div>
      </section>
    </div>
  )
}
