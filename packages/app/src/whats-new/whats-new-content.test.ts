import { describe, expect, it } from 'vitest'
import { WHATS_NEW } from './whats-new-content.ts'

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/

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
