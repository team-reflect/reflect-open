import { browser, type Browser } from 'wxt/browser'
import { isCapturableUrl, type CapturedPage } from './capture-message.ts'
import { samePageUrl } from './page-text.ts'

/**
 * The result of trying to snapshot the active tab for capture.
 */
export type CapturedPageState =
  | { status: 'uncapturable' }
  | { status: 'ready'; page: CapturedPage; tabId: number }

const SCREENSHOT_QUALITY = 85

async function currentTabFor(tab: Browser.tabs.Tab): Promise<Browser.tabs.Tab | undefined> {
  if (tab.id === undefined) {
    return undefined
  }
  try {
    return await browser.tabs.get(tab.id)
  } catch {
    return undefined
  }
}

/**
 * The tab's current selection, or undefined when it is empty or the page
 * refused the script. With `expectedUrl`, also undefined once the tab has
 * moved to another page, so a selection never rides along with a page it
 * was not made on.
 */
export async function readSelection(
  tabId: number,
  expectedUrl?: string,
): Promise<string | undefined> {
  try {
    const [result] = await browser.scripting.executeScript({
      target: { tabId },
      func: () => ({ url: location.href, text: window.getSelection()?.toString() ?? '' }),
    })
    const read = result?.result
    if (!read || (expectedUrl !== undefined && !samePageUrl(read.url, expectedUrl))) {
      return undefined
    }
    return read.text.trim() !== '' ? read.text : undefined
  } catch {
    return undefined
  }
}

/**
 * Snapshot a tab: URL + title from the tab, an optional screenshot,
 * and the page's current selection. Chrome-restricted pages degrade to URL +
 * title when possible, and non-http(s) pages are rejected.
 */
export async function snapshotTab(tab: Browser.tabs.Tab | undefined): Promise<CapturedPageState> {
  if (!tab || tab.id === undefined || !isCapturableUrl(tab.url)) {
    return { status: 'uncapturable' }
  }

  const currentTab = await currentTabFor(tab)
  const canReadLivePage =
    currentTab !== undefined &&
    currentTab.id !== undefined &&
    currentTab.windowId !== undefined &&
    isCapturableUrl(currentTab.url) &&
    samePageUrl(currentTab.url, tab.url)

  let screenshotDataUrl: string | undefined
  if (canReadLivePage && currentTab.active) {
    try {
      screenshotDataUrl = await browser.tabs.captureVisibleTab(currentTab.windowId, {
        format: 'jpeg',
        quality: SCREENSHOT_QUALITY,
      })
    } catch {
      screenshotDataUrl = undefined
    }
  }

  const selection =
    canReadLivePage && currentTab.id !== undefined
      ? await readSelection(currentTab.id, tab.url)
      : undefined

  return {
    status: 'ready',
    page: { url: tab.url, title: tab.title ?? '', screenshotDataUrl, selection },
    tabId: tab.id,
  }
}

/**
 * Snapshot whichever tab is active when the async query runs.
 */
export async function snapshotActiveTab(): Promise<CapturedPageState> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
  return await snapshotTab(tab)
}
