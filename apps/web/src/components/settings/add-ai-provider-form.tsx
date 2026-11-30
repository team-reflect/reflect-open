import type { ReactElement } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import {
  DEFAULT_OPENAI_COMPATIBLE_BASE_URL,
  MANUAL_AI_PROVIDERS,
  aiProvider,
  aiProviderRequiresApiKey,
  isHttpBaseUrl,
  isPlainHttpRemoteBaseUrl,
  manualAiProviderIdSchema,
  type ManualAiProviderId,
  type NewAiProvider,
} from '@reflect/core'
import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select.tsx'
import { InlineAlert } from '@/components/inline-alert.tsx'
import { useAddAiProviderSubmit } from '@/hooks/use-add-ai-provider-submit.ts'
import { ModelCombobox } from './model-combobox.tsx'

interface AddAiProviderFormProps {
  /** Whether at least one manual API-key provider is already configured. */
  hasManualProviders?: boolean
  /** Whether any provider (manual API key or active local CLI) is currently active. */
  hasActiveProviders?: boolean
  /** Persists the new provider (keychain + settings); rejects on failure. */
  onAdd: (draft: NewAiProvider) => Promise<void>
  onClose: () => void
}

interface AddAiProviderValues {
  provider: ManualAiProviderId
  model: string
  baseUrl: string
  apiKey: string
  isDefault: boolean
}

const FIELD_LABEL_CLASS = 'text-xs font-medium text-text-secondary'

/**
 * The "Add AI provider" form body. The verify-then-persist flow (rejected keys
 * inline, unreachable providers downgrading to "Save anyway") is
 * {@link useAddAiProviderSubmit}, shared with the mobile sheet.
 */
export function AddAiProviderForm({
  hasManualProviders = true,
  hasActiveProviders = hasManualProviders,
  onAdd,
  onClose,
}: AddAiProviderFormProps): ReactElement {
  const { register, control, handleSubmit, setValue, formState } = useForm<AddAiProviderValues>({
    defaultValues: {
      provider: MANUAL_AI_PROVIDERS[0].id,
      model: MANUAL_AI_PROVIDERS[0].models[0].id,
      baseUrl: '',
      apiKey: '',
      isDefault: !hasManualProviders,
    },
  })
  const { submitError, unverified, resetUnverified, submit } = useAddAiProviderSubmit({
    onAdd,
    onDone: onClose,
  })

  const providerId = useWatch({ control, name: 'provider' })
  const selectedModel = useWatch({ control, name: 'model' })
  const baseUrlValue = useWatch({ control, name: 'baseUrl' })
  const provider = aiProvider(providerId)
  const isOpenAICompatible = provider.id === 'openai-compatible'
  const apiKeyRequired = aiProviderRequiresApiKey(provider.id)

  const submitForm = handleSubmit(async (values) => {
    await submit(values)
  })

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        void submitForm(event)
      }}
    >
      <div className="flex flex-col gap-1">
        <span className={FIELD_LABEL_CLASS}>Provider</span>
        <Select
          value={provider.id}
          items={MANUAL_AI_PROVIDERS.map((candidate) => ({
            value: candidate.id,
            label: candidate.label,
          }))}
          onValueChange={(value) => {
            const nextId = manualAiProviderIdSchema.parse(value)
            const next = aiProvider(nextId)
            setValue('provider', nextId)
            setValue('model', next.models[0].id)
            setValue(
              'baseUrl',
              nextId === 'openai-compatible' ? DEFAULT_OPENAI_COMPATIBLE_BASE_URL : '',
            )
            resetUnverified()
          }}
        >
          <SelectTrigger aria-label="Provider" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {MANUAL_AI_PROVIDERS.map((candidate) => (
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
            {...register('model', {
              validate: (value) => value.trim().length > 0 || 'Enter a model id.',
              onChange: () => {
                resetUnverified()
              },
            })}
          />
        ) : (
          <ModelCombobox
            value={selectedModel}
            provider={provider.id}
            models={provider.models}
            onChange={(modelId) => {
              setValue('model', modelId)
              resetUnverified()
            }}
          />
        )}
        {formState.errors.model ? (
          <span role="alert" className="text-xs text-red-600 dark:text-red-400">
            {formState.errors.model.message}
          </span>
        ) : null}
      </div>

      {isOpenAICompatible ? (
        <label className="flex flex-col gap-1">
          <span className={FIELD_LABEL_CLASS}>Endpoint base URL</span>
          <Input
            type="url"
            placeholder={DEFAULT_OPENAI_COMPATIBLE_BASE_URL}
            autoComplete="off"
            spellCheck={false}
            {...register('baseUrl', {
              validate: (value) => isHttpBaseUrl(value) || 'Enter an http(s) endpoint URL.',
              onChange: () => {
                resetUnverified()
              },
            })}
          />
          {formState.errors.baseUrl ? (
            <span role="alert" className="text-xs text-red-600 dark:text-red-400">
              {formState.errors.baseUrl.message}
            </span>
          ) : null}
          {isPlainHttpRemoteBaseUrl(baseUrlValue) ? (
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
          {...register('apiKey', {
            validate: (value) => !apiKeyRequired || value.trim().length > 0 || 'Enter an API key.',
            onChange: () => {
              resetUnverified()
            },
          })}
        />
        {formState.errors.apiKey ? (
          <span role="alert" className="text-xs text-red-600 dark:text-red-400">
            {formState.errors.apiKey.message}
          </span>
        ) : null}
      </label>

      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          className="accent-accent"
          disabled={!hasActiveProviders}
          {...register('isDefault')}
        />
        <span className="text-sm text-text">Use as the default provider</span>
      </label>

      {submitError !== null ? <InlineAlert tone="error">{submitError}</InlineAlert> : null}
      {unverified ? (
        <InlineAlert tone="warning">
          Couldn't reach {provider.label} to verify the key. Submit again to save it unverified.
        </InlineAlert>
      ) : null}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={formState.isSubmitting}>
          {unverified ? 'Save anyway' : 'Add provider'}
        </Button>
      </div>
    </form>
  )
}
