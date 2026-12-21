import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestClockService, type TestClockService } from '../testing/clock.ts'
import { createTestLoggerService } from '../testing/logger.ts'
import { createTestStorageService, type TestStorageService } from '../testing/storage.ts'
import { createTestICloudNativeService, type TestICloudNativeService } from '../testing/sync.ts'
import { createICloudStallService, type ICloudStallService } from './icloud-stall-service.ts'

const ROOT = '/iCloud/Documents/Notes'
const CHECK_MS = 5 * 60_000
const DAY_MS = 24 * 60 * 60_000

let clock: TestClockService
let icloud: TestICloudNativeService
let storage: TestStorageService
let stall: ICloudStallService

function launch(): void {
  stall = createICloudStallService(
    { icloudNative: icloud, clock, storage, logger: createTestLoggerService() },
    { root: ROOT },
  )
}

beforeEach(() => {
  clock = createTestClockService({ now: Date.UTC(2026, 11, 3) })
  icloud = createTestICloudNativeService()
  storage = createTestStorageService()
})

afterEach(() => {
  stall.dispose()
})

describe('ICloudStallService', () => {
  it('shows the hint when the same note stays evicted for one check', async () => {
    icloud.setFirstPending(`${ROOT}/notes/a.md`)
    launch()
    await clock.advance(0)
    expect(stall.get()).toBe(false)
    await clock.advance(CHECK_MS)
    expect(stall.get()).toBe(true)

    icloud.setFirstPending(null)
    await clock.advance(CHECK_MS)
    expect(stall.get()).toBe(false)
  })

  it('waits another check when a different note is evicted', async () => {
    icloud.setFirstPending(`${ROOT}/notes/a.md`)
    launch()
    await clock.advance(0)
    icloud.setFirstPending(`${ROOT}/notes/b.md`)
    await clock.advance(CHECK_MS)
    expect(stall.get()).toBe(false)
    await clock.advance(CHECK_MS)
    expect(stall.get()).toBe(true)
  })

  it('compares with the check of the previous launch', async () => {
    icloud.setFirstPending(`${ROOT}/notes/a.md`)
    launch()
    await clock.advance(0)
    stall.dispose()

    launch()
    await clock.advance(0)
    expect(stall.get()).toBe(true)
  })

  it('hides the hint for two weeks after confirm', async () => {
    icloud.setFirstPending(`${ROOT}/notes/a.md`)
    launch()
    await clock.advance(CHECK_MS)
    stall.confirm()
    expect(stall.get()).toBe(false)

    await clock.advance(14 * DAY_MS - CHECK_MS)
    expect(stall.get()).toBe(false)
    await clock.advance(CHECK_MS)
    expect(stall.get()).toBe(true)
  })
})
