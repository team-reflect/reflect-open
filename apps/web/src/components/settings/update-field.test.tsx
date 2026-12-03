import { page, userEvent } from 'vitest/browser'
import { describe, expect, it } from 'vitest'
import type { UpdateState } from '@reflect/app'
import { createTestUpdateService, type TestUpdateService } from '@reflect/app/testing'
import { UpdateProvider } from '@/providers/update-provider.tsx'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { AutoInstallUpdatesField } from './auto-install-updates-field.tsx'
import { UpdateField } from './update-field.tsx'
import { noop } from '@ocavue/utils'

async function renderField(
  state: UpdateState,
  options?: { silent?: boolean },
): Promise<TestUpdateService> {
  const update = createTestUpdateService({ state, ...options })
  await renderInApp(
    <>
      <UpdateField version="0.22.0" onVersionClick={noop} />
      <AutoInstallUpdatesField />
    </>,
    {
      appServices: { update },
      wrapper: (children) => <UpdateProvider autoCheck={false}>{children}</UpdateProvider>,
    },
  )
  return update
}

describe('UpdateField', () => {
  it('shows the version and installs a found update', async () => {
    const update = await renderField({ phase: 'available', version: '0.23.0', dismissed: false })
    await expect.element(page.getByText('Version 0.22.0')).toBeVisible()
    await expect.element(page.getByRole('status')).toHaveTextContent('Version 0.23.0 is available.')
    await userEvent.click(page.getByRole('button', { name: 'Update' }))
    expect(update.calls).toEqual(['install'])
  })

  it('shows the download progress', async () => {
    await renderField({ phase: 'downloading', version: '0.23.0', percent: 42, silent: true })
    await expect.element(page.getByRole('status')).toHaveTextContent('Downloading 0.23.0… 42%')
    await expect.element(page.getByRole('button', { name: 'Downloading…' })).toBeDisabled()
  })

  it('restarts into an installed update', async () => {
    const update = await renderField({ phase: 'ready', version: '0.23.0', dismissed: true })
    await expect.element(page.getByRole('status')).toHaveTextContent('Version 0.23.0 is installed.')
    await userEvent.click(page.getByRole('button', { name: 'Restart to update' }))
    expect(update.calls).toEqual(['restart'])
  })

  it('retries the install after an install failure: the found update is still there', async () => {
    const update = await renderField({
      phase: 'error',
      message: 'signature verification failed',
      during: 'install',
    })
    expect(page.getByRole('alert').element().textContent).toMatch(/signature verification failed/)
    await userEvent.click(page.getByRole('button', { name: 'Retry' }))
    expect(update.calls).toEqual(['install'])
  })

  it('re-checks after a check failure', async () => {
    const update = await renderField({
      phase: 'error',
      message: 'release endpoint unreachable',
      during: 'check',
    })
    await userEvent.click(page.getByRole('button', { name: 'Check for updates' }))
    expect(update.calls).toEqual(['checkNow'])
  })
})

describe('AutoInstallUpdatesField', () => {
  it('shows the switch where updates install silently', async () => {
    await renderField({ phase: 'idle' }, { silent: true })
    await expect
      .element(page.getByRole('switch', { name: 'Install updates automatically' }))
      .toBeChecked()
  })

  it('hides the switch where updates need the user', async () => {
    await renderField({ phase: 'idle' })
    await expect.element(page.getByText('Version 0.22.0')).toBeVisible()
    expect(page.getByRole('switch').elements()).toHaveLength(0)
  })
})
