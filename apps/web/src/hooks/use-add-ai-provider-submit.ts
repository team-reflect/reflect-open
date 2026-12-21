import { useCallback, useState } from 'react'
import { errorMessage, type NewAiProvider } from '@reflect/core'
import { useCoreServices } from '@/services/services-provider.tsx'

interface UseAddAiProviderSubmitOptions {
  /**
   * Persists the new provider (keychain + settings); rejects on failure.
   */
  onAdd: (draft: NewAiProvider) => Promise<void>
  /**
   * Called after a successful add (close the dialog or sheet).
   */
  onDone: () => void
}

export interface UseAddAiProviderSubmitValue {
  /**
   * Terminal failure from validation or persistence, shown inline.
   */
  submitError: string | null
  /**
   * The key could not be verified because the provider was unreachable. The
   * next submit saves it unverified, and the submit control says so.
   */
  unverified: boolean
  /**
   * Clear the save-anyway downgrade after the key or provider changes.
   */
  resetUnverified: () => void
  /**
   * Verify the draft's key against its provider, then persist it.
   */
  submit: (draft: NewAiProvider) => Promise<void>
}

/**
 * The add-AI-provider submit flow. A live probe verifies the key first: a
 * rejected key shows inline and stores nothing, and an unreachable provider
 * turns the next submit into an explicit "save anyway". A persistence
 * failure shows inline with the typed key intact, so the user can retry.
 */
export function useAddAiProviderSubmit({
  onAdd,
  onDone,
}: UseAddAiProviderSubmitOptions): UseAddAiProviderSubmitValue {
  const { aiProviderConfig: service } = useCoreServices()
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [unverified, setUnverified] = useState(false)

  const resetUnverified = useCallback(() => {
    setUnverified(false)
  }, [])

  const submit = useCallback(
    async (draft: NewAiProvider): Promise<void> => {
      setSubmitError(null)
      try {
        const check = await service.checkDraft(draft, { unverified })
        if (check.status === 'rejected') {
          setSubmitError(check.message)
          return
        }
        if (check.status === 'unreachable') {
          setUnverified(true)
          return
        }
        await onAdd(check.draft)
        onDone()
      } catch (error: unknown) {
        setSubmitError(errorMessage(error))
      }
    },
    [service, unverified, onAdd, onDone],
  )

  return { submitError, unverified, resetUnverified, submit }
}
