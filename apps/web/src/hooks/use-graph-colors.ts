import { useCallback } from 'react'
import type { GraphColor } from '@reflect/core'
import { useGraphColorsSetting, useSettingsService } from '@/providers/settings-provider.tsx'

interface GraphColorsValue {
  /**
   * The color chosen for `root`, or `undefined` for the default.
   */
  colorFor: (root: string) => GraphColor | undefined
  /**
   * Applies at once and persists with settings.
   */
  setColor: (root: string, color: GraphColor) => void
}

/**
 * Per-graph identity colors in the `graphColors` settings record, keyed by
 * graph root path. Entries survive forgetting a graph from recents, so
 * re-opening the graph restores its color.
 */
export function useGraphColors(): GraphColorsValue {
  const settingsService = useSettingsService()
  const colors = useGraphColorsSetting()

  const colorFor = useCallback((root: string) => colors[root], [colors])

  const setColor = useCallback(
    (root: string, color: GraphColor) => {
      // Read-modify-write of a record: compose over the latest settings, not a
      // render-time snapshot (see `SettingsService.updateWith`).
      settingsService.updateWith((current) => ({
        graphColors: { ...current.graphColors, [root]: color },
      }))
    },
    [settingsService],
  )

  return { colorFor, setColor }
}
