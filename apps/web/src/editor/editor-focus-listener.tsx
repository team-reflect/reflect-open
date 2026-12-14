import { useEffect } from 'react'
import { useEditor } from '@meowdown/react'

interface FocusSource {
  readonly mounted: boolean
  readonly view: { readonly dom: HTMLElement }
}

/**
 * Reads the view only inside the effect: the editor's `view` throws before
 * mount, and the React Compiler would read a property path of the effect's
 * closure during render.
 */
function listenToFocus(editor: FocusSource, onFocus: () => void): (() => void) | undefined {
  if (!editor.mounted) {
    return
  }
  const controller = new AbortController()
  editor.view.dom.addEventListener('focusin', onFocus, { signal: controller.signal })
  return () => controller.abort()
}

/**
 * Calls `onFocus` when the editor's DOM takes focus. Renders inside the
 * editor's ProseKit context, as a child of `NoteEditor`.
 */
export function EditorFocusListener({ onFocus }: { onFocus: () => void }): null {
  const editor = useEditor()
  useEffect(() => listenToFocus(editor, onFocus), [editor, onFocus])
  return null
}
