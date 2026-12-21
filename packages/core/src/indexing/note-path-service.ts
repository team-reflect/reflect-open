import type { NoteFileService } from '../graph/note-file-service.ts'
import { notePath, templatePath } from '../graph/paths.ts'
import { slugForTitle } from '../markdown/slug.ts'
import type { DatabaseService } from './database-service.ts'

/**
 * Collision-free note-path selection: where a note's file should live for
 * its title. Notes are `notes/<slug>.md`; when that's taken, `<slug>-2.md`,
 * `-3`, and so on. The numeric suffix is the *entire* collision policy. A
 * candidate is taken when **either** the index has a row for it or the file
 * exists on disk: the index lags the watcher by a debounce, and an unindexed
 * file must never be clobbered.
 *
 * Note creation does not probe here: it claims each candidate atomically
 * through the no-clobber `note_create` command, where disk occupancy is the
 * only authority. See `docs/readable-filenames.md`.
 */

/**
 * Far beyond any real graph's same-slug population. Hitting it means the
 * probe always answers taken, so the loop throws instead of spinning.
 */
const MAX_COLLISION_PROBES = 1000

/**
 * Candidates are the bare slug, then `-2`, `-3`, and so on. The note's own
 * current path (when given) is always an acceptable answer, so a note never
 * collides with itself or tightens to a shorter suffix.
 */
async function probeNotePath(
  slug: string,
  taken: (candidate: string) => Promise<boolean>,
  currentPath: string | null,
  buildPath: (slug: string) => string = notePath,
): Promise<string> {
  for (let ordinal = 1; ordinal <= MAX_COLLISION_PROBES; ordinal += 1) {
    const candidate = buildPath(ordinal === 1 ? slug : `${slug}-${ordinal}`)
    if (candidate === currentPath) {
      return currentPath
    }
    if (!(await taken(candidate))) {
      return candidate
    }
  }
  throw new Error(`no available note path for slug "${slug}" after ${MAX_COLLISION_PROBES} probes`)
}

export interface NotePathServiceDeps {
  readonly database: DatabaseService
  readonly noteFile: NoteFileService
}

/**
 * Readable, collision-free paths for note and template titles.
 */
export interface NotePathService {
  /**
   * The first available `templates/…` path for `slug`. `taken` is injectable
   * for tests; the default probes the index and the filesystem.
   */
  availableTemplatePath(slug: string, taken?: (path: string) => Promise<boolean>): Promise<string>
  /**
   * Where `path`'s template file should live for `title`:
   * {@link NotePathService.slugPathForTitle}'s semantics in the templates directory.
   */
  templateSlugPathForTitle(
    path: string,
    title: string,
    taken?: (candidate: string) => Promise<boolean>,
  ): Promise<string>
  /**
   * Where `path`'s file should live for `title`: the slug path with a
   * collision suffix, or `path` unchanged when its name already matches, so a
   * no-op rename never moves a file onto a `-2` suffix.
   */
  slugPathForTitle(
    path: string,
    title: string,
    taken?: (candidate: string) => Promise<boolean>,
  ): Promise<string>
}

class NotePathServiceImpl implements NotePathService {
  readonly #deps: NotePathServiceDeps

  constructor(deps: NotePathServiceDeps) {
    this.#deps = deps
  }

  async availableTemplatePath(
    slug: string,
    taken: (path: string) => Promise<boolean> = (path) => this.#pathTaken(path),
  ): Promise<string> {
    return await probeNotePath(slug, taken, null, templatePath)
  }

  async templateSlugPathForTitle(
    path: string,
    title: string,
    taken: (candidate: string) => Promise<boolean> = (candidate) => this.#pathTaken(candidate),
  ): Promise<string> {
    return await probeNotePath(slugForTitle(title), taken, path, templatePath)
  }

  async slugPathForTitle(
    path: string,
    title: string,
    taken: (candidate: string) => Promise<boolean> = (candidate) => this.#pathTaken(candidate),
  ): Promise<string> {
    return await probeNotePath(slugForTitle(title), taken, path)
  }

  async #pathTaken(path: string): Promise<boolean> {
    const { database, noteFile } = this.#deps
    if (await database.read('index_path_taken', { path })) {
      return true
    }
    return await noteFile.exists(path)
  }
}

export function createNotePathService(deps: NotePathServiceDeps): NotePathService {
  return new NotePathServiceImpl(deps)
}
