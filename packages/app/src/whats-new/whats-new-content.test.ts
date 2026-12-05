import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { marketingVersion } from '@reflect/core'
import { WHATS_NEW } from './whats-new-content.ts'

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/

const webPackage = z
  .object({ version: z.string() })
  .parse(
    JSON.parse(readFileSync(new URL('../../../../apps/web/package.json', import.meta.url), 'utf8')),
  )

function compareVersions(left: string, right: string): number {
  const leftParts = left.split('.').map(Number)
  const rightParts = right.split('.').map(Number)
  for (const [index, leftPart] of leftParts.entries()) {
    const difference = leftPart - (rightParts[index] ?? 0)
    if (difference !== 0) {
      return difference
    }
  }
  return 0
}

describe('WHATS_NEW', () => {
  const versions = Object.keys(WHATS_NEW)

  it('keys every list by a marketing version, newest first', () => {
    for (const version of versions) {
      expect(version).toMatch(VERSION_PATTERN)
    }
    expect(versions).toEqual(versions.toSorted((left, right) => compareVersions(right, left)))
  })

  it('has no version newer than the next release', () => {
    const next = marketingVersion(webPackage.version)
    for (const version of versions) {
      expect(
        compareVersions(version, next),
        `${version} is newer than ${next}`,
      ).toBeLessThanOrEqual(0)
    }
  })

  it('gives every item an id that no other item uses, in any version', () => {
    const ids = Object.values(WHATS_NEW)
      .flat()
      .map((item) => item.id)
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([])
  })

  it('shows every item on at least one platform', () => {
    for (const item of Object.values(WHATS_NEW).flat()) {
      expect(item.platforms.length, item.id).toBeGreaterThan(0)
    }
  })
})
