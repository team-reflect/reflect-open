import type { ReactElement } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  LOCAL_CLI_DEFAULT_MODEL,
  LOCAL_CLI_PROVIDER_IDS,
  localCliConfigId,
  type LocalCliStatus,
} from '@reflect/core'
import { Button } from '@/components/ui/button.tsx'
import { Switch } from '@/components/ui/switch.tsx'
import { useLocalClis } from '@/hooks/use-local-clis.ts'
import { useLocalCliModels } from '@/providers/settings-provider.tsx'
import { LocalCliProviderRow } from './local-cli-provider-row.tsx'

export interface LocalCliProvidersBlockProps {
  /** Resolved app-wide default provider id, or `null` when none is configured. */
  defaultProviderId: string | null
  /** Make the entry with `id` the app-wide default. */
  onMakeDefault: (id: string) => void
  /** Persist the default model for the entry with `id`. */
  onSetDefaultModel: (id: string, model: string) => void
}

function orderedInstalledClis(clis: readonly LocalCliStatus[]): LocalCliStatus[] {
  const signedIn: LocalCliStatus[] = []
  const signedOut: LocalCliStatus[] = []
  for (const providerId of LOCAL_CLI_PROVIDER_IDS) {
    const match = clis.find((cli) => cli.provider === providerId && cli.installed)
    if (match === undefined) {
      continue
    }
    if (match.authenticated) {
      signedIn.push(match)
    } else {
      signedOut.push(match)
    }
  }
  return [...signedIn, ...signedOut]
}

/**
 * macOS-only settings block inside Settings → AI providers for auto-detected
 * Claude Code, Codex, and Gemini CLIs. Renders nothing on other platforms.
 */
export function LocalCliProvidersBlock({
  defaultProviderId,
  onMakeDefault,
  onSetDefaultModel,
}: LocalCliProvidersBlockProps): ReactElement | null {
  const { supported, enabled, setEnabled, status, clis, refresh } = useLocalClis()
  const localCliModels = useLocalCliModels()

  if (!supported) {
    return null
  }

  const detecting = status === 'detecting'
  const installedClis = orderedInstalledClis(clis)

  return (
    <div className="divide-y divide-border">
      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
        <div className="min-w-0">
          <div className="text-sm font-medium text-text">Local AI CLIs</div>
          <p className="mt-0.5 text-xs text-text-muted">
            Auto-detect signed-in Claude Code, Codex, and Gemini CLIs on this Mac to use your
            existing subscription.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Re-detect local CLIs"
            disabled={detecting || !enabled}
            onClick={() => {
              void refresh()
            }}
            className="text-text-muted hover:bg-surface-hover hover:text-text"
          >
            <RefreshCw
              aria-hidden
              strokeWidth={1.75}
              className={detecting ? 'animate-spin' : undefined}
            />
          </Button>
          <Switch aria-label="Use local AI CLIs" checked={enabled} onCheckedChange={setEnabled} />
        </div>
      </div>
      {enabled ? (
        detecting && clis.length === 0 ? (
          <p className="px-4 py-3 text-xs text-text-muted">Checking for local CLIs…</p>
        ) : status === 'ready' && installedClis.length === 0 ? (
          <p className="px-4 py-3 text-xs text-text-muted">
            No local CLIs found (Claude Code, Codex, or Gemini CLI).
          </p>
        ) : (
          installedClis.map((cli) => (
            <LocalCliProviderRow
              key={cli.provider}
              cli={cli}
              model={localCliModels[cli.provider] ?? LOCAL_CLI_DEFAULT_MODEL}
              isDefault={defaultProviderId === localCliConfigId(cli.provider)}
              onMakeDefault={onMakeDefault}
              onSetDefaultModel={onSetDefaultModel}
            />
          ))
        )
      ) : null}
    </div>
  )
}
