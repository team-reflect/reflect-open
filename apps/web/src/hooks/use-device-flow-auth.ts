import { useEffect, useRef, useState } from 'react'
import { errorMessage } from '@reflect/core'
import { useCoreServices } from '@/services/services-provider.tsx'

/**
 * What a device-flow surface renders: nothing yet, or the code to enter.
 */
export type DeviceFlowView =
  | { view: 'idle' }
  | { view: 'code'; userCode: string; verificationUri: string }

export interface DeviceFlowAuth {
  view: DeviceFlowView
  busy: boolean
  error: string | null
  /**
   * Run the device flow: GitHub issues a code (shown through `view`), then
   * polling waits for the user to enter it. The surface opens the browser
   * after the user has the code, so the page never steals focus from it.
   * Resolves `true` once the keychain stores the credential, `false` on
   * failure (see `error`) or unmount.
   */
  signIn: () => Promise<boolean>
}

/**
 * The React side of the GitHub device flow: the view/busy/error states, and
 * aborting the poll on unmount. Core's `GithubAuthService.runDeviceFlow`
 * owns the polling policy.
 */
export function useDeviceFlowAuth(): DeviceFlowAuth {
  const { githubAuth } = useCoreServices()
  const [view, setView] = useState<DeviceFlowView>({ view: 'idle' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // One controller per *mount*, created in the effect. StrictMode's probe
  // unmount would abort a ref-initialized controller, and the surviving
  // instance would poll with a dead signal.
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const abort = new AbortController()
    abortRef.current = abort
    return () => {
      abort.abort() // closing the dialog stops the device-flow polling
    }
  }, [])

  async function signIn(): Promise<boolean> {
    setError(null)
    setBusy(true)
    let signedIn = false
    try {
      const signal = abortRef.current?.signal
      const auth = await githubAuth.runDeviceFlow({
        signal,
        onCode: (code) => {
          setView({ view: 'code', userCode: code.userCode, verificationUri: code.verificationUri })
        },
      })
      signedIn = auth !== null
    } catch (caught: unknown) {
      setView({ view: 'idle' })
      setError(errorMessage(caught))
    }
    // The catch swallows everything, so this always runs. No `finally`: the
    // React Compiler skips any function that has one.
    setBusy(false)
    return signedIn
  }

  return { view, busy, error, signIn }
}
