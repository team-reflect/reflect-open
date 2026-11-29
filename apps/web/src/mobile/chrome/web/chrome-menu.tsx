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
import { useToastController } from '@/lib/use-toasts.ts'
import { runChromeAction } from '@/mobile/chrome/chrome-action.ts'
import type { ChromeButton, ChromeMenuItem, ScreenChrome } from '@/mobile/chrome/screen-chrome.ts'
import { WEB_ICONS } from '@/mobile/chrome/web/web-icons.ts'
import { ConfirmDrawer } from '@/mobile/confirm-drawer.tsx'

interface ChromeMenuProps {
  button: ChromeButton & { menu: ChromeMenuItem[] }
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
export function ChromeMenu({ button, chrome, trigger, align }: ChromeMenuProps): ReactElement {
  const toasts = useToastController()
  const [confirmOpen, setConfirmOpen] = useState(false)
  // Kept after the drawer closes, so its content stays during the exit.
  const [confirming, setConfirming] = useState<{ id: string; confirm: MenuConfirm } | null>(null)

  const select = (item: ActionItem): void => {
    if (item.confirm === undefined) {
      void runChromeAction(chrome, item.id, toasts)
    } else {
      setConfirming({ id: item.id, confirm: item.confirm })
      setConfirmOpen(true)
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={trigger} />
        <DropdownMenuContent aria-label={button.title} align={align} className="w-auto min-w-48">
          <MenuItems items={button.menu} onSelect={select} />
        </DropdownMenuContent>
      </DropdownMenu>
      {confirming === null ? null : (
        <ConfirmDrawer
          confirm={confirming.confirm}
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          onConfirm={() => chrome.onAction?.(confirming.id)}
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
