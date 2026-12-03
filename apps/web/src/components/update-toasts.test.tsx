import { beforeEach, describe, expect, it } from 'vitest'
import { createTestUpdateService } from '@reflect/app/testing'
import { act } from '@/test-utils/act.ts'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import {
  clickToastAction,
  clickToastSecondaryAction,
  createTestToastController,
  withToastController,
  type TestToastController,
} from '@/test-utils/toast.tsx'
import { UpdateToasts } from './update-toasts.ts'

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
      title: 'Reflect 1.2.3 is available',
      description: undefined,
      timeout: 0,
      data: { dismissible: false },
    })
    expect(lastOptions()?.actionProps?.children).toBe('Update')
    expect(lastOptions()?.data?.secondaryActionProps?.children).toBe('Later')
    clickToastAction(lastOptions())
    clickToastSecondaryAction(lastOptions())
    expect(update.calls).toEqual(['install', 'dismiss'])
  })

  it('asks to restart when an update is installed', async () => {
    const { update } = await renderToasts()

    await act(() => update.setState({ phase: 'ready', version: '1.2.3', dismissed: false }))

    expect(lastOptions()).toMatchObject({ title: 'Reflect 1.2.3 is ready', type: undefined })
    expect(lastOptions()?.actionProps?.children).toBe('Restart')
    clickToastAction(lastOptions())
    clickToastSecondaryAction(lastOptions())
    expect(update.calls).toEqual(['restart', 'dismiss'])
  })

  it('closes the prompt once the user chooses Later', async () => {
    const { update } = await renderToasts()
    await act(() => update.setState({ phase: 'ready', version: '1.2.3', dismissed: false }))
    toastController.close.mockClear()

    await act(() => update.setState({ phase: 'ready', version: '1.2.3', dismissed: true }))
    expect(toastController.close).toHaveBeenCalledWith('reflect-update')
    expect(toastController.open()).toEqual([])
  })

  it('shows the progress of a download the user started, and clears the buttons', async () => {
    const { update } = await renderToasts()
    await act(() => update.setState({ phase: 'available', version: '1.2.3', dismissed: false }))
    await act(() => {
      update.setState({ phase: 'downloading', version: '1.2.3', percent: 42, silent: false })
    })

    expect(lastOptions()).toMatchObject({
      title: 'Downloading 1.2.3',
      description: '42%',
      type: 'loading',
    })
    // `add()` merges into the same-id toast, so the buttons of the prompt
    // must be cleared explicitly or they linger over the progress.
    const options = lastOptions()
    expect(Object.hasOwn(options ?? {}, 'actionProps')).toBe(true)
    expect(options?.actionProps).toBeUndefined()
    expect(options?.data?.secondaryActionProps).toBeUndefined()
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
    expect(update.calls).toEqual(['retryAction', 'install'])
  })

  it('stops mirroring after unmount', async () => {
    const { update, unmount } = await renderToasts()
    await unmount()

    await act(() => update.setState({ phase: 'available', version: '1.2.3', dismissed: false }))
    expect(toastController.add).not.toHaveBeenCalled()
  })
})
