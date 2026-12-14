import {
  attachFilesToNote,
  copyNoteDeepLink,
  copyNotePath,
  publishGistAndCopyLink,
  routeForPath,
} from '@reflect/app'
import { noteEditorHandleFor } from '@/editor/editor-handle-registry.ts'
import { printNote } from '@/lib/print-note.ts'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'
import { useOwnerWindow } from '@/windows/owner-window.ts'
import { useCommandHandler } from './use-commands.ts'

/**
 * Register the commands that act on the note at `path`. With a `null` path
 * (a screen that edits no note) they have no handler.
 */
export function useNoteCommands(path: string | null): void {
  const services = useCoreServices()
  const app = useAppServices()
  const ownerWindow = useOwnerWindow()

  // Converting the path back to a route also canonicalizes Today to a dated
  // daily link, so every way of opening the day dedupes to the same window.
  useCommandHandler(
    'note.openInNewWindow',
    path === null
      ? undefined
      : () => {
          app.linkNavigation.openRouteInNewWindow(routeForPath(path))
        },
  )
  // `togglePinned` updates the shared note rows before the file write, so
  // every pin surface reacts at once.
  useCommandHandler(
    'note.togglePin',
    path === null
      ? undefined
      : async () => {
          await services.noteActions.togglePinned(path)
        },
  )
  useCommandHandler(
    'note.togglePrivate',
    path === null
      ? undefined
      : async () => {
          await services.noteActions.togglePrivate(path)
        },
  )
  useCommandHandler(
    'note.publishGist',
    path === null ? undefined : () => publishGistAndCopyLink(services, app, path),
  )
  // The keyboard twin of dropping a file on the note: a markdown link per
  // picked file at the caret.
  useCommandHandler(
    'note.attachFile',
    path === null
      ? undefined
      : () => {
          return attachFilesToNote(services, app.dialog, () => {
            return noteEditorHandleFor(ownerWindow, path)
          })
        },
  )
  // Id-shaped, so the link survives renames; the first copy mints the
  // frontmatter id.
  useCommandHandler(
    'note.copyDeepLink',
    path === null ? undefined : () => copyNoteDeepLink(services, app, path),
  )
  // For use outside Reflect, where a reflect:// address cannot resolve.
  useCommandHandler(
    'note.copyPath',
    path === null ? undefined : () => copyNotePath(services, app, path),
  )
  // In the daily stream `path` is the focused day, so only that day prints.
  useCommandHandler(
    'note.print',
    path === null
      ? undefined
      : () => {
          printNote(ownerWindow.document, path, () => void app.window.print())
        },
  )
}
