import { useCallback } from 'react'
import { type WikilinkClickHandler, isModEvent } from '@meowdown/core'
import { useWikiLinkNavigation } from '@/editor/use-wiki-link-navigation.ts'
import { useNoteLinkNavigation, type ModClickEvent } from '@/hooks/use-note-link-navigation.ts'
import { routeForPath } from '@reflect/app'

export interface BacklinkNavigation {
  /**
   * Open a resolved source-note path: a daily note opens the daily view, and
   * anything else opens the note. The arrival requests no focus: on mobile it
   * would raise the keyboard during the stack animation. `event` (desktop)
   * lets ⌘-click open a new window.
   */
  openSource: (path: string, event?: ModClickEvent) => void
  /**
   * Navigate a `[[wiki link]]` clicked inside a snippet. It resolves the
   * target like the editor does. Stable, so it never rebuilds the snippet trees.
   */
  onWikilinkClick: WikilinkClickHandler
}

/**
 * Navigation for an incoming-backlinks surface.
 */
export function useBacklinkNavigation(): BacklinkNavigation {
  const navigateNoteLink = useNoteLinkNavigation()

  const openSource = useCallback(
    (target: string, event?: ModClickEvent) => {
      navigateNoteLink({
        target: routeForPath(target),
        openInNewWindow: event !== undefined && isModEvent(event),
      })
    },
    [navigateNoteLink],
  )

  const navigateWikiLink = useWikiLinkNavigation()
  const onWikilinkClick = useCallback<WikilinkClickHandler>(
    (payload) => navigateWikiLink({ target: payload.target, openInNewWindow: payload.mod }),
    [navigateWikiLink],
  )

  return { openSource, onWikilinkClick }
}
