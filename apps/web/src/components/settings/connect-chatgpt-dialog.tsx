import { useEffect, useEffectEvent, useRef, useState, type ReactElement } from 'react'
import { CHATGPT_MANAGE_USAGE_URL, errorMessage, type ChatGptBrowser } from '@reflect/core'
import { InlineAlert } from '@/components/inline-alert.tsx'
import { Button } from '@/components/ui/button.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.tsx'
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

type Phase = { kind: 'waiting' } | { kind: 'error'; message: string } | { kind: 'connected' }

/**
 * The "Use your ChatGPT plan" dialog: opens the ChatGPT sign-in in the
 * system browser and waits for it to come back. The first connection on a
 * device ends on the one-time plan notice.
 */
export function ConnectChatGptDialog({
  configId,
  forceConsent,
  onClose,
}: ConnectChatGptDialogProps): ReactElement {
  const { chatGptAuth, settings } = useCoreServices()
  const { opener } = useAppServices()
  const [phase, setPhase] = useState<Phase>({ kind: 'waiting' })
  const [attempt, setAttempt] = useState(0)
  const authorizeUrlRef = useRef<string | null>(null)

  const settle = useEffectEvent((error: unknown): void => {
    if (error !== null) {
      setPhase({ kind: 'error', message: errorMessage(error) })
    } else if (settings.get().chatgptPlanNoticeShown) {
      onClose()
    } else {
      settings.update({ chatgptPlanNoticeShown: true })
      setPhase({ kind: 'connected' })
    }
  })

  useEffect(() => {
    const controller = new AbortController()
    const browser: ChatGptBrowser = {
      redirect: null,
      open: async (url) => {
        authorizeUrlRef.current = url
        await opener.openUrl(url)
        return true
      },
    }
    const finish = (error: unknown): void => {
      if (!controller.signal.aborted) settle(error)
    }
    chatGptAuth
      .signIn({ browser, configId, forceConsent, signal: controller.signal })
      .then(() => finish(null), finish)
    return () => controller.abort()
  }, [attempt, chatGptAuth, configId, forceConsent, opener])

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
            <div className="flex justify-end">
              <Button type="button" size="sm" onClick={onClose}>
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
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    className="mt-2"
                    onClick={() => {
                      if (authorizeUrlRef.current !== null) {
                        opener.openUrlSync(authorizeUrlRef.current)
                      }
                    }}
                  >
                    Open again
                  </Button>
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
