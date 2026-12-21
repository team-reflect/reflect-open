import { beforeEach, expect, it, vi } from 'vitest'
import { readSelection } from './snapshot-active-tab.ts'

const { executeScript } = vi.hoisted(() => ({ executeScript: vi.fn() }))
vi.mock('wxt/browser', () => ({ browser: { scripting: { executeScript } } }))

const url = 'https://x.com/jack/status/20'

beforeEach(() => {
  vi.resetAllMocks()
})

it('reads the selection only from the expected page', async () => {
  executeScript.mockResolvedValue([{ result: { url, text: 'Highlighted' } }])
  expect(await readSelection(1, url)).toBe('Highlighted')
  expect(await readSelection(1, 'https://x.com/jack/status/21')).toBeUndefined()
})

it('reads nothing from a blank selection or an unreadable page', async () => {
  executeScript.mockResolvedValueOnce([{ result: { url, text: ' ' } }])
  expect(await readSelection(1, url)).toBeUndefined()
  executeScript.mockRejectedValueOnce(new Error('Cannot access contents of the page'))
  expect(await readSelection(1, url)).toBeUndefined()
})
