import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { isTemplatePath } from '../graph/paths.ts'
import { buildIndexedNote, PROJECTION_VERSION } from '../indexing/indexed-note.ts'
import { parseNote } from '../markdown/extract.ts'
import { chunkNote } from './chunk.ts'

const diskNotes = z.array(
  z.object({
    path: z.string(),
    source: z.string(),
    fileHash: z.string(),
    mtime: z.number(),
    publicOnDisk: z.boolean(),
  }),
)

async function main(): Promise<void> {
  const notes = diskNotes.parse(JSON.parse(readFileSync(0, 'utf8')))
  const rows = []
  for (const note of notes) {
    const parsed = parseNote({ path: note.path, source: note.source })
    rows.push({
      indexed: buildIndexedNote(parsed, note),
      chunks:
        note.publicOnDisk && !parsed.frontmatter.private && !isTemplatePath(note.path)
          ? await chunkNote(note.path, note.source, parsed)
          : [],
    })
  }
  process.stdout.write(JSON.stringify({ version: PROJECTION_VERSION, rows }))
}

await main()
