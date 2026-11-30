import { useMemo, type ReactElement } from 'react'
import {
  aiProvider,
  localCliConfigId,
  type AiModelOption,
  type LocalCliProviderId,
  type LocalCliStatus,
} from '@reflect/core'
import { Button } from '@/components/ui/button.tsx'
import { ModelCombobox } from './model-combobox.tsx'

export interface LocalCliProviderRowProps {
  /** Detection status for this local CLI. */
  cli: LocalCliStatus
  /** Currently selected model id for this CLI. */
  model: string
  /** Whether this CLI entry is the resolved app-wide default. */
  isDefault: boolean
  /** Make this CLI entry the app-wide default. */
  onMakeDefault: (id: string) => void
  /** Persist a model choice for this CLI entry. */
  onSetDefaultModel: (id: string, model: string) => void
}

const CLI_TERMINAL_COMMANDS: Readonly<Record<LocalCliProviderId, string>> = {
  'claude-code': 'claude',
  codex: 'codex',
  'gemini-cli': 'gemini',
}

function mergeCliModels(
  curated: readonly AiModelOption[],
  discovered: readonly string[],
): AiModelOption[] {
  const options: AiModelOption[] = [...curated]
  const seen = new Set(curated.map((option) => option.id))
  const fallbackContextWindow = curated[0]?.contextWindow ?? 128_000
  for (const rawSlug of discovered) {
    const slug = rawSlug.trim()
    if (slug !== '' && !seen.has(slug)) {
      seen.add(slug)
      options.push({ id: slug, label: slug, contextWindow: fallbackContextWindow })
    }
  }
  return options
}

function signedInSubtitle(cli: LocalCliStatus): string {
  const detail = cli.subscriptionLabel ?? cli.authMethod
  return detail !== null && detail !== '' ? `Signed in · ${detail}` : 'Signed in via CLI'
}

/**
 * One detected local AI CLI row inside Settings → AI providers: signed-in CLIs
 * expose a model picker and default toggle matching {@link AiProviderRow};
 * installed-but-signed-out CLIs show a quiet terminal sign-in hint.
 */
export function LocalCliProviderRow({
  cli,
  model,
  isDefault,
  onMakeDefault,
  onSetDefaultModel,
}: LocalCliProviderRowProps): ReactElement {
  const provider = aiProvider(cli.provider)
  const configId = localCliConfigId(cli.provider)
  const models = useMemo(
    () => mergeCliModels(provider.models, cli.models),
    [provider.models, cli.models],
  )

  if (!cli.authenticated) {
    return (
      <div className="px-4 py-3">
        <div className="truncate text-sm font-medium text-text-secondary">{provider.label}</div>
        <p className="mt-0.5 text-xs text-text-muted">Installed · Not signed in</p>
        <p className="mt-0.5 text-xs text-text-muted">
          Run{' '}
          <code className="font-mono text-text-secondary">
            {CLI_TERMINAL_COMMANDS[cli.provider]}
          </code>{' '}
          in Terminal to sign in.
        </p>
      </div>
    )
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_12rem_auto] items-center gap-3 px-4 py-3">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-text">{provider.label}</div>
        <p className="mt-0.5 truncate text-xs text-text-muted">{signedInSubtitle(cli)}</p>
      </div>
      <ModelCombobox
        value={model}
        provider={cli.provider}
        models={models}
        onChange={(nextModel) => onSetDefaultModel(configId, nextModel)}
        ariaLabel={`Default model for ${provider.label}`}
      />
      <div className="flex shrink-0 items-center gap-2">
        {isDefault ? (
          <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-soft-text">
            Default
          </span>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => onMakeDefault(configId)}
            className="text-text-secondary hover:bg-surface-hover hover:text-text"
          >
            Make default
          </Button>
        )}
      </div>
    </div>
  )
}
