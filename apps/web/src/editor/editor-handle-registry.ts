import type { NoteEditorHandle } from '@/editor/note-editor.tsx'

/**
 * The mounted note editors of each window, keyed by graph-relative note path.
 * Commands that act on "the current note's editor" (Attach file…) resolve the
 * handle for the focused note path of their window here, the same path the
 * context sidebar and note-scoped commands target, so an insertion can never
 * land in a different note, or another window's editor of the same note.
 *
 * Module-level rather than a provider: registrations come from render-phase
 * ref callbacks and reads from command dispatch, neither of which needs
 * React state or re-renders.
 */
const handlesByWindow = new WeakMap<Window, Map<string, NoteEditorHandle>>()

/**
 * Make `handle` the editor for `path` in `owner` (the pane's ref callback, on mount).
 */
export function registerNoteEditorHandle(
  owner: Window,
  path: string,
  handle: NoteEditorHandle,
): void {
  let handles = handlesByWindow.get(owner)
  if (handles === undefined) {
    handles = new Map()
    handlesByWindow.set(owner, handles)
  }
  handles.set(path, handle)
}

/**
 * Remove `handle`'s registration (the pane's ref callback, on unmount). A
 * no-op when another editor has since registered the same path, so an
 * unmount racing a remount never drops the live handle.
 */
export function unregisterNoteEditorHandle(
  owner: Window,
  path: string,
  handle: NoteEditorHandle,
): void {
  const handles = handlesByWindow.get(owner)
  if (handles?.get(path) === handle) {
    handles.delete(path)
  }
}

/**
 * The mounted editor for a note path in `owner`, or null when none is on screen.
 */
export function noteEditorHandleFor(owner: Window, path: string): NoteEditorHandle | null {
  return handlesByWindow.get(owner)?.get(path) ?? null
}
