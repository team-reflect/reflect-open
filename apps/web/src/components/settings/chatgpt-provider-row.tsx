import { useState, type ReactElement } from 'react'
import { Ellipsis } from 'lucide-react'
import {
  aiProvider,
  CHATGPT_MANAGE_USAGE_URL,
  errorMessage,
  type ChatGptEntryStatus,
  type ChatGptProviderConfig,
  type ChatGptStatus,
} from '@reflect/core'
import { Button } from '@/components/ui/button.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import { useSelector } from '@/lib/use-store.ts'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'
import { ConnectChatGptDialog } from './connect-chatgpt-dialog.tsx'
import { ModelCombobox } from './model-combobox.tsx'

interface ChatGptProviderRowProps {
  config: ChatGptProviderConfig
  isDefault: boolean
  onMakeDefault: (id: string) => void
  onSetDefaultModel: (id: string, model: string) => void
}

const STATUS_MESSAGES: Record<Exclude<ChatGptEntryStatus, 'connected'>, string> = {
  'reauth-required': 'Signed out of ChatGPT. Reconnect to keep using your plan.',
  'plan-disabled': 'Plan use is off for Reflect.',
  'not-eligible': 'This ChatGPT account can’t use its plan in Reflect.',
  'usage-limit': 'You’ve reached your ChatGPT usage limit for Reflect.',
}

const MENU_ITEM_CLASS = 'h-8 px-2 py-0 text-[13px] text-text-secondary'

/**
 * One ChatGPT entry in the settings list: the account, the plan state, the
 * model list from the account, and the reconnect and disconnect controls.
 */
export function ChatGptProviderRow({
  config,
  isDefault,
  onMakeDefault,
  onSetDefaultModel,
}: ChatGptProviderRowProps): ReactElement {
  const { chatGptAuth } = useCoreServices()
  const { operations, opener } = useAppServices()
  const status = useSelector(chatGptAuth, (state: ChatGptStatus) => state[config.id])
  const [connecting, setConnecting] = useState<{ forceConsent: boolean } | null>(null)
  const models = config.models.length > 0 ? config.models : aiProvider('chatgpt').models

  const run = (label: string, task: () => Promise<unknown>): void => {
    task().catch((error: unknown) => {
      operations.start(label).fail(errorMessage(error))
    })
  }

  const disconnect = (): void => {
    run('Disconnecting ChatGPT', async () => {
      const { revoked } = await chatGptAuth.disconnect(config.id)
      if (!revoked) {
        operations
          .start('Disconnecting ChatGPT')
          .fail('Signed out on this device. ChatGPT did not confirm the sign-out.')
      }
    })
  }

  const planLine = `${config.accountLabel === '' ? '' : `${config.accountLabel} · `}Using your ChatGPT plan · `
  const statusMessage =
    status === undefined || status === 'connected' ? null : STATUS_MESSAGES[status]
  const primaryAction =
    status === 'reauth-required'
      ? { label: 'Reconnect', forceConsent: false }
      : status === 'plan-disabled'
        ? { label: 'Turn on', forceConsent: true }
        : null

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_12rem_auto] items-center gap-3 px-4 py-3">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-text">ChatGPT</div>
        <p className="mt-0.5 truncate text-xs text-text-muted">
          <span>{planLine}</span>
          <button
            type="button"
            className="underline-offset-2 hover:text-text hover:underline"
            onClick={() => opener.openUrlSync(CHATGPT_MANAGE_USAGE_URL)}
          >
            Manage usage
          </button>
        </p>
        {statusMessage !== null ? (
          <p className="mt-0.5 text-xs text-destructive">{statusMessage}</p>
        ) : null}
      </div>
      <ModelCombobox
        value={config.model}
        provider="chatgpt"
        models={models}
        onChange={(model) => onSetDefaultModel(config.id, model)}
        ariaLabel="Default model for ChatGPT"
      />
      <div className="flex shrink-0 items-center gap-2">
        {primaryAction !== null ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => setConnecting({ forceConsent: primaryAction.forceConsent })}
          >
            {primaryAction.label}
          </Button>
        ) : null}
        {isDefault ? (
          <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-soft-text">
            Default
          </span>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onMakeDefault(config.id)}
            className="text-text-secondary hover:bg-surface-hover hover:text-text"
          >
            Make default
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="ChatGPT actions"
                className="text-text-muted hover:bg-surface-hover hover:text-text"
              />
            }
          >
            <Ellipsis aria-hidden strokeWidth={1.75} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              className={MENU_ITEM_CLASS}
              onClick={() => {
                return run('Refreshing ChatGPT models', () => chatGptAuth.refreshModels(config.id))
              }}
            >
              Refresh models
            </DropdownMenuItem>
            {status === 'reauth-required' ? null : (
              <DropdownMenuItem className={MENU_ITEM_CLASS} onClick={disconnect}>
                Disconnect
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className={MENU_ITEM_CLASS}
              variant="destructive"
              onClick={() => run('Removing ChatGPT', () => chatGptAuth.remove(config.id))}
            >
              Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {connecting !== null ? (
        <ConnectChatGptDialog
          configId={config.id}
          forceConsent={connecting.forceConsent}
          onClose={() => setConnecting(null)}
        />
      ) : null}
    </div>
  )
}
