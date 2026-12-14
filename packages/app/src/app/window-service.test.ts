import { describe, expect, it, vi } from 'vitest'
import { createTestLoggerService } from '@reflect/core/testing'
import { createTestWindowsHost } from '../testing/window.ts'
import {
  createInertWindowHost,
  createSingleWindowsHost,
  createWindowService,
  type WindowHost,
} from './window-service.ts'

function setup(label = 'main') {
  const windows = createTestWindowsHost()
  const logger = createTestLoggerService()
  const window = createWindowService({ windows, label, logger })
  return { window, windows, logger }
}

describe('createWindowService', () => {
  it('reports the main window by label', () => {
    expect(setup().window.isMainWindow()).toBe(true)
    const note = setup('note-1').window
    expect(note.label).toBe('note-1')
    expect(note.isMainWindow()).toBe(false)
  })

  it('drives its own native window by label', async () => {
    const { window, windows } = setup('note-1')
    await window.setTitle('Note A')
    await window.reveal()
    await window.focus()
    await window.print()
    await window.startDragging()
    await window.toggleDevtools()
    await window.destroy()
    expect(windows.record('note-1')).toMatchObject({
      title: 'Note A',
      reveals: 1,
      focuses: 1,
      prints: 1,
      drags: 1,
      devtoolsToggles: 1,
      destroyed: true,
    })
    expect(windows.record('main').focuses).toBe(0)
  })

  it('focuses the main window from a note window', async () => {
    const { window, windows } = setup('note-1')
    await window.focusMainWindow()
    expect(windows.record('main').focuses).toBe(1)
    expect(windows.record('note-1').focuses).toBe(0)
  })

  it('logs a failed native call instead of rejecting', async () => {
    const failing: WindowHost = {
      ...createInertWindowHost(),
      setTitle: vi.fn(() => Promise.reject(new Error('gone'))),
    }
    const logger = createTestLoggerService()
    const window = createWindowService({
      windows: createSingleWindowsHost(failing),
      label: 'main',
      logger,
    })
    await window.setTitle('Note A')
    expect(logger.getErrors()).toEqual([
      { message: 'setting the window title failed:', cause: 'gone' },
    ])
  })

  it('removes a close-requested handler', async () => {
    const { window, windows } = setup('note-1')
    const unlisten = window.onCloseRequested((event) => {
      event.preventDefault()
    })
    expect(await windows.requestClose('note-1')).toBe(true)
    unlisten()
    expect(await windows.requestClose('note-1')).toBe(false)
  })
})
