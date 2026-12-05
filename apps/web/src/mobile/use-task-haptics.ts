import { useEffect } from 'react'
import { hapticImpactLight } from '@/mobile/haptics.ts'
import { useMobileServices } from '@/mobile/mobile-services.ts'

/**
 * A light haptic tick when a task checkbox is toggled in the editor. meowdown's
 * task lists toggle on `mousedown` over the list marker, so one delegated
 * document listener covers every mounted editor. Only markers of `task`-kind
 * lists inside a contenteditable surface count, so fold chevrons and read-only
 * views stay silent.
 */
export function useTaskCheckboxHaptics(): void {
  const { haptics } = useMobileServices()
  useEffect(() => {
    const onMouseDown = (event: MouseEvent): void => {
      const target = event.target
      if (!(target instanceof Element)) {
        return
      }
      const marker = target.closest(
        '.prosemirror-flat-list[data-list-kind="task"] > .list-marker-click-target',
      )
      if (marker === null || marker.closest('[contenteditable="true"]') === null) {
        return
      }
      hapticImpactLight(haptics)
    }
    document.addEventListener('mousedown', onMouseDown, { capture: true })
    return () => document.removeEventListener('mousedown', onMouseDown, true)
  }, [haptics])
}
