import { page } from 'vitest/browser'
import { describe, expect, it, vi } from 'vitest'
import type { Settings } from '@reflect/core'
import {
  createTestCoreServices,
  createTestDatabaseService,
  createTestLocalCliService,
} from '@reflect/core/testing'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { DescribeAssetsField } from './describe-assets-field.tsx'

const PROVIDER = {
  id: 'cfg',
  provider: 'anthropic' as const,
  model: 'claude-opus-4-8',
  keyHint: 'wxyz1',
}

async function renderField(settings?: Partial<Settings>) {
  const { core } = await renderInApp(<DescribeAssetsField />, {
    graph: { generation: 5 },
    settings: {
      describeAssets: true,
      aiProviders: [PROVIDER],
      defaultAiProviderId: 'cfg',
      ...settings,
    },
  })
  return { core, backfill: vi.spyOn(core.assetDescription, 'backfillVisibly') }
}

describe('DescribeAssetsField', () => {
  it('reflects and toggles the automatic OCR setting', async () => {
    const { core } = await renderField()
    const toggle = page.getByRole('switch', { name: /ocr new assets automatically/i })
    await expect.element(toggle).toHaveAttribute('aria-checked', 'true')
    await toggle.click()
    await vi.waitFor(() => expect(core.settings.get().describeAssets).toBe(false))
  })

  it('disables the backfill until an AI provider is configured', async () => {
    await renderField({ aiProviders: [], defaultAiProviderId: null })
    await expect.element(page.getByRole('button', { name: /scan existing files/i })).toBeDisabled()
    await expect.element(page.getByText(/add an ai provider to enable this/i)).toBeInTheDocument()
  })

  it('confirms the cost before running the backfill, then runs it', async () => {
    const { backfill } = await renderField()
    await page.getByRole('button', { name: /scan existing files/i }).click()

    // The cost warning appears; nothing is sent until the user confirms.
    await expect.element(page.getByText(/scan existing files\?/i)).toBeInTheDocument()
    expect(backfill).toHaveBeenCalledTimes(0)

    await page.getByRole('button', { name: /^scan existing files$/i }).click()
    expect(backfill).toHaveBeenCalledTimes(1)
  })

  it('cancels without sending anything', async () => {
    const { backfill } = await renderField()
    await page.getByRole('button', { name: /scan existing files/i }).click()
    await page.getByRole('button', { name: /cancel/i }).click()
    expect(backfill).toHaveBeenCalledTimes(0)
  })

  it('enables backfill when a signed-in local CLI is active with no manual API keys', async () => {
    const core = createTestCoreServices({
      database: createTestDatabaseService(),
      localCli: createTestLocalCliService({
        status: 'ready',
        clis: [
          {
            provider: 'claude-code',
            installed: true,
            authenticated: true,
            binaryPath: '/usr/local/bin/claude',
            authMethod: 'claude.ai',
            subscriptionLabel: 'Claude Max',
            models: [],
          },
        ],
      }),
    })
    await renderInApp(<DescribeAssetsField />, {
      core,
      graph: { generation: 5 },
      settings: { describeAssets: true, aiProviders: [], defaultAiProviderId: null },
    })

    await expect.element(page.getByRole('button', { name: /scan existing files/i })).toBeEnabled()
  })

  it('keeps backfill disabled when only Gemini CLI (text-only) is signed in', async () => {
    const core = createTestCoreServices({
      database: createTestDatabaseService(),
      localCli: createTestLocalCliService({
        status: 'ready',
        clis: [
          {
            provider: 'gemini-cli',
            installed: true,
            authenticated: true,
            binaryPath: '/opt/homebrew/bin/gemini',
            authMethod: 'Google OAuth',
            subscriptionLabel: null,
            models: [],
          },
        ],
      }),
    })
    await renderInApp(<DescribeAssetsField />, {
      core,
      graph: { generation: 5 },
      settings: { describeAssets: true, aiProviders: [], defaultAiProviderId: null },
    })

    await expect.element(page.getByRole('button', { name: /scan existing files/i })).toBeDisabled()
  })

  it('enables backfill when only Codex CLI (image-capable) is signed in', async () => {
    const core = createTestCoreServices({
      database: createTestDatabaseService(),
      localCli: createTestLocalCliService({
        status: 'ready',
        clis: [
          {
            provider: 'codex',
            installed: true,
            authenticated: true,
            binaryPath: '/opt/homebrew/bin/codex',
            authMethod: 'ChatGPT Plus',
            subscriptionLabel: 'Plus',
            models: [],
          },
        ],
      }),
    })
    await renderInApp(<DescribeAssetsField />, {
      core,
      graph: { generation: 5 },
      settings: { describeAssets: true, aiProviders: [], defaultAiProviderId: null },
    })

    await expect.element(page.getByRole('button', { name: /scan existing files/i })).toBeEnabled()
  })
})
