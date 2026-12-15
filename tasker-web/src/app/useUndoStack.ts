import { useCallback, useRef, useState } from 'react'
import { undoChange, type Mutation } from '../features/tasks/api'

export type UndoItem = { label: string; tokens: string[] }

type UseUndoStackOptions = {
  run: <T>(action: () => Promise<T>, refresh: () => Promise<unknown>) => Promise<T>
  refreshAll: () => Promise<void>
}

export function useUndoStack({ run, refreshAll }: UseUndoStackOptions) {
  const [undo, setUndo] = useState<UndoItem[]>([])
  const undoBusy = useRef(false)
  const [undoing, setUndoing] = useState(false)

  const remember = useCallback((result: Mutation, label: string) => {
    const token = result.undoToken
    if (token) {
      setUndo((current) => [
        ...current.filter((item) => item.tokens.join(',') !== token).slice(-9),
        { tokens: [token], label },
      ])
    }
  }, [])

  const rememberTokens = useCallback((tokens: string[], label: string) => {
    if (!tokens.length) return
    setUndo((current) => [...current.slice(-9), { tokens, label }])
  }, [])

  const undoLast = useCallback(async () => {
    const item = undo.at(-1)
    if (!item || undoBusy.current) return false
    undoBusy.current = true
    setUndoing(true)
    const remaining = [...item.tokens]
    try {
      await run(
        async () => {
          for (const token of [...item.tokens].reverse()) {
            await undoChange(token)
            remaining.pop()
          }
          setUndo((current) => current.filter((entry) => entry !== item))
        },
        refreshAll,
      )
      return true
    } catch {
      // A retry must not replay tokens already consumed by a partial undo.
      if (remaining.length) setUndo(current => current.map(entry => entry === item ? { ...item, tokens: remaining } : entry))
      return false
    } finally {
      undoBusy.current = false
      setUndoing(false)
    }
  }, [undo, run, refreshAll])

  return {
    undo,
    undoing,
    remember,
    rememberTokens,
    undoLast,
  }
}
