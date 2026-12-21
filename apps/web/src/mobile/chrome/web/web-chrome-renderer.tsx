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
import { WEB_GLASS, WEB_STAND_IN } from '@/mobile/chrome/web/web-stand-in.ts'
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
 * The side and size by which the tab bar of each form grows the safe area,
 * as the iOS shell adds its native bars to it (`data-web-chrome` and
 * `--web-chrome-inset-*`, `styles/index.css`).
 */
const CHROME_INSET: Record<MobileForm, readonly ['top' | 'right' | 'bottom', string]> = {
  bar: ['bottom', `${BAR_ROW_HEIGHT}px`],
  rail: ['right', 'calc(var(--spacing) * 16)'],
  pad: ['top', 'calc(var(--spacing) * 20)'],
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
    return { '--chrome-safe-bottom': 'var(--twsa-inset-bottom)' }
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
  const registered = useStore(renderer.screens).get(entryId)
  const screen = registered?.current
  const modal = useStore(renderer.modal)
  const fullscreen = useStore(renderer.fullscreen)
  const { tabBar, plus } = selectWebChromeVisibility({
    form,
    modal,
    fullscreen,
    hidesTabBar: screen?.hidesTabBar ?? false,
    keyboardVisible,
  })

  useLayoutEffect(() => {
    if (!tabBar) {
      return
    }
    const root = document.documentElement
    const [side, size] = CHROME_INSET[form]
    const name = `--web-chrome-inset-${side}`
    root.dataset.webChrome = ''
    root.style.setProperty(name, size)
    return () => {
      delete root.dataset.webChrome
      root.style.removeProperty(name)
    }
  }, [form, tabBar])

  const toolbar = keyboardVisible ? (
    <div className={cn('shrink-0', WEB_STAND_IN, WEB_GLASS)}>
      <MobileFormattingToolbar />
    </div>
  ) : null
  switch (form) {
    case 'bar':
      return (
        toolbar ?? (
          <div
            className="safe pointer-events-none fixed inset-x-0 bottom-0 z-30 box-content flex items-center pb-safe px-safe-offset-3 *:pointer-events-auto"
            style={{ height: BAR_ROW_HEIGHT }}
          >
            {tabBar ? (
              <TabCapsule tab={tab} onSelect={onSelectTab} orientation="horizontal" />
            ) : null}
            <PlusSlot hidden={!plus} className="ml-auto" />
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
                // The handlers change without a new registration: read them
                // when a button runs.
                chrome={{ ...screen, onAction: (id) => registered?.current.onAction?.(id) }}
                menuAlign="end"
                outer={undefined}
              />
            </div>
          )}
          <aside
            // Above the keyboard while it is up, so the tabs stay reachable.
            className="safe fixed right-safe-offset-2 bottom-above-keyboard-offset-2 z-30 flex flex-col items-center gap-3"
          >
            <PlusSlot hidden={!plus} />
            {tabBar ? <TabCapsule tab={tab} onSelect={onSelectTab} orientation="vertical" /> : null}
          </aside>
          {toolbar}
        </>
      )
    case 'pad':
      return (
        <>
          {tabBar ? (
            <div className="safe pointer-events-none fixed inset-x-0 top-safe-offset-2 z-30 flex justify-center *:pointer-events-auto">
              <TabCapsule tab={tab} onSelect={onSelectTab} orientation="horizontal" />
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
