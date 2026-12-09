import { lstatSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { IndexedNote } from '@reflect/types'
import { z } from 'zod'
import { AppError } from '../errors.ts'
import { isSafeVisibleGraphPath, isTemplatePath } from '../graph/paths.ts'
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

function localFile(path: string): ReturnType<typeof lstatSync> | undefined {
  try {
    return lstatSync(path)
  } catch (cause) {
    if (cause instanceof Error && 'code' in cause && cause.code === 'ENOENT') {
      return undefined
    }
    throw cause
  }
}

/** Share the desktop's asset folding and chunking without a desktop IPC session. */
export async function projectAgentBatch(
  root: string,
  input: unknown,
): Promise<{ version: number; rows: ({ indexed: IndexedNote; chunks: NoteChunk[] } | null)[] }> {
  const notes = diskNotes.parse(input)
  const assetText = createAssetDescriptionText({
    noteFile: {
      async readLocal(path) {
        if (!isSafeVisibleGraphPath(path)) {
          throw new AppError('traversal', 'Invalid asset description path')
        }
        let absolute = root
        for (const part of path.split('/')) {
          absolute = join(absolute, part)
          if (localFile(absolute)?.isSymbolicLink()) {
            throw new AppError('traversal', 'Symlinked asset description path')
          }
        }
        const stat = localFile(absolute)
        if (!stat?.isFile()) {
          const placeholder = join(dirname(absolute), `.${basename(absolute)}.icloud`)
          if (localFile(placeholder)?.isFile()) {
            return { kind: 'evicted' }
          }
          throw new AppError('notFound', 'No asset description')
        }
        // On Darwin, avoid hydrating nonempty files with no locally allocated blocks.
        if (process.platform === 'darwin' && stat.size > 0 && stat.blocks === 0) {
          return { kind: 'evicted' }
        }
        return { kind: 'content', content: await readFile(absolute, 'utf8') }
      },
    },
  })
  const rows = []
  for (const note of notes) {
    const parsed = parseNote({ path: note.path, source: note.source })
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
  process.stdout.write(
    JSON.stringify(
      await projectAgentBatch(process.argv[2] ?? '', JSON.parse(readFileSync(0, 'utf8'))),
    ),
  )
}
