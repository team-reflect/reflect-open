// Every way to open a note window. Usage:
//   node e2e/portal-windows/entry-points.mjs [all|webkit|chromium] [step-name-filter]
import {
  assert,
  editorOf,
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
 * Wait for the note window that `action` opens, and for its title.
 */
async function popupFrom(page, action, title) {
  const [popup] = await Promise.all([
    page.context().waitForEvent('page', { timeout: 10_000 }),
    action(),
  ])
  await editorOf(popup).waitFor({ timeout: 15_000 })
  await waitUntil(async () => (await popup.title()) === title, `window title ${title}`)
  return popup
}

/**
 * Show the note `title` in the main window, and wait for `line` of its text.
 */
async function showInMain(page, title, line) {
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type(title)
  await page
    .getByRole('option', { name: new RegExp(title) })
    .first()
    .click()
  await editorOf(page, line).waitFor()
}

const STEPS = [
  [
    'pinned sidebar row, mod-click',
    async ({ page }) => {
      const row = page.locator('#workspace-sidebar').getByText('Reflect Open', { exact: true })
      await popupFrom(page, () => row.click({ modifiers: ['ControlOrMeta'] }), 'Reflect Open')
    },
  ],
  [
    'pinned sidebar row, context menu',
    async ({ page }) => {
      const row = page.locator('#workspace-sidebar').getByText('Reflect Open', { exact: true })
      await row.click({ button: 'right' })
      const item = page.getByRole('menuitem', { name: 'Open in New Window' })
      await popupFrom(page, () => item.click(), 'Reflect Open')
    },
  ],
  [
    'all notes row, mod-click and context menu',
    async ({ page, context }) => {
      await page.keyboard.press('ControlOrMeta+Shift+a')
      const row = page.getByText('Atomic Habits', { exact: true }).first()
      await popupFrom(page, () => row.click({ modifiers: ['ControlOrMeta'] }), 'Atomic Habits')
      const other = page.getByText('James Clear', { exact: true }).first()
      await other.click({ button: 'right' })
      const item = page.getByRole('menuitem', { name: 'Open in New Window' })
      await popupFrom(page, () => item.click(), 'James Clear')
      assert(popupsOf(context, page).length === 2, 'two windows')
    },
  ],
  [
    'command palette, mod-enter',
    async ({ page }) => {
      await page.keyboard.press('ControlOrMeta+k')
      await page.keyboard.type('Atomic Habits')
      await page
        .getByRole('option', { name: /Atomic Habits/ })
        .first()
        .waitFor()
      await popupFrom(page, () => page.keyboard.press('ControlOrMeta+Enter'), 'Atomic Habits')
    },
  ],
  [
    'open in new window command, from main and from a note window',
    async ({ page, context }) => {
      await showInMain(page, 'James Clear', 'Author of')
      await editorOf(page, 'Author of').click()
      const first = await popupFrom(
        page,
        () => page.keyboard.press('ControlOrMeta+Shift+o'),
        'James Clear',
      )
      await wikiLink(first, 'Atomic Habits').click()
      await waitUntil(async () => (await first.title()) === 'Atomic Habits', 'navigated')
      await editorOf(first).click()
      await popupFrom(page, () => first.keyboard.press('ControlOrMeta+Shift+o'), 'Atomic Habits')
      assert(popupsOf(context, page).length === 2, 'two windows')
    },
  ],
  [
    'backlink, mod-click',
    async ({ page }) => {
      await showInMain(page, 'James Clear', 'Author of')
      const backlinks = page.getByRole('region', { name: 'Incoming backlinks' })
      const row = backlinks.getByText('Atomic Habits', { exact: true }).first()
      await popupFrom(page, () => row.click({ modifiers: ['ControlOrMeta'] }), 'Atomic Habits')
    },
  ],
  [
    'tasks screen source, mod-click and context menu',
    async ({ page }) => {
      await page.keyboard.press('ControlOrMeta+t')
      const source = page.locator('[data-task-key] button', { hasText: 'Quarterly Goals' }).first()
      const first = await popupFrom(
        page,
        () => source.click({ modifiers: ['ControlOrMeta'] }),
        'Quarterly Goals',
      )
      await first.close({ runBeforeUnload: true })
      await page.getByText('1k beta signups').first().click({ button: 'right' })
      const item = page.getByRole('menuitem', { name: 'Open Note in New Window' })
      await popupFrom(page, () => item.click(), 'Quarterly Goals')
    },
  ],
  [
    'markdown link, mod-click in main and in a note window',
    async ({ page }) => {
      const popup = await openNoteWindow(page, 'Sarah Chen')
      await editorOf(popup).getByText('Prefers async updates').click()
      await pressLineEnd(popup)
      await popup.keyboard.press('Enter')
      await popup.keyboard.type('[Read](atomic-habits.md) ')
      const link = popup.locator('a.md-link', { hasText: 'Read' })
      await link.waitFor()
      const second = await modClickForPopup(popup, link)
      await waitUntil(async () => (await second.title()) === 'Atomic Habits', 'link target')
    },
  ],
]

const [engineArgument, only] = process.argv.slice(2)
const passed = await runSteps(STEPS, { engines: enginesFor(engineArgument), only })
process.exitCode = passed ? 0 : 1
