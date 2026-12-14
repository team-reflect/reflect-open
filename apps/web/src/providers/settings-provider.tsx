import type { Settings, settingsSchema, SettingsService, Store } from '@reflect/core'
import { resolveAllNotesPinnedFirst } from '@reflect/core'
import { useCallback } from 'react'
import { useCoreServices } from '@/services/services-provider.tsx'
import { useGraphActions } from '@/providers/graph-provider.tsx'
import { useSelector } from '@/lib/use-store.ts'
import { isDeepEqual } from '@ocavue/utils'

export function useSettingsService(): SettingsService {
  return useCoreServices().settings satisfies Store<Settings>
}

type SettingKey = keyof typeof settingsSchema.shape

/**
 * The value of the setting `key`, re-rendered only when it changes.
 */
export function useSetting<K extends SettingKey>(key: K): Settings[K] {
  const selector = useCallback((settings: Settings) => settings[key], [key])
  return useSelector(useSettingsService(), selector, isDeepEqual)
}

/**
 * Whether All Notes lists pinned notes first on this platform.
 */
export function useAllNotesPinnedFirst(): boolean {
  const { platform } = useGraphActions()
  return resolveAllNotesPinnedFirst(useSetting('allNotesPinnedFirst'), platform)
}
