import type { ReactElement } from 'react'
import { useAsyncAction } from '@/hooks/use-async-action.ts'
import { useICloudStall } from '@/hooks/use-icloud-stall.ts'
import { SettingsActionRow, SettingsGroup } from '@/mobile/settings-list.tsx'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { useAppServices } from '@/services/services-provider.tsx'

/**
 * Asks the user to turn on Keep Downloaded for the graph folder while a note
 * download has stalled.
 */
export function KeepDownloadedGroup(): ReactElement | null {
  const stall = useICloudStall()
  const graph = useGraphInfo()
  const { opener } = useAppServices()
  const openFiles = useAsyncAction()
  if (stall === null || graph === null) {
    return null
  }
  return (
    <SettingsGroup
      header="iCloud Drive"
      footer={
        openFiles.error === null
          ? `Some notes have been waiting to download from iCloud. To keep every note on this device, open the Files app, touch and hold the ${graph.name} folder, and tap Keep Downloaded.`
          : 'Reflect could not open the Files app. Open it from the Home Screen, then go to Browse › iCloud Drive › Reflect.'
      }
    >
      <SettingsActionRow
        label="Open Files"
        pending={openFiles.pending}
        onPress={() => void openFiles.run(() => opener.revealInFileManager(graph.root))}
      />
      <SettingsActionRow label="I’ve Set This Up" onPress={() => stall.confirm()} />
    </SettingsGroup>
  )
}
