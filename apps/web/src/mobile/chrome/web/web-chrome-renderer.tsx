import { useLayoutEffect, type CSSProperties, type ReactElement } from 'react'
import { noop, returnNull } from '@ocavue/utils'
import { deriveStore, WritableStore, type Unlisten } from '@reflect/core'
import { useStore } from '@/lib/use-store.ts'
import { cn } from '@/lib/utils.ts'
import {
  useChromeRenderer,
  type ChromeRenderer,
  type ShellBarsProps,
} from '@/mobile/chrome/chrome-renderer.ts'
import type { ScreenChrome } from '@/mobile/chrome/screen-chrome.ts'
import { selectWebChromeVisibility } from '@/mobile/chrome/web/web-chrome-visibility.ts'
import { PlusSlot, WebPlus } from '@/mobile/chrome/web/web-plus.tsx'
import { WEB_STAND_IN } from '@/mobile/chrome/web/web-stand-in.ts'
import { TabCapsule } from '@/mobile/chrome/web/web-tab-capsule.tsx'
import { WebTopBarButtons, WebTopBarRow } from '@/mobile/chrome/web/web-top-bar-row.tsx'
import { MobileFormattingToolbar } from '@/mobile/formatting-toolbar.tsx'
import type { MobileForm } from '@/mobile/mobile-form.ts'
import { useRouterState } from '@/routing/router.tsx'

/**
 * The height of the `bar` row above the bottom safe area.
 */
const BAR_ROW_HEIGHT = 80

/**
 * The width of the rail column, its margin included.
 */
const RAIL_WIDTH = 64

/**
 * The height of the pad's top tab bar, its margin included.
 */
const PAD_TAB_BAR_HEIGHT = 80

const INSET_SIDES = ['top', 'right', 'bottom'] as const

/**
 * How far the bars of `form` reach past the device's safe area, as the iOS
 * shell adds its native bars to the safe area (`--web-chrome-inset-*`,
 * `styles/index.css`).
 */
function selectChromeInsets(
  form: MobileForm,
  tabBar: boolean,
): Partial<Record<(typeof INSET_SIDES)[number], number>> {
  if (!tabBar) {
    return {}
  }
  switch (form) {
    case 'bar':
      return { bottom: BAR_ROW_HEIGHT }
    case 'rail':
      return { right: RAIL_WIDTH }
    case 'pad':
      return { top: PAD_TAB_BAR_HEIGHT }
  }
}

/**
 * The chrome the web page draws itself, in place of the iOS shell's native
 * bars. It hides its bars by the shell's rules and floats them over the
 * content, which clears them through the safe area.
 */
class WebChromeRenderer implements ChromeRenderer {
  readonly TopBarRow = WebTopBarRow
  readonly drawsTopBarRow = true
  readonly ShellBars = WebShellBars
  readonly Plus = WebPlus
  readonly NoChrome = returnNull
  readonly reportStackMotion = noop
  readonly #modalCount = new WritableStore(0)
  readonly #fullscreenCount = new WritableStore(0)
  /**
   * Whether a web drawer is open.
   */
  readonly modal = deriveStore(this.#modalCount, (count) => count > 0)
  /**
   * Whether a surface covers the whole screen.
   */
  readonly fullscreen = deriveStore(this.#fullscreenCount, (count) => count > 0)
  /**
   * The chrome of every registered screen, keyed by the history entry the
   * screen shows.
   */
  readonly screens = new WritableStore<ReadonlyMap<number, { readonly current: ScreenChrome }>>(
    new Map(),
  )

  // The bars float, so the page clears them through the safe area.
  shellStyle(): CSSProperties {
    return { '--chrome-safe-bottom': 'var(--twsa-inset-bottom)' } as CSSProperties
  }

  registerScreen(entryId: number, chrome: { readonly current: ScreenChrome }): Unlisten {
    this.#updateScreens((screens) => {
      screens.set(entryId, chrome)
    })
    return () => {
      if (this.screens.get().get(entryId) !== chrome) {
        return
      }
      this.#updateScreens((screens) => {
        screens.delete(entryId)
      })
    }
  }

  openModal(): Unlisten {
    this.#modalCount.set(this.#modalCount.get() + 1)
    return () => {
      this.#modalCount.set(this.#modalCount.get() - 1)
    }
  }

  openFullscreen(): Unlisten {
    this.#fullscreenCount.set(this.#fullscreenCount.get() + 1)
    return () => {
      this.#fullscreenCount.set(this.#fullscreenCount.get() - 1)
    }
  }

  #updateScreens(update: (screens: Map<number, { readonly current: ScreenChrome }>) => void): void {
    const next = new Map(this.screens.get())
    update(next)
    this.screens.set(next)
  }
}

/**
 * The renderer for a page that draws its own chrome.
 */
export function createWebChromeRenderer(): ChromeRenderer {
  return new WebChromeRenderer()
}

function useWebChromeRenderer(): WebChromeRenderer {
  const renderer = useChromeRenderer()
  if (!(renderer instanceof WebChromeRenderer)) {
    throw new TypeError('The web chrome renders only under its own renderer')
  }
  return renderer
}

/**
 * The shell's bars in each form, and the safe area that clears them. While
 * the keyboard is up the formatting toolbar takes the bottom of the shell
 * root, which ends at the keyboard's top. The bars read the device's safe
 * area (`safe`); the page reads the one that clears them.
 */
function WebShellBars({ form, tab, onSelectTab, keyboardVisible }: ShellBarsProps): ReactElement {
  const renderer = useWebChromeRenderer()
  const { entryId } = useRouterState()
  const screen = useStore(renderer.screens).get(entryId)?.current
  const { tabBar, plus } = selectWebChromeVisibility({
    form,
    modal: useStore(renderer.modal),
    fullscreen: useStore(renderer.fullscreen),
    hidesTabBar: screen?.hidesTabBar ?? false,
    keyboardVisible,
  })

  useLayoutEffect(() => {
    const style = document.documentElement.style
    const insets = selectChromeInsets(form, tabBar)
    for (const side of INSET_SIDES) {
      const value = insets[side]
      if (value === undefined) {
        style.removeProperty(`--web-chrome-inset-${side}`)
      } else {
        style.setProperty(`--web-chrome-inset-${side}`, `${value}px`)
      }
    }
    return () => {
      for (const side of INSET_SIDES) {
        style.removeProperty(`--web-chrome-inset-${side}`)
      }
    }
  }, [form, tabBar])

  const toolbar = keyboardVisible ? (
    <div className={cn('shrink-0', WEB_STAND_IN)}>
      <MobileFormattingToolbar />
    </div>
  ) : null
  const tabs = (orientation: 'horizontal' | 'vertical'): ReactElement | null => {
    return tabBar ? <TabCapsule tab={tab} onSelect={onSelectTab} orientation={orientation} /> : null
  }
  switch (form) {
    case 'bar':
      return (
        toolbar ?? (
          // The capsule at the leading edge, the page's `+` at the trailing edge.
          <div
            className="safe pointer-events-none fixed inset-x-0 bottom-0 z-30 box-content flex items-center justify-between pb-safe px-safe-offset-3 *:pointer-events-auto"
            style={{ height: BAR_ROW_HEIGHT }}
          >
            {tabs('horizontal') ?? <span />}
            <PlusSlot hidden={!plus} />
          </div>
        )
      )
    case 'rail':
      return (
        <>
          {/* The iOS rail column holds the leading buttons of the screen. */}
          {screen?.leading === undefined ? null : (
            <div className="safe fixed top-safe-offset-2 right-safe-offset-2 z-30 flex flex-col items-center gap-1">
              <WebTopBarButtons
                buttons={screen.leading}
                chrome={screen}
                menuAlign="end"
                outer={undefined}
                outerFirst={false}
              />
            </div>
          )}
          <aside
            // Above the keyboard while it is up, so the tabs stay reachable.
            className="safe fixed right-safe-offset-2 bottom-above-keyboard-offset-2 z-30 flex flex-col items-center gap-3"
          >
            <PlusSlot hidden={!plus} />
            {tabs('vertical')}
          </aside>
          {toolbar}
        </>
      )
    case 'pad':
      return (
        <>
          {tabBar ? (
            <div className="safe pointer-events-none fixed inset-x-0 top-safe-offset-2 z-30 flex justify-center *:pointer-events-auto">
              {tabs('horizontal')}
            </div>
          ) : null}
          <PlusSlot
            hidden={!plus}
            className="safe fixed right-safe-offset-6 bottom-safe-offset-6 z-30"
          />
          {toolbar}
        </>
      )
  }
}
