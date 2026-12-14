// Helpers for the portal note window scripts: launch the plain-browser dev app,
// open note windows, and collect console errors from every page.
import { sleep } from '@ocavue/utils'
import { chromium, webkit } from 'playwright'

export const BASE_URL = process.env.BASE_URL ?? 'http://localhost:14311'

const ENGINES = { chromium, webkit }

// Console lines the plain-browser dev host prints on every run.
const KNOWN_NOISE = [
  /\[dev-bridge\] unimplemented command "plugin:network\|status"/,
  /stored projection version .* full rebuild/,
]

/**
 * The engines named by `argument`: `chromium`, `webkit`, or `all`.
 */
export function enginesFor(argument) {
  if (argument === undefined || argument === 'all') {
    return ['webkit', 'chromium']
  }
  if (!Object.hasOwn(ENGINES, argument)) {
    throw new Error(`unknown engine: ${argument}`)
  }
  return [argument]
}

function watch(page, tag, problems) {
  page.on('console', (message) => {
    if (message.type() !== 'error' && message.type() !== 'warning') {
      return
    }
    const text = message.text()
    if (KNOWN_NOISE.some((pattern) => pattern.test(text))) {
      return
    }
    problems.push(`${tag} ${message.type()}: ${text.slice(0, 500)}`)
  })
  page.on('pageerror', (error) => {
    problems.push(`${tag} pageerror: ${error.message}`)
  })
}

/**
 * Launch `engine`, open the desktop app on today's daily note, and record the
 * console errors and warnings of the main page and of every popup.
 */
export async function openApp(engine) {
  const browser = await ENGINES[engine].launch()
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  if (engine === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  }
  const page = await context.newPage()
  const problems = []
  watch(page, 'main', problems)
  page.on('popup', (popup) => watch(popup, 'popup', problems))
  await page.goto(`${BASE_URL}/?platform=desktop`)
  await editorOf(page).waitFor({ timeout: 30_000 })
  return { browser, context, page, problems }
}

/**
 * The first note editor of `page`, or the first one that shows `text`.
 */
export function editorOf(page, text) {
  const editors = page.locator('.ProseMirror.reflect-note-surface')
  return (text === undefined ? editors : editors.filter({ hasText: text })).first()
}

/**
 * The wiki link that shows `text` in `page`.
 */
export function wikiLink(page, text) {
  return page.getByTestId('wikilink').filter({ hasText: text }).first()
}

/**
 * ⌘/Ctrl-click `locator` and wait for the note window it opens. The main
 * window opens every note window, so the new page is a popup of main.
 */
export async function modClickForPopup(page, locator) {
  const [popup] = await Promise.all([
    page.context().waitForEvent('page', { timeout: 10_000 }),
    locator.click({ modifiers: ['ControlOrMeta'] }),
  ])
  // A resting pointer keeps the link's hover card open.
  await locator.page().mouse.move(1, 1)
  await editorOf(popup).waitFor({ timeout: 15_000 })
  return popup
}

/**
 * Open the note `title` from today's daily note in a note window.
 */
export async function openNoteWindow(page, title) {
  return await modClickForPopup(page, wikiLink(page, title))
}

/**
 * Resolve once `predicate` returns true, polling every 50 ms, or throw `message`.
 */
export async function waitUntil(predicate, message, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (true) {
    if (await predicate()) {
      return
    }
    if (Date.now() > deadline) {
      throw new Error(`timed out: ${message}`)
    }
    await sleep(50)
  }
}

export function assert(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}

/**
 * Move the caret of `page` to the end of its line. On macOS, `End` scrolls
 * instead.
 */
export async function pressLineEnd(page) {
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End')
}

/**
 * The text of every note editor in `page`, with runs of whitespace collapsed.
 */
export async function editorText(page) {
  const texts = await page.locator('.ProseMirror.reflect-note-surface').allInnerTexts()
  return texts.join(' ').replaceAll(/\s+/g, ' ')
}

/**
 * The note windows other than `page` that `context` has open.
 */
export function popupsOf(context, page) {
  return context.pages().filter((candidate) => candidate !== page && !candidate.isClosed())
}

/**
 * The realm shim's fallback counts in the main page.
 */
export async function shimStats(page) {
  return await page.evaluate(() => globalThis.__realmShimStats?.() ?? {})
}

/**
 * Run each step of `steps` in a fresh app per engine, and print a matrix.
 * Returns whether every step passed. `only` keeps the steps whose name
 * contains it.
 */
export async function runSteps(steps, { engines, only }) {
  const results = []
  const stats = {}
  for (const engine of engines) {
    for (const [name, step] of steps) {
      if (only !== undefined && !name.includes(only)) {
        continue
      }
      const app = { ...(await openApp(engine)), engine }
      let failure = null
      try {
        await step(app)
        if (app.problems.length > 0) {
          failure = `console: ${app.problems.join(' | ')}`
        }
      } catch (error) {
        failure = `${error.message}${app.problems.length > 0 ? ` | console: ${app.problems.join(' | ')}` : ''}`
      }
      if (!app.page.isClosed()) {
        for (const [key, count] of Object.entries(await shimStats(app.page))) {
          stats[`${engine} ${key}`] = (stats[`${engine} ${key}`] ?? 0) + count
        }
      }
      await app.browser.close()
      results.push({ engine, name, failure })
      console.log(`${failure === null ? 'PASS' : 'FAIL'} ${engine.padEnd(8)} ${name}`)
      if (failure !== null) {
        console.log(`     ${failure}`)
      }
    }
  }
  console.log('\nrealm shim fallbacks:')
  for (const [key, count] of Object.entries(stats).sort((a, b) => b[1] - a[1])) {
    console.log(`${String(count).padStart(6)} ${key}`)
  }
  const failed = results.filter((result) => result.failure !== null)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  return failed.length === 0
}
