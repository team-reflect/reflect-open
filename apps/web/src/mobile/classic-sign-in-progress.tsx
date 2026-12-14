import type { ReactElement } from 'react'
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { Check, CircleAlert, Dot } from 'lucide-react'
import appIcon from '@/assets/app-icon.png'
import { Button } from '@/components/ui/button.tsx'
import { Spinner } from '@/components/ui/spinner.tsx'
import type { ClassicSignIn } from '@/mobile/use-classic-access.ts'
import { type DateFormat, formatFullDate } from '@reflect/core'
import { useCoreServices } from '@/services/services-provider.tsx'
import { useSetting } from '@/providers/settings-provider.tsx'

type StepState = 'done' | 'active' | 'pending' | 'failed'

interface Step {
  state: StepState
  label: string
}

interface Screen {
  title: string
  steps: Step[]
}

function signedInLabel(email: string | null): string {
  return email === null ? 'Signed in to Reflect Classic' : `Signed in as ${email}`
}

function screenFor(signIn: ClassicSignIn, dateFormat: DateFormat): Screen | null {
  const { mutation, checking } = signIn
  if (checking) {
    return {
      title: 'Unlocking Reflect',
      steps: [
        { state: 'done', label: 'Signed in to Reflect Classic' },
        { state: 'active', label: 'Checking your subscription…' },
        { state: 'pending', label: 'Working out your access' },
      ],
    }
  }
  if (mutation.isError) {
    return {
      title: "Couldn't unlock Reflect",
      steps: [
        {
          state: 'failed',
          label: "Couldn't check your subscription. Check your connection and try again.",
        },
      ],
    }
  }
  const result = mutation.data
  if (result?.kind === 'signed-in') {
    return {
      title: 'Reflect Pro is unlocked',
      steps: [
        { state: 'done', label: signedInLabel(result.access.email) },
        { state: 'done', label: 'Reflect Classic subscription found' },
        {
          state: 'done',
          label: `Free until ${formatFullDate(new Date(result.access.expiresAt), dateFormat)}`,
        },
      ],
    }
  }
  if (result?.kind === 'not-eligible') {
    return {
      title: "Couldn't unlock Reflect",
      steps: [
        { state: 'done', label: signedInLabel(result.email) },
        { state: 'failed', label: 'No paid Reflect Classic subscription on this account' },
      ],
    }
  }
  return null
}

function StepIcon({ state }: { state: StepState }): ReactElement {
  switch (state) {
    case 'done':
      return <Check className="size-4" strokeWidth={3} />
    case 'active':
      return <Spinner className="size-4" />
    case 'pending':
      return <Dot className="size-4 text-text-muted" />
    case 'failed':
      return <CircleAlert className="size-4 text-destructive" />
  }
}

/**
 * Full-screen progress of a Reflect Classic sign-in, from the moment the
 * sign-in sheet closes until the user acknowledges the result. Renders nothing
 * while idle, while the sheet is open, or after a cancelled sheet. It is a
 * dialog of its own, so it stacks above an open drawer.
 */
export function ClassicSignInProgress({ signIn }: { signIn: ClassicSignIn }): ReactElement | null {
  const { classicAccess: classic, logger } = useCoreServices()
  const screen = screenFor(signIn, useSetting('dateFormat'))
  if (screen === null) return null
  const { mutation } = signIn

  const done = async () => {
    try {
      await classic.read()
    } catch (error: unknown) {
      logger.error('Reading the Reflect Classic access failed', error)
    }
    mutation.reset()
  }

  return (
    <DialogPrimitive.Root open disablePointerDismissal>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Popup className="fixed inset-0 z-50 flex bg-surface-app px-safe-offset-5 pt-safe-or-6 pb-safe-or-4 text-text outline-none">
          <div className="mx-auto flex w-full max-w-md flex-col gap-6 py-6">
            <div className="mt-[20vh] flex flex-col gap-5">
              <img src={appIcon} alt="" draggable={false} className="size-11 rounded-xl" />
              <DialogPrimitive.Title
                id="classic-sign-in-title"
                className="text-[24px] font-semibold leading-tight"
              >
                {screen.title}
              </DialogPrimitive.Title>
              <ul className="flex flex-col gap-3" aria-live="polite">
                {screen.steps.map((step) => (
                  <li
                    key={step.label}
                    className="flex items-start gap-3 text-sm leading-5"
                    data-state={step.state}
                  >
                    <span aria-hidden className="flex h-5 shrink-0 items-center">
                      <StepIcon state={step.state} />
                    </span>
                    <span className={step.state === 'pending' ? 'text-text-muted' : undefined}>
                      {step.label}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-auto flex flex-col items-center gap-4">
              {mutation.data?.kind === 'signed-in' ? (
                <Button className="h-12 w-full rounded-xl text-base" onClick={() => void done()}>
                  Start writing
                </Button>
              ) : null}
              {mutation.data?.kind === 'not-eligible' ? (
                <Button
                  className="h-12 w-full rounded-xl text-base"
                  onClick={() => mutation.mutate(true)}
                >
                  Use a different account
                </Button>
              ) : null}
              {mutation.isError ? (
                <Button
                  className="h-12 w-full rounded-xl text-base"
                  onClick={() => mutation.mutate(false)}
                >
                  Try again
                </Button>
              ) : null}
              {mutation.data?.kind === 'not-eligible' || mutation.isError ? (
                <button
                  type="button"
                  className="text-sm text-text-secondary underline"
                  onClick={() => mutation.reset()}
                >
                  Back
                </button>
              ) : null}
            </div>
          </div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
