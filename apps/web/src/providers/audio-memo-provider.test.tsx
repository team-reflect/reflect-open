import { act } from '@/test-utils/act.ts'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  audioMemoIdentity,
  audioMemoPartPath,
  type AiProviderConfig,
  type AudioRecorderFinalSegment,
  type GraphInfo,
  AppError,
} from '@reflect/core'
import {
  createTestDatabaseService,
  createTestCoreServices,
  createTestSettingsService,
  type TestCoreServices,
} from '@reflect/core/testing'
import { SidebarProvider, useSidebar } from '@/providers/sidebar-provider.tsx'
import { useStore } from '@/lib/use-store.ts'
import { renderHookInApp } from '@/test-utils/render-in-app.tsx'
import { createTestToastController } from '@/test-utils/toast.tsx'
import { ToastControllerContext } from '@/lib/use-toasts.ts'
import { AudioMemoProvider, useAudioMemo, useAudioMemoPhase } from './audio-memo-provider.tsx'

const GRAPH: GraphInfo = { root: '/notes', name: 'Notes', generation: 3 }

const OPENAI: AiProviderConfig = {
  id: 'cfg-openai',
  provider: 'openai',
  model: 'gpt-5.1',
  keyHint: 'wxyz1',
}
const ANTHROPIC: AiProviderConfig = {
  id: 'claude',
  provider: 'anthropic',
  model: 'claude-fable-5',
  keyHint: 'wxyz1',
}

const RECORDING: AudioRecorderFinalSegment = {
  audio: { kind: 'blob', blob: new Blob(['audio'], { type: 'audio/mp4' }) },
  mimeType: 'audio/mp4',
  sessionStartedMs: 0,
  part: 1,
  end: true,
  durationMs: 4000,
}

/**
 * The test clock starts at the epoch, so the session identity does too.
 */
const FINAL_PATH = audioMemoPartPath(audioMemoIdentity(new Date(0), 'audio/mp4'), 1, true)

/**
 * The context's actions, with the state and the elapsed time it renders.
 */
function useAudioMemoView() {
  const memo = useAudioMemo()
  const state = useStore(memo.session)
  const elapsedMs = useStore(memo.session.elapsedMs)
  return { ...memo, ...state, elapsedMs }
}

/**
 * Called on every render of a component that reads only the phase.
 */
const onPhaseRender = vi.fn()

/**
 * Called on every render of a component that reads only the elapsed time.
 */
const onElapsedRender = vi.fn()

function PhaseProbe(): null {
  onPhaseRender(useAudioMemoPhase())
  return null
}

function ElapsedProbe(): null {
  const { session } = useAudioMemo()
  onElapsedRender(useStore(session.elapsedMs))
  return null
}

async function setup(provider: AiProviderConfig = OPENAI) {
  const settings = createTestSettingsService({
    aiProviders: [provider],
    defaultAiProviderId: provider.id,
  })
  await settings.whenLoaded()
  const core: TestCoreServices = createTestCoreServices({
    database: createTestDatabaseService(),
    settings,
  })
  core.audioRecorder.setStopResult(RECORDING)
  const toastController = createTestToastController()

  const hook = await renderHookInApp(
    () => {
      const memo = useAudioMemoView()
      const sidebar = useSidebar()
      return { memo, sidebar }
    },
    {
      core,
      graph: GRAPH,
      wrapper: (children: ReactNode) => (
        <ToastControllerContext value={toastController}>
          <SidebarProvider>
            <AudioMemoProvider graph={GRAPH}>
              <PhaseProbe />
              <ElapsedProbe />
              {children}
            </AudioMemoProvider>
          </SidebarProvider>
        </ToastControllerContext>
      ),
    },
  )
  const cancels = (): number => {
    return core.audioRecorder.calls().filter((call) => call.method === 'cancel').length
  }
  return { ...hook, core, cancels, toastController }
}

describe('AudioMemoProvider', () => {
  it('opens the session before the first paint and shows its state', async () => {
    const { result } = await setup()

    expect(result.current.memo).toMatchObject({
      phase: 'idle',
      available: true,
      unavailableReason: null,
      pendingCount: 0,
      error: null,
      canRetry: false,
    })
  })

  it('toggle records, then stops and captures the recording into the open graph', async () => {
    const { result, core } = await setup()

    await act(() => {
      result.current.memo.toggle()
    })
    expect(result.current.memo.phase).toBe('recording')

    await act(() => {
      result.current.memo.toggle()
    })
    await vi.waitFor(() => expect(result.current.memo.phase).toBe('idle'))

    expect(core.assetStore.uploads()).toEqual([{ kind: 'path', path: FINAL_PATH, generation: 3 }])
  })

  it('a recording tick re-renders only the elapsed-time readers', async () => {
    const { result, core } = await setup()
    await act(() => {
      result.current.memo.toggle()
    })
    onPhaseRender.mockClear()
    onElapsedRender.mockClear()

    await act(() => {
      core.audioRecorder.emitLevel({ level: 0.5, elapsedMs: 1200 })
    })

    expect(result.current.memo.elapsedMs).toBe(1200)
    expect(onElapsedRender).toHaveBeenLastCalledWith(1200)
    expect(onPhaseRender).not.toHaveBeenCalled()
  })

  it('is unavailable without an OpenAI or Gemini model', async () => {
    const { result, core } = await setup(ANTHROPIC)

    expect(result.current.memo.available).toBe(false)
    expect(result.current.memo.unavailableReason).toMatch(/OpenAI or Gemini/)

    await act(() => {
      result.current.memo.toggle()
    })
    expect(result.current.memo.phase).toBe('idle')
    expect(core.audioRecorder.calls().some((call) => call.method === 'start')).toBe(false)
  })

  it('collapsing the sidebar mid-recording stops and saves', async () => {
    const { result, core } = await setup()

    await act(() => {
      result.current.memo.toggle()
    })
    expect(result.current.memo.phase).toBe('recording')

    await act(() => {
      result.current.sidebar.toggleSidebar()
    })

    await vi.waitFor(() => expect(core.assetStore.uploads()).toHaveLength(1))
    expect(result.current.sidebar.collapsed).toBe(true)
  })

  it('collapsing the sidebar during the permission prompt abandons the request', async () => {
    const { result, core, cancels } = await setup()
    core.audioRecorder.holdNextStart()

    await act(() => {
      result.current.memo.toggle()
    })
    expect(result.current.memo.phase).toBe('requesting')
    const before = cancels()

    await act(() => {
      result.current.sidebar.toggleSidebar()
    })

    expect(cancels()).toBe(before + 1)
    expect(result.current.memo.phase).toBe('idle')
    expect(core.assetStore.uploads()).toEqual([])
  })

  it('starting from a collapsed sidebar expands it first, and the recording stays live', async () => {
    const { result } = await setup()
    await act(() => {
      result.current.sidebar.toggleSidebar()
    })
    expect(result.current.sidebar.collapsed).toBe(true)

    await act(() => {
      result.current.memo.toggle()
    })

    expect(result.current.sidebar.collapsed).toBe(false)
    expect(result.current.memo.phase).toBe('recording')
  })

  it('a capture failure while the sidebar is collapsed surfaces through operations', async () => {
    const { result, core } = await setup()
    vi.spyOn(core.assetStore, 'uploadToPath').mockRejectedValue(new AppError('io', 'disk full'))

    await act(() => {
      result.current.memo.toggle()
    })
    await act(() => {
      result.current.sidebar.toggleSidebar()
    })

    await vi.waitFor(() => {
      expect(core.progress.findByLabel('Saving audio memo')).toMatchObject({
        status: 'failed',
        message: 'disk full',
      })
    })
    expect(result.current.memo.error).toBe('disk full')
    expect(result.current.memo.canRetry).toBe(true)
  })

  it('shows the still-recording reminder as a toast, and stopping takes it down', async () => {
    const { result, core, toastController } = await setup()

    await act(() => {
      result.current.memo.toggle()
    })
    core.audioRecorder.emitReminder(30 * 60_000)
    expect(toastController.open()).toEqual([
      expect.objectContaining({ id: 'audio-memo-reminder', title: 'Still recording' }),
    ])

    await act(() => {
      result.current.memo.toggle()
    })

    // Left up, it would keep claiming a session is running, and its stop
    // control would land on whatever recording started next.
    expect(toastController.open()).toEqual([])
  })

  it('cancel discards the recording without saving', async () => {
    const { result, core } = await setup()

    await act(() => {
      result.current.memo.toggle()
    })
    await act(() => {
      result.current.memo.cancel()
    })

    expect(result.current.memo.phase).toBe('idle')
    expect(core.assetStore.uploads()).toEqual([])
  })

  it('unmounting closes the session and releases the microphone', async () => {
    const { result, core, unmount } = await setup()
    await act(() => {
      result.current.memo.toggle()
    })
    expect(core.audioRecorder.state.get()).toBe('recording')

    await unmount()

    expect(core.audioRecorder.state.get()).toBe('idle')
    // The graph's own lifecycles listen until the graph closes.
    core.graphSession.setGraph(null)
    expect(core.fileChanges.listenerCount().changes).toBe(0)
  })
})
