// Feature parity of portal note windows. Usage:
//   node e2e/portal-windows/parity.mjs [all|webkit|chromium] [step-name-filter]
import {
  assert,
  editorOf,
  editorText,
  enginesFor,
  openNoteWindow,
  popupsOf,
  pressLineEnd,
  runSteps,
  waitUntil,
  wikiLink,
} from './lib.mjs'

const STEPS = [
  [
    'opens a note window from a wiki link',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      assert(popup.url().includes('/portal.html?label=note-'), `url ${popup.url()}`)
      await waitUntil(async () => (await popup.title()) === 'Sarah Chen', 'title Sarah Chen')
      assert((await editorText(popup)).includes('Engineering lead'), 'note content')
    },
  ],
  [
    'a repeat mod-click focuses and re-navigates the window',
    async ({ page, context }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await wikiLink(popup, 'Reflect Open').click()
      await waitUntil(async () => (await popup.title()) === 'Reflect Open', 'navigated in window')
      await wikiLink(page, 'Sarah Chen').click({ modifiers: ['ControlOrMeta'] })
      await waitUntil(async () => (await popup.title()) === 'Sarah Chen', 're-navigated')
      assert(popupsOf(context, page).length === 1, 'one window')
    },
  ],
  [
    'types, undoes, and redoes',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await editorOf(popup).getByText('Prefers async updates').click()
      await pressLineEnd(popup)
      await popup.keyboard.type(' typed in portal')
      await waitUntil(async () => (await editorText(popup)).includes('typed in portal'), 'typed')
      await popup.keyboard.press('ControlOrMeta+z')
      await waitUntil(async () => !(await editorText(popup)).includes('typed in portal'), 'undo')
      await popup.keyboard.press('ControlOrMeta+Shift+z')
      await waitUntil(async () => (await editorText(popup)).includes('typed in portal'), 'redo')
    },
  ],
  [
    'selects by double click and by drag',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      const line = editorOf(popup).getByText('Prefers async updates')
      await line.dblclick()
      const word = await popup.evaluate(() => globalThis.getSelection()?.toString() ?? '')
      assert(word.trim().length > 0, `double click selected "${word}"`)
      const box = await line.boundingBox()
      await popup.mouse.move(box.x + 2, box.y + box.height / 2)
      await popup.mouse.down()
      await popup.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 8 })
      await popup.mouse.up()
      const dragged = await popup.evaluate(() => globalThis.getSelection()?.toString() ?? '')
      assert(dragged.includes('async'), `drag selected "${dragged}"`)
    },
  ],
  [
    'edits flow between main and a note window of the same note',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      // A click elsewhere first, so the next one is not a double click.
      await editorOf(page, 'Morning review')
        .getByText('Morning review')
        .click({ position: { x: 4, y: 8 } })
      await wikiLink(page, 'Sarah Chen').click()
      await waitUntil(async () => (await editorText(page)).includes('Engineering lead'), 'main')
      await editorOf(popup).getByText('Prefers async updates').click()
      await pressLineEnd(popup)
      await popup.keyboard.type(' from-window')
      await waitUntil(async () => (await editorText(page)).includes('from-window'), 'to main')
      // The caret goes where the click puts it, not where the window's edit left it.
      await editorOf(page, 'Engineering lead')
        .getByText('Engineering lead')
        .click({ position: { x: 1, y: 8 } })
      await page.keyboard.type('from-main ')
      await waitUntil(async () => (await editorText(popup)).includes('from-main'), 'to window')
      const line = await editorOf(page, 'from-main').getByText('from-main').innerText()
      assert(line.startsWith('from-main Engineering lead'), `caret kept: ${line}`)
      await editorOf(popup).getByText('from-window').click()
      await pressLineEnd(popup)
      await popup.keyboard.type('!')
      await waitUntil(async () => (await editorText(page)).includes('from-window!'), 'back again')
      assert((await editorText(popup)).includes('from-main'), 'window kept the main edit')
    },
  ],
  [
    'navigates in the window and through its history',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await wikiLink(popup, 'Reflect Open').click()
      await waitUntil(async () => (await popup.title()) === 'Reflect Open', 'in-window link')
      await popup.keyboard.press('ControlOrMeta+[')
      await waitUntil(async () => (await popup.title()) === 'Sarah Chen', 'back')
      await popup.keyboard.press('ControlOrMeta+]')
      await waitUntil(async () => (await popup.title()) === 'Reflect Open', 'forward')
      assert((await page.title()) !== 'Reflect Open', 'main stays')
    },
  ],
  [
    'finds in the note window',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Reflect Open')
      await editorOf(popup).click()
      await popup.keyboard.press('ControlOrMeta+f')
      const input = popup.getByPlaceholder('Find in note…')
      await input.waitFor({ timeout: 5000 })
      await input.fill('Sarah')
      await popup.keyboard.press('Enter')
      await popup.getByRole('button', { name: 'Next match' }).click()
      await popup.getByRole('button', { name: 'Previous match' }).click()
      await popup.getByRole('button', { name: 'Close find' }).click()
      await waitUntil(async () => (await input.count()) === 0, 'find bar closed')
      assert((await page.getByPlaceholder('Find in note…').count()) === 0, 'not in main')
    },
  ],
  [
    'opens the slash menu, wiki link and tag autocomplete in the window',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await editorOf(popup).getByText('Prefers async updates').click()
      await pressLineEnd(popup)
      await popup.keyboard.press('Enter')
      await popup.keyboard.type('/')
      await popup.getByRole('option').first().waitFor({ timeout: 5000 })
      await popup.keyboard.press('Escape')
      await popup.keyboard.press('Backspace')
      await popup.keyboard.type('[[Atom')
      await popup
        .getByRole('option', { name: /Atomic Habits/ })
        .first()
        .waitFor({ timeout: 5000 })
      await popup.keyboard.press('Enter')
      const inserted = popup.getByTestId('wikilink').filter({ hasText: 'Atomic Habits' })
      await waitUntil(async () => (await inserted.count()) > 0, 'wiki link inserted')
      await popup.keyboard.type(' #bo')
      await popup.getByRole('option', { name: /book/ }).first().waitFor({ timeout: 5000 })
      await popup.keyboard.press('Escape')
      assert((await page.getByRole('option').count()) === 0, 'no menu in main')
    },
  ],
  [
    'toggles a task checkbox in the window',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Quarterly Goals')
      const checkbox = editorOf(popup).locator('input[type=checkbox]').first()
      const before = await checkbox.isChecked()
      await checkbox.click()
      await waitUntil(async () => (await checkbox.isChecked()) !== before, 'checkbox toggled')
    },
  ],
  [
    'shows the link hover card in the window',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await wikiLink(popup, 'Reflect Open').hover()
      await popup.getByText('The offline-first rewrite').first().waitFor({ timeout: 5000 })
    },
  ],
  [
    'closes on a user close and opens again',
    async ({ page, context }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await popup.close({ runBeforeUnload: true })
      await waitUntil(async () => popupsOf(context, page).length === 0, 'closed')
      const again = await openNoteWindow(page, 'Sarah Chen')
      assert(again.url().includes('label=note-2'), `new label ${again.url()}`)
      await editorOf(page, 'Morning review')
        .getByText('Morning review')
        .click({ position: { x: 4, y: 8 } })
      await pressLineEnd(page)
      await page.keyboard.type(' main still edits')
      await waitUntil(async () => (await editorText(page)).includes('main still edits'), 'main')
    },
  ],
  [
    'a mod-click in a note window opens another note window',
    async ({ page, context }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      const opened = page.waitForEvent('popup', { timeout: 10_000 })
      await wikiLink(popup, 'Reflect Open').click({ modifiers: ['ControlOrMeta'] })
      const second = await opened
      await waitUntil(async () => (await second.title()) === 'Reflect Open', 'second window')
      assert(popupsOf(context, page).length === 2, 'two windows')
    },
  ],
  [
    'runs main-window shortcuts in the main window',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await editorOf(popup).click()
      await popup.keyboard.press('ControlOrMeta+k')
      await page.getByRole('dialog').first().waitFor({ timeout: 5000 })
      assert((await popup.getByRole('dialog').count()) === 0, 'no palette in the window')
    },
  ],
  [
    'blocks main commands while the main palette is open, not window commands',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await editorOf(popup).click()
      await popup.keyboard.press('ControlOrMeta+k')
      const palette = page.getByRole('dialog').first()
      await palette.waitFor()
      const allNotes = page.getByLabel('Filter notes')
      await popup.keyboard.press('ControlOrMeta+Shift+a')
      await popup.keyboard.press('ControlOrMeta+f')
      await popup.getByPlaceholder('Find in note…').waitFor()
      assert((await allNotes.count()) === 0, 'the palette blocks All notes')
      await page.keyboard.press('Escape')
      await palette.waitFor({ state: 'hidden' })
      await editorOf(popup).click()
      await popup.keyboard.press('ControlOrMeta+Shift+a')
      await allNotes.first().waitFor()
    },
  ],
  [
    'follows the theme of the main window',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      const isDark = (target) => {
        return target.evaluate(() => document.documentElement.classList.contains('dark'))
      }
      const before = await isDark(page)
      assert((await isDark(popup)) === before, 'window starts with the main theme')
      await page.keyboard.press('ControlOrMeta+k')
      await page.keyboard.type('Toggle Theme')
      await page
        .getByRole('option', { name: /Toggle Theme/ })
        .first()
        .click()
      await waitUntil(async () => (await isDark(page)) !== before, 'main theme toggled')
      await waitUntil(async () => (await isDark(popup)) !== before, 'theme reached the window')
    },
  ],
]

const [engineArgument, only] = process.argv.slice(2)
const passed = await runSteps(STEPS, { engines: enginesFor(engineArgument), only })
process.exitCode = passed ? 0 : 1
