import { useCallback, useState } from 'react'
import type { TaskerConfig } from '../features/config/types'
import { focusPane } from '../features/navigation/focusManager'
import type { ViewId } from './navigation'

export type ActivePane = 'primary' | 'secondary'

type UseWorkspacePanesOptions = {
  config: TaskerConfig
  updateConfig: (updater: (prev: TaskerConfig) => TaskerConfig) => void
}

export function useWorkspacePanes({ config, updateConfig }: UseWorkspacePanesOptions) {
  const [activePane, setActivePane] = useState<ActivePane>(() => config.workspace.splitEnabled
    ? config.layouts.find(l => l.id === config.activeLayoutId)?.activePane ?? 'primary'
    : 'primary')

  const focusActivePane = useCallback((pane: ActivePane, defer = false) => {
    setActivePane(pane)
    if (defer) window.setTimeout(() => focusPane(pane), 0)
    else focusPane(pane)
  }, [])

  const toggleSplit = useCallback(() => {
    const nextSplit = !config.workspace.splitEnabled
    updateConfig((prev) => ({
      ...prev,
      workspace: { ...prev.workspace, splitEnabled: nextSplit },
    }))
    if (!nextSplit) {
      focusActivePane('primary', true)
    }
  }, [config.workspace.splitEnabled, updateConfig, focusActivePane])

  const toggleOrientation = useCallback(() => {
    updateConfig((prev) => ({
      ...prev,
      workspace: {
        ...prev.workspace,
        splitEnabled: true,
        splitOrientation: prev.workspace.splitOrientation === 'horizontal' ? 'vertical' : 'horizontal',
      },
    }))
  }, [updateConfig])

  const setSplitRatio = useCallback(
    (ratio: number) => {
      updateConfig((prev) => ({
        ...prev,
        workspace: {
          ...prev.workspace,
          splitRatio: Math.min(0.75, Math.max(0.25, Number(ratio.toFixed(2)))),
        },
      }))
    },
    [updateConfig],
  )

  const resizeSplit = useCallback(
    (delta: number) => {
      updateConfig((prev) => ({
        ...prev,
        workspace: {
          ...prev.workspace,
          splitRatio: Math.min(0.75, Math.max(0.25, Number((prev.workspace.splitRatio + delta).toFixed(2)))),
        },
      }))
    },
    [updateConfig],
  )

  const closeSplit = useCallback(() => {
    updateConfig((prev) => ({
      ...prev,
      workspace: { ...prev.workspace, splitEnabled: false },
    }))
    focusActivePane('primary', true)
  }, [updateConfig, focusActivePane])

  const changeSecondaryView = useCallback(
    (secondaryView: ViewId, enableSplit = false) => {
      updateConfig((prev) => ({
        ...prev,
        workspace: {
          ...prev.workspace,
          ...(enableSplit ? { splitEnabled: true } : {}),
          secondaryView,
          secondaryParams: {},
        },
      }))
    },
    [updateConfig],
  )

  return {
    activePane,
    setActivePane,
    focusActivePane,
    toggleSplit,
    toggleOrientation,
    resizeSplit,
    setSplitRatio,
    closeSplit,
    changeSecondaryView,
  }
}
