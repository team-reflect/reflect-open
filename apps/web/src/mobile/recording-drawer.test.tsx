import { userEvent } from 'vitest/browser'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { WritableStore, type MobileAudioMemoSessionState } from '@reflect/core'
import { MobileAudioMemoContext } from '@/mobile/audio-memo-provider.tsx'

const INITIAL: MobileAudioMemoSessionState = {
  phase: 'recording',
  pendingCount: 0,
  available: true,
  hasTranscriptionConfig: true,
  error: null,
  canRetry: false,
  drawerOpen: true,
}

const state = new WritableStore(INITIAL)
const elapsedMs = new WritableStore(0)
const level = new WritableStore(0)
const actions = {
  toggle: vi.fn(),
  stopAndSave: vi.fn(),
  cancelRecording: vi.fn(),
  onDrawerOpenChange: vi.fn(),
  retry: vi.fn(),
  discard: vi.fn(),
}
const session = { get: state.get, subscribe: state.subscribe, elapsedMs, level }

function setMemo(patch: Partial<MobileAudioMemoSessionState>): void {
  state.set({ ...state.get(), ...patch })
}

const { RecordingDrawer } = await import('./recording-drawer.tsx')

function renderDrawer(): ReturnType<typeof renderInApp> {
  return renderInApp(
    <MobileAudioMemoContext value={{ session, ...actions }}>
      <RecordingDrawer />
    </MobileAudioMemoContext>,
  )
}

beforeEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
  state.set(INITIAL)
  elapsedMs.set(65_000)
  level.set(0.4)
})

afterEach(() => vi.useRealTimers())

describe('RecordingDrawer', () => {
  it('counts past an hour: a session has no duration limit', async () => {
    elapsedMs.set(65 * 60_000 + 3000)
    const view = await renderDrawer()

    await expect.element(view.getByText('1:05:03')).toBeVisible()
  })

  it('discards a live recording once the alert is confirmed', async () => {
    const view = await renderDrawer()
    view.appServices.dialog.setConfirm(true)

    await userEvent.click(view.getByRole('button', { name: 'Discard recording' }))

    await vi.waitFor(() => expect(actions.cancelRecording).toHaveBeenCalledOnce())
    expect(view.appServices.dialog.calls()).toMatchObject([
      { kind: 'confirm', options: { destructive: true } },
    ])
  })

  it('keeps recording when the discard alert is cancelled', async () => {
    const view = await renderDrawer()

    await userEvent.click(view.getByRole('button', { name: 'Discard recording' }))

    await vi.waitFor(() => expect(view.appServices.dialog.calls()).toHaveLength(1))
    expect(actions.cancelRecording).not.toHaveBeenCalled()
  })

  it('stops and saves from the primary control without confirmation', async () => {
    const view = await renderDrawer()

    await userEvent.click(view.getByRole('button', { name: 'Stop recording' }))

    expect(actions.stopAndSave).toHaveBeenCalledOnce()
  })

  it('without a transcription model, guides key setup instead of recording', async () => {
    setMemo({ hasTranscriptionConfig: false })
    const view = await renderDrawer()

    await expect
      .element(view.getByText(/send the recording to OpenAI or Google Gemini/))
      .toBeVisible()
    expect(view.getByRole('button', { name: 'Stop recording' }).query()).toBeNull()

    await userEvent.click(view.getByRole('button', { name: 'Open Settings' }))
    expect(view.appServices.navigation.navigations()).toEqual([
      { route: { kind: 'settings', page: 'main' }, options: undefined },
    ])
    expect(actions.onDrawerOpenChange).toHaveBeenCalledWith(false)
  })
})
