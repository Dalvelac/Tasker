import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react'

export function useResource<T>(load: () => Promise<T>, enabled = true) {
  const [value, setValueState] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef<symbol | null>(null)

  const setValue = useCallback((next: SetStateAction<T | null>) => {
    setValueState(next)
  }, [])

  const refresh = useCallback(async () => {
    const request = Symbol()
    latest.current = request
    try {
      const result = await load()
      if (latest.current === request) {
        setValueState(result)
        setError(null)
      }
    } catch (cause) {
      if (latest.current === request)
        setError(cause instanceof Error ? cause.message : 'Could not load this information')
    }
  }, [load])

  useEffect(() => {
    let active = true
    if (enabled)
      queueMicrotask(() => {
        if (active) void refresh()
      })
    return () => {
      active = false
      latest.current = null
    }
  }, [enabled, refresh])

  return { value, error, refresh, setValue, setError }
}
