import { useRef, type ReactElement } from 'react'
import { page } from 'vitest/browser'
import { describe, expect, it } from 'vitest'
import {
  createTestCoreServices,
  createTestDatabaseService,
  createTestLocalCliService,
} from '@reflect/core/testing'
import type { NoteEditorHandle } from '@/editor/note-editor.tsx'
import { renderInApp } from '@/test-utils/render-in-app.tsx'
import { useEditorAiMenu } from './use-editor-ai-menu.tsx'

function PreviewActionsHarness(): ReactElement {
  const editorRef = useRef<NoteEditorHandle | null>(null)
  const { pendingReplacementActions } = useEditorAiMenu({
    path: 'notes/test.md',
    isPrivate: false,
    editorRef,
  })
  return <>{pendingReplacementActions}</>
}

describe('useEditorAiMenu', () => {
  it('includes dynamically discovered local CLI models in the retry model menu and updates on re-detect', async () => {
    const localCli = createTestLocalCliService({
      status: 'ready',
      clis: [
        {
          provider: 'codex',
          installed: true,
          authenticated: true,
          binaryPath: '/usr/local/bin/codex',
          authMethod: 'ChatGPT',
          subscriptionLabel: 'ChatGPT',
          models: ['gpt-5.4-codex'],
        },
      ],
    })
    const core = createTestCoreServices({
      database: createTestDatabaseService(),
      localCli,
    })

    await renderInApp(<PreviewActionsHarness />, { core })

    await page.getByRole('button', { name: 'Retry with another model' }).click()
    await expect.element(page.getByRole('menuitem', { name: 'Default' })).toBeInTheDocument()
    await expect.element(page.getByRole('menuitem', { name: 'gpt-5.4-codex' })).toBeInTheDocument()

    // Updating detected CLI models refreshes the retry menu reactively.
    localCli.setClis([
      {
        provider: 'codex',
        installed: true,
        authenticated: true,
        binaryPath: '/usr/local/bin/codex',
        authMethod: 'ChatGPT',
        subscriptionLabel: 'ChatGPT',
        models: ['gpt-5.4-codex', 'o4-mini-codex'],
      },
    ])
    await expect.element(page.getByRole('menuitem', { name: 'o4-mini-codex' })).toBeInTheDocument()
  })
})
