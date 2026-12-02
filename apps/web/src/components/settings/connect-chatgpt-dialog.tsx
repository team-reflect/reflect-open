import { useEffect, useEffectEvent, useRef, useState, type ReactElement } from 'react'
import {
  CHATGPT_MANAGE_USAGE_URL,
  ChatGptOAuthError,
  errorMessage,
  type ChatGptBrowser,
} from '@reflect/core'
import { InlineAlert } from '@/components/inline-alert.tsx'
import { Button } from '@/components/ui/button.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Spinner } from '@/components/ui/spinner.tsx'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'

interface ConnectChatGptDialogProps {
  /**
   * The entry to reconnect; omitted for a new connection.
   */
  configId?: string | undefined
  /**
   * Ask for consent again, to turn plan use back on.
   */
  forceConsent?: boolean | undefined
  onClose: () => void
}

type Phase =
  | { kind: 'waiting' }
  | { kind: 'error'; message: string }
  | { kind: 'connected'; configId: string; offerDefault: boolean; showNotice: boolean }

/**
 * The "Use your ChatGPT plan" dialog: opens the ChatGPT sign-in in the
 * system browser and waits for it to come back. A new connection ends on a
 * page that shows the one-time plan notice and offers to make ChatGPT the
 * default provider.
 */
export function ConnectChatGptDialog({
  configId,
  forceConsent,
  onClose,
}: ConnectChatGptDialogProps): ReactElement {
  const { chatGptAuth, settings, aiProviderConfig } = useCoreServices()
  const { opener } = useAppServices()
  const [phase, setPhase] = useState<Phase>({ kind: 'waiting' })
  const [attempt, setAttempt] = useState(0)
  const [pasted, setPasted] = useState('')
  const [pasteError, setPasteError] = useState<string | null>(null)
  const [makeDefault, setMakeDefault] = useState(true)
  const authorizeUrlRef = useRef<string | null>(null)

  const settle = useEffectEvent((outcome: { configId: string } | { error: unknown }): void => {
    if ('error' in outcome) {
      const { error } = outcome
      const denied = error instanceof ChatGptOAuthError && error.kind === 'denied'
      setPhase({
        kind: 'error',
        message: denied ? 'Sign-in was cancelled in the browser.' : errorMessage(error),
      })
      return
    }
    const showNotice = !settings.get().chatgptPlanNoticeShown
    const offerDefault =
      configId === undefined &&
      aiProviderConfig.get().providers.some((entry) => entry.id !== outcome.configId)
    if (!showNotice && !offerDefault) {
      onClose()
      return
    }
    setPhase({ kind: 'connected', configId: outcome.configId, offerDefault, showNotice })
  })

  useEffect(() => {
    const browser: ChatGptBrowser = {
      redirect: null,
      open: async (url) => {
        authorizeUrlRef.current = url
        await opener.openUrl(url)
        return true
      },
    }
    let active = true
    void (async () => {
      try {
        const result = await chatGptAuth.signIn({
          browser,
          configId,
          forceConsent,
          makeDefault: false,
        })
        if (active) settle({ configId: result.configId })
      } catch (error) {
        if (active) settle({ error })
      }
    })()
    return () => {
      active = false
      chatGptAuth.cancelSignIn()
    }
  }, [attempt, chatGptAuth, configId, forceConsent, opener])

  const submitPasted = (): void => {
    try {
      chatGptAuth.submitCallbackUrl(pasted)
      setPasteError(null)
    } catch (error) {
      setPasteError(errorMessage(error))
    }
  }

  const finish = (connected: Extract<Phase, { kind: 'connected' }>): void => {
    if (connected.showNotice) {
      settings.update({ chatgptPlanNoticeShown: true })
    }
    if (connected.offerDefault && makeDefault) {
      aiProviderConfig.makeDefault(connected.configId)
    }
    onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose()
      }}
    >
      <DialogContent showCloseButton={false} className="max-w-md">
        {phase.kind === 'connected' ? (
          <>
            <DialogHeader>
              <DialogTitle>You’re using your ChatGPT plan</DialogTitle>
              <DialogDescription>
                AI chat, writing help, and descriptions in Reflect now count toward your ChatGPT
                usage. You can set a limit for Reflect in ChatGPT.
              </DialogDescription>
            </DialogHeader>
            <Button
              type="button"
              variant="link"
              size="sm"
              className="self-start px-0"
              onClick={() => opener.openUrlSync(CHATGPT_MANAGE_USAGE_URL)}
            >
              Manage usage
            </Button>
            {phase.offerDefault ? (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={makeDefault}
                  onChange={(event) => setMakeDefault(event.target.checked)}
                />
                <span className="text-sm text-text">Use ChatGPT as the default provider</span>
              </label>
            ) : null}
            <div className="flex justify-end">
              <Button type="button" size="sm" onClick={() => finish(phase)}>
                Got it
              </Button>
            </div>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Use your ChatGPT plan</DialogTitle>
              <DialogDescription>
                Continue in your browser. Reflect will use your ChatGPT plan for AI features. Notes
                marked private are never sent.
              </DialogDescription>
            </DialogHeader>
            {phase.kind === 'waiting' ? (
              <>
                <p className="flex items-center gap-2 text-sm text-text-secondary">
                  <Spinner className="size-4" />
                  Waiting for ChatGPT…
                </p>
                <details className="text-xs text-text-muted">
                  <summary className="cursor-pointer select-none">Browser didn’t open?</summary>
                  <div className="mt-2 flex flex-col gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="self-start"
                      onClick={() => {
                        if (authorizeUrlRef.current !== null) {
                          opener.openUrlSync(authorizeUrlRef.current)
                        }
                      }}
                    >
                      Open again
                    </Button>
                    <span>Or paste the URL your browser shows after signing in:</span>
                    <div className="flex gap-2">
                      <Input
                        aria-label="URL from your browser"
                        value={pasted}
                        onChange={(event) => setPasted(event.target.value)}
                        placeholder="http://127.0.0.1:…/auth/callback?…"
                        spellCheck={false}
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={pasted.trim() === ''}
                        onClick={submitPasted}
                      >
                        Go
                      </Button>
                    </div>
                    {pasteError !== null ? (
                      <InlineAlert tone="error">{pasteError}</InlineAlert>
                    ) : null}
                  </div>
                </details>
              </>
            ) : (
              <InlineAlert tone="error">{phase.message}</InlineAlert>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
              {phase.kind === 'error' ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setPhase({ kind: 'waiting' })
                    setAttempt((count) => count + 1)
                  }}
                >
                  Try again
                </Button>
              ) : null}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
