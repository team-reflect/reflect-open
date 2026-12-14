import { describe, expect, it } from 'vitest'
import {
  createPathService,
  createPosixPathTransport,
  type RecentGraph,
  AppError,
} from '@reflect/core'
import {
  createTestFileChangeService,
  createTestGraphSessionService,
  createTestIndexLifecycleService,
  createTestIndexStoreService,
  createTestIpcBridgeService,
  createTestLoggerService,
  createTestNoteFileService,
  createTestPlatformService,
  type TestPlatformOptions,
} from '@reflect/core/testing'
import { createWindowService } from '../app/window-service.ts'
import { createTestDialogService } from '../testing/dialog.ts'
import { createTestWindowsHost } from '../testing/window.ts'
import { createGraphBootService } from './graph-boot-service.ts'
import { returnNull } from '@ocavue/utils'

interface SetupOptions {
  recents?: RecentGraph[]
  platform?: TestPlatformOptions
  /**
   * Hold every `graph_open` until `resolveOpen(root)`.
   */
  holdOpens?: boolean
}

/**
 * The boot flows over a real graph session whose bridge keeps recents and
 * counts graph generations, a test main window, and counted note-window closes.
 */
function setup(options?: SetupOptions) {
  let recents = [...(options?.recents ?? [])]
  let generation = 0
  const pendingOpens = new Map<string, () => void>()
  const failures = { recents: false }
  const logger = createTestLoggerService()
  const ipc = createTestIpcBridgeService({
    logger,
    commands: {
      recent_graphs: () => {
        if (failures.recents) {
          throw new AppError('io', 'recents are corrupt')
        }
        return recents
      },
      forget_recent: (args) => {
        recents = recents.filter((recent) => recent.root !== args['root'])
        return null
      },
      graph_open: async (args) => {
        const root = String(args['path'])
        if (options?.holdOpens ?? false) {
          await new Promise<void>((resolve) => {
            pendingOpens.set(root, resolve)
          })
        }
        generation += 1
        return { root, name: root.split('/').findLast(Boolean) ?? '', generation }
      },
      graph_delete: returnNull,
    },
  })
  const noteFile = createTestNoteFileService()
  const indexStore = createTestIndexStoreService()
  const fileChanges = createTestFileChangeService()
  const indexLifecycle = createTestIndexLifecycleService({
    indexStore,
    noteFile,
    fileChanges,
    logger,
    graphSession: {
      get: () => session.get(),
      subscribe: (listener) => session.subscribe(listener),
    },
  })
  const windows = createTestWindowsHost()
  const window = createWindowService({ windows, label: 'main', logger })
  let noteWindowCloses = 0
  const noteWindows = {
    closeAll: () => {
      noteWindowCloses += 1
    },
  }
  const session = createTestGraphSessionService({
    ipc,
    indexLifecycle,
    indexStore,
    noteFile,
    fileChanges,
    logger,
  })
  const dialog = createTestDialogService()
  const boot = createGraphBootService({
    graphSession: session,
    window,
    noteWindows,
    dialog,
    path: createPathService({ transport: createPosixPathTransport('/Users/me') }),
    platform: createTestPlatformService(options?.platform),
    logger,
  })
  return {
    boot,
    session,
    reveals: () => windows.record('main').reveals,
    noteWindowCloses: () => noteWindowCloses,
    dialog,
    logger,
    failures,
    commands: () => ipc.calls().map((call) => call.command),
    hasPendingOpen: (root: string) => pendingOpens.has(root),
    resolveOpen: (root: string) => {
      pendingOpens.get(root)?.()
      pendingOpens.delete(root)
    },
  }
}

/**
 * Boot a desktop main window and wait until its boot path settled.
 */
async function bootDesktop(options?: SetupOptions) {
  const context = setup(options)
  const stop = context.boot.boot()
  await expect.poll(() => context.session.get().status).not.toBe('loading')
  await expect.poll(() => context.session.get().status).not.toBe('opening')
  return { ...context, stop }
}

describe('GraphBootService desktop boot', () => {
  it('starts at the chooser when there are no recents', async () => {
    const { session } = await bootDesktop()
    expect(session.get()).toMatchObject({
      status: 'choosing',
      graph: null,
      session: null,
      error: null,
    })
  })

  it('reopens the most recent graph', async () => {
    const recents = [
      { root: '/known', name: 'known', openedMs: 2 },
      { root: '/older', name: 'older', openedMs: 1 },
    ]
    const context = await bootDesktop({ recents })
    expect(context.session.get()).toMatchObject({
      status: 'ready',
      graph: { root: '/known', name: 'known', generation: 1 },
      indexGeneration: 1,
      recents,
    })
  })

  it('reveals the window once the most recent graph is ready', async () => {
    const context = setup({
      recents: [{ root: '/known', name: 'known', openedMs: 1 }],
      holdOpens: true,
    })
    context.boot.boot()
    await expect.poll(() => context.hasPendingOpen('/known')).toBe(true)
    expect(context.reveals()).toBe(0)
    context.resolveOpen('/known')
    await expect.poll(() => context.reveals()).toBe(1)
    expect(context.session.get().status).toBe('ready')
  })

  it('reveals the window on the chooser when there are no recents', async () => {
    const context = setup()
    context.boot.boot()
    await expect.poll(() => context.reveals()).toBe(1)
    expect(context.session.get().status).toBe('choosing')
  })

  it('surfaces a failed recents read', async () => {
    const context = setup()
    context.failures.recents = true
    context.boot.boot()
    await expect.poll(() => context.session.get().status).toBe('choosing')
    expect(context.session.get().error).toMatch(/recents are corrupt/)
    await expect.poll(() => context.reveals()).toBe(1)
  })

  it('opens nothing when the boot was stopped before the recents arrived', async () => {
    const context = setup({ recents: [{ root: '/known', name: 'known', openedMs: 1 }] })
    const stop = context.boot.boot()
    stop()
    await expect.poll(() => context.session.get().recents).toHaveLength(1)
    await Promise.resolve()
    expect(context.session.get().status).toBe('loading')
    expect(context.commands()).not.toContain('graph_open')
    expect(context.reveals()).toBe(0)
  })

  it('waits for the host on mobile', async () => {
    const context = setup({
      platform: { appPlatform: 'ios' },
      recents: [{ root: '/known', name: 'known', openedMs: 1 }],
    })
    context.boot.boot()
    await Promise.resolve()
    expect(context.session.get().status).toBe('loading')
    expect(context.commands()).toEqual([])
  })
})

describe('GraphBootService note windows', () => {
  const recents = [{ root: '/known', name: 'known', openedMs: 1 }]

  it('closes note windows BEFORE the backend open bumps the session', async () => {
    // Their editors unmount, and their last edits land, against the
    // outgoing session's still-valid generation.
    const context = await bootDesktop({ holdOpens: true })
    const opened = context.boot.openRecent('/a')
    await expect.poll(() => context.hasPendingOpen('/a')).toBe(true)
    expect(context.noteWindowCloses()).toBe(1)
    context.resolveOpen('/a')
    await opened
  })

  it('closes them before forgetting the open graph, and only then', async () => {
    const context = await bootDesktop({
      recents: [...recents, { root: '/older', name: 'older', openedMs: 0 }],
    })
    // The boot open closed them once.
    expect(context.noteWindowCloses()).toBe(1)

    await context.boot.forgetRecent('/older')
    expect(context.noteWindowCloses()).toBe(1)

    await context.boot.forgetRecent('/known')
    expect(context.noteWindowCloses()).toBe(2)
    expect(context.session.get()).toMatchObject({ status: 'choosing', graph: null })
  })

  it('closes them before deleting the open graph', async () => {
    const context = await bootDesktop({ recents })
    await context.boot.deleteGraph()
    expect(context.commands()).toContain('graph_delete')
    expect(context.noteWindowCloses()).toBe(2)
    expect(context.session.get()).toMatchObject({ status: 'choosing', graph: null })
  })

  it('closes them and the graph to show the chooser, without the folder picker', async () => {
    const context = await bootDesktop({ recents })

    await context.boot.chooseGraph()

    expect(context.session.get()).toMatchObject({
      status: 'choosing',
      graph: null,
      indexGeneration: null,
      recents,
    })
    expect(context.noteWindowCloses()).toBe(2)
    expect(context.dialog.calls()).toEqual([])
  })
})

describe('GraphBootService folder picker', () => {
  it('opens the picked folder, suggesting iCloud Drive on a macOS first run', async () => {
    const context = await bootDesktop()
    context.dialog.setFolder('/fresh')

    await context.boot.pickAndOpen()

    expect(context.dialog.calls()).toEqual([
      {
        kind: 'folder',
        options: {
          title: 'Choose a graph folder',
          defaultPath: '/Users/me/Library/Mobile Documents/com~apple~CloudDocs',
        },
      },
    ])
    expect(context.session.get()).toMatchObject({ status: 'ready', graph: { root: '/fresh' } })
    expect(context.noteWindowCloses()).toBe(1)
  })

  it('suggests no folder once a graph is known', async () => {
    const context = await bootDesktop({ recents: [{ root: '/known', name: 'known', openedMs: 1 }] })
    await context.boot.pickAndOpen()
    expect(context.dialog.calls()).toEqual([
      { kind: 'folder', options: { title: 'Choose a graph folder' } },
    ])
    // A cancelled picker changes nothing.
    expect(context.session.get().graph?.root).toBe('/known')
  })

  it('suggests no folder off macOS', async () => {
    const context = await bootDesktop({ platform: { isMacosDesktop: false } })
    await context.boot.pickAndOpen()
    expect(context.dialog.calls()).toEqual([
      { kind: 'folder', options: { title: 'Choose a graph folder' } },
    ])
  })

  it('surfaces a picker failure without leaving the open graph', async () => {
    const context = await bootDesktop({ recents: [{ root: '/known', name: 'known', openedMs: 1 }] })
    context.dialog.pickFolder = () => Promise.reject(new Error('picker crashed'))
    await context.boot.pickAndOpen()
    expect(context.session.get()).toMatchObject({ status: 'ready', error: 'picker crashed' })
  })
})
