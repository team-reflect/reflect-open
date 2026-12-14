import { useCallback } from 'react'
import { useLinkNavigationHost } from '@/hooks/use-link-navigation-host.ts'
import { useAppServices } from '@/services/services-provider.tsx'
import type { NoteRoute } from '@reflect/app'

/**
 * The modifier fields meowdown's `isModEvent` reads off a link-like control's click.
 */
export interface ModClickEvent {
  metaKey: boolean
  ctrlKey: boolean
}

/**
 * Open one concrete note from a link-like UI control.
 */
export type NoteLinkNavigation = (options: { target: NoteRoute; openInNewWindow: boolean }) => void

/**
 * Apply the app-wide note-link convention: `openInNewWindow` (from a
 * ⌘/Ctrl click or a spare-`mod` keyboard follow) opens the note in a
 * note window; otherwise, or where note windows do not open, navigate in
 * place.
 */
export function useNoteLinkNavigation(): NoteLinkNavigation {
  const { linkNavigation } = useAppServices()
  const host = useLinkNavigationHost()

  return useCallback(
    (options) => {
      linkNavigation.openNoteLink(options, host)
    },
    [host, linkNavigation],
  )
}
