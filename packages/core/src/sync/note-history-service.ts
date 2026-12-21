import type { NoteDocumentService } from '../documents/note-document-service.ts'
import { splitDoc } from '../documents/note-session-doc.ts'
import { AppError } from '../errors.ts'
import { requireGraphSession, type GraphSessionSource } from '../graph/graph-session.ts'
import type { PersistenceFlushService } from '../graph/persistence-flush-service.ts'
import { splitFrontmatter } from '../markdown/frontmatter.ts'
import type {
  GitRepositoryService,
  NoteHistoryPage,
  NoteRevision,
} from './git-repository-service.ts'

/**
 * Revisions per {@link NoteHistoryService.revisions} page.
 */
export const NOTE_HISTORY_PAGE_SIZE = 50

/**
 * A note's past versions, read from the graph's git repository: the backup
 * commits (or, without a remote, the local-history commits) that changed it.
 */
export interface NoteHistoryService {
  /**
   * A page of the note's revisions, newest first, following renames. `after`
   * is the previous page's `nextCursor`. The first page first commits pending
   * edits through the sync queue, so it normally includes the latest text and
   * a rename that HEAD lacks; when that commit fails, it shows HEAD as is.
   */
  revisions(path: string, after: string | null): Promise<NoteHistoryPage>
  /**
   * The note's full text at `revision`.
   */
  revisionText(revision: NoteRevision): Promise<string>
  /**
   * Replace the body of the note at `path` with `revision`'s, in place. The
   * current frontmatter stays: the id, the `private` flag, pins and gist
   * metadata describe the note now, and an old block could silently unlock a
   * private note. Pending edits are saved and committed first, so the text
   * being replaced stays in history and the restore can itself be undone;
   * when that commit didn't land, nothing is restored.
   */
  restore(path: string, revision: NoteRevision): Promise<void>
}

export interface NoteHistoryServiceDeps {
  readonly gitRepository: GitRepositoryService
  readonly noteDocuments: NoteDocumentService
  readonly persistenceFlush: PersistenceFlushService
  readonly graphSession: GraphSessionSource
}

class NoteHistoryServiceImpl implements NoteHistoryService {
  readonly #deps: NoteHistoryServiceDeps

  constructor(deps: NoteHistoryServiceDeps) {
    this.#deps = deps
  }

  async revisions(path: string, after: string | null): Promise<NoteHistoryPage> {
    const generation = this.#generation()
    if (after === null) {
      await this.#deps.persistenceFlush.flushAll()
    }
    return await this.#deps.gitRepository.noteHistory(
      path,
      after,
      NOTE_HISTORY_PAGE_SIZE,
      generation,
    )
  }

  async revisionText(revision: NoteRevision): Promise<string> {
    return await this.#deps.gitRepository.noteRevision(revision, this.#generation())
  }

  async restore(path: string, revision: NoteRevision): Promise<void> {
    const { gitRepository, noteDocuments, persistenceFlush } = this.#deps
    const generation = this.#generation()
    const text = await gitRepository.noteRevision(revision, generation)
    await persistenceFlush.flushAll()
    // The flush never rejects, so check its outcome: the text being replaced
    // must be the note at HEAD, or it would be lost from history.
    const committed = await gitRepository.noteRevision(
      { ...revision, oid: 'HEAD', path },
      generation,
    )
    const { body } = splitFrontmatter(text)
    await noteDocuments.commitSourceEdit(
      path,
      (current) => {
        if (!sameNoteText(current, committed)) {
          throw new AppError('io', 'Couldn’t save the current version to history first')
        }
        const header = current.slice(0, splitFrontmatter(current).bodyOffset)
        // A closing fence at the very end of the file has no newline after it;
        // without one the body would run into the fence and the frontmatter,
        // `private` included, would stop parsing.
        return (header === '' || header.endsWith('\n') ? header : `${header}\n`) + body
      },
      { generation },
    )
  }

  #generation(): number {
    return requireGraphSession(this.#deps.graphSession).generation
  }
}

/**
 * Whether two texts of a note are the same once an open session's header
 * normalization (one blank line after the frontmatter) is applied to both: a
 * clean session holds that form while disk and HEAD keep the raw text.
 */
function sameNoteText(left: string, right: string): boolean {
  const leftDoc = splitDoc(left)
  const rightDoc = splitDoc(right)
  return leftDoc.header === rightDoc.header && leftDoc.body === rightDoc.body
}

export function createNoteHistoryService(deps: NoteHistoryServiceDeps): NoteHistoryService {
  return new NoteHistoryServiceImpl(deps)
}
