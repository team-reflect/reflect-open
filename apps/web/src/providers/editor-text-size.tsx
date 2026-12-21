import { useEffect, type ReactElement } from 'react'
import { useSetting } from '@/providers/settings-provider.tsx'

/**
 * Mirrors the `editorTextSize` setting onto `[data-editor-text-size]` on
 * `<html>`, which `styles/index.css` maps to the `--editor-font-size`
 * variable.
 */
export function EditorTextSizeEffect(): ReactElement | null {
  const textSize = useSetting('editorTextSize')

  useEffect(() => {
    document.documentElement.setAttribute('data-editor-text-size', textSize)
  }, [textSize])

  return null
}
