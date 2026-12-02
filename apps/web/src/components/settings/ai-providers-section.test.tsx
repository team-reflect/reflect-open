import { page, userEvent, type Locator } from 'vitest/browser'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AppError,
  localCliConfigId,
  settingsSchema,
  type HostedAiProviderConfig,
  type LocalCliStatus,
  type Settings,
} from '@reflect/core'
import {
  createTestDatabaseService,
  createTestCoreServices,
  createTestLocalCliService,
  createTestPlatformService,
  createTestSecretStoreService,
  createTestSettingsService,
  type TestAiKeyValidationService,
  type TestLocalCliService,
  type TestPlatformOptions,
  type TestSecretStoreService,
  type TestSettingsService,
} from '@reflect/core/testing'
import { expectLocatorToHaveCount } from '@/test-utils/expect.ts'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { AiProvidersSection } from './ai-providers-section.tsx'
import { sleep } from '@ocavue/utils'

// The dialog verifies keys through the key validation service; the default
// per-test behavior is "key accepted".
let keyValidation: TestAiKeyValidationService

let stored: Partial<Settings>
let settings: TestSettingsService
let secrets: TestSecretStoreService
let localCli: TestLocalCliService
let failSecretSet: boolean
let failLoad: boolean

interface RenderSectionOptions {
  localCli?: TestLocalCliService
  platform?: TestPlatformOptions
}

async function renderSection(options?: RenderSectionOptions): Promise<void> {
  settings = createTestSettingsService(stored)
  if (failLoad) {
    settings.failLoad()
  }
  localCli = options?.localCli ?? createTestLocalCliService()
  const core = createTestCoreServices({
    database: createTestDatabaseService(),
    settings,
    secretStore: secrets,
    localCli,
    platform: createTestPlatformService(options?.platform),
  })
  keyValidation = core.aiKeyValidation
  await renderInApp(<AiProvidersSection />, { core, servicesOnly: true })
}

/**
 * The documents the settings service persisted, oldest first.
 */
function saved(): Settings[] {
  return settings.saves()
}

/** The most recently persisted document, parsed. */
function lastSavedDoc(): Settings {
  return settingsSchema.parse(saved().at(-1))
}

function entry(overrides: Partial<HostedAiProviderConfig>): HostedAiProviderConfig {
  return {
    id: 'id',
    provider: 'anthropic',
    model: 'claude-opus-4-8',
    keyHint: 'wxyz1',
    ...overrides,
  }
}

/** Two configured entries with 'a' as the default. */
function twoStoredModels(): Partial<Settings> {
  return {
    aiProviders: [
      entry({ id: 'a' }),
      entry({ id: 'b', provider: 'openai', model: 'gpt-5.5', keyHint: 'abcd2' }),
    ],
    defaultAiProviderId: 'a',
  }
}

async function openDialog(): Promise<Locator> {
  await page.getByRole('button', { name: /add provider/i }).click()
  return page.getByRole('dialog', { name: 'Add AI provider' })
}

beforeEach(() => {
  stored = {}
  secrets = createTestSecretStoreService()
  const set = secrets.set.bind(secrets)
  vi.spyOn(secrets, 'set').mockImplementation(async (name, value) => {
    if (failSecretSet) {
      throw new AppError('io', 'keychain locked')
    }
    await set(name, value)
  })
  failSecretSet = false
  failLoad = false
})

describe('AiProvidersSection', () => {
  it('lists configured providers with their key hint and default badge', async () => {
    stored = twoStoredModels()
    await renderSection()

    await expect.element(page.getByText('Anthropic')).toBeInTheDocument()
    await expect.element(page.getByText('OpenAI')).toBeInTheDocument()
    await expect
      .element(page.getByRole('combobox', { name: 'Default model for Anthropic' }))
      .toMatchTextContent(/Claude Opus 4\.8/)
    await expect
      .element(page.getByRole('combobox', { name: 'Default model for OpenAI' }))
      .toMatchTextContent(/GPT-5\.5/)
    await expect.element(page.getByText(/wxyz1/)).toBeInTheDocument()
    await expect.element(page.getByText(/abcd2/)).toBeInTheDocument()
    await expect.element(page.getByText('Default', { exact: true })).toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'Make default' })).toBeInTheDocument()
  })

  it('adds a model: key verified, then keychain + settings entry', async () => {
    await renderSection()
    await expect.element(page.getByText(/No AI providers configured/)).toBeInTheDocument()

    const dialog = await openDialog()
    // Options render in a portal, so they're queried from the page.
    await dialog.getByRole('combobox', { name: 'Provider' }).click()
    await page.getByRole('option', { name: 'Anthropic' }).click()
    await dialog.getByRole('combobox', { name: 'Default model' }).click()
    await page.getByRole('option', { name: /Claude Sonnet 5\.5/ }).click()
    await dialog.getByLabelText('API key').fill('sk-ant-test-wxyz1')
    await dialog.getByRole('button', { name: 'Add provider' }).click()

    await vi.waitFor(() => expect(saved()).toHaveLength(1))
    const doc = lastSavedDoc()
    const [added] = doc.aiProviders
    expect(added).toMatchObject({
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
      keyHint: 'wxyz1',
    })
    // The first entry becomes the default automatically.
    expect(doc.defaultAiProviderId).toBe(added!.id)
    // The key was verified against the provider before being stored.
    expect(keyValidation.calls()).toEqual([
      { provider: 'anthropic', apiKey: 'sk-ant-test-wxyz1', baseUrl: undefined },
    ])
    // The full key reached the keychain (and only the keychain).
    expect(secrets.snapshot()[`ai-api-key:${added!.id}`]).toBe('sk-ant-test-wxyz1')
    expect(JSON.stringify(saved())).not.toContain('sk-ant-test-wxyz1')
    await expectLocatorToHaveCount(page.getByRole('dialog'), 0)
  })

  it('offers OpenRouter in the provider picker', async () => {
    await renderSection()
    await expect.element(page.getByText(/No AI providers configured/)).toBeInTheDocument()

    const dialog = await openDialog()
    await dialog.getByRole('combobox', { name: 'Provider' }).click()

    await expect.element(page.getByRole('option', { name: 'OpenRouter' })).toBeInTheDocument()
    await expect
      .element(page.getByRole('option', { name: 'OpenAI-compatible' }))
      .toBeInTheDocument()
  })

  it('adds an OpenAI-compatible endpoint without storing an empty key', async () => {
    await renderSection()
    await expect.element(page.getByText(/No AI providers configured/)).toBeInTheDocument()

    const dialog = await openDialog()
    await dialog.getByRole('combobox', { name: 'Provider' }).click()
    await page.getByRole('option', { name: 'OpenAI-compatible' }).click()
    await dialog.getByLabelText('Endpoint base URL').fill('http://localhost:1234/v1/')
    await dialog.getByLabelText('Default model').fill('llama-local')
    await dialog.getByRole('button', { name: 'Add provider' }).click()

    await vi.waitFor(() => expect(saved()).toHaveLength(1))
    const doc = lastSavedDoc()
    const [added] = doc.aiProviders
    expect(added).toMatchObject({
      provider: 'openai-compatible',
      model: 'llama-local',
      baseUrl: 'http://localhost:1234/v1',
      keyHint: '',
    })
    expect(keyValidation.calls()).toEqual([
      { provider: 'openai-compatible', apiKey: '', baseUrl: 'http://localhost:1234/v1' },
    ])
    expect(secrets.snapshot()).toEqual({})
    expect(JSON.stringify(saved())).not.toContain('localhost:1234/v1/')
    await expectLocatorToHaveCount(page.getByRole('dialog'), 0)
  })

  it('rejects a key the provider turns down, storing nothing', async () => {
    await renderSection()
    keyValidation.setResult('invalid')
    await expect.element(page.getByText(/No AI providers configured/)).toBeInTheDocument()

    const dialog = await openDialog()
    await dialog.getByLabelText('API key').fill('sk-typo')
    await dialog.getByRole('button', { name: 'Add provider' }).click()

    await expect.element(dialog.getByRole('alert')).toMatchTextContent(/rejected this API key/i)
    expect(secrets.snapshot()).toEqual({})
    expect(saved()).toEqual([])
  })

  it('offers save-anyway when the provider cannot be reached', async () => {
    await renderSection()
    keyValidation.setResult('unreachable')
    await expect.element(page.getByText(/No AI providers configured/)).toBeInTheDocument()

    const dialog = await openDialog()
    await dialog.getByLabelText('API key').fill('sk-offline-key')
    await dialog.getByRole('button', { name: 'Add provider' }).click()

    // First submit downgrades to an explicit unverified save, not a block.
    await expect.element(dialog.getByRole('alert')).toMatchTextContent(/reach OpenAI/)
    expect(saved()).toEqual([])

    await dialog.getByRole('button', { name: 'Save anyway' }).click()
    await vi.waitFor(() => expect(saved()).toHaveLength(1))
    expect(Object.keys(secrets.snapshot())).toHaveLength(1)
    await expectLocatorToHaveCount(page.getByRole('dialog'), 0)
  })

  it('a failed keychain write keeps the dialog open and persists nothing', async () => {
    await renderSection()
    await expect.element(page.getByText(/No AI providers configured/)).toBeInTheDocument()
    failSecretSet = true

    const dialog = await openDialog()
    await dialog.getByLabelText('API key').fill('sk-test')
    await dialog.getByRole('button', { name: 'Add provider' }).click()

    await expect.element(dialog.getByRole('alert')).toMatchTextContent(/^keychain locked$/)
    await expect.element(page.getByRole('dialog')).toBeInTheDocument()
    expect(saved()).toEqual([])
    expect(secrets.snapshot()).toEqual({})
  })

  it('refuses to add when the settings store failed to load (no orphaned key)', async () => {
    failLoad = true
    await renderSection()
    await expect.element(page.getByText(/No AI providers configured/)).toBeInTheDocument()

    const dialog = await openDialog()
    await dialog.getByLabelText('API key').fill('sk-test')
    await dialog.getByRole('button', { name: 'Add provider' }).click()

    // A session-only entry would vanish on restart, stranding the key in the
    // keychain with no UI to delete it — so the key must never be stored.
    await expect.element(dialog.getByRole('alert')).toMatchTextContent(/could not be loaded/i)
    expect(secrets.snapshot()).toEqual({})
    expect(saved()).toEqual([])
  })

  it('removes a model, deletes its secret, and promotes the next default', async () => {
    stored = twoStoredModels()
    await secrets.set('ai-api-key:a', 'sk-a')
    await renderSection()
    await expect.element(page.getByText('Anthropic')).toBeInTheDocument()

    await page.getByRole('button', { name: 'Remove Anthropic — Claude Opus 4.8' }).click()

    await vi.waitFor(() => {
      expect(lastSavedDoc()).toMatchObject({
        aiProviders: [entry({ id: 'b', provider: 'openai', model: 'gpt-5.5', keyHint: 'abcd2' })],
        defaultAiProviderId: 'b',
      })
    })
    expect(secrets.snapshot()).not.toHaveProperty('ai-api-key:a')
  })

  it('overlapping removes both land instead of clobbering each other', async () => {
    stored = twoStoredModels()
    await secrets.set('ai-api-key:a', 'sk-a')
    await secrets.set('ai-api-key:b', 'sk-b')
    await renderSection()
    await expect.element(page.getByText('Anthropic')).toBeInTheDocument()

    // Both removes fire in the same tick; each suspends on its keychain
    // delete, so each settings update applies after the other's snapshot
    // went stale. A snapshot-based write would leave one row behind with
    // its key already gone from the keychain.
    ;(
      page
        .getByRole('button', { name: 'Remove Anthropic — Claude Opus 4.8' })
        .element() as HTMLElement
    ).click()
    ;(
      page.getByRole('button', { name: 'Remove OpenAI — GPT-5.5' }).element() as HTMLElement
    ).click()

    await vi.waitFor(() => {
      expect(lastSavedDoc()).toMatchObject({ aiProviders: [], defaultAiProviderId: null })
    })
    expect(secrets.snapshot()).toEqual({})
  })

  it('make default moves the id', async () => {
    stored = twoStoredModels()
    await renderSection()
    await expect.element(page.getByRole('button', { name: 'Make default' })).toBeInTheDocument()

    await page.getByRole('button', { name: 'Make default' }).click()

    await vi.waitFor(() => expect(lastSavedDoc().defaultAiProviderId).toBe('b'))
    expect(lastSavedDoc().aiProviders).toHaveLength(2)
  })

  it('changes a configured provider default model without replacing its key', async () => {
    stored = twoStoredModels()
    await secrets.set('ai-api-key:b', 'sk-openai-secret')
    await renderSection()

    await page.getByRole('combobox', { name: 'Default model for OpenAI' }).click()
    await page.getByRole('option', { name: /GPT-5\.4 mini/ }).click()

    await vi.waitFor(() => {
      expect(lastSavedDoc().aiProviders).toContainEqual(
        entry({ id: 'b', provider: 'openai', model: 'gpt-5.4-mini', keyHint: 'abcd2' }),
      )
    })
    expect(secrets.snapshot()['ai-api-key:b']).toBe('sk-openai-secret')
  })

  it('takes a typed custom model id with Enter and reopens with an empty search', async () => {
    stored = twoStoredModels()
    await renderSection()

    const trigger = page.getByRole('combobox', { name: 'Default model for OpenAI' })
    await trigger.click()
    await page.getByPlaceholder('Search or type a model name…').fill('gpt-local-test')
    await expect.element(page.getByText('to use “gpt-local-test”')).toBeInTheDocument()
    await userEvent.keyboard('{Enter}')

    await vi.waitFor(() => {
      expect(lastSavedDoc().aiProviders).toContainEqual(
        entry({ id: 'b', provider: 'openai', model: 'gpt-local-test', keyHint: 'abcd2' }),
      )
    })
    await trigger.click()
    await expect.element(page.getByPlaceholder('Search or type a model name…')).toHaveValue('')
  })

  it('does not take a partial search as a custom id after the pointer leaves the list', async () => {
    stored = twoStoredModels()
    await renderSection()

    await page.getByRole('combobox', { name: 'Default model for OpenAI' }).click()
    const search = page.getByPlaceholder('Search or type a model name…')
    await search.fill('gpt')
    await page.getByRole('option', { name: /GPT-5\.4 mini/ }).hover()
    await search.hover()
    await userEvent.keyboard('{Enter}')
    await sleep(100)

    expect(saved()).toHaveLength(0)
  })

  it('finds a model by its id as well as its label', async () => {
    stored = twoStoredModels()
    await renderSection()

    await page.getByRole('combobox', { name: 'Default model for OpenAI' }).click()
    await page.getByPlaceholder('Search or type a model name…').fill('gpt-5.4-mini')
    await userEvent.keyboard('{Enter}')

    await vi.waitFor(() => {
      expect(lastSavedDoc().aiProviders).toContainEqual(
        entry({ id: 'b', provider: 'openai', model: 'gpt-5.4-mini', keyHint: 'abcd2' }),
      )
    })
  })

  it('traps Tab inside the dialog', async () => {
    await renderSection()
    await expect.element(page.getByText(/No AI providers configured/)).toBeInTheDocument()

    const dialog = await openDialog()
    const submitButton = dialog.getByRole('button', { name: 'Add provider' })
    submitButton.element().focus()
    await userEvent.keyboard('{Tab}')

    // From the last control, Tab wraps to the first instead of escaping
    // into the settings page behind the modal. Base UI traps by letting Tab
    // land on a sentinel guard span for a beat, then teleporting focus to
    // the wrap target — poll for the settled state, not the interim one
    // (WebKit reliably exposes the interim beat).
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(
        dialog.getByLabelText('Provider', { exact: true }).element(),
      )
    })
  })

  it('returns focus to the opener when the dialog closes', async () => {
    await renderSection()
    await expect.element(page.getByText(/No AI providers configured/)).toBeInTheDocument()

    // WebKit does not focus buttons on click, so anchor focus explicitly:
    // both engines then open the dialog with the opener as the previously
    // focused element, which Base UI restores after the popup unmounts.
    const opener = page.getByRole('button', { name: /add provider/i })
    opener.element().focus()
    const dialog = await openDialog()

    await dialog.getByRole('button', { name: 'Cancel' }).click()
    // The restore runs in a microtask after the popup unmounts; poll for it.
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(opener.element())
    })
  })

  it('falls back to the first entry when the default id dangles', async () => {
    stored = { ...twoStoredModels(), defaultAiProviderId: 'gone' }
    await renderSection()

    await expect.element(page.getByText('Default', { exact: true })).toBeInTheDocument()
    // The badge lands on the first row; the second still offers "Make default".
    await expect.element(page.getByRole('button', { name: 'Make default' })).toBeInTheDocument()
  })
})

function cliStatus(
  overrides: Partial<LocalCliStatus> & Pick<LocalCliStatus, 'provider'>,
): LocalCliStatus {
  return {
    installed: true,
    authenticated: true,
    binaryPath: `/usr/local/bin/${overrides.provider}`,
    authMethod: null,
    subscriptionLabel: null,
    models: [],
    ...overrides,
  }
}

describe('AiProvidersSection local AI CLIs', () => {
  it('displays signed-in Claude Code & Codex on macOS, switches default, updates models, refreshes, and toggles off', async () => {
    const cliService = createTestLocalCliService({
      status: 'ready',
      clis: [
        cliStatus({
          provider: 'claude-code',
          subscriptionLabel: 'Claude Max',
          authMethod: 'claude.ai',
        }),
        cliStatus({
          provider: 'codex',
          authMethod: 'ChatGPT',
          models: ['gpt-5.4-codex'],
        }),
      ],
    })
    await renderSection({ localCli: cliService })

    await expect
      .element(page.getByText('Add an API key to override or use alongside local CLIs.'))
      .toBeInTheDocument()
    await expect.element(page.getByText('Claude Code', { exact: true })).toBeInTheDocument()
    await expect.element(page.getByText('Signed in · Claude Max')).toBeInTheDocument()
    await expect.element(page.getByText('Codex CLI', { exact: true })).toBeInTheDocument()
    await expect.element(page.getByText('Signed in · ChatGPT')).toBeInTheDocument()
    // Never expose raw binary paths in the UI.
    expect(document.body.textContent).not.toContain('/usr/local/bin/')

    // Claude Code is Default out of the box; Codex offers "Make default".
    const claudeRow = page.getByText('Claude Code', { exact: true }).element().closest('.grid')
    const codexRow = page.getByText('Codex CLI', { exact: true }).element().closest('.grid')
    expect(claudeRow?.textContent).toContain('Default')
    expect(codexRow?.textContent).toContain('Make default')
    const makeDefaultButton = page.getByRole('button', { name: 'Make default' })
    await expectLocatorToHaveCount(makeDefaultButton, 1)

    await makeDefaultButton.click()
    await vi.waitFor(() => {
      expect(lastSavedDoc().defaultAiProviderId).toBe(localCliConfigId('codex'))
    })
    await vi.waitFor(() => {
      expect(claudeRow?.textContent).toContain('Make default')
      expect(codexRow?.textContent).not.toContain('Make default')
    })

    // Changing a CLI model persists to `localCliModels`, including dynamically discovered models.
    await page.getByRole('combobox', { name: 'Default model for Codex CLI' }).click()
    await page.getByRole('option', { name: /gpt-5\.4-codex/ }).click()
    await vi.waitFor(() => {
      expect(lastSavedDoc().localCliModels).toEqual({ codex: 'gpt-5.4-codex' })
    })

    // Clicking Re-detect triggers `localCli.refresh()`.
    await page.getByRole('button', { name: 'Re-detect local CLIs' }).click()
    expect(cliService.refreshCalls()).toBe(1)

    // Toggling off hides local CLIs and restores the standard empty-state copy.
    const toggle = page.getByRole('switch', { name: 'Use local AI CLIs' })
    await expect.element(toggle).toHaveAttribute('aria-checked', 'true')
    await toggle.click()
    await vi.waitFor(() => {
      expect(lastSavedDoc().localCliEnabled).toBe(false)
    })
    await expect.element(page.getByText(/No AI providers configured/)).toBeInTheDocument()
    expect(page.getByText('Signed in · Claude Max').query()).toBeNull()
  })

  it('shows a sign-in hint without Make default for installed-but-signed-out CLIs', async () => {
    const cliService = createTestLocalCliService({
      status: 'ready',
      clis: [
        cliStatus({
          provider: 'gemini-cli',
          installed: true,
          authenticated: false,
        }),
      ],
    })
    await renderSection({ localCli: cliService })

    await expect.element(page.getByText('Gemini CLI', { exact: true })).toBeInTheDocument()
    await expect.element(page.getByText('Installed · Not signed in')).toBeInTheDocument()
    await expect.element(page.getByText(/Run gemini in Terminal to sign in/)).toBeInTheDocument()
    expect(page.getByRole('button', { name: 'Make default' }).query()).toBeNull()
  })

  it('shows detecting state and disables re-detect while scanning with no cached CLIs', async () => {
    const cliService = createTestLocalCliService({ status: 'detecting', clis: [] })
    await renderSection({ localCli: cliService })

    await expect.element(page.getByText('Checking for local CLIs…')).toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'Re-detect local CLIs' })).toBeDisabled()
  })

  it('shows both API key and signed-in CLI, lets default switch between them, and excludes CLIs from Add provider', async () => {
    stored = {
      aiProviders: [entry({ id: 'a' })],
      defaultAiProviderId: 'a',
    }
    const cliService = createTestLocalCliService({
      status: 'ready',
      clis: [
        cliStatus({
          provider: 'claude-code',
          subscriptionLabel: 'Claude Pro',
        }),
      ],
    })
    await renderSection({ localCli: cliService })

    await expect.element(page.getByText('Anthropic', { exact: true })).toBeInTheDocument()
    await expect.element(page.getByText('Claude Code', { exact: true })).toBeInTheDocument()
    const anthropicRow = page.getByText('Anthropic', { exact: true }).element().closest('.grid')
    const claudeRow = page.getByText('Claude Code', { exact: true }).element().closest('.grid')
    expect(anthropicRow?.textContent).toContain('Default')
    expect(claudeRow?.textContent).toContain('Make default')

    // Switch default from API key to Claude Code CLI.
    await page.getByRole('button', { name: 'Make default' }).click()
    await vi.waitFor(() => {
      expect(lastSavedDoc().defaultAiProviderId).toBe(localCliConfigId('claude-code'))
    })
    await vi.waitFor(() => {
      expect(anthropicRow?.textContent).toContain('Make default')
      expect(claudeRow?.textContent).not.toContain('Make default')
    })

    // Switch default back to the API key provider.
    await page.getByRole('button', { name: 'Make default' }).click()
    await vi.waitFor(() => {
      expect(lastSavedDoc().defaultAiProviderId).toBe('a')
    })

    // Add provider dialog only offers manual API-key providers, never local CLIs.
    const dialog = await openDialog()
    await dialog.getByRole('combobox', { name: 'Provider' }).click()
    await expect
      .element(page.getByRole('option', { name: 'OpenAI', exact: true }))
      .toBeInTheDocument()
    await expect
      .element(page.getByRole('option', { name: 'Anthropic', exact: true }))
      .toBeInTheDocument()
    expect(page.getByRole('option', { name: 'Claude Code' }).query()).toBeNull()
    expect(page.getByRole('option', { name: 'Codex CLI' }).query()).toBeNull()
    expect(page.getByRole('option', { name: 'Gemini CLI' }).query()).toBeNull()
  })

  it('allows unchecking default when adding the first API key alongside an active local CLI', async () => {
    const cliService = createTestLocalCliService({
      status: 'ready',
      clis: [cliStatus({ provider: 'claude-code', subscriptionLabel: 'Claude Max' })],
    })
    await renderSection({ localCli: cliService })

    const dialog = await openDialog()
    const defaultCheckbox = dialog.getByRole('checkbox', { name: 'Use as the default provider' })
    await expect.element(defaultCheckbox).toBeEnabled()
    await expect.element(defaultCheckbox).toBeChecked()
    await defaultCheckbox.click()
    await expect.element(defaultCheckbox).not.toBeChecked()

    await dialog.getByLabelText('API key').fill('sk-openai-transcribe')
    await dialog.getByRole('button', { name: 'Add provider' }).click()

    await vi.waitFor(() => expect(saved()).toHaveLength(1))
    expect(lastSavedDoc().defaultAiProviderId).toBe(localCliConfigId('claude-code'))
    expect(lastSavedDoc().aiProviders).toHaveLength(1)
  })

  it('does not render the Local AI CLIs section on non-macOS platforms', async () => {
    const cliService = createTestLocalCliService({
      status: 'ready',
      clis: [cliStatus({ provider: 'claude-code', subscriptionLabel: 'Claude Max' })],
    })
    await renderSection({
      localCli: cliService,
      platform: { buildPlatform: 'linux', isMacosDesktop: false, isApplePlatform: false },
    })

    await expect.element(page.getByText(/No AI providers configured/)).toBeInTheDocument()
    expect(page.getByText('Local AI CLIs').query()).toBeNull()
    expect(page.getByRole('switch', { name: 'Use local AI CLIs' }).query()).toBeNull()
  })
})
