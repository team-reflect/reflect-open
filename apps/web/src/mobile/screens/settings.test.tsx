import { act } from '@/test-utils/act.ts'
import { page, userEvent } from 'vitest/browser'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FailedAudioMemo, GitSyncState, Settings } from '@reflect/core'
import {
  createTestDatabaseService,
  createTestAppStoreService,
  createTestEmbeddingRuntimeService,
  createTestClassicAccessService,
  createTestCoreServices,
  createTestGitSyncService,
  createTestGitHostConnector,
  createTestNetworkService,
  createTestPlatformService,
  createTestSubscriptionService,
  seedNotes,
  type TestClassicAccessService,
  type TestEmbeddingRuntimeService,
  type TestSubscriptionService,
} from '@reflect/core/testing'
import { createTestDialogService, type TestDialogService } from '@reflect/app/testing'
import '@/test-utils/locator.ts'
import { TERMS_OF_USE_URL } from '@/mobile/legal-urls.ts'
import { MOBILE_PLATFORM, renderInApp } from '@/test-utils/render-in-app.tsx'
import { MobileSettings } from './settings.tsx'
import { swipeDrawerClosed } from '@/test-utils/drawer.ts'

function connected(status: Extract<GitSyncState, { phase: 'connected' }>['status']): GitSyncState {
  return {
    phase: 'connected',
    remoteUrl: 'https://github.com/alex/notes.git',
    remote: { kind: 'github', repo: { owner: 'alex', name: 'notes' } },
    isPrimaryChannel: true,
    status,
  }
}

interface MountOptions {
  /**
   * The stored settings document; the rest is the defaults.
   */
  settings?: Partial<Settings>
  /**
   * Where the open graph is stored.
   */
  storageKind?: 'icloud' | 'local'
  /**
   * The git sync state. `null` runs no sync lifecycle.
   */
  gitSync?: GitSyncState | null
  /**
   * Whether the device is signed in to GitHub. Signed in by default.
   */
  githubSignedIn?: boolean
  /**
   * Run as the iOS app, which adds the Subscription group.
   */
  ios?: boolean
  /**
   * The App Store subscription StoreKit reports; none by default.
   */
  subscription?: TestSubscriptionService
  /**
   * The Reflect Classic grant; none by default.
   */
  classicAccess?: TestClassicAccessService
  /**
   * The embedding runtime; `unsupported` by default.
   */
  embeddingRuntime?: TestEmbeddingRuntimeService
  /**
   * Whether the connection is expensive; free by default.
   */
  expensive?: boolean
  dialog?: TestDialogService
  /**
   * The audio memos that failed to transcribe; none by default.
   */
  failedMemos?: FailedAudioMemo[]
  /**
   * The graph root; `/g` by default.
   */
  root?: string
}

/**
 * The graph "Field Notes" with two indexed notes, on a repository that is connected and idle.
 */
async function mount(options?: MountOptions) {
  const gitSync = createTestGitSyncService({
    state: options?.gitSync ?? connected({ state: 'idle' }),
  })
  const gitHostConnector = createTestGitHostConnector()
  const appStore = createTestAppStoreService()
  const core = createTestCoreServices({
    appStore,
    database: createTestDatabaseService(),
    gitSync,
    gitHostConnector,
    // A note window's graph runs no sync lifecycle.
    role: options?.gitSync === null ? 'note-window' : 'main',
    platform: createTestPlatformService({
      ...(options?.ios ? MOBILE_PLATFORM : {}),
      appVersion: '1.2.3-beta.4',
    }),
    ...(options?.subscription === undefined ? {} : { subscription: options.subscription }),
    ...(options?.classicAccess === undefined ? {} : { classicAccess: options.classicAccess }),
    embeddingRuntime:
      options?.embeddingRuntime ??
      createTestEmbeddingRuntimeService({ status: { status: 'unsupported' } }),
    network: createTestNetworkService({ expensive: options?.expensive ?? false }),
  })
  if (options?.githubSignedIn !== false) {
    await core.githubAuth.save({ kind: 'pat', token: 'ghp_test' })
  }
  seedNotes(core.database, [
    { path: 'notes/a.md', markdown: '# A\n' },
    { path: 'notes/b.md', markdown: '# B\n' },
  ])
  // Spied before the render: the provider hands this function to the screen.
  const updateSettings = vi.spyOn(core.settings, 'update')
  vi.spyOn(core.audioMemo, 'listFailedTranscriptions').mockResolvedValue(options?.failedMemos ?? [])
  const retryTranscription = vi.spyOn(core.audioMemo, 'retryTranscription').mockResolvedValue()
  const view = await renderInApp(<MobileSettings />, {
    core,
    graph: { root: options?.root ?? '/g', name: 'Field Notes', generation: 1 },
    mobile: { kind: options?.storageKind ?? 'icloud' },
    route: { kind: 'settings', page: 'main' },
    settings: options?.settings,
    ...(options?.dialog === undefined ? {} : { appServices: { dialog: options.dialog } }),
  })
  return Object.assign(view, {
    gitSync,
    gitHostConnector,
    updateSettings,
    appStore,
    retryTranscription,
  })
}

type MountedSettings = Awaited<ReturnType<typeof mount>>

async function expectSettings(view: MountedSettings, patch: Partial<Settings>): Promise<void> {
  await vi.waitFor(() => expect(view.core.settings.get()).toMatchObject(patch))
}

beforeEach(async () => {
  await page.viewport(375, 700)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('MobileSettings', () => {
  it('discloses the graph row into the Graphs screen', async () => {
    const user = userEvent
    const view = await mount()

    const graphRow = page.getByRole('button', { name: /Field Notes/ })
    await expect.element(graphRow).toMatchTextContent('iCloud Drive')
    await user.click(graphRow)

    expect(view.appServices.navigation.navigations()).toEqual([
      { route: { kind: 'settings', page: 'graphs' }, options: undefined },
    ])
  })

  it('discloses Open Source Licenses into the Licenses screen', async () => {
    const view = await mount()

    await userEvent.click(page.getByRole('button', { name: 'Open Source Licenses' }))

    expect(view.appServices.navigation.navigations()).toEqual([
      { route: { kind: 'settings', page: 'licenses' }, options: undefined },
    ])
  })

  it('opens the privacy policy from the About group', async () => {
    const user = userEvent
    const view = await mount()

    await user.click(page.getByRole('button', { name: 'Privacy Policy' }))

    await vi.waitFor(() => {
      expect(view.appServices.opener.openedUrls()).toEqual(['https://reflect.app/privacy'])
    })
  })

  it('writes appearance choices to the settings document', async () => {
    const user = userEvent
    const view = await mount()

    await user.selectOptions(page.getByRole('combobox', { name: 'Theme' }), 'Dark')
    await expectSettings(view, { theme: 'dark' })

    await user.selectOptions(page.getByRole('combobox', { name: 'Text size' }), 'Large')
    await expectSettings(view, { editorTextSize: 'large' })
  })

  it('offers each date format as today in that format and writes the choice', async () => {
    const user = userEvent
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 5, 9))
    const view = await mount()

    const selected = page.getByRole('button', { name: 'June 9th, 2026' })
    await expect.element(selected).toHaveAttribute('aria-current', 'true')

    await user.click(page.getByRole('button', { name: '9th June, 2026' }))
    await expectSettings(view, { dateFormat: 'dmy' })

    await user.click(page.getByRole('button', { name: '2026-06-09' }))
    await expectSettings(view, { dateFormat: 'iso' })
  })

  it('shows the saved week start and time format and writes a new choice', async () => {
    const user = userEvent
    const view = await mount()

    const weekStart = page.getByRole('combobox', { name: 'Week start' })
    const timeFormat = page.getByRole('combobox', { name: 'Time format' })
    await expect.element(weekStart).toHaveValue('monday')
    await expect.element(timeFormat).toHaveValue('12h')

    await user.selectOptions(weekStart, 'Sunday')
    await expectSettings(view, { weekStartDay: 'sunday' })

    await user.selectOptions(timeFormat, '24-hour')
    await expectSettings(view, { timeFormat: '24h' })
  })

  it('shows the pin order that auto resolves to, and writes the choice', async () => {
    const view = await mount({ ios: true })
    const toggle = page.getByRole('switch', { name: 'List pinned notes first' })

    await expect.element(toggle).toBeChecked()
    await userEvent.click(toggle)

    await expectSettings(view, { allNotesPinnedFirst: 'off' })
    await expect.element(toggle).not.toBeChecked()
  })

  it('toggles the editor switches', async () => {
    const user = userEvent
    const view = await mount()

    await user.click(page.getByRole('switch', { name: 'Smooth caret animation' }))
    await expectSettings(view, { editorSmoothCaretAnimation: false })

    await user.click(page.getByRole('switch', { name: 'Start with a bullet' }))
    await expectSettings(view, { editorDefaultBullet: false })

    await user.click(page.getByRole('switch', { name: 'Bullet after a heading' }))
    await expectSettings(view, { editorBulletAfterHeading: false })

    await user.click(page.getByRole('switch', { name: 'AI button on selection' }))
    await expectSettings(view, { editorSelectionAiButton: false })
  })

  it('turns semantic search on and shows the model download', async () => {
    const embeddingRuntime = createTestEmbeddingRuntimeService({
      status: { status: 'uninitialized' },
    })
    const view = await mount({ embeddingRuntime })

    await userEvent.click(page.getByRole('switch', { name: 'Semantic search' }))
    await expectSettings(view, { semanticSearchEnabled: true })

    await act(() => {
      embeddingRuntime.setStatus({
        status: 'loading',
        progress: { downloaded: 100_000_000, total: 400_000_000 },
      })
    })
    await expect.element(page.getByText('Downloading 25%')).toBeVisible()
  })

  it('asks before it downloads the model over cellular', async () => {
    const embeddingRuntime = createTestEmbeddingRuntimeService({
      status: { status: 'uninitialized' },
      downloaded: false,
    })
    const dialog = createTestDialogService({ confirmed: false })
    const view = await mount({ embeddingRuntime, expensive: true, dialog })

    await userEvent.click(page.getByRole('switch', { name: 'Semantic search' }))
    await vi.waitFor(() => expect(dialog.calls().map((call) => call.kind)).toEqual(['confirm']))
    expect(view.core.settings.get().semanticSearchEnabled).toBe(false)

    dialog.setConfirm(true)
    await userEvent.click(page.getByRole('switch', { name: 'Semantic search' }))
    await expectSettings(view, { semanticSearchEnabled: true })
  })

  it('offers to load the model again after a failed load', async () => {
    const embeddingRuntime = createTestEmbeddingRuntimeService({
      status: { status: 'failed', message: 'offline' },
    })
    await mount({ embeddingRuntime, settings: { semanticSearchEnabled: true } })

    await expect.element(page.getByText('Couldn’t load the model: offline')).toBeVisible()
    const ensures = embeddingRuntime.ensureCalls()
    await userEvent.click(page.getByRole('button', { name: 'Try again' }))
    await vi.waitFor(() => expect(embeddingRuntime.ensureCalls()).toBe(ensures + 1))
  })

  it('hides semantic search where the runtime is unsupported', async () => {
    await mount()

    await expect.element(page.getByText('Semantic search')).not.toBeInTheDocument()
  })

  it('toggles audio transcription formatting', async () => {
    const user = userEvent
    const view = await mount()

    const toggle = page.getByRole('switch', { name: 'Transcription auto-format' })
    const descriptionId = toggle.element().getAttribute('aria-describedby')
    expect(descriptionId).not.toBeNull()
    expect(document.getElementById(descriptionId ?? '')?.textContent).toContain(
      'Uses AI to add punctuation, paragraphs, and light Markdown',
    )

    await user.click(toggle)

    await expectSettings(view, { transcriptionFormat: false })
  })

  it('lists a failed transcription and retries it', async () => {
    const user = userEvent
    const view = await mount({
      failedMemos: [
        {
          base: '2026-12-01-0900',
          title: 'Audio memo 9:00 AM',
          message: 'The audio file is corrupt',
        },
      ],
    })

    await expect.element(page.getByText('Audio memo 9:00 AM')).toBeInTheDocument()

    await user.click(page.getByRole('button', { name: 'Retry' }))

    await vi.waitFor(() => expect(view.retryTranscription).toHaveBeenCalledWith('2026-12-01-0900'))
  })

  it('hides the failed transcriptions when every memo transcribed', async () => {
    await mount()

    await expect
      .element(page.getByRole('switch', { name: 'Transcription auto-format' }))
      .toBeInTheDocument()
    await expect.element(page.getByText('Failed transcriptions')).not.toBeInTheDocument()
  })

  it('edits the AI chat system prompt', async () => {
    const user = userEvent
    const view = await mount()

    await user.click(page.getByRole('button', { name: /System prompt.*Default/ }))
    const textarea = page.getByRole('textbox', { name: 'System prompt instructions' })
    await user.type(textarea, 'Challenge my assumptions.')
    await user.click(page.getByRole('button', { name: 'Save' }))

    await expectSettings(view, {
      chatSystemPrompt: 'Challenge my assumptions.',
    })
  })

  it('edits the transcription helper text', async () => {
    const user = userEvent
    const view = await mount()

    await user.click(page.getByRole('button', { name: /Helper text.*None/ }))
    const textarea = page.getByRole('textbox', { name: 'Transcription helper text' })
    await user.type(textarea, ' Names: Ocavue ')
    await user.click(page.getByRole('button', { name: 'Save' }))

    await expectSettings(view, { transcriptionPrompt: 'Names: Ocavue' })
  })

  it('shows Custom once a transcription helper text is stored', async () => {
    await mount({ settings: { transcriptionPrompt: 'Ocavue' } })

    await expect
      .element(page.getByRole('button', { name: /Helper text.*Custom/ }))
      .toBeInTheDocument()
  })

  it('warns when the transcription helper text is over the limit', async () => {
    const user = userEvent
    const view = await mount()

    await user.click(page.getByRole('button', { name: /Helper text.*None/ }))
    const textarea = page.getByRole('textbox', { name: 'Transcription helper text' })
    await user.fill(textarea, 'x'.repeat(510))

    await expect.element(textarea).toHaveAttribute('aria-invalid', 'true')
    await expect
      .element(page.getByRole('alert'))
      .toMatchTextContent('10 characters over the 500-character limit')

    await user.click(page.getByRole('button', { name: 'Save' }))

    await expectSettings(view, { transcriptionPrompt: 'x'.repeat(500) })
  })

  it('edits the quick note parent on iOS', async () => {
    const user = userEvent
    const view = await mount({ ios: true })

    await user.click(page.getByRole('button', { name: /Add under.*End of note/ }))
    const textarea = page.getByRole('textbox', { name: 'Parent bullet for quick notes' })
    await user.fill(textarea, ' [[Inbox]] ')
    await user.click(page.getByRole('button', { name: 'Save' }))

    await expectSettings(view, { quickNoteParent: '[[Inbox]]' })
    await expect
      .element(page.getByRole('button', { name: /Add under.*\[\[Inbox\]\]/ }))
      .toBeInTheDocument()
  })

  it('saves the quick note parent on Return', async () => {
    const user = userEvent
    const view = await mount({ ios: true })

    await user.click(page.getByRole('button', { name: /Add under.*End of note/ }))
    await user.fill(page.getByRole('textbox', { name: 'Parent bullet for quick notes' }), 'Inbox')
    await user.keyboard('{Enter}')

    await expectSettings(view, { quickNoteParent: 'Inbox' })
  })

  it('clears the quick note parent', async () => {
    const user = userEvent
    const view = await mount({ ios: true, settings: { quickNoteParent: 'Inbox' } })

    await user.click(page.getByRole('button', { name: /Add under.*Inbox/ }))
    await user.click(page.getByRole('button', { name: 'Clear' }))

    await expectSettings(view, { quickNoteParent: '' })
  })

  it('hides the quick notes group outside iOS', async () => {
    await mount()

    await expect.element(page.getByText('Quick notes')).not.toBeInTheDocument()
  })

  it('offers the ChatGPT plan sign-in on iOS', async () => {
    await mount({ ios: true })

    await expect.element(page.getByRole('button', { name: 'Use your ChatGPT plan' })).toBeVisible()
  })

  it('hides the ChatGPT plan sign-in outside iOS', async () => {
    await mount()

    await expect
      .element(page.getByRole('button', { name: 'Use your ChatGPT plan' }))
      .not.toBeInTheDocument()
  })

  it('tracks a prompt that hydrates while its editor is open', async () => {
    const user = userEvent
    const view = await mount()
    await user.click(page.getByRole('button', { name: /System prompt.*Default/ }))

    await act(() => {
      view.core.settings.update({ chatSystemPrompt: 'Persisted instructions loaded from disk.' })
    })
    view.updateSettings.mockClear()

    const textarea = page.getByRole('textbox', { name: 'System prompt instructions' })
    await expect.element(textarea).toHaveValue('Persisted instructions loaded from disk.')
    await user.click(page.getByRole('button', { name: 'Save' }))
    expect(view.updateSettings).toHaveBeenCalledWith({
      chatSystemPrompt: 'Persisted instructions loaded from disk.',
    })
  })

  it('clears the prompt immediately from the mobile editor', async () => {
    const user = userEvent
    const view = await mount({ settings: { chatSystemPrompt: 'Always answer in haiku.' } })

    await user.click(page.getByRole('button', { name: /System prompt.*Custom/ }))
    await user.click(page.getByRole('button', { name: 'Clear' }))

    await expectSettings(view, { chatSystemPrompt: '' })
    await expect
      .element(page.getByRole('textbox', { name: 'System prompt instructions' }))
      .not.toBeInTheDocument()
  })

  it('adds a saved AI prompt from the AI prompts group', async () => {
    const user = userEvent
    const view = await mount()

    await user.click(page.getByRole('button', { name: 'Add prompt' }))
    const sheet = page.getByRole('dialog')
    await user.fill(sheet.getByRole('textbox', { name: 'Label' }), 'Shorten')
    await user.fill(sheet.getByRole('textbox', { name: 'Prompt' }), 'Shorten: {{selectedText}}')
    await user.click(sheet.getByRole('button', { name: 'Add prompt' }))

    await vi.waitFor(() => {
      expect(view.core.settings.get().aiPrompts).toEqual([
        expect.objectContaining({
          label: 'Shorten',
          body: 'Shorten: {{selectedText}}',
          mode: 'replace',
        }),
      ])
    })
  })

  it('edits a saved AI prompt through its row', async () => {
    const user = userEvent
    const saved = {
      id: 'p1',
      label: 'Translate to French',
      body: 'Translate: {{selectedText}}',
      mode: 'replace' as const,
    }
    const view = await mount({ settings: { aiPrompts: [saved] } })

    await user.click(page.getByRole('button', { name: 'Translate to French' }))
    const sheet = page.getByRole('dialog')
    await user.fill(sheet.getByRole('textbox', { name: 'Label' }), 'Translate to German')
    await user.click(sheet.getByRole('button', { name: 'Save' }))

    await vi.waitFor(() => {
      expect(view.core.settings.get().aiPrompts).toEqual([
        { ...saved, label: 'Translate to German' },
      ])
    })
  })

  it('removes a saved AI prompt from the edit sheet', async () => {
    const user = userEvent
    const view = await mount({
      settings: {
        aiPrompts: [{ id: 'p1', label: 'Shorten', body: 'Shorten this.', mode: 'replace' }],
      },
    })

    await user.click(page.getByRole('button', { name: 'Shorten' }))
    await user.click(page.getByRole('dialog').getByRole('button', { name: 'Remove' }))

    await vi.waitFor(() => expect(view.core.settings.get().aiPrompts).toEqual([]))
  })

  it('shows the connected remote and the live plain-language status', async () => {
    await mount()

    await expect.element(page.getByText('alex/notes on GitHub')).toBeVisible()
    await expect.element(page.getByText('Up to date')).toBeVisible()
    // Never git terms.
    await expect.element(page.getByText(/commit|branch|merge|push|pull/i)).not.toBeInTheDocument()
  })

  it('stops syncing through the controller and keeps the GitHub sign-in', async () => {
    const view = await mount()

    await userEvent.click(page.getByRole('button', { name: 'Stop syncing' }))

    await vi.waitFor(() => {
      const methods = view.gitSync.calls().map((call) => call.method)
      expect(methods.filter((method) => method === 'disconnectGraph')).toHaveLength(1)
    })
    expect(view.core.githubAuth.get().connected).toBe(true)
  })

  it('signs in to and out of GitHub from the account group, on any graph', async () => {
    const view = await mount({ gitSync: { phase: 'disconnected' }, githubSignedIn: false })

    await expect.element(page.getByText('Accounts')).toBeVisible()
    await userEvent.click(page.getByRole('button', { name: 'Sign in to GitHub' }))
    await expect.element(page.getByRole('heading', { name: 'Sign in to GitHub' })).toBeVisible()

    await act(() => view.core.githubAuth.save({ kind: 'pat', token: 'ghp_test' }))
    await swipeDrawerClosed()
    await userEvent.click(page.getByRole('button', { name: 'Sign out of GitHub' }))

    await vi.waitFor(() => expect(view.core.githubAuth.get().connected).toBe(false))
    await expect.element(page.getByRole('button', { name: 'Sign in to GitHub' })).toBeVisible()
  })

  it('points a GitHub remote that waits for its sign-in at Accounts', async () => {
    await mount({
      gitSync: {
        phase: 'needsCredential',
        remoteUrl: 'https://github.com/alex/notes.git',
        remote: { kind: 'github', repo: { owner: 'alex', name: 'notes' } },
      },
      githubSignedIn: false,
    })

    await expect.element(page.getByText('alex/notes on GitHub')).toBeVisible()
    await expect.element(page.getByText('Sign-in needed')).toBeVisible()
    await expect.element(page.getByText(/Sign in under Accounts to resume/)).toBeVisible()
    await expect
      .element(page.getByRole('button', { name: 'Connect a repository' }))
      .not.toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'Add sign-in' })).not.toBeInTheDocument()

    await userEvent.click(page.getByRole('button', { name: 'Sign in to GitHub' }))
    await expect.element(page.getByRole('heading', { name: 'Sign in to GitHub' })).toBeVisible()
  })

  it('names a host remote without its user info and adds its sign-in from the sheet', async () => {
    const view = await mount({
      gitSync: {
        phase: 'needsCredential',
        remoteUrl: 'https://alex:s3cret@gitlab.com/alex/notes.git',
        remote: { kind: 'https', origin: 'https://gitlab.com' },
      },
    })

    await expect.element(page.getByText('gitlab.com/alex/notes')).toBeVisible()
    await expect.element(page.getByText(/s3cret/)).not.toBeInTheDocument()
    await expect.element(page.getByText('Sign-in needed')).toBeVisible()
    await expect
      .element(page.getByText('gitlab.com needs a username and an access token or password.'))
      .toBeVisible()

    await userEvent.click(page.getByRole('button', { name: 'Add sign-in' }))
    await expect.element(page.getByRole('heading', { name: 'Update sign-in' })).toBeVisible()
    await expect
      .element(page.getByLabelText('Repository address'))
      .toHaveValue('https://gitlab.com/alex/notes.git')
    await userEvent.fill(page.getByLabelText('Username'), 'alex')
    await userEvent.fill(page.getByLabelText('Access token or password'), 'glpat-1')
    await userEvent.click(page.getByRole('button', { name: 'Update sign-in', exact: true }))

    await vi.waitFor(() => {
      return expect(view.gitHostConnector.calls()).toEqual([
        { method: 'updateGitHostSignIn', username: 'alex', token: 'glpat-1' },
      ])
    })
    await expect
      .element(page.getByRole('heading', { name: 'Update sign-in' }))
      .not.toBeInTheDocument()
  })

  it('stops syncing a host remote and keeps its sign-in', async () => {
    const view = await mount({
      gitSync: {
        phase: 'connected',
        remoteUrl: 'https://gitlab.com/alex/notes.git',
        remote: { kind: 'https', origin: 'https://gitlab.com' },
        isPrimaryChannel: true,
        status: { state: 'idle' },
      },
    })
    await view.core.gitHostCredentials.save('https://gitlab.com', {
      username: 'alex',
      secret: 'glpat-1',
    })

    await userEvent.click(page.getByRole('button', { name: 'Stop syncing' }))

    await vi.waitFor(() => {
      const methods = view.gitSync.calls().map((call) => call.method)
      expect(methods.filter((method) => method === 'disconnectGraph')).toHaveLength(1)
    })
    expect(await view.core.gitHostCredentials.load('https://gitlab.com')).toEqual({
      origin: 'https://gitlab.com',
      username: 'alex',
      secret: 'glpat-1',
    })
    expect(view.core.githubAuth.get().connected).toBe(true)
  })

  it('offers to update the sign-in of a host remote the host refused', async () => {
    await mount({
      gitSync: {
        phase: 'connected',
        remoteUrl: 'https://gitlab.com/alex/notes.git',
        remote: { kind: 'https', origin: 'https://gitlab.com' },
        isPrimaryChannel: true,
        status: { state: 'error', errorKind: 'auth', message: 'the host rejected the sign-in' },
      },
    })

    await userEvent.click(page.getByRole('button', { name: 'Update sign-in' }))
    await expect.element(page.getByRole('heading', { name: 'Update sign-in' })).toBeVisible()
    await expect
      .element(page.getByLabelText('Repository address'))
      .toHaveValue('https://gitlab.com/alex/notes.git')
  })

  it('shows a GitHub sign-out that failed under Accounts', async () => {
    const view = await mount({ gitSync: { phase: 'disconnected' } })
    vi.spyOn(view.core.githubAuth, 'clear').mockRejectedValueOnce(new Error('Keychain denied'))

    await userEvent.click(page.getByRole('button', { name: 'Sign out of GitHub' }))

    await expect.element(page.getByText('Keychain denied')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Sign out of GitHub' })).toBeVisible()
  })

  it('shows a log share that failed under Feedback', async () => {
    const view = await mount({ ios: true })
    vi.spyOn(view.core.diagnostics, 'shareLogs').mockRejectedValueOnce(
      new Error('no window presents the share sheet'),
    )

    await userEvent.click(page.getByRole('button', { name: 'Share logs' }))

    await expect.element(page.getByText('no window presents the share sheet')).toBeVisible()
  })

  it('asks for Keep Downloaded while a note download stalls', async () => {
    const root = '/private/var/mobile/Library/Mobile Documents/iCloud~app/Documents/Field Notes'
    const view = await mount({ ios: true, root })
    view.core.icloudNative.setFirstPending(`${root}/notes/a.md`)
    await act(() => view.core.clock.advance(10 * 60_000))

    await expect.element(page.getByText(/touch and hold the Field Notes folder/)).toBeVisible()
    view.appServices.opener.failWith(new Error('no app opens the URL'))
    await userEvent.click(page.getByRole('button', { name: 'Open Files' }))
    await expect.element(page.getByText(/could not open the Files app/)).toBeVisible()

    await userEvent.click(page.getByRole('button', { name: 'I’ve Set This Up' }))
    await expect.element(page.getByRole('button', { name: 'Open Files' })).not.toBeInTheDocument()
  })

  it('offers no sign-in for a plain-HTTP remote', async () => {
    await mount({
      gitSync: {
        phase: 'needsCredential',
        remoteUrl: 'http://gitea.local/alex/notes.git',
        remote: { kind: 'https', origin: 'http://gitea.local' },
      },
    })

    await expect.element(page.getByText(/does not send sign-ins over plain http/)).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Add sign-in' })).not.toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'Stop syncing' })).toBeVisible()
  })

  it('connects a repository through one door: GitHub', async () => {
    await mount({ storageKind: 'local', gitSync: { phase: 'disconnected' } })

    await expect
      .element(page.getByText('Sync notes with Reflect on your other devices.'))
      .toBeVisible()
    await userEvent.click(page.getByRole('button', { name: 'Connect a repository' }))
    await expect.element(page.getByText('Where is the repository?')).toBeVisible()
    await userEvent.click(page.getByRole('button', { name: /^GitHub/ }))
    await expect.element(page.getByRole('heading', { name: 'Connect GitHub' })).toBeVisible()
  })

  it('connects a repository through one door: another host', async () => {
    const view = await mount({ storageKind: 'local', gitSync: { phase: 'disconnected' } })

    await userEvent.click(page.getByRole('button', { name: 'Connect a repository' }))
    await userEvent.click(page.getByRole('button', { name: 'Other host' }))
    await expect.element(page.getByRole('heading', { name: 'Other host' })).toBeVisible()
    await userEvent.fill(
      page.getByLabelText('Repository address'),
      'https://gitlab.com/alex/notes.git',
    )
    await userEvent.fill(page.getByLabelText('Username'), 'alex')
    await userEvent.fill(page.getByLabelText('Access token or password'), 'glpat-1')
    await userEvent.click(page.getByRole('button', { name: 'Connect', exact: true }))

    await vi.waitFor(() => {
      return expect(view.gitHostConnector.calls()).toEqual([
        {
          method: 'connectGitHost',
          remoteUrl: 'https://gitlab.com/alex/notes.git',
          username: 'alex',
          token: 'glpat-1',
        },
      ])
    })
  })

  it('hides the connect row once the local graph is connected', async () => {
    await mount({ storageKind: 'local' })

    await expect.element(page.getByText('alex/notes on GitHub')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Stop syncing' })).toBeVisible()
    await expect
      .element(page.getByRole('button', { name: 'Connect a repository' }))
      .not.toBeInTheDocument()
  })

  it('never offers connect for iCloud graphs — they sync through the container', async () => {
    await mount({ gitSync: { phase: 'disconnected' } })

    await expect
      .element(page.getByRole('button', { name: 'Connect a repository' }))
      .not.toBeInTheDocument()
    await expect.element(page.getByText('Git repository')).not.toBeInTheDocument()
  })

  it('waits out the loading phase — no connect row that could flash', async () => {
    await mount({ storageKind: 'local', gitSync: { phase: 'loading' } })

    await expect
      .element(page.getByRole('button', { name: 'Connect a repository' }))
      .not.toBeInTheDocument()
    await expect.element(page.getByText('Git repository')).not.toBeInTheDocument()
  })

  it('degrades to the local groups where no sync lifecycle is mounted', async () => {
    await mount({ gitSync: null })

    await expect.element(page.getByText('Field Notes')).toBeVisible()
    await expect.element(page.getByText('1.2.3')).toBeVisible()
    await expect.element(page.getByText('2', { exact: true })).toBeVisible() // the note count
    await expect.element(page.getByText('Up to date')).not.toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'Stop syncing' })).not.toBeInTheDocument()
  })
})

describe('MobileSettings subscription', () => {
  it('simulates a paywall phase from the debug group on a TestFlight install', async () => {
    const view = await mount({ ios: true })
    const version = page.getByText('Version', { exact: true })
    await expect.element(version).toBeVisible()
    const row = version.element()
    if (!(row instanceof HTMLElement)) {
      throw new TypeError('The version row is not an HTML element.')
    }

    for (let i = 0; i < 10; i++) {
      await act(() => {
        row.click()
      })
    }
    const phase = page.getByRole('combobox', { name: 'Paywall' })
    await userEvent.selectOptions(phase, 'Required')

    expect(view.core.mobile.paywall.phaseOverride.get()).toBe('required')
    await expect.element(phase).toHaveValue('required')
  })

  it('offers Subscribe until a plan is active', async () => {
    await mount({ ios: true })

    await expect.element(page.getByText('Not subscribed')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Subscribe' })).toBeVisible()
    await expect
      .element(page.getByRole('button', { name: 'Manage Subscription' }))
      .not.toBeInTheDocument()
  })

  it('names an App Store plan and opens its management page', async () => {
    const view = await mount({
      ios: true,
      subscription: createTestSubscriptionService({ value: 'yearly' }),
    })

    await expect.element(page.getByText('Yearly')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Subscribe' })).not.toBeInTheDocument()
    await userEvent.click(page.getByRole('button', { name: 'Manage Subscription' }))
    expect(view.appServices.opener.openedUrls()).toContain(
      'https://apps.apple.com/account/subscriptions',
    )
  })

  it('restores through the App Store and says when nothing was found', async () => {
    const view = await mount({ ios: true })

    await userEvent.click(page.getByRole('button', { name: 'Restore Purchases' }))

    await expect
      .element(page.getByText('No previous purchase found for this Apple account.'))
      .toBeVisible()
    expect(view.appStore.calls()).toContain('sync')
  })

  it('redeems a code through the App Store’s offer code sheet', async () => {
    const view = await mount({ ios: true })

    await userEvent.click(page.getByRole('button', { name: 'Redeem Code' }))

    await vi.waitFor(() => {
      expect(view.appStore.calls()).toContain('presentOfferCodeRedeemSheet')
    })
  })

  it('keeps a restore that fails after a redeem started from replacing the message', async () => {
    const view = await mount({ ios: true })
    const pendingSync = Promise.withResolvers<void>()
    vi.spyOn(view.appStore, 'sync').mockImplementation(() => pendingSync.promise)

    await userEvent.click(page.getByRole('button', { name: 'Restore Purchases' }))
    await expect.element(page.getByRole('button', { name: 'Restore Purchases' })).toBeDisabled()
    await userEvent.click(page.getByRole('button', { name: 'Redeem Code' }))
    pendingSync.reject(new Error('offline'))

    // The redeem waits for the restore in the shared IAP scope.
    await vi.waitFor(() => {
      expect(view.appStore.calls()).toContain('presentOfferCodeRedeemSheet')
    })
    await expect.element(page.getByRole('button', { name: 'Redeem Code' })).not.toBeDisabled()
    await expect.element(page.getByRole('button', { name: 'Restore Purchases' })).not.toBeDisabled()
    expect(page.getByText(/Restore failed/).query()).toBeNull()
  })

  it('opens the terms of use', async () => {
    const view = await mount({ ios: true })

    await userEvent.click(page.getByRole('button', { name: 'Terms of Use' }))

    expect(view.appServices.opener.openedUrls()).toContain(TERMS_OF_USE_URL)
  })

  it('names a Reflect Classic grant and removes its verification', async () => {
    const classicAccess = createTestClassicAccessService({
      access: {
        token: 'classic-token',
        email: 'alex@example.com',
        expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
        checkedAt: Date.now(),
      },
      active: true,
      isLoading: false,
    })
    await mount({ ios: true, classicAccess })

    await expect.element(page.getByText(/Reflect Classic, until /)).toBeVisible()
    await expect.element(page.getByText('alex@example.com')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Subscribe' })).not.toBeInTheDocument()
    await userEvent.click(page.getByRole('button', { name: 'Remove Reflect Classic Verification' }))

    await vi.waitFor(() => expect(classicAccess.calls()).toContain('signOut'))
    // The grant is gone, so the group offers the paywall again.
    await expect.element(page.getByText('Not subscribed')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Subscribe' })).toBeVisible()
    await expect.element(page.getByText('alex@example.com')).not.toBeInTheDocument()
    await expect
      .element(page.getByRole('button', { name: 'Remove Reflect Classic Verification' }))
      .not.toBeInTheDocument()
  })
})
