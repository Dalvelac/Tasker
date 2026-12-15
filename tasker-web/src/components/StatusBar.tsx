import { useEffect, useState } from 'react'
import type { ViewId } from '../app/navigation'
import type { InteractionMode, KeybindingProfile } from '../features/config/types'

type StatusBarProps = {
  activeView: ViewId
  profile: KeybindingProfile
  interactionMode: InteractionMode
  vimMode: 'NORMAL' | 'VISUAL' | 'INSERT'
  pendingSequence: string[]
  selectedCount: number
  todayDone: number
  todayTotal: number
  splitEnabled: boolean
  activePane: 'primary' | 'secondary'
  paletteShortcut: string | null
  helpShortcut: string | null
  onOpenPalette: () => void
  onOpenHelp: () => void
  onToggleSplit: () => void
  onClearSelection: () => void
}

function readRunningFocusTimer(): string | null {
  try {
    const raw = localStorage.getItem('tasker.focus.v1')
    if (!raw) return null
    const session = JSON.parse(raw) as { deadline?: number | null }
    if (!session?.deadline || !Number.isFinite(session.deadline)) return null
    const remaining = Math.max(0, Math.ceil((session.deadline - Date.now()) / 1000))
    if (remaining <= 0) return null
    const m = Math.floor(remaining / 60)
    const s = remaining % 60
    return `${m}:${String(s).padStart(2, '0')}`
  } catch {
    return null
  }
}

export function StatusBar({
  activeView,
  profile,
  interactionMode,
  vimMode,
  pendingSequence,
  selectedCount,
  todayDone,
  todayTotal,
  splitEnabled,
  activePane,
  paletteShortcut,
  helpShortcut,
  onOpenPalette,
  onOpenHelp,
  onToggleSplit,
  onClearSelection,
}: StatusBarProps) {
  const [timerLabel, setTimerLabel] = useState<string | null>(() => readRunningFocusTimer())

  useEffect(() => {
    const id = window.setInterval(() => setTimerLabel(readRunningFocusTimer()), 1000)
    return () => clearInterval(id)
  }, [])

  return (
    <footer className="statusbar" role="contentinfo" aria-label="Workspace status bar">
      <div className="statusbar__group">
        {interactionMode === 'vim-modal' && (
          <span className={`statusbar__mode statusbar__mode--${vimMode.toLowerCase()}`}>{vimMode}</span>
        )}
        <span className="statusbar__badge">ws:{activeView}</span>
        <span className="statusbar__muted">keymap:{profile}</span>
        {splitEnabled && (
          <button type="button" className="statusbar__btn" onClick={onToggleSplit} title="Toggle split panes">
            pane:{activePane === 'primary' ? '1/2' : '2/2'}
          </button>
        )}
        {pendingSequence.length > 0 && (
          <span className="statusbar__pending" role="status" aria-live="polite">
            keys: {pendingSequence.join(' ')} …
          </span>
        )}
      </div>

      <div className="statusbar__group">
        {selectedCount > 0 && (
          <button type="button" className="statusbar__btn statusbar__btn--accent" onClick={onClearSelection}>
            {selectedCount} selected (Esc)
          </button>
        )}
        {timerLabel && <span className="statusbar__timer">focus {timerLabel}</span>}
        <span className="statusbar__muted">
          today {todayDone}/{todayTotal}
        </span>
        <button type="button" className="statusbar__btn" onClick={onOpenPalette}>
          {paletteShortcut && <kbd>{paletteShortcut}</kbd>} Palette
        </button>
        <button type="button" className="statusbar__btn" onClick={onOpenHelp}>
          {helpShortcut && <kbd>{helpShortcut}</kbd>} Keys
        </button>
      </div>
    </footer>
  )
}
