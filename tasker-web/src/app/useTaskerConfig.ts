import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import { resolveEffectiveBindings, type ActionId } from '../features/actions/registry'
import { applyConfigToDocument, loadConfig, saveConfig } from '../features/config/store'
import type { KeybindingProfile, SmartWorkspace, TaskerConfig } from '../features/config/types'

export function useTaskerConfig(onSplitDisabled?: () => void) {
  const [config, setConfig] = useState<TaskerConfig>(() => {
    const saved = loadConfig()
    const active = !location.hash && saved.layouts.find(l => l.id === saved.activeLayoutId)
    return active ? { ...saved, sidebar: active.sidebar, workspace: active.workspace } : saved
  })

  const updateConfig = useCallback((updater: (prev: TaskerConfig) => TaskerConfig) => {
    setConfig((prev) => {
      const next = updater(prev)
      saveConfig(next)
      return next
    })
  }, [])

  const replaceConfig = useCallback(
    (next: TaskerConfig) => {
      setConfig(next)
      saveConfig(next)
      if (!next.workspace.splitEnabled) onSplitDisabled?.()
    },
    [onSplitDisabled],
  )

  useLayoutEffect(() => {
    applyConfigToDocument(config)
  }, [config])

  const bindings = useMemo(
    () => resolveEffectiveBindings(config.keybindingProfile, config.keybindings),
    [config.keybindingProfile, config.keybindings],
  )

  const updateBinding = useCallback(
    (actionId: ActionId, binding: string | null) => {
      updateConfig((prev) => ({
        ...prev,
        keybindings: {
          ...prev.keybindings,
          [actionId]: binding,
        },
      }))
    },
    [updateConfig],
  )

  const resetSingleBinding = useCallback(
    (actionId: ActionId) => {
      updateConfig((prev) => {
        const next = { ...prev.keybindings }
        delete next[actionId]
        return { ...prev, keybindings: next }
      })
    },
    [updateConfig],
  )

  const resetAllBindings = useCallback(() => {
    updateConfig((prev) => ({
      ...prev,
      keybindingProfile: 'default',
      keybindings: {},
    }))
  }, [updateConfig])

  const importBindings = useCallback(
    (nextBindings: Record<string, string | null>) => {
      updateConfig((prev) => ({
        ...prev,
        keybindings: { ...prev.keybindings, ...nextBindings },
      }))
    },
    [updateConfig],
  )

  const switchProfile = useCallback(
    (profile: KeybindingProfile) => {
      updateConfig((prev) => ({ ...prev, keybindingProfile: profile }))
    },
    [updateConfig],
  )

  const saveSmartWorkspace = useCallback(
    (nextWs: SmartWorkspace) => {
      updateConfig((prev) => {
        const exists = prev.smartWorkspaces.some((w) => w.id === nextWs.id)
        return {
          ...prev,
          smartWorkspaces: exists
            ? prev.smartWorkspaces.map((w) => (w.id === nextWs.id ? nextWs : w))
            : [...prev.smartWorkspaces, nextWs],
        }
      })
    },
    [updateConfig],
  )

  const deleteSmartWorkspace = useCallback(
    (id: string) => {
      updateConfig((prev) => ({
        ...prev,
        smartWorkspaces: prev.smartWorkspaces.filter((w) => w.id !== id),
      }))
    },
    [updateConfig],
  )

  return {
    config,
    bindings,
    updateConfig,
    replaceConfig,
    updateBinding,
    resetSingleBinding,
    resetAllBindings,
    importBindings,
    switchProfile,
    saveSmartWorkspace,
    deleteSmartWorkspace,
  }
}
