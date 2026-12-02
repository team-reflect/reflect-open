import type { ReactElement } from 'react'
import {
  aiModelLabel,
  aiProvider,
  aiProviderRequiresApiKey,
  CHATGPT_MANAGE_USAGE_URL,
  errorMessage,
  type AiProviderConfig,
  type ChatGptStatus,
} from '@reflect/core'
import { Drawer, DrawerContent, DrawerTitle } from '@/mobile/scroll-drawer.tsx'
import { useAsyncAction } from '@/hooks/use-async-action.ts'
import { SettingsActionRow, SettingsGroup, SettingsSelectRow } from '@/mobile/settings-list.tsx'
import { chatGptStatusMessage } from '@/lib/chatgpt-status.ts'
import { useSelector } from '@/lib/use-store.ts'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'

interface AiProviderActionsDrawerProps {
  /** The provider the sheet manages; null before the first open. */
  provider: AiProviderConfig | null
  /** Whether that provider is the current app default. */
  isDefault: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onMakeDefault: (id: string) => void
  onSetDefaultModel: (id: string, model: string) => void
  /** Delete the key from the keychain, then drop the settings entry. */
  onRemove: (id: string) => Promise<void>
  /** Sign in to a ChatGPT entry again; `forceConsent` turns plan use back on. */
  onReconnect: (id: string, forceConsent: boolean) => void
}

/**
 * The per-provider management sheet: tapping a configured provider row in
 * Settings offers make-default and remove. Removing deletes the keychain
 * entry first, exactly like desktop — both actions come from
 * `useAiProviders`, this is only the touch shell.
 */
export function AiProviderActionsDrawer({
  provider,
  isDefault,
  open,
  onOpenChange,
  onMakeDefault,
  onSetDefaultModel,
  onRemove,
  onReconnect,
}: AiProviderActionsDrawerProps): ReactElement {
  const { logger, chatGptAuth } = useCoreServices()
  const { opener } = useAppServices()
  const { run, pending: removing } = useAsyncAction()
  const { run: runDisconnect, pending: disconnecting } = useAsyncAction()
  const chatGptStatus = useSelector(chatGptAuth, (state: ChatGptStatus) => {
    return provider?.provider === 'chatgpt' ? state[provider.id] : undefined
  })
  const providerInfo = provider === null ? null : aiProvider(provider.provider)
  const catalog =
    provider?.provider === 'chatgpt' && provider.models.length > 0
      ? provider.models
      : (providerInfo?.models ?? [])
  const models =
    provider === null || providerInfo === null
      ? []
      : catalog.some((model) => model.id === provider.model)
        ? catalog
        : [
            {
              id: provider.model,
              label: aiModelLabel(provider.provider, provider.model),
            },
            ...catalog,
          ]
  const title =
    provider === null || providerInfo === null
      ? ''
      : provider.provider === 'chatgpt'
        ? provider.accountLabel === ''
          ? 'ChatGPT'
          : `ChatGPT · ${provider.accountLabel}`
        : aiProviderRequiresApiKey(provider.provider) || provider.keyHint !== ''
          ? `${providerInfo.label} ·····${provider.keyHint}`
          : `${providerInfo.label} · No API key`

  // A failed removal (keychain write, settings store) keeps the sheet open —
  // closing would read as success — and logs; the row is still there to retry.
  const remove = async (id: string): Promise<void> => {
    await run(async () => {
      try {
        await onRemove(id)
        onOpenChange(false)
      } catch (cause) {
        logger.error('AI provider removal failed:', errorMessage(cause))
      }
    })
  }

  const disconnect = async (id: string): Promise<void> => {
    await runDisconnect(async () => {
      try {
        await chatGptAuth.disconnect(id)
      } catch (cause) {
        logger.error('ChatGPT disconnect failed:', errorMessage(cause))
      }
    })
  }

  const chatGptMessage = chatGptStatusMessage(chatGptStatus)

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent aria-label="Manage AI provider">
        {provider !== null && providerInfo !== null ? (
          <>
            <DrawerTitle>{title}</DrawerTitle>
            <div className="flex flex-col gap-6 px-4 pb-8 pt-4">
              {chatGptMessage !== null ? (
                <p className="text-sm text-destructive">{chatGptMessage}</p>
              ) : null}
              <SettingsGroup header="Default model">
                {models.map((model) => (
                  <SettingsSelectRow
                    key={model.id}
                    label={model.label}
                    selected={model.id === provider.model}
                    onPress={() => {
                      onSetDefaultModel(provider.id, model.id)
                      onOpenChange(false)
                    }}
                  />
                ))}
              </SettingsGroup>
              <SettingsGroup>
                <SettingsActionRow
                  label={isDefault ? 'Default provider' : 'Use as default'}
                  disabled={isDefault}
                  onPress={() => {
                    onMakeDefault(provider.id)
                    onOpenChange(false)
                  }}
                />
                {provider.provider === 'chatgpt' ? (
                  <>
                    {chatGptStatus === 'reauth-required' || chatGptStatus === 'plan-disabled' ? (
                      <SettingsActionRow
                        label={
                          chatGptStatus === 'reauth-required' ? 'Reconnect' : 'Turn on plan use'
                        }
                        onPress={() => onReconnect(provider.id, chatGptStatus === 'plan-disabled')}
                      />
                    ) : null}
                    <SettingsActionRow
                      label="Manage usage"
                      onPress={() => opener.openUrlSync(CHATGPT_MANAGE_USAGE_URL)}
                    />
                    {chatGptStatus === 'reauth-required' ? null : (
                      <SettingsActionRow
                        label="Disconnect"
                        pending={disconnecting}
                        onPress={() => void disconnect(provider.id)}
                      />
                    )}
                  </>
                ) : null}
                <SettingsActionRow
                  label="Remove provider"
                  tone="destructive"
                  pending={removing}
                  onPress={() => void remove(provider.id)}
                />
              </SettingsGroup>
            </div>
          </>
        ) : null}
      </DrawerContent>
    </Drawer>
  )
}
