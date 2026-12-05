import type { ReactElement } from 'react'
import type { GraphImportProgress, GraphImportSummary, V1ImportState } from '@reflect/core'
import { Button } from '@/components/ui/button.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog.tsx'
import { Progress } from '@/components/ui/progress.tsx'
import { useFrozen } from '@/lib/use-frozen.ts'

interface V1ImportDialogProps {
  state: V1ImportState
  onCancel: () => void
  onDismiss: () => void
}

function count(quantity: number, singular: string, plural: string): string {
  return `${quantity} ${quantity === 1 ? singular : plural}`
}

/** The one-line result the dialog shows once an import completes. */
export function summaryText(summary: GraphImportSummary): string {
  const parts = [`${count(summary.importedFiles, 'file', 'files')} imported`]
  if (summary.mergedFiles > 0) {
    parts.push(`${count(summary.mergedFiles, 'daily note', 'daily notes')} merged`)
  }
  if (summary.renamedFiles > 0) {
    parts.push(`${summary.renamedFiles} renamed to avoid a name clash`)
  }
  if (summary.skippedFiles > 0) {
    parts.push(`${summary.skippedFiles} already present`)
  }
  if (summary.downloadedAssets > 0) {
    parts.push(`${count(summary.downloadedAssets, 'attachment', 'attachments')} downloaded`)
  }
  const text = `${parts.join(', ')}.`
  if (summary.failedAssetDownloads === 0) {
    return text
  }
  if (summary.failedAssetDownloads === 1) {
    return `${text} 1 attachment couldn't be downloaded and still links to Reflect Classic.`
  }
  return `${text} ${summary.failedAssetDownloads} attachments couldn't be downloaded and still link to Reflect Classic.`
}

function stageText(progress: GraphImportProgress | null): string {
  if (progress === null) {
    return 'Reading the export…'
  }
  if (progress.stage === 'downloading') {
    return `Downloading attachments… ${progress.done} of ${progress.total}`
  }
  return `Adding notes… ${progress.done} of ${progress.total}`
}

function stagePercent(progress: GraphImportProgress | null): number | undefined {
  if (progress === null || progress.total === 0) {
    return undefined
  }
  return Math.round((progress.done / progress.total) * 100)
}

/**
 * The modal face of a running Reflect Classic import. While the import runs the
 * dialog cannot be dismissed (there is nothing else to do in the graph until
 * it settles) — but it can be cancelled up until writing starts, because
 * nothing lands in the graph before then. Once finished it reports the
 * outcome and closes on demand.
 */
export function V1ImportDialog({ state, onCancel, onDismiss }: V1ImportDialogProps): ReactElement {
  const running = state.phase === 'running'
  // The last shown state, so the exit animation keeps its content.
  const shown = useFrozen(state.phase === 'idle', state)
  // Cancelling mid-write would leave a half-imported graph; the native side
  // only honours cancellation before writes start, so the button goes with it.
  const cancellable =
    shown.phase === 'running' && (shown.progress === null || shown.progress.stage === 'downloading')

  return (
    <Dialog
      open={state.phase !== 'idle'}
      onOpenChange={(next, eventDetails) => {
        if (next) {
          return
        }
        if (running || eventDetails.reason === 'outside-press') {
          eventDetails.cancel()
          return
        }
        onDismiss()
      }}
    >
      <DialogContent showCloseButton={false}>
        {shown.phase === 'running' ? (
          <>
            <DialogTitle>Importing from Reflect Classic</DialogTitle>
            <DialogDescription role="status">{stageText(shown.progress)}</DialogDescription>
            <Progress value={stagePercent(shown.progress) ?? null} />
            {cancellable ? (
              <DialogFooter>
                <Button variant="ghost" disabled={shown.cancelling} onClick={onCancel}>
                  {shown.cancelling ? 'Cancelling…' : 'Cancel'}
                </Button>
              </DialogFooter>
            ) : null}
          </>
        ) : null}
        {shown.phase === 'done' ? (
          <>
            <DialogTitle>Import complete</DialogTitle>
            <DialogDescription role="status">{summaryText(shown.summary)}</DialogDescription>
            <DialogFooter>
              <Button onClick={onDismiss}>Done</Button>
            </DialogFooter>
          </>
        ) : null}
        {shown.phase === 'failed' ? (
          <>
            <DialogTitle>Import failed</DialogTitle>
            <DialogDescription role="alert">{shown.message}</DialogDescription>
            <DialogFooter>
              <Button variant="ghost" onClick={onDismiss}>
                Close
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
