import type { MenuConfirm } from '@reflect/types'
import { useState, type ReactElement } from 'react'
import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button.tsx'
import { useFrozen } from '@/lib/use-frozen.ts'
import { useToastController } from '@/lib/use-toasts.ts'
import { cn } from '@/lib/utils.ts'
import { runChromeAction } from '@/mobile/chrome/chrome-action.ts'
import type { ChromeButton, ChromeMenuItem, ScreenChrome } from '@/mobile/chrome/screen-chrome.ts'
import { WEB_ICONS } from '@/mobile/chrome/web/web-icons.ts'
import { ConfirmDrawer } from '@/mobile/confirm-drawer.tsx'
import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from '@/mobile/scroll-drawer.tsx'

interface ChromeMenuDrawerProps {
  button: ChromeButton & { menu: ChromeMenuItem[] }
  chrome: ScreenChrome
  /**
   * The button that opens the menu.
   */
  trigger: ReactElement
}

type ActionItem = Extract<ChromeMenuItem, { type: 'action' }>

/**
 * A corner button that opens its menu as a bottom drawer. An item with a
 * confirmation asks in a second drawer before it runs.
 */
export function ChromeMenuDrawer({ button, chrome, trigger }: ChromeMenuDrawerProps): ReactElement {
  const toasts = useToastController()
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState<{ id: string; confirm: MenuConfirm } | null>(null)
  // The last confirmation, so the exit animation keeps its content.
  const shownConfirming = useFrozen(confirming === null, confirming)

  const select = (item: ActionItem): void => {
    setOpen(false)
    if (item.confirm === undefined) {
      void runChromeAction(chrome, item.id, toasts)
    } else {
      setConfirming({ id: item.id, confirm: item.confirm })
    }
  }

  return (
    <>
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerTrigger render={trigger} />
        <DrawerContent>
          <DrawerTitle className="sr-only">{button.title}</DrawerTitle>
          <div className="flex flex-col gap-1 p-4">
            <MenuItems items={button.menu} onSelect={select} />
          </div>
        </DrawerContent>
      </Drawer>
      {shownConfirming === null ? null : (
        <ConfirmDrawer
          confirm={shownConfirming.confirm}
          open={confirming !== null}
          onOpenChange={(open) => {
            if (!open) {
              setConfirming(null)
            }
          }}
          onConfirm={() => chrome.onAction?.(shownConfirming.id)}
        />
      )}
    </>
  )
}

/**
 * The rows of a menu. A section adds its title, when it has one, above its
 * rows.
 */
function MenuItems({
  items,
  onSelect,
}: {
  items: ChromeMenuItem[]
  onSelect: (item: ActionItem) => void
}): ReactElement {
  return (
    <>
      {items.map((item, index) => {
        if (item.type === 'section') {
          return (
            <div key={`section-${index}`} className="contents">
              {item.title === undefined ? null : (
                <p className="px-3 pt-2 text-xs font-medium text-text-muted">{item.title}</p>
              )}
              <MenuItems items={item.items} onSelect={onSelect} />
            </div>
          )
        }
        const Icon = item.icon === undefined ? null : WEB_ICONS[item.icon]
        return (
          <Button
            key={item.id}
            variant="ghost"
            size="lg"
            className={cn(
              'h-12 justify-start gap-3 text-base',
              item.destructive === true && 'text-destructive hover:text-destructive',
            )}
            disabled={item.disabled === true}
            onClick={() => onSelect(item)}
          >
            {Icon === null ? null : <Icon aria-hidden />}
            {item.title}
            {item.checked === true ? <Check aria-hidden className="ml-auto" /> : null}
          </Button>
        )
      })}
    </>
  )
}
