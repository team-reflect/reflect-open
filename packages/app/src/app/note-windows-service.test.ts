import { noop, returnFalse } from '@ocavue/utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createTestCoreServices,
  createTestDatabaseService,
  type TestCoreServices,
} from '@reflect/core/testing'
import { deepLinkForRoute } from '../navigation/deep-link-format.ts'
import type { Route } from '../navigation/route.ts'
import { createTestAppServices } from '../testing/services.ts'
import { createTestWindowsHost, type TestWindowsHost } from '../testing/window.ts'
import type { NoteWindowsService } from './note-windows-service.ts'

const SARAH: Route = { kind: 'note', path: 'notes/sarah.md' }
const GOALS: Route = { kind: 'note', path: 'notes/goals.md' }
const TASKS: Route = { kind: 'tasks' }

let core: TestCoreServices
let windowsHost: TestWindowsHost
let noteWindows: NoteWindowsService

function linkFor(route: Route): string {
  const link = deepLinkForRoute(route)
  if (link === null) {
    throw new Error(`no deep link for ${route.kind}`)
  }
  return link
}

/**
 * The routes that the window `label` navigates to through its deep links.
 */
function servedRoutes(label: string): Route[] {
  const routes: Route[] = []
  noteWindows.servicesFor(label)?.deepLinkRouter.serve({
    navigate: (route) => {
      routes.push(route)
    },
    search: noop,
    beginNavigationIntent: () => returnFalse,
  })
  return routes
}

beforeEach(() => {
  core = createTestCoreServices({ database: createTestDatabaseService() })
  windowsHost = createTestWindowsHost()
  noteWindows = createTestAppServices(core, { windowsHost }).noteWindows
})

afterEach(() => {
  core.database.close()
})

describe('NoteWindowsService', () => {
  it('opens a window on the route of a link, with services of its own', () => {
    expect(noteWindows.open(linkFor(SARAH), 'main')).toBe(true)

    const [window] = noteWindows.get()
    expect(window).toMatchObject({ label: 'note-1', deepLink: linkFor(SARAH), initialRoute: SARAH })
    expect(window?.services.window.label).toBe('note-1')
    expect(window?.services.navigation).not.toBe(noteWindows.main.navigation)
    expect(window?.services.commands).not.toBe(noteWindows.main.commands)
    expect(noteWindows.servicesFor('note-1')).toBe(window?.services)
    expect(noteWindows.servicesFor('main')).toBe(noteWindows.main)
  })

  it('focuses and re-navigates the window already open on a link', () => {
    noteWindows.open(linkFor(TASKS), 'main')
    const routes = servedRoutes('note-1')

    expect(noteWindows.open(linkFor(TASKS), 'main')).toBe(true)

    expect(noteWindows.get().map((window) => window.label)).toEqual(['note-1'])
    expect(windowsHost.record('note-1').focuses).toBe(1)
    expect(routes).toEqual([TASKS])
  })

  it('opens another window when the window of a link opens it again', () => {
    noteWindows.open(linkFor(SARAH), 'main')

    noteWindows.open(linkFor(SARAH), 'note-1')
    noteWindows.open(linkFor(SARAH), 'main')

    expect(noteWindows.get().map((window) => window.label)).toEqual(['note-1', 'note-2'])
    expect(windowsHost.record('note-2').focuses).toBe(1)
  })

  it('opens a new window for a link whose window closed', () => {
    noteWindows.open(linkFor(SARAH), 'main')
    noteWindows.open(linkFor(GOALS), 'main')

    noteWindows.close('note-1')
    noteWindows.open(linkFor(SARAH), 'main')

    expect(noteWindows.get().map((window) => [window.label, window.initialRoute])).toEqual([
      ['note-2', GOALS],
      ['note-3', SARAH],
    ])
    expect(noteWindows.servicesFor('note-1')).toBeNull()
  })

  it('closes every window', () => {
    noteWindows.open(linkFor(SARAH), 'main')
    noteWindows.open(linkFor(GOALS), 'main')

    noteWindows.closeAll()
    noteWindows.open(linkFor(SARAH), 'main')

    expect(noteWindows.get().map((window) => window.label)).toEqual(['note-3'])
  })

  it('opens nothing on a host without note windows', () => {
    windowsHost = createTestWindowsHost({ multiWindow: false })
    noteWindows = createTestAppServices(core, { windowsHost }).noteWindows

    expect(noteWindows.isSupported()).toBe(false)
    expect(noteWindows.open(linkFor(SARAH), 'main')).toBe(false)
    expect(noteWindows.get()).toEqual([])
  })
})
