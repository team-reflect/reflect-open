import { useEffect, useRef, type ReactElement } from 'react'
import {
  formatBytes,
  type GraphImportProgress,
  type GraphImportSummary,
  type V1ImportState,
  type V1ImportTask,
} from '@reflect/core'
import { Button } from '@/components/ui/button.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog.tsx'
import { Progress } from '@/components/ui/progress.tsx'
import { Spinner } from '@/components/ui/spinner.tsx'
import { V1ImportMissingNotes } from '@/components/v1-import-missing-notes.tsx'
import { useFrozen } from '@/lib/use-frozen.ts'

interface V1ImportDialogProps {
  state: V1ImportState
  onCancel: () => void
  onDismiss: () => void
  onRetry: () => void
}

function count(quantity: number, singular: string, plural: string): string {
  return `${quantity.toLocaleString()} ${quantity === 1 ? singular : plural}`
}

function summaryText(summary: GraphImportSummary): string {
  const parts = [`${count(summary.importedFiles, 'file', 'files')} imported`]
  if (summary.mergedFiles > 0) {
    parts.push(`${count(summary.mergedFiles, 'daily note', 'daily notes')} merged`)
  }
  if (summary.renamedFiles > 0) {
    parts.push(`${summary.renamedFiles.toLocaleString()} renamed to avoid a name clash`)
  }
  if (summary.skippedFiles > 0) {
    parts.push(`${summary.skippedFiles.toLocaleString()} already present`)
  }
  if (summary.downloadedAssets > 0) {
    parts.push(`${count(summary.downloadedAssets, 'attachment', 'attachments')} downloaded`)
  }
  return `${parts.join(', ')}.`
}

function missingText(missing: number): string {
  return missing === 1
    ? "1 attachment couldn't be downloaded and still links to Reflect Classic:"
    : `${missing.toLocaleString()} attachments couldn't be downloaded and still link to Reflect Classic:`
}

function stageText(task: V1ImportTask, progress: GraphImportProgress | null): string {
  if (progress === null) {
    return task === 'export' ? 'Reading the export…' : 'Downloading attachments…'
  }
  const counted = `${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}`
  if (progress.stage === 'downloading') {
    return `Downloading attachments… ${counted}`
  }
  return task === 'export' ? `Adding notes… ${counted}` : `Updating notes… ${counted}`
}

function stagePercent(progress: GraphImportProgress | null): number | undefined {
  if (progress === null || progress.total === 0) {
    return undefined
  }
  return Math.round((progress.done / progress.total) * 100)
}

/**
 * Movement under the download count, which can stand still for minutes on one
 * large file or a retry.
 */
function DownloadActivity({ progress }: { progress: GraphImportProgress }): ReactElement {
  const { downloadedBytes, retrying } = progress
  const downloaded = downloadedBytes > 0 ? `${formatBytes(downloadedBytes)} downloaded` : null
  return (
    <div className="-mt-1.5 flex items-center gap-1.5 text-xs text-text-secondary tabular-nums">
      <Spinner className="shrink-0" />
      <span className="flex-1">
        {retrying > 0
          ? `Retrying ${count(retrying, 'attachment', 'attachments')}…`
          : (downloaded ?? 'Connecting…')}
      </span>
      {retrying > 0 ? <span>{downloaded}</span> : null}
    </div>
  )
}

/**
 * The modal face of a running Reflect Classic import. While the import runs the
 * dialog cannot be dismissed (there is nothing else to do in the graph until
 * it settles), but it can be cancelled up until writing starts, because
 * nothing lands in the graph before then. Once finished it reports the
 * outcome, lists the notes with missing attachments, and closes on demand.
 */
export function V1ImportDialog({
  state,
  onCancel,
  onDismiss,
  onRetry,
}: V1ImportDialogProps): ReactElement {
  const running = state.phase === 'running'
  // The last shown state, so the exit animation keeps its content.
  const shown = useFrozen(state.phase === 'idle', state)
  // Cancelling mid-write would leave a half-imported graph; the native side
  // only honours cancellation before writes start, so the button goes with it.
  const cancellable =
    shown.phase === 'running' && (shown.progress === null || shown.progress.stage === 'downloading')
  const primaryRef = useRef<HTMLButtonElement>(null)

  // `initialFocus` covers a dialog that opens finished; this covers one that
  // finishes while open, when the focused Cancel button is gone.
  useEffect(() => {
    if (state.phase === 'done' || state.phase === 'failed') {
      primaryRef.current?.focus()
    }
  }, [state.phase])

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
      <DialogContent
        showCloseButton={false}
        initialFocus={shown.phase === 'running' ? undefined : primaryRef}
      >
        {shown.phase === 'running' ? (
          <>
            <DialogTitle>Importing from Reflect Classic</DialogTitle>
            <DialogDescription role="status" className="text-text-secondary">
              {stageText(shown.task, shown.progress)}
            </DialogDescription>
            <Progress value={stagePercent(shown.progress) ?? null} />
            {shown.progress?.stage === 'downloading' ? (
              <DownloadActivity progress={shown.progress} />
            ) : null}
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
            <DialogDescription role="status" className="text-text-secondary">
              {summaryText(shown.summary)}
            </DialogDescription>
            {shown.summary.failedAssetDownloads > 0 ? (
              <>
                <p className="text-text-secondary">
                  {missingText(shown.summary.failedAssetDownloads)}
                </p>
                <V1ImportMissingNotes
                  notes={shown.summary.notesMissingAssets}
                  onOpened={onDismiss}
                />
              </>
            ) : null}
            <DialogFooter>
              {shown.summary.failedAssetDownloads > 0 ? (
                <Button variant="outline" onClick={onRetry}>
                  Try again
                </Button>
              ) : null}
              <Button ref={primaryRef} onClick={onDismiss}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : null}
        {shown.phase === 'failed' ? (
          <>
            <DialogTitle>
              {shown.task === 'export' ? 'Import failed' : 'Download failed'}
            </DialogTitle>
            <DialogDescription role="alert" className="text-text-secondary">
              {shown.message}
            </DialogDescription>
            <DialogFooter>
              <Button variant="ghost" onClick={onDismiss}>
                Close
              </Button>
              <Button ref={primaryRef} onClick={onRetry}>
                Try again
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
