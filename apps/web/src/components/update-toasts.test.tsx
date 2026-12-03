import { beforeEach, describe, expect, it } from 'vitest'
import { createTestUpdateService } from '@reflect/app/testing'
import { act } from '@/test-utils/act.ts'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import {
  clickToastAction,
  createTestToastController,
  withToastController,
  type TestToastController,
} from '@/test-utils/toast.tsx'
import { checkForUpdates, UpdateToasts } from './update-toasts.ts'

let toastController: TestToastController

beforeEach(() => {
  toastController = createTestToastController()
})

async function renderToasts() {
  const update = createTestUpdateService()
  const view = await renderInApp(<UpdateToasts />, {
    appServices: { update },
    servicesOnly: true,
    wrapper: withToastController(toastController),
  })
  return { update, unmount: view.unmount }
}

function lastOptions() {
  return toastController.add.mock.lastCall?.[0]
}

describe('UpdateToasts', () => {
  it('asks to update when an update is available', async () => {
    const { update } = await renderToasts()

    await act(() => update.setState({ phase: 'available', version: '1.2.3', dismissed: false }))

    expect(lastOptions()).toMatchObject({
      id: 'reflect-update',
      title: 'Version 1.2.3 is available',
      description: undefined,
      timeout: 0,
      data: { dismissible: true },
    })
    expect(lastOptions()?.actionProps?.children).toBe('Update')
    clickToastAction(lastOptions())
    expect(update.calls).toEqual(['install'])
  })

  it('asks to restart when an update is installed', async () => {
    const { update } = await renderToasts()

    await act(() => update.setState({ phase: 'ready', version: '1.2.3', dismissed: false }))

    expect(lastOptions()).toMatchObject({ title: 'Version 1.2.3 is ready', type: undefined })
    expect(lastOptions()?.actionProps?.children).toBe('Restart')
    clickToastAction(lastOptions())
    expect(update.calls).toEqual(['restart'])
  })

  it('dismisses the version when the user closes the prompt', async () => {
    const { update } = await renderToasts()
    await act(() => update.setState({ phase: 'available', version: '1.2.3', dismissed: false }))

    toastController.close('reflect-update')
    expect(update.calls).toEqual(['dismiss'])
  })

  it('closes the prompt once the version is dismissed', async () => {
    const { update } = await renderToasts()
    await act(() => update.setState({ phase: 'ready', version: '1.2.3', dismissed: false }))

    await act(() => update.setState({ phase: 'ready', version: '1.2.3', dismissed: true }))
    expect(toastController.open()).toEqual([])
  })

  it('shows the progress of a download the user started, and clears the buttons', async () => {
    const { update } = await renderToasts()
    await act(() => update.setState({ phase: 'available', version: '1.2.3', dismissed: false }))
    await act(() => {
      update.setState({ phase: 'downloading', version: '1.2.3', percent: 42, silent: false })
    })

    expect(lastOptions()).toMatchObject({
      title: 'Downloading version 1.2.3',
      description: '42%',
      type: 'loading',
    })
    // `add()` merges into the same-id toast, so the button and close handler
    // of the prompt must be cleared explicitly or they linger over the progress.
    const options = lastOptions()
    expect(Object.hasOwn(options ?? {}, 'actionProps')).toBe(true)
    expect(Object.hasOwn(options ?? {}, 'onClose')).toBe(true)
    expect(options?.actionProps).toBeUndefined()
    expect(options?.onClose).toBeUndefined()
  })

  it('stays quiet during a background download', async () => {
    const { update } = await renderToasts()
    await act(() => {
      update.setState({ phase: 'downloading', version: '1.2.3', percent: 42, silent: true })
    })
    expect(toastController.add).not.toHaveBeenCalled()
  })

  it('surfaces install errors but ignores check-only failures', async () => {
    const { update } = await renderToasts()

    await act(() => update.setState({ phase: 'error', message: 'offline', during: 'check' }))
    expect(toastController.close).toHaveBeenCalledWith('reflect-update')
    expect(toastController.add).not.toHaveBeenCalled()

    await act(() => {
      update.setState({ phase: 'error', message: 'signature failed', during: 'install' })
    })
    expect(lastOptions()).toMatchObject({
      id: 'reflect-update',
      title: 'Update failed',
      description: 'signature failed',
      type: 'error',
    })
    expect(lastOptions()?.actionProps?.children).toBe('Retry')
    clickToastAction(lastOptions())
    expect(update.calls).toEqual(['install'])
  })

  it('stops mirroring after unmount', async () => {
    const { update, unmount } = await renderToasts()
    await unmount()

    await act(() => update.setState({ phase: 'available', version: '1.2.3', dismissed: false }))
    expect(toastController.add).not.toHaveBeenCalled()
  })
})

describe('checkForUpdates', () => {
  it('reports a background download in progress', async () => {
    const update = createTestUpdateService({
      state: { phase: 'downloading', version: '1.2.3', percent: 40, silent: true },
    })
    await checkForUpdates(update, toastController)
    expect(update.calls).toEqual(['checkNow'])
    expect(toastController.open()).toMatchObject([{ title: 'Downloading version 1.2.3' }])
  })

  it('replaces a failed check with a successful one', async () => {
    const update = createTestUpdateService({
      state: { phase: 'error', message: 'offline', during: 'check' },
    })
    await checkForUpdates(update, toastController)
    update.setState({ phase: 'upToDate' })
    await checkForUpdates(update, toastController)
    expect(toastController.open()).toEqual([
      expect.objectContaining({
        title: 'You’re up to date.',
        type: undefined,
        description: undefined,
      }),
    ])
  })
})
