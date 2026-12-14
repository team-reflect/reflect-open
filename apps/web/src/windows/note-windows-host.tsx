import { useCallback, type ReactElement } from 'react'
import type { NoteWindow } from '@reflect/app'
import { useStore } from '@/lib/use-store.ts'
import { useAppServices } from '@/services/services-provider.tsx'
import { NoteWindowView } from './note-window-view.tsx'
import { usePortalWindows } from './portal-windows-context.ts'
import type { PortalWindowsHost } from './portal-windows-host.ts'
import { WindowPortal } from './window-portal.tsx'

/**
 * Render every open note window into its native window. Mount once in the
 * graph workspace, inside the palette provider: a search link in a note
 * window opens the main window's palette.
 */
export function NoteWindowsHost(): ReactElement | null {
  const { noteWindows } = useAppServices()
  const windows = useStore(noteWindows)
  const host = usePortalWindows()
  if (host === null) {
    return null
  }
  return (
    <>
      {windows.map((noteWindow) => (
        <NoteWindowRoot key={noteWindow.label} host={host} noteWindow={noteWindow} />
      ))}
    </>
  )
}

interface NoteWindowRootProps {
  host: PortalWindowsHost
  noteWindow: NoteWindow
}

function NoteWindowRoot({ host, noteWindow }: NoteWindowRootProps): ReactElement {
  const { noteWindows } = useAppServices()
  const { label } = noteWindow
  const close = useCallback(() => {
    noteWindows.close(label)
  }, [noteWindows, label])
  return (
    <WindowPortal host={host} window={noteWindow.services.window} onClosed={close}>
      <NoteWindowView noteWindow={noteWindow} />
    </WindowPortal>
  )
}
