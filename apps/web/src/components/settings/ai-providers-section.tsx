import { useState, type ReactElement } from 'react'
import { Plus } from 'lucide-react'
import { isLocalCliProviderConfig } from '@reflect/core'
import { useAiProviders } from '@/hooks/use-ai-providers.ts'
import { Button } from '@/components/ui/button.tsx'
import { AddAiProviderDialog } from './add-ai-provider-dialog.tsx'
import { AiProviderRow } from './ai-provider-row.tsx'
import { LocalCliProvidersBlock } from './local-cli-providers-block.tsx'
import { SettingsSection } from './section.tsx'

/**
 * Settings → AI providers (Plan 10): the configured BYOK providers and, on
 * macOS desktop, auto-detected local AI CLIs. Each manual entry pairs a
 * provider + default model choice (persisted in the settings document) with an
 * API key (persisted in the OS keychain); the list shows which is the app-wide
 * default and only the key's trailing characters.
 */
export function AiProvidersSection(): ReactElement {
  const { providers, defaultProvider, addProvider, removeProvider, makeDefault, setDefaultModel } =
    useAiProviders()
  const [adding, setAdding] = useState(false)

  const manualProviders = providers.filter((entry) => !isLocalCliProviderConfig(entry))
  const hasActiveLocalClis = providers.some(isLocalCliProviderConfig)

  return (
    <SettingsSection id="ai-providers">
      {manualProviders.length === 0 ? (
        <p className="px-4 py-3.5 text-xs text-text-muted">
          {hasActiveLocalClis
            ? 'Add an API key to override or use alongside local CLIs.'
            : 'No AI providers configured. Add a provider API key to use AI features — keys are stored in your OS keychain and calls go directly to the provider.'}
        </p>
      ) : (
        manualProviders.map((config) => (
          <AiProviderRow
            key={config.id}
            config={config}
            isDefault={config.id === defaultProvider?.id}
            onMakeDefault={makeDefault}
            onSetDefaultModel={setDefaultModel}
            onRemove={removeProvider}
          />
        ))
      )}
      <div className="px-4 py-2.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setAdding(true)}
          className="text-accent hover:bg-surface-hover"
        >
          <Plus aria-hidden strokeWidth={1.75} />
          Add provider
        </Button>
      </div>
      <LocalCliProvidersBlock
        defaultProviderId={defaultProvider?.id ?? null}
        onMakeDefault={makeDefault}
        onSetDefaultModel={setDefaultModel}
      />
      {adding ? (
        <AddAiProviderDialog
          hasManualProviders={manualProviders.length > 0}
          hasActiveProviders={providers.length > 0}
          onAdd={addProvider}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </SettingsSection>
  )
}
