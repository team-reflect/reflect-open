import { useState, type ReactElement } from 'react'
import {
  API_KEY_AI_PROVIDERS,
  DEFAULT_OPENAI_COMPATIBLE_BASE_URL,
  aiProvider,
  aiProviderRequiresApiKey,
  isPlainHttpRemoteBaseUrl,
  type ApiKeyAiProviderId,
  type NewAiProvider,
} from '@reflect/core'
import { InlineAlert } from '@/components/inline-alert.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Drawer, DrawerBody, DrawerContent, DrawerTitle } from '@/mobile/scroll-drawer.tsx'
import { Input } from '@/components/ui/input.tsx'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select.tsx'
import { useAddAiProviderSubmit } from '@/hooks/use-add-ai-provider-submit.ts'
import { useAsyncAction } from '@/hooks/use-async-action.ts'
import { AiProviderConsent } from '@/mobile/ai-provider-consent.tsx'

interface AddAiProviderDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Persists the new provider (keychain + settings); rejects on failure. */
  onAdd: (draft: NewAiProvider) => Promise<void>
}

const FIELD_LABEL_CLASS = 'text-xs font-medium text-text-secondary'

/**
 * The mobile "Add AI provider" bottom sheet — desktop's dialog as a Drawer
 * (the {@link ConnectGithubDrawer} form idiom: labeled fields, shadcn
 * Selects) over the same {@link useAddAiProviderSubmit} flow: verify key →
 * inline rejection / save-anyway downgrade → persist. Hosted providers use
 * the curated model list; OpenAI-compatible endpoints expose free-form
 * endpoint and model inputs. The sheet body unmounts once the sheet has
 * finished closing, so a dismissed half-typed key does not come back on the
 * next open.
 */
export function AddAiProviderDrawer({
  open,
  onOpenChange,
  onAdd,
}: AddAiProviderDrawerProps): ReactElement {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent aria-label="Add AI provider">
        <AddAiProviderSheet onAdd={onAdd} onClose={() => onOpenChange(false)} />
      </DrawerContent>
    </Drawer>
  )
}

/** The sheet body — separate so each open starts a fresh draft. */
function AddAiProviderSheet({
  onAdd,
  onClose,
}: {
  onAdd: (draft: NewAiProvider) => Promise<void>
  onClose: () => void
}): ReactElement {
  const [providerId, setProviderId] = useState<ApiKeyAiProviderId>(API_KEY_AI_PROVIDERS[0].id)
  const [model, setModel] = useState(API_KEY_AI_PROVIDERS[0].models[0].id)
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [isDefault, setIsDefault] = useState(false)
  const [consented, setConsented] = useState(false)
  const { submitError, unverified, resetUnverified, submit } = useAddAiProviderSubmit({
    onAdd,
    onDone: onClose,
  })
  // `submit` reports its own failures and never rejects, so only `pending` is used.
  const { run, pending: submitting } = useAsyncAction()
  const provider = aiProvider(providerId)
  const isOpenAICompatible = provider.id === 'openai-compatible'
  const apiKeyRequired = aiProviderRequiresApiKey(provider.id)

  const submitDraft = async (): Promise<void> => {
    await run(() => submit({ provider: providerId, model, baseUrl, apiKey, isDefault }))
  }

  const submitDisabled =
    submitting ||
    !consented ||
    model.trim() === '' ||
    (apiKeyRequired && apiKey.trim() === '') ||
    (isOpenAICompatible && baseUrl.trim() === '')

  return (
    <>
      <DrawerTitle>Add AI provider</DrawerTitle>
      <DrawerBody>
        <p className="text-sm text-text-muted">
          The API key is stored in this device’s keychain, never in your graph — add it on each
          device you chat from.
        </p>

        <div className="flex flex-col gap-1">
          <span className={FIELD_LABEL_CLASS}>Provider</span>
          <Select
            value={provider.id}
            items={API_KEY_AI_PROVIDERS.map((candidate) => ({
              value: candidate.id,
              label: candidate.label,
            }))}
            onValueChange={(value) => {
              const next = API_KEY_AI_PROVIDERS.find((candidate) => candidate.id === value)
              if (next === undefined) {
                return
              }
              setProviderId(next.id)
              setModel(next.models[0].id)
              setBaseUrl(next.id === 'openai-compatible' ? DEFAULT_OPENAI_COMPATIBLE_BASE_URL : '')
              setConsented(false)
              resetUnverified()
            }}
          >
            <SelectTrigger aria-label="Provider" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {API_KEY_AI_PROVIDERS.map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.id}>
                    {candidate.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-1">
          <span className={FIELD_LABEL_CLASS}>Default model</span>
          {isOpenAICompatible ? (
            <Input
              aria-label="Default model"
              autoComplete="off"
              spellCheck={false}
              value={model}
              onChange={(event) => {
                setModel(event.target.value)
                resetUnverified()
              }}
            />
          ) : (
            <Select
              value={model}
              items={provider.models.map((candidate) => ({
                value: candidate.id,
                label: candidate.label,
              }))}
              onValueChange={(value) => {
                setModel(value ?? '')
                resetUnverified()
              }}
            >
              <SelectTrigger aria-label="Default model" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {provider.models.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>
                      {candidate.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          )}
        </div>

        {isOpenAICompatible ? (
          <label className="flex flex-col gap-1">
            <span className={FIELD_LABEL_CLASS}>Endpoint base URL</span>
            <Input
              type="url"
              placeholder={DEFAULT_OPENAI_COMPATIBLE_BASE_URL}
              autoComplete="off"
              spellCheck={false}
              value={baseUrl}
              onChange={(event) => {
                setBaseUrl(event.target.value)
                resetUnverified()
              }}
            />
            {isPlainHttpRemoteBaseUrl(baseUrl) ? (
              <InlineAlert tone="warning">
                This endpoint uses plain http, so the API key and note content are visible to the
                network in transit.
              </InlineAlert>
            ) : null}
          </label>
        ) : null}

        <label className="flex flex-col gap-1">
          <span className={FIELD_LABEL_CLASS}>
            {apiKeyRequired ? 'API key' : 'API key (optional)'}
          </span>
          <Input
            type="password"
            placeholder={provider.keyPlaceholder}
            autoComplete="off"
            spellCheck={false}
            value={apiKey}
            onChange={(event) => {
              setApiKey(event.target.value)
              resetUnverified()
            }}
          />
        </label>

        <AiProviderConsent
          provider={provider}
          consented={consented}
          onConsentedChange={setConsented}
        />

        <label className="flex items-center gap-2 py-1">
          <input
            type="checkbox"
            className="accent-accent"
            checked={isDefault}
            onChange={(event) => setIsDefault(event.target.checked)}
          />
          <span className="text-sm text-text">Use as the default provider</span>
        </label>

        {submitError !== null ? <InlineAlert tone="error">{submitError}</InlineAlert> : null}
        {unverified ? (
          <InlineAlert tone="warning">
            Couldn’t reach {provider.label} to verify the key. Submit again to save it unverified.
          </InlineAlert>
        ) : null}
        <Button disabled={submitDisabled} onClick={() => void submitDraft()}>
          {unverified ? 'Save anyway' : 'Add provider'}
        </Button>
      </DrawerBody>
    </>
  )
}
