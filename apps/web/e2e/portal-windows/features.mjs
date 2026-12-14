// Editor features, menus, toasts, and window lifecycle in note windows. Usage:
//   node e2e/portal-windows/features.mjs [all|webkit|chromium] [step-name-filter]
import {
  assert,
  editorOf,
  editorText,
  enginesFor,
  modClickForPopup,
  openNoteWindow,
  popupsOf,
  pressLineEnd,
  runSteps,
  waitUntil,
  wikiLink,
} from './lib.mjs'

/**
 * Put the caret on a new empty list item after "Prefers async updates".
 */
async function newLine(popup) {
  await editorOf(popup).getByText('Prefers async updates').click()
  await pressLineEnd(popup)
  await popup.keyboard.press('Enter')
}

/**
 * Whether the main page's document holds `selector`.
 */
async function mainHas(page, selector) {
  return (await page.locator(selector).count()) > 0
}

const STEPS = [
  [
    'shows a toast in the window that ran the command',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await popup.evaluate(() => {
        navigator.clipboard.writeText = () => Promise.reject(new Error('denied by the test'))
      })
      await editorOf(popup).click()
      await popup.keyboard.press('Alt+ControlOrMeta+c')
      await popup.getByText('denied by the test').first().waitFor({ timeout: 5000 })
      assert((await page.getByText('denied by the test').count()) === 0, 'not in main')
    },
  ],
  [
    'copies the note path through the note window clipboard',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await popup.evaluate(() => {
        globalThis.__copied = []
        navigator.clipboard.writeText = (text) => {
          globalThis.__copied.push(text)
          return Promise.resolve()
        }
      })
      await editorOf(popup).click()
      await popup.keyboard.press('Alt+ControlOrMeta+c')
      await waitUntil(async () => {
        const copied = await popup.evaluate(() => globalThis.__copied)
        return copied.length === 1 && copied[0].endsWith('sarah-chen.md')
      }, 'path written')
    },
  ],
  [
    'prints the note window',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await popup.evaluate(() => {
        globalThis.__printed = 0
        globalThis.print = () => {
          globalThis.__printed += 1
        }
      })
      await page.evaluate(() => {
        globalThis.print = () => {
          throw new Error('main printed')
        }
      })
      await editorOf(popup).click()
      await popup.keyboard.press('ControlOrMeta+p')
      await waitUntil(async () => (await popup.evaluate(() => globalThis.__printed)) === 1, 'print')
    },
  ],
  [
    'composes text with an IME (chromium)',
    async ({ page, context, engine }) => {
      if (engine !== 'chromium') {
        return
      }
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await newLine(popup)
      const cdp = await context.newCDPSession(popup)
      await cdp.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
      await cdp.send('Input.imeSetComposition', {
        text: 'にほ',
        selectionStart: 2,
        selectionEnd: 2,
      })
      await cdp.send('Input.insertText', { text: '日本' })
      await waitUntil(async () => (await editorText(popup)).includes('日本'), 'composed text')
      assert(!(await editorText(popup)).includes('にほ'), 'no composition leftovers')
    },
  ],
  [
    'shows the block handle and drags a block',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      // The pointer of main rests on a main block, as a second mouse would.
      await editorOf(page, 'Morning review')
        .getByText('Morning review')
        .hover({ position: { x: 4, y: 8 } })
      const line = editorOf(popup).getByText('Prefers async updates')
      const handle = popup
        .locator('prosekit-block-handle-popup[data-state=open] prosekit-block-handle-draggable')
        .first()
      let x = 10
      await waitUntil(async () => {
        // The handle follows pointer moves over the block.
        x += 10
        await line.hover({ position: { x, y: 8 } })
        return handle.isVisible()
      }, 'block handle shown')
      const from = await handle.boundingBox()
      const target = await editorOf(popup).getByText('Type:').boundingBox()
      await popup.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
      await popup.mouse.down()
      await popup.mouse.move(target.x + 10, target.y + 2, { steps: 10 })
      await popup.mouse.up()
      await waitUntil(async () => {
        const text = await editorText(popup)
        return text.indexOf('Prefers async') < text.indexOf('Engineering lead')
      }, 'block moved up')
      assert(!(await mainHas(page, 'prosekit-block-handle-draggable[data-state=open]')), 'main')
    },
  ],
  [
    'inserts a code block and opens the language picker',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await newLine(popup)
      await popup.keyboard.press('Enter')
      await popup.keyboard.type('```js')
      await popup.keyboard.press('Enter')
      await popup.keyboard.type('const portal = 1')
      const code = editorOf(popup).locator('pre').first()
      await code.waitFor({ timeout: 5000 })
      await code.hover()
      const picker = popup
        .getByRole('combobox')
        .or(popup.getByRole('button', { name: /javascript|js/i }))
      await picker.first().click()
      await popup.getByRole('option').first().waitFor({ timeout: 5000 })
      await popup.keyboard.press('Escape')
      assert((await page.getByRole('option').count()) === 0, 'no options in main')
    },
  ],
  [
    'inserts a table from the slash menu and shows its handles',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await newLine(popup)
      await popup.keyboard.press('Enter')
      await popup.keyboard.type('/table')
      await popup.getByRole('option', { name: /table/i }).first().click()
      const cell = editorOf(popup).locator('td, th').first()
      await cell.waitFor({ timeout: 5000 })
      await cell.hover()
      await popup
        .locator(
          'prosekit-table-handle-column-menu-trigger, prosekit-table-handle-row-menu-trigger',
        )
        .first()
        .waitFor({ state: 'visible', timeout: 5000 })
    },
  ],
  [
    'renders an image and opens the lightbox',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await newLine(popup)
      await popup.keyboard.press('Enter')
      await popup.keyboard.insertText(`![dot](${new URL('/vite.svg', popup.url())})`)
      await popup.keyboard.press('Enter')
      const image = editorOf(popup).locator('img').first()
      await image.waitFor({ timeout: 5000 })
      await waitUntil(async () => image.evaluate((element) => element.naturalWidth > 0), 'loaded')
      // The embed menu button covers the middle of a small image.
      await image.click({ position: { x: 4, y: 4 } })
      const dialog = popup.getByRole('dialog').first()
      await dialog.waitFor({ timeout: 5000 })
      await popup.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden', timeout: 5000 })
      assert((await page.getByRole('dialog').count()) === 0, 'no lightbox in main')
    },
  ],
  [
    'opens a daily note in a window',
    async ({ page }) => {
      const link = page
        .getByTestId('wikilink')
        .filter({ hasText: /\w+, \w+ \d+/ })
        .first()
      const popup = await modClickForPopup(page, link)
      const label = await link.innerText()
      await waitUntil(async () => (await popup.title()) === label, `title ${label}`)
      await popup.getByText(label).first().waitFor()
    },
  ],
  [
    'follows a rename in the window title and the main editor',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      const heading = editorOf(popup).locator('h1').first()
      await heading.click()
      await pressLineEnd(popup)
      await popup.keyboard.type(' Jr')
      await editorOf(page).click()
      await waitUntil(async () => (await popup.title()) === 'Sarah Chen Jr', 'window title', 10_000)
      const renamedLink = page.getByTestId('wikilink').filter({ hasText: 'Sarah Chen Jr' })
      await waitUntil(async () => (await renamedLink.count()) > 0, 'main link renamed', 10_000)
    },
  ],
  [
    'trashes a note that a window shows, and the window stays usable',
    async ({ page, context }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await page.keyboard.press('ControlOrMeta+Shift+a')
      await page.getByText('Sarah Chen', { exact: true }).first().click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Move to Trash' }).click()
      await page.getByRole('button', { name: 'Trash', exact: true }).click()
      await waitUntil(
        async () => (await page.getByText('Sarah Chen', { exact: true }).count()) === 0,
        'gone from All notes',
      )
      await wikiLink(popup, 'Reflect Open').click()
      await waitUntil(async () => (await popup.title()) === 'Reflect Open', 'window navigates')
      await popup.close({ runBeforeUnload: true })
      await waitUntil(async () => popupsOf(context, page).length === 0, 'closed')
    },
  ],
  [
    'copies from a note window and pastes into main',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await editorOf(popup)
        .getByText('Prefers async updates')
        .dblclick({ position: { x: 8, y: 10 } })
      await popup.keyboard.press('ControlOrMeta+c')
      const line = editorOf(page, 'Morning review').getByText('Morning review')
      await line.click({ position: { x: 4, y: 8 } })
      await pressLineEnd(page)
      await page.keyboard.type(' ')
      await page.keyboard.press('ControlOrMeta+v')
      await waitUntil(async () => (await line.innerText()).includes('launch Prefers'), 'pasted')
    },
  ],
  [
    'drops a file into the note window editor',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      const target = editorOf(popup).getByText('Prefers async updates')
      const box = await target.boundingBox()
      await popup.evaluate(
        ({ x, y }) => {
          const transfer = new DataTransfer()
          transfer.items.add(new File(['portal drop'], 'portal-drop.txt', { type: 'text/plain' }))
          const element = document.elementFromPoint(x, y)
          for (const type of ['dragenter', 'dragover', 'drop']) {
            element.dispatchEvent(
              new DragEvent(type, {
                bubbles: true,
                cancelable: true,
                clientX: x,
                clientY: y,
                dataTransfer: transfer,
              }),
            )
          }
        },
        { x: box.x + box.width - 2, y: box.y + box.height / 2 },
      )
      await waitUntil(
        async () => (await editorText(popup)).includes('portal-drop'),
        'file inserted',
      )
    },
  ],
  [
    'keeps the native context menu for text only',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      const prevented = (selector) => {
        return popup.evaluate((target) => {
          const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
          document.querySelector(target).dispatchEvent(event)
          return event.defaultPrevented
        }, selector)
      }
      assert((await prevented('.ProseMirror p')) === false, 'editor text keeps the menu')
      assert((await prevented('#root > div')) === true, 'window chrome suppresses it')
    },
  ],
  [
    'runs the Tasks keyboard shortcuts in the window that shows Tasks',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await newLine(popup)
      await popup.keyboard.type('[Tasks](reflect://tasks) ')
      const link = popup.locator('a.md-link', { hasText: 'Tasks' })
      await link.waitFor()
      await link.click()
      await popup
        .getByRole('button', { name: /filter/i })
        .first()
        .waitFor({ timeout: 10_000 })
      await popup.locator('body').click({ position: { x: 4, y: 200 } })
      await popup.keyboard.press('ControlOrMeta+Shift+e')
      await popup.getByRole('menu').waitFor({ timeout: 5000 })
      assert((await page.getByRole('menu').count()) === 0, 'main shows no menu')
    },
  ],
  [
    'restores the scroll position on history back',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await editorOf(popup).getByText('Prefers async updates').click()
      await pressLineEnd(popup)
      const filler = Array.from({ length: 80 }, (_, index) => `\n- filler line ${index}`).join('')
      await popup.keyboard.insertText(filler)
      await popup.keyboard.press('Enter')
      await popup.keyboard.type('[[Reflect Open')
      await popup
        .getByRole('option', { name: /Reflect Open/ })
        .first()
        .waitFor({ timeout: 10_000 })
      await popup.keyboard.press('Enter')
      const link = editorOf(popup)
        .getByTestId('wikilink')
        .filter({ hasText: 'Reflect Open' })
        .last()
      await link.scrollIntoViewIfNeeded()
      const scrollTop = () => {
        return popup.evaluate(() => {
          const element = document.querySelector('.ProseMirror.reflect-note-surface')
          for (let node = element; node; node = node.parentElement) {
            if (node.scrollTop > 0) {
              return node.scrollTop
            }
          }
          return 0
        })
      }
      const before = await scrollTop()
      assert(before > 200, `scrolled down: ${before}`)
      await link.click()
      await waitUntil(async () => (await popup.title()) === 'Reflect Open', 'navigated')
      await popup.keyboard.press('ControlOrMeta+[')
      await waitUntil(async () => (await popup.title()) === 'Sarah Chen', 'back')
      await waitUntil(async () => Math.abs((await scrollTop()) - before) < 40, 'scroll restored')
    },
  ],
  [
    'leaves no portal state after every window closes',
    async ({ page, context }) => {
      const first = await openNoteWindow(page, 'Sarah Chen')
      const second = await modClickForPopup(page, wikiLink(page, 'Reflect Open'))
      await first.close({ runBeforeUnload: true })
      await second.close({ runBeforeUnload: true })
      await waitUntil(async () => popupsOf(context, page).length === 0, 'closed')
      await waitUntil(
        async () => (await page.evaluate(() => globalThis.__realmShimPortals?.() ?? 0)) === 0,
        'no registered portal windows',
      )
      await editorOf(page, 'Morning review')
        .getByText('Morning review')
        .click({ position: { x: 4, y: 8 } })
      await pressLineEnd(page)
      await page.keyboard.type(' after close')
      await waitUntil(async () => (await editorText(page)).includes('after close'), 'main edits')
      await page.keyboard.press('ControlOrMeta+f')
      await page.getByPlaceholder('Find in note…').waitFor()
    },
  ],
]

const [engineArgument, only] = process.argv.slice(2)
const passed = await runSteps(STEPS, { engines: enginesFor(engineArgument), only })
process.exitCode = passed ? 0 : 1
