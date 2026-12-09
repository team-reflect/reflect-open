import { createInterface } from 'node:readline'
import type { IndexedNote } from '@reflect/types'
import { z } from 'zod'
import { AppError } from '../errors.ts'
import type { LocalNoteRead } from '../graph/note-file-service.ts'
import { isTemplatePath } from '../graph/paths.ts'
import {
  createAssetDescriptionText,
  MAX_ASSET_TEXT_CHARS,
} from '../indexing/asset-description-text.ts'
import { buildIndexedNote, PROJECTION_VERSION } from '../indexing/indexed-note.ts'
import { parseNote } from '../markdown/extract.ts'
import { chunkAssetDescriptions, chunkNote, type NoteChunk } from './chunk.ts'

const diskNotes = z.array(
  z.object({
    path: z.string(),
    source: z.string(),
    fileHash: z.string(),
    mtime: z.number(),
    publicOnDisk: z.boolean(),
  }),
)

const localRead = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('content'), content: z.string() }),
  z.object({ kind: z.literal('missing') }),
  z.object({ kind: z.literal('unavailable') }),
])

/** Share the desktop's asset folding and chunking without a desktop IPC session. */
export async function projectAgentBatch(
  input: unknown,
  readLocal: (path: string, notePath: string) => Promise<LocalNoteRead>,
): Promise<{ version: number; rows: ({ indexed: IndexedNote; chunks: NoteChunk[] } | null)[] }> {
  const notes = diskNotes.parse(input)
  const rows = []
  for (const note of notes) {
    const parsed = parseNote({ path: note.path, source: note.source })
    const assetText = createAssetDescriptionText({
      noteFile: { readLocal: (path) => readLocal(path, note.path) },
    })
    const gathered = await assetText.gatherBodies(
      parsed.assets.map((asset) => asset.path),
      0,
    )
    if (gathered.evicted.length > 0) {
      rows.push(null)
      continue
    }
    rows.push({
      indexed: buildIndexedNote(parsed, {
        ...note,
        assetText: gathered.bodies
          .map((entry) => entry.body)
          .join('\n\n')
          .slice(0, MAX_ASSET_TEXT_CHARS),
      }),
      chunks:
        note.publicOnDisk && !parsed.frontmatter.private && !isTemplatePath(note.path)
          ? [
              ...(await chunkNote(note.path, note.source, parsed)),
              ...(await chunkAssetDescriptions(gathered.bodies, note.source.length + 1)),
            ]
          : [],
    })
  }
  return { version: PROJECTION_VERSION, rows }
}

if (import.meta.main) {
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  const lines = input[Symbol.asyncIterator]()
  const receive = async (): Promise<unknown> => {
    const line = await lines.next()
    if (line.done) {
      throw new Error('Unexpected end of projector input')
    }
    return JSON.parse(line.value)
  }
  const send = (message: unknown): void => {
    process.stdout.write(`${JSON.stringify(message)}\n`)
  }
  try {
    const result = await projectAgentBatch(await receive(), async (path, notePath) => {
      send({ kind: 'read', notePath, path })
      const read = localRead.parse(await receive())
      if (read.kind === 'missing') {
        throw new AppError('notFound', 'No asset description')
      }
      return read.kind === 'unavailable' ? { kind: 'evicted' } : read
    })
    send({ kind: 'projection', ...result })
  } finally {
    input.close()
  }
}
