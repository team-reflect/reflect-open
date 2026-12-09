import { expect, test } from 'vitest'
import type { LocalNoteRead } from '../graph/note-file-service.ts'
import { AppError } from '../errors.ts'
import { projectAgentBatch } from './agent-projector.ts'

const note = {
  path: 'note.md',
  source: '# Note\n\n![Diagram](diagram.png)',
  fileHash: 'hash',
  mtime: 1,
  publicOnDisk: true,
}

function readSidecar(response: LocalNoteRead): (path: string) => Promise<LocalNoteRead> {
  return (path) => {
    return path === 'diagram.png.reflect.md'
      ? Promise.resolve(response)
      : Promise.reject(new AppError('notFound', 'No asset description'))
  }
}

const caption = readSidecar({ kind: 'content', content: 'A unique diagram caption.' })
const unavailable = readSidecar({ kind: 'evicted' })

test('folds a referenced description into keyword search and chunks', async () => {
  const { rows } = await projectAgentBatch([note, { ...note, publicOnDisk: false }], caption)
  expect(rows[0]?.indexed.assetText).toBe('A unique diagram caption.')
  expect(rows[0]?.chunks.some(({ text }) => text.includes('A unique diagram caption.'))).toBe(true)
  expect(rows[1]?.chunks).toEqual([])
})

test('defers replacement when a referenced description is evicted', async () => {
  const { rows } = await projectAgentBatch([note], unavailable)
  expect(rows).toEqual([null])
})

test('does not chunk private frontmatter even when the disk flag is public', async () => {
  const { rows } = await projectAgentBatch(
    [{ ...note, source: `---\nprivate: true\n---\n${note.source}` }],
    caption,
  )
  expect(rows[0]?.chunks).toEqual([])
})

test('defers only the note with a refused sidecar', async () => {
  const { rows } = await projectAgentBatch(
    [note, { ...note, source: 'Unrelated note.' }],
    unavailable,
  )
  expect(rows[0]).toBeNull()
  expect(rows[1]?.indexed.path).toBe(note.path)
})
