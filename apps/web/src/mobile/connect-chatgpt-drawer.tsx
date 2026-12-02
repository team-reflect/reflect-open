import { useEffect, useState, type ReactElement } from 'react'
import {
  CHATGPT_MANAGE_USAGE_URL,
  ChatGptOAuthError,
  errorMessage,
  type ChatGptBrowser,
} from '@reflect/core'
import { InlineAlert } from '@/components/inline-alert.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Spinner } from '@/components/ui/spinner.tsx'
import { PRIVACY_POLICY_URL } from '@/mobile/legal-urls.ts'
import { Drawer, DrawerBody, DrawerContent, DrawerTitle } from '@/mobile/scroll-drawer.tsx'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'

interface ConnectChatGptDrawerProps {
  /**
   * The entry to reconnect; null for a new connection.
   */
  configId: string | null
  /**
   * Ask for consent again, to turn plan use back on.
   */
  forceConsent: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * The mobile "Use your ChatGPT plan" sheet: the data-use consent, then the
 * ChatGPT sign-in in the system web sign-in session.
 */
export function ConnectChatGptDrawer({
  configId,
  forceConsent,
  open,
  onOpenChange,
}: ConnectChatGptDrawerProps): ReactElement {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent aria-label="Use your ChatGPT plan">
        <ConnectChatGptSheet
          configId={configId}
          forceConsent={forceConsent}
          onClose={() => onOpenChange(false)}
        />
      </DrawerContent>
    </Drawer>
  )
}

type Phase =
  | { kind: 'consent' }
  | { kind: 'signing-in' }
  | { kind: 'error'; message: string }
  | { kind: 'connected' }

const SLOW_SIGN_IN_MS = 60_000

function ConnectChatGptSheet({
  configId,
  forceConsent,
  onClose,
}: {
  configId: string | null
  forceConsent: boolean
  onClose: () => void
}): ReactElement {
  const { chatGptAuth, webAuth, settings } = useCoreServices()
  const { opener } = useAppServices()
  const [phase, setPhase] = useState<Phase>({ kind: 'consent' })
  const [consented, setConsented] = useState(false)
  const [isDefault, setIsDefault] = useState(false)

  useEffect(() => () => chatGptAuth.cancelSignIn(), [chatGptAuth])

  const signIn = async (): Promise<void> => {
    setPhase({ kind: 'signing-in' })
    const browser: ChatGptBrowser = {
      redirect: 'reflect-chatgpt://signed-in',
      open: async (url) => {
        const callback = await webAuth.start({
          url,
          callbackScheme: 'reflect-chatgpt',
          ephemeral: false,
        })
        return callback !== null
      },
    }
    try {
      await chatGptAuth.signIn({
        browser,
        configId: configId ?? undefined,
        forceConsent,
        makeDefault: isDefault,
      })
    } catch (error) {
      const denied = error instanceof ChatGptOAuthError && error.kind === 'denied'
      setPhase({
        kind: 'error',
        message: denied ? 'Sign-in was cancelled.' : errorMessage(error),
      })
      return
    }
    if (settings.get().chatgptPlanNoticeShown) {
      onClose()
      return
    }
    settings.update({ chatgptPlanNoticeShown: true })
    setPhase({ kind: 'connected' })
  }

  if (phase.kind === 'connected') {
    return (
      <>
        <DrawerTitle>You’re using your ChatGPT plan</DrawerTitle>
        <DrawerBody>
          <p className="text-sm text-text-muted">
            AI chat, writing help, and descriptions in Reflect now count toward your ChatGPT usage.
            You can set a limit for Reflect in ChatGPT.
          </p>
          <Button variant="outline" onClick={() => opener.openUrlSync(CHATGPT_MANAGE_USAGE_URL)}>
            Manage usage
          </Button>
          <Button onClick={onClose}>Done</Button>
        </DrawerBody>
      </>
    )
  }

  return (
    <>
      <DrawerTitle>Use your ChatGPT plan</DrawerTitle>
      <DrawerBody>
        <p className="text-sm text-text-muted">
          When you use AI features, Reflect sends data directly to OpenAI using your ChatGPT
          account: AI chat sends your messages and the notes the assistant reads. Audio memos are
          not transcribed with ChatGPT. Nothing passes through a Reflect server, and notes you mark
          as private are never sent.{' '}
          <button
            type="button"
            className="underline"
            onClick={() => opener.openUrlSync(PRIVACY_POLICY_URL)}
          >
            Privacy policy
          </button>
        </p>
        <label className="flex items-center gap-2 py-1">
          <input
            type="checkbox"
            className="accent-accent"
            checked={consented}
            disabled={phase.kind === 'signing-in'}
            onChange={(event) => setConsented(event.target.checked)}
          />
          <span className="text-sm text-text">I understand this data will be sent to OpenAI</span>
        </label>
        {configId === null ? (
          <label className="flex items-center gap-2 py-1">
            <input
              type="checkbox"
              className="accent-accent"
              checked={isDefault}
              disabled={phase.kind === 'signing-in'}
              onChange={(event) => setIsDefault(event.target.checked)}
            />
            <span className="text-sm text-text">Use as the default provider</span>
          </label>
        ) : null}
        {phase.kind === 'error' ? <InlineAlert tone="error">{phase.message}</InlineAlert> : null}
        {phase.kind === 'signing-in' ? (
          <SigningIn />
        ) : (
          <Button disabled={!consented} onClick={() => void signIn()}>
            {phase.kind === 'error' ? 'Try again' : 'Continue'}
          </Button>
        )}
      </DrawerBody>
    </>
  )
}

/**
 * The wait for the sign-in sheet; after a minute it adds the Safari setting
 * that can block the return to Reflect.
 */
function SigningIn(): ReactElement {
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_SIGN_IN_MS)
    return () => clearTimeout(timer)
  }, [])

  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-2 text-sm text-text-secondary">
        <Spinner className="size-4" />
        Finishing sign-in…
      </p>
      {slow ? (
        <p className="text-xs text-text-muted">
          If sign-in doesn’t finish, turn off Settings → Apps → Safari → Not Secure Connection
          Warning and try again.
        </p>
      ) : null}
    </div>
  )
}
