import { useEffect, useState, type ReactElement } from 'react'
import { useAutoInstallUpdates, useSettingsService } from '@/providers/settings-provider.tsx'
import { useAppServices } from '@/services/services-provider.tsx'
import { SettingsSwitchField } from './switch-field.tsx'

export function AutoInstallUpdatesField(): ReactElement | null {
  const { update } = useAppServices()
  const [canInstallSilently, setCanInstallSilently] = useState(false)
  useEffect(() => {
    void Promise.resolve(update.canInstallSilently()).then(setCanInstallSilently)
  }, [update])
  const autoInstallUpdates = useAutoInstallUpdates()
  const settingsService = useSettingsService()
  if (!canInstallSilently) {
    return null
  }
  return (
    <SettingsSwitchField
      legend="Install updates automatically"
      checked={autoInstallUpdates}
      onCheckedChange={(autoInstallUpdates) => settingsService.update({ autoInstallUpdates })}
    />
  )
}
