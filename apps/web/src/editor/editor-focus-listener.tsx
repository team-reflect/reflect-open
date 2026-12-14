import { useEffect } from 'react'
import { useEditor } from '@meowdown/react'

/**
 * Calls `onFocus` when the editor's DOM takes focus. Renders inside the
 * editor's ProseKit context, as a child of `NoteEditor`.
 */
export function EditorFocusListener({ onFocus }: { onFocus: () => void }): null {
  const editor = useEditor()
  useEffect(() => {
    if (!editor.mounted) {
      return
    }
    const controller = new AbortController()
    editor.view.dom.addEventListener('focusin', onFocus, { signal: controller.signal })
    return () => controller.abort()
  }, [editor, onFocus])
  return null
}
