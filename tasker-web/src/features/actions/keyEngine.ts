import { actionMap, actionRegistry, type ActionId } from './registry.ts'

export type BindingConflict = {
  actionId: ActionId
  conflictingActionId: ActionId | 'navigation-digit'
  kind: 'exact' | 'prefix'
  binding: string
  message: string
}

export type BrowserWarning = {
  binding: string
  reason: string
}

const RESERVED_BROWSER_COMBOS: Record<string, string> = {
  'Ctrl+W': 'Closes the browser tab in most browsers.',
  'Ctrl+T': 'Opens a new browser tab.',
  'Ctrl+N': 'Opens a new browser window.',
  'Ctrl+Q': 'Quits the browser on Linux/macOS.',
  'Ctrl+R': 'Reloads the page (conflicting with reload muscle memory).',
  'Ctrl+L': 'Focuses the browser address bar.',
  'Ctrl+Shift+A': 'Reserved for Tab Search in Chrome and Add-ons in Firefox.',
  'Ctrl+Shift+P': 'Opens a Private Window in Firefox.',
  'Ctrl+Shift+T': 'Reopens the last closed browser tab.',
  'Ctrl+Shift+N': 'Opens an Incognito/Private window.',
  'Ctrl+Shift+W': 'Closes the browser window.',
  'Alt+ArrowLeft': 'Triggers browser Back navigation.',
  'Alt+ArrowRight': 'Triggers browser Forward navigation.',
  'Meta+W': 'Closes the browser tab on macOS.',
  'Meta+T': 'Opens a new browser tab on macOS.',
  'Meta+N': 'Opens a new browser window on macOS.',
  'Meta+Q': 'Quits the browser on macOS.',
  'Meta+R': 'Reloads the page on macOS.',
}

export function normalizeChord(event: KeyboardEvent | React.KeyboardEvent): string {
  if (['Control', 'Shift', 'Alt', 'Meta', 'Dead', 'Process'].includes(event.key)) return ''
  // Preserve layout-independent '?' and '/' and ',' and '[' and ']'
  if (['?', '/', ',', '[', ']'].includes(event.key) && !event.ctrlKey && !event.altKey && !event.metaKey) {
    return event.key
  }

  const parts: string[] = []
  // Treat Cmd on macOS uniformly with Ctrl as Ctrl for cross-platform Mod bindings
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')

  let key: string
  if (event.code === 'Space') {
    key = 'Space'
  } else if ((event.altKey || event.ctrlKey || event.metaKey) && /^Key[A-Z]$/.test(event.code)) {
    // Use physical key code when modifiers are held so macOS Option+H doesn't turn into '˙'
    key = event.code.slice(3)
  } else if ((event.altKey || event.ctrlKey || event.metaKey) && /^Digit[0-9]$/.test(event.code)) {
    key = event.code.slice(5)
  } else if (event.key.length === 1) {
    key = event.key.toUpperCase()
  } else {
    key = event.key
  }

  if (!['Control', 'Shift', 'Alt', 'Meta'].includes(key)) {
    parts.push(key)
  }
  return parts.join('+')
}

export function splitSequence(binding: string): string[] {
  return binding
    .trim()
    .split(/\s+/)
    .filter(Boolean)
}

export function lintBrowserBinding(binding: string | null): BrowserWarning | null {
  if (!binding) return null
  for (const step of splitSequence(binding)) {
    if (RESERVED_BROWSER_COMBOS[step]) {
      return { binding: step, reason: RESERVED_BROWSER_COMBOS[step] }
    }
  }
  return null
}

export function detectBindingConflicts(
  bindings: Record<ActionId, string | null>,
  reservedDigits = new Set(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']),
): BindingConflict[] {
  const conflicts: BindingConflict[] = []
  const active = actionRegistry
    .map((a) => ({ id: a.id, binding: bindings[a.id] }))
    .filter((entry): entry is { id: ActionId; binding: string } => Boolean(entry.binding))

  for (let i = 0; i < active.length; i++) {
    const a = active[i]
    const stepsA = splitSequence(a.binding)

    if (stepsA.length === 1 && reservedDigits.has(stepsA[0])) {
      conflicts.push({
        actionId: a.id,
        conflictingActionId: 'navigation-digit',
        kind: 'exact',
        binding: a.binding,
        message: `"${a.binding}" is reserved for quick workspace digit navigation (1–0).`,
      })
    }

    for (let j = i + 1; j < active.length; j++) {
      const b = active[j]
      const stepsB = splitSequence(b.binding)
      if (a.binding === b.binding) {
        conflicts.push({
          actionId: a.id,
          conflictingActionId: b.id,
          kind: 'exact',
          binding: a.binding,
          message: `Conflicts with "${actionMap[b.id].title}" (${b.binding}).`,
        })
        conflicts.push({
          actionId: b.id,
          conflictingActionId: a.id,
          kind: 'exact',
          binding: b.binding,
          message: `Conflicts with "${actionMap[a.id].title}" (${a.binding}).`,
        })
      } else {
        const shorter = stepsA.length < stepsB.length ? stepsA : stepsB
        const longer = stepsA.length < stepsB.length ? stepsB : stepsA
        const isPrefix = shorter.every((step, idx) => longer[idx] === step)
        if (isPrefix) {
          const msgA = `Prefix conflict with "${actionMap[b.id].title}" (${b.binding}).`
          const msgB = `Prefix conflict with "${actionMap[a.id].title}" (${a.binding}).`
          conflicts.push({ actionId: a.id, conflictingActionId: b.id, kind: 'prefix', binding: a.binding, message: msgA })
          conflicts.push({ actionId: b.id, conflictingActionId: a.id, kind: 'prefix', binding: b.binding, message: msgB })
        }
      }
    }
  }
  return conflicts
}

export type SequenceMatchResult =
  | { status: 'exact'; actionId: ActionId }
  | { status: 'prefix'; pending: string[]; candidates: Array<{ nextKey: string; actionId: ActionId; title: string }> }
  | { status: 'none' }

export function matchKeySequence(
  sequence: string[],
  bindings: Record<ActionId, string | null>,
): SequenceMatchResult {
  const candidates: Array<{ nextKey: string; actionId: ActionId; title: string }> = []
  let exact: ActionId | null = null

  for (const action of actionRegistry) {
    const binding = bindings[action.id]
    if (!binding) continue
    const steps = splitSequence(binding)
    if (steps.length < sequence.length) continue
    const matchesSoFar = sequence.every((chord, idx) => steps[idx] === chord)
    if (!matchesSoFar) continue

    if (steps.length === sequence.length) {
      exact = action.id
    } else {
      candidates.push({
        nextKey: steps[sequence.length],
        actionId: action.id,
        title: action.title,
      })
    }
  }

  if (exact && candidates.length === 0) {
    return { status: 'exact', actionId: exact }
  }
  if (candidates.length > 0) {
    return { status: 'prefix', pending: sequence, candidates }
  }
  return { status: 'none' }
}
