import type { MenuConfirm } from '@reflect/types'
import { Fragment, useState, type ReactElement } from 'react'
import { Check } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import { useFrozen } from '@/lib/use-frozen.ts'
import { useToastController } from '@/lib/use-toasts.ts'
import { runChromeAction } from '@/mobile/chrome/chrome-action.ts'
import type { ChromeMenuItem, ScreenChrome } from '@/mobile/chrome/screen-chrome.ts'
import { WEB_ICONS } from '@/mobile/chrome/web/web-icons.ts'
import { ConfirmDrawer } from '@/mobile/confirm-drawer.tsx'

interface ChromeMenuProps {
  title: string
  items: ChromeMenuItem[]
  chrome: ScreenChrome
  /**
   * The button that opens the menu.
   */
  trigger: ReactElement
  /**
   * The edge of the button that the menu lines up with.
   */
  align: 'start' | 'end'
}

type ActionItem = Extract<ChromeMenuItem, { type: 'action' }>

/**
 * A corner button that opens its menu next to it, like the iOS shell's
 * native menu. An item with a confirmation asks in a drawer before it runs.
 */
export function ChromeMenu({
  title,
  items,
  chrome,
  trigger,
  align,
}: ChromeMenuProps): ReactElement {
  const toasts = useToastController()
  const [confirming, setConfirming] = useState<{ id: string; confirm: MenuConfirm } | null>(null)
  // The last confirmation, so the exit animation keeps its content.
  const shownConfirming = useFrozen(confirming === null, confirming)

  const select = (item: ActionItem): void => {
    if (item.confirm === undefined) {
      void runChromeAction(chrome, item.id, toasts)
    } else {
      setConfirming({ id: item.id, confirm: item.confirm })
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={trigger} />
        <DropdownMenuContent aria-label={title} align={align} className="w-auto min-w-48">
          <MenuItems items={items} onSelect={select} />
        </DropdownMenuContent>
      </DropdownMenu>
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
 * The rows of a menu. A section starts after a separator, under its title
 * when it has one.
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
            <Fragment key={`section-${index}`}>
              {index === 0 ? null : <DropdownMenuSeparator />}
              <DropdownMenuGroup>
                {item.title === undefined ? null : (
                  <DropdownMenuLabel>{item.title}</DropdownMenuLabel>
                )}
                <MenuItems items={item.items} onSelect={onSelect} />
              </DropdownMenuGroup>
            </Fragment>
          )
        }
        const Icon = item.icon === undefined ? null : WEB_ICONS[item.icon]
        return (
          <DropdownMenuItem
            key={item.id}
            variant={item.destructive === true ? 'destructive' : 'default'}
            disabled={item.disabled === true}
            className="h-10 gap-3 text-base"
            onClick={() => onSelect(item)}
          >
            {Icon === null ? null : <Icon aria-hidden />}
            {item.title}
            {item.checked === true ? <Check aria-hidden className="ml-auto" /> : null}
          </DropdownMenuItem>
        )
      })}
    </>
  )
}
