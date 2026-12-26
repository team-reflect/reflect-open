import type { V1ImportState } from '@reflect/core'
import type { ReactElement } from 'react'
import { FileArchive, Folder } from 'lucide-react'
import { SettingsField } from '@/components/settings/field.tsx'
import { SettingsSection } from '@/components/settings/section.tsx'
import { Button } from '@/components/ui/button.tsx'
import { useSelector } from '@/lib/use-store.ts'
import { useV1Import } from '@/providers/v1-import-provider.tsx'
import { useAppServices } from '@/services/services-provider.tsx'

function selectRunning(state: V1ImportState): boolean {
  return state.phase === 'running'
}

function selectMissingAttachments(state: V1ImportState): number {
  return state.phase === 'idle' ? (state.incomplete?.failedAssetDownloads ?? 0) : 0
}

/**
 * Settings -> Import: pick a Reflect Classic export (the zip, or its folder
 * when the browser already unzipped it) and hand it to the
 * workspace's {@link useV1Import} controller, which runs the import and shows
 * its progress in a modal dialog, the import outlives this section, so
 * navigating away from settings doesn't interrupt it. The notes the last import
 * left with missing attachments can be listed again from here.
 */
export function ImportSection(): ReactElement {
  const { service, startImport } = useV1Import()
  const { dialog } = useAppServices()
  const running = useSelector(service, selectRunning)
  const missingAttachments = useSelector(service, selectMissingAttachments)

  async function importZip(): Promise<void> {
    const picked = await dialog.pickFiles({
      multiple: false,
      title: 'Import Reflect Classic export',
      filters: [{ name: 'Zip archives', extensions: ['zip'] }],
    })
    const path = picked?.[0]
    if (path === undefined) {
      return
    }
    startImport(path)
  }

  async function importFolder(): Promise<void> {
    const path = await dialog.pickFolder({ title: 'Import Reflect Classic export' })
    if (path !== null) {
      startImport(path)
    }
  }

  return (
    <SettingsSection id="import">
      <SettingsField
        legend="Reflect Classic"
        description="Choose your Reflect Classic export: the .zip, or the folder if it's already unzipped. Its notes and attachments are added to this graph; nothing already here is replaced."
      >
        <div className="mt-2 flex gap-2">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={running}
            onClick={() => void importZip()}
          >
            <FileArchive aria-hidden strokeWidth={1.75} />
            <span>Import zip...</span>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={running}
            onClick={() => void importFolder()}
          >
            <Folder aria-hidden strokeWidth={1.75} />
            <span>Import folder...</span>
          </Button>
        </div>
        {missingAttachments > 0 ? (
          <div className="-mx-4 mt-3.5 -mb-3.5 flex items-center gap-2 border-t border-border px-4 py-3">
            <p className="flex-1 text-xs text-text-secondary">
              {missingAttachments === 1
                ? "1 attachment couldn't be downloaded."
                : `${missingAttachments.toLocaleString()} attachments couldn't be downloaded.`}
            </p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => service.showIncomplete()}
            >
              Show notes
            </Button>
          </div>
        ) : null}
      </SettingsField>
    </SettingsSection>
  )
}
