import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readSelection } from './snapshot-active-tab.ts'

const { executeScript } = vi.hoisted(() => ({ executeScript: vi.fn() }))
vi.mock('wxt/browser', () => ({ browser: { scripting: { executeScript } } }))

const pageUrl = 'https://x.com/jack/status/20'

beforeEach(() => {
  vi.resetAllMocks()
})

describe('readSelection', () => {
  it('reads the selected text', async () => {
    executeScript.mockResolvedValue([{ result: { url: pageUrl, text: 'Highlighted' } }])
    expect(await readSelection(1, pageUrl)).toBe('Highlighted')
  })

  it('drops a blank selection', async () => {
    executeScript.mockResolvedValue([{ result: { url: pageUrl, text: ' ' } }])
    expect(await readSelection(1, pageUrl)).toBeUndefined()
  })

  it('drops a selection from another page', async () => {
    executeScript.mockResolvedValue([{ result: { url: pageUrl, text: 'Highlighted' } }])
    expect(await readSelection(1, 'https://x.com/jack/status/21')).toBeUndefined()
  })

  it('reads nothing when the page refuses the script', async () => {
    executeScript.mockRejectedValue(new Error('Cannot access contents of the page'))
    expect(await readSelection(1, pageUrl)).toBeUndefined()
  })
})
