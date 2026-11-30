import { page } from 'vitest/browser'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRef, useLayoutEffect, useState, type ReactElement, type RefObject } from 'react'
import { aiKeySecretName, type ChatStreamEvent, type ManualAiProviderConfig } from '@reflect/core'
import {
  TEST_EMBED_MODEL,
  createTestDatabaseService,
  createTestCoreServices,
  createTestChatEngineService,
  createTestEmbeddingRuntimeService,
  createTestPlatformService,
  createTestSecretStoreService,
  type TestChatEngineService,
} from '@reflect/core/testing'
import type { Route, Section } from '@reflect/app'
import { createTestNavigationService } from '@reflect/app/testing'
import { useRouterState, useRouterActions } from '@/routing/router.tsx'
import { fireEvent } from '@/test-utils/fire-event.ts'
import { MOBILE_PLATFORM, renderInApp } from '@/test-utils/render-in-app.tsx'
import { MobileChat } from './chat.tsx'

/**
 * The Chat screen over a faked engine (the desktop chat-screen harness, mobile
 * shell): the no-provider call-to-action into Settings, a full send through
 * the mobile composer, Back, and the Plan 23 contract that the draft and
 * turns survive the screen unmounting — the session holds them, leaving the
 * screen only unmounts it.
 */

// The settings document each test starts from.
const settingsState = {
  models: [] as ManualAiProviderConfig[],
  defaultId: null as string | null,
  semanticSearchEnabled: false,
}

const GRAPH = { root: '/graphs/test', name: 'test-graph', generation: 1 }

const MODEL: ManualAiProviderConfig = {
  id: 'm1',
  provider: 'openai',
  model: 'gpt-5.1',
  keyHint: '12345',
}

let chatEngine: TestChatEngineService

beforeEach(() => {
  settingsState.models = []
  settingsState.defaultId = null
  settingsState.semanticSearchEnabled = false
  chatEngine = createTestChatEngineService()
})

function configureModel() {
  settingsState.models = [MODEL]
  settingsState.defaultId = 'm1'
}

function scriptTurn(events: ChatStreamEvent[]) {
  chatEngine.setScript(events)
}

const probedRouteRef: RefObject<Route | null> = createRef()

function RouteProbe(): null {
  const { route } = useRouterState()

  useLayoutEffect(() => {
    probedRouteRef.current = route
    return () => {
      probedRouteRef.current = null
    }
  }, [route])

  return null
}

function FocusChatProbe(): ReactElement {
  const { navigate } = useRouterActions()
  return (
    <button
      type="button"
      onClick={() => navigate({ kind: 'chat', conversationId: null }, { focusEditor: true })}
    >
      focus chat input
    </button>
  )
}

/**
 * The screen over the graph's chat session, unmountable like leaving it.
 */
function Harness(): ReactElement {
  const [showScreen, setShowScreen] = useState(true)
  return (
    <>
      <RouteProbe />
      <FocusChatProbe />
      <button type="button" onClick={() => setShowScreen((shown) => !shown)}>
        leave screen
      </button>
      {showScreen ? <MobileChat /> : null}
    </>
  )
}

/**
 * @param chatSection The section Chat joins: All on iPhone, Chat on iPad.
 */
async function renderHarness(route: Route = { kind: 'today' }, chatSection: Section = 'all') {
  const navigation = createTestNavigationService()
  navigation.setChatSection(chatSection)
  const core = createTestCoreServices({
    database: createTestDatabaseService(),
    secretStore: createTestSecretStoreService({ [aiKeySecretName(MODEL.id)]: 'sk-test' }),
    chatEngine,
    embeddingRuntime: createTestEmbeddingRuntimeService({
      status: { status: 'ready', model: TEST_EMBED_MODEL },
    }),
    platform: createTestPlatformService(MOBILE_PLATFORM),
  })
  // The index is not open, so the history drawer reads nothing.
  return await renderInApp(<Harness />, {
    core,
    appServices: { navigation },
    graph: { ...GRAPH, indexGeneration: null },
    route,
    settings: {
      aiProviders: settingsState.models,
      defaultAiProviderId: settingsState.defaultId,
      semanticSearchEnabled: settingsState.semanticSearchEnabled,
    },
  })
}

describe('MobileChat', () => {
  it('with no provider, the call-to-action navigates to Settings', async () => {
    await renderHarness()

    await page.getByRole('button', { name: 'Add an AI provider' }).click()

    expect(probedRouteRef.current).toEqual({ kind: 'settings', page: 'main' })
  })

  it('Back from a cold entry lands on today, as the back-swipe does', async () => {
    // Chat is the first and only history entry: there is nothing to pop.
    await renderHarness({ kind: 'chat', conversationId: null })
    expect(probedRouteRef.current).toMatchObject({ kind: 'chat' })

    await page.getByRole('button', { name: 'Back' }).click()

    expect(probedRouteRef.current).toEqual({ kind: 'today' })
  })

  it('is the root of its own section on iPad, with no Back', async () => {
    await renderHarness({ kind: 'chat', conversationId: null }, 'chat')
    await expect.element(page.getByRole('heading', { name: 'Chat' }).first()).toBeVisible()
    expect(page.getByRole('button', { name: 'Back' }).query()).toBeNull()
  })

  it('sends the draft from the composer and renders the streamed turn', async () => {
    configureModel()
    scriptTurn([
      { type: 'text-delta', text: 'Grounded answer.' },
      { type: 'complete', messages: [{ role: 'assistant', content: 'Grounded answer.' }] },
    ])
    await renderHarness()

    const composer = page.getByLabelText('Chat message')
    fireEvent.change(composer, { target: { value: 'what did I write?' } })
    await page.getByRole('button', { name: 'Send' }).click()

    await expect.element(page.getByText('Grounded answer.')).toBeVisible()
    await expect.element(page.getByText('what did I write?')).toBeVisible()
    // A send that goes through clears the provider-held draft.
    await expect.element(composer).toHaveValue('')
  })

  it('lets `search_notes` run hybrid once semantic search is on and the model is ready', async () => {
    configureModel()
    settingsState.semanticSearchEnabled = true
    scriptTurn([
      { type: 'text-delta', text: 'Grounded answer.' },
      { type: 'complete', messages: [{ role: 'assistant', content: 'Grounded answer.' }] },
    ])
    await renderHarness()

    fireEvent.change(page.getByLabelText('Chat message'), {
      target: { value: 'what did I write?' },
    })
    await page.getByRole('button', { name: 'Send' }).click()

    await expect.element(page.getByText('Grounded answer.')).toBeVisible()
    expect(chatEngine.calls()[0]?.semanticSearchEnabled).toBe(true)
  })

  it('names the open conversation in its entry, and New chat renames it', async () => {
    configureModel()
    scriptTurn([
      { type: 'text-delta', text: 'First answer.' },
      { type: 'complete', messages: [{ role: 'assistant', content: 'First answer.' }] },
    ])
    await renderHarness({ kind: 'chat', conversationId: null })
    await expect
      .poll(() => probedRouteRef.current)
      .toSatisfy((route: Route | null) => route?.kind === 'chat' && route.conversationId !== null)
    const first = probedRouteRef.current

    fireEvent.change(page.getByLabelText('Chat message'), { target: { value: 'question' } })
    await page.getByRole('button', { name: 'Send' }).click()
    await expect.element(page.getByText('First answer.')).toBeVisible()
    await page.getByRole('button', { name: 'New chat' }).click()

    await expect.poll(() => probedRouteRef.current).not.toEqual(first)
    expect(probedRouteRef.current).toSatisfy(
      (route: Route | null) => route?.kind === 'chat' && route.conversationId !== null,
    )
  })

  it('keeps the draft and the conversation across a screen unmount (leaving it)', async () => {
    configureModel()
    scriptTurn([
      { type: 'text-delta', text: 'Kept.' },
      { type: 'complete', messages: [{ role: 'assistant', content: 'Kept.' }] },
    ])
    await renderHarness()

    fireEvent.change(page.getByLabelText('Chat message'), {
      target: { value: 'sent question' },
    })
    await page.getByRole('button', { name: 'Send' }).click()
    await expect.element(page.getByText('Kept.')).toBeVisible()

    fireEvent.change(page.getByLabelText('Chat message'), {
      target: { value: 'half-typed follow-up' },
    })

    await page.getByRole('button', { name: 'leave screen' }).click()
    await expect.element(page.getByLabelText('Chat message')).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'leave screen' }).click()

    await expect.element(page.getByLabelText('Chat message')).toHaveValue('half-typed follow-up')
    await expect.element(page.getByText('sent question')).toBeVisible()
  })

  it('focuses the composer when a focus arrival requests it', async () => {
    configureModel()
    await renderHarness()

    const composer = page.getByLabelText('Chat message')
    await page.getByRole('button', { name: 'focus chat input' }).click()

    await vi.waitFor(() => expect(document.activeElement).toBe(composer.element()))
  })
})
