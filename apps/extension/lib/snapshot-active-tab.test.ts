import { beforeEach, expect, it, vi } from 'vitest'
import { readSelection } from './snapshot-active-tab.ts'

const { executeScript } = vi.hoisted(() => ({ executeScript: vi.fn() }))
vi.mock('wxt/browser', () => ({ browser: { scripting: { executeScript } } }))

const post = 'https://x.com/jack/status/20'
beforeEach(() => {
  vi.resetAllMocks()
})

it('reads the selection of the expected page only', async () => {
  executeScript.mockResolvedValue([{ result: { url: post, text: 'Highlighted' } }])
  await expect(readSelection(1, post)).resolves.toBe('Highlighted')
  await expect(readSelection(1)).resolves.toBe('Highlighted')
  await expect(readSelection(1, 'https://x.com/jack/status/21')).resolves.toBeUndefined()
})

it('reads nothing from a blank selection or a refused script', async () => {
  executeScript.mockResolvedValue([{ result: { url: post, text: '  ' } }])
  await expect(readSelection(1, post)).resolves.toBeUndefined()
  executeScript.mockRejectedValue(new Error('Cannot access contents of the page'))
  await expect(readSelection(1, post)).resolves.toBeUndefined()
})
