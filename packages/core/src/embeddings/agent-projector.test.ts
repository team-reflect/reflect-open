import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { projectAgentBatch } from './agent-projector.ts'

let root: string
const note = {
  path: 'note.md',
  source: '# Note\n\n![Diagram](diagram.png)',
  fileHash: 'hash',
  mtime: 1,
  publicOnDisk: true,
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'reflect-projector-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

test('folds a referenced description into keyword search and chunks', async () => {
  writeFileSync(join(root, 'diagram.png.reflect.md'), 'A unique diagram caption.')
  const { rows } = await projectAgentBatch(root, [note, { ...note, publicOnDisk: false }])
  expect(rows[0]?.indexed.assetText).toBe('A unique diagram caption.')
  expect(rows[0]?.chunks.some(({ text }) => text.includes('A unique diagram caption.'))).toBe(true)
  expect(rows[1]?.chunks).toEqual([])
})

test('defers replacement when a referenced description is evicted', async () => {
  writeFileSync(join(root, '.diagram.png.reflect.md.icloud'), '')
  const { rows } = await projectAgentBatch(root, [note])
  expect(rows).toEqual([null])
})
