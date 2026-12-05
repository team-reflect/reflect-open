import { isShallowEqual, noop, returnNull } from '@ocavue/utils'
import type { MaybePromise } from '@reflect/utils'
import { isCaptureSpoolPath } from '../capture/capture-identity.ts'
import type { ActivityPort } from '../ports/activity-port.ts'
import type { ProgressPort } from '../ports/progress-port.ts'
import type { LoggerService } from '../ports/logger-service.ts'
import type { PersistenceFlushService } from '../graph/persistence-flush-service.ts'
import type { PlatformFacts } from '../ports/platform-facts.ts'
import { isMobilePlatform } from '../ports/platform-facts.ts'
import { errorMessage } from '../errors.ts'
import { isNotePath } from '../graph/paths.ts'
import type { FileChangeService } from '../indexing/file-change-service.ts'
import type { IndexLifecycleService } from '../indexing/index-lifecycle-service.ts'
import { WritableStore, type Store } from '../store.ts'
import type { Unlisten } from '../unlisten.ts'
import type { ICloudNativeService } from '../ipc/icloud-native-service.ts'
import type { ClockService, TimerHandle } from '../ports/clock-service.ts'
import { isICloudRoot } from './icloud-sync-service.ts'
import { isSyncError, type SyncEngine, type SyncEngineFactory, type SyncStatus } from './engine.ts'
import { describeConflictCopies } from './conflict-copies.ts'
import type { CredentialResolver } from './credential-resolver.ts'
import type { GitHostCredentialService } from './git-host-credential-service.ts'
import type { ChangedFile, GitCredential, GitRepositoryService } from './git-repository-service.ts'
import type { GithubAuthService } from './github-auth-service.ts'
import { classifyForbiddenStatus } from './github-forbidden.ts'
import { classifyRemote, type GitRemote } from './remote-url.ts'

/**
 * Git sync state as the UI sees it. `connected` means the graph has a repo,
 * an `origin` remote, the sign-in that remote needs, and a running engine.
 * `needsCredential` means `origin` is set but its sign-in is not stored: the
 * GitHub account is signed out, or the HTTPS host has no entry. SSH and path
 * remotes never land there: Rust resolves them locally.
 *
 * `disconnected` means no remote: on desktop such graphs still run the
 * local-history commit loop (see `startLocalHistory`), which the UI never
 * surfaces. So does `needsCredential`.
 */
export type GitSyncState =
  | { phase: 'loading' }
  | { phase: 'disconnected' }
  | { phase: 'needsCredential'; remoteUrl: string; remote: GitRemote }
  | {
      phase: 'connected'
      remoteUrl: string
      remote: GitRemote
      /**
       * True when this repository is the channel that carries the notes
       * between devices. False on an iCloud-hosted graph: iCloud carries
       * them, and Git keeps a history that updates after
       * `SECONDARY_CHANNEL_QUIET_MS` of quiet.
       */
      isPrimaryChannel: boolean
      status: SyncStatus
    }

/**
 * Quiet period after the last edit before a backup commit, on mobile.
 * Mobile foreground sessions are often shorter than the engine's default, so
 * with the default most edit-triggered pushes would wait for the next app open.
 */
const MOBILE_IDLE_MS = 10_000

/**
 * Quiet period before the network pass when Git is not the primary channel
 * (an iCloud-hosted graph with a remote). iCloud and Git then both move the
 * same files, so Git waits until iCloud and the user have both stopped.
 */
const SECONDARY_CHANNEL_QUIET_MS = 5 * 60_000

/**
 * How often a visible window asks the remote for its branch tip.
 */
const REMOTE_PROBE_MS = 90_000

/**
 * The (graph, index session) pair one {@link GitSyncService} backs up.
 */
export interface GitSyncServiceOptions {
  readonly root: string
  /**
   * The open graph's generation. Every git command is pinned to it.
   */
  readonly generation: number
  /**
   * The open index session's generation. Index writes are pinned to it.
   */
  readonly indexGeneration: number | null
}

export interface GitSyncServiceDeps {
  readonly git: GitRepositoryService
  readonly syncEngines: SyncEngineFactory
  /**
   * Which sign-in the graph's remote gets.
   */
  readonly credentials: CredentialResolver
  /**
   * A change to either sign-in store restarts the service, so a remote that
   * needed a sign-in picks it up and one that lost it stops.
   */
  readonly githubAuth: GithubAuthService
  readonly gitHostCredentials: GitHostCredentialService
  readonly fileChanges: FileChangeService
  /**
   * Applies the notes a pull changed.
   */
  readonly indexLifecycle: IndexLifecycleService
  readonly progress: ProgressPort
  readonly clock: ClockService
  readonly activity: ActivityPort
  readonly platform: PlatformFacts
  readonly persistenceFlush: PersistenceFlushService
  readonly logger: LoggerService
  /**
   * Reports the iCloud downloads still pending for an iCloud-hosted graph.
   */
  readonly icloudNative: ICloudNativeService
}

/**
 * The per-graph git sync lifecycle. It lives outside React so that every exit
 * path (partial-init failure, restart, dispose) goes through one `teardown()`,
 * which leaves no zombie engine or leaked listener. One service serves one
 * (graph, index session) pair.
 *
 * Owns: the connection probe, the sync engine, the watcher subscription that
 * feeds its debounce, the resume triggers (launch, window focus, visibility →
 * visible for mobile app resume, and back-online pulls), the quit-commit
 * hook, and the connect / disconnect / sync-now actions. Which remote to
 * connect is the connectors' business (`GithubConnector`, `GitHostConnector`).
 */
export interface GitSyncService extends Store<GitSyncState> {
  /**
   * Probe the graph and start the engine if fully connected. Idempotent;
   * overlapping calls run one after the other.
   */
  start(): MaybePromise<void>
  /**
   * Point `origin` at `remoteUrl`, align the local branch with `branch` (the
   * remote's default, so sync never forks a parallel branch), and restart.
   */
  connectRemote(remoteUrl: string, branch: string | null): Promise<void>
  /**
   * Stop syncing **this graph**: drop its remote. History and every sign-in
   * stay, so other graphs keep syncing.
   */
  disconnectGraph(): MaybePromise<void>
  /**
   * Full cycle now: fetch, pull, push. On an iCloud-hosted graph with a remote
   * it commits, and opens a quiet window only when none is open.
   */
  syncNow(): MaybePromise<void>
  /**
   * Tear everything down; the service is unusable afterwards.
   */
  dispose(): void
}

class GitSyncServiceImpl implements GitSyncService {
  readonly #deps: GitSyncServiceDeps
  readonly #generation: number
  readonly #root: string
  readonly #indexGeneration: number | null
  readonly #mobile: boolean
  readonly #resumeDisposers: Array<() => void> = []
  readonly #credentialDisposers: Array<() => void> = []
  /**
   * Serializes `start()` calls: two in flight at once would adopt two engines.
   */
  #startTail: Promise<void> = Promise.resolve()
  readonly #state = new WritableStore<GitSyncState>({ phase: 'loading' }, sameState)
  #disposed = false
  #engine: SyncEngine | null = null
  #unlisten: Unlisten | null = null
  #unregisterGitSyncFlusher: (() => void) | null = null
  #probeTimer: TimerHandle | null = null
  /**
   * Serializes direct index writes without delaying synchronous file-change fanout.
   */
  #remoteIndexTail: Promise<void> = Promise.resolve()
  /**
   * Invalidates index work that was queued before a service teardown/restart.
   */
  #remoteIndexEpoch = 0

  constructor(deps: GitSyncServiceDeps, options: GitSyncServiceOptions) {
    this.#deps = deps
    this.#generation = options.generation
    this.#root = options.root
    this.#indexGeneration = options.indexGeneration
    this.#mobile = isMobilePlatform(deps.platform.appPlatform) || deps.platform.surface.mobileApp
  }

  start(): Promise<void> {
    const run = this.#startTail.then(() => this.#runStart())
    this.#startTail = run.catch(noop)
    return run
  }

  async #runStart(): Promise<void> {
    const { git, syncEngines, credentials, progress, activity, logger, icloudNative, platform } =
      this.#deps
    this.#teardown()
    if (this.#disposed) {
      return
    }
    this.#setState({ phase: 'loading' })
    try {
      const status = await git.status(this.#generation)
      if (this.#disposed) {
        return
      }
      if (!status.initialized || status.remoteUrl === null) {
        this.#setState({ phase: 'disconnected' })
        await this.#startLocalHistory(status.initialized)
        return
      }
      const remoteUrl = status.remoteUrl
      const remote = classifyRemote(remoteUrl)
      // A missing sign-in fails at adoption, not at the first push: a public
      // HTTPS remote would pull anonymously and only 401 on push, so the other
      // device's edits arrive while this one's silently never leave.
      const resolved = await credentials.resolve(remote)
      if (this.#disposed) {
        return
      }
      // Subscribed only now: the resolver's first keychain read notifies the
      // GitHub store's own subscribers, and that read is not a change.
      this.#watchCredentials()
      if (resolved.kind === 'missing') {
        this.#setState({ phase: 'needsCredential', remoteUrl, remote })
        await this.#startLocalHistory(status.initialized)
        return
      }
      const getCredential = resolved.get
      const isPrimaryChannel = !isICloudRoot(this.#root)
      const next = syncEngines.create({
        generation: this.#generation,
        idleMs: this.#mobile ? MOBILE_IDLE_MS : undefined,
        quietMs: isPrimaryChannel ? undefined : SECONDARY_CHANNEL_QUIET_MS,
        networkReady: isPrimaryChannel
          ? undefined
          : async () => (await icloudNative.pendingCount(this.#root, 'notes')) === 0,
        // iOS can suspend us at any await. Do not begin a launch, online, or
        // debounced Git cycle after the document is hidden; the existing
        // visible/focus trigger below replays a full cycle on foreground.
        // The background flush (a commit, then one push) bypasses this gate
        // deliberately.
        canStartCycle: () => !this.#mobile || !activity.isHidden(),
        getCredential,
        peekCredential: resolved.peek,
        onStatus: (engineStatus) => {
          this.#setState({
            phase: 'connected',
            remoteUrl,
            remote,
            isPrimaryChannel,
            status: engineStatus,
          })
          // The classification reads the token with a refresh: not while iOS
          // can suspend the app. The next resume classifies it again.
          const hidden = this.#mobile && activity.isHidden()
          if (remote.kind === 'github' && isForbidden(engineStatus) && !hidden) {
            void this.#classifyForbidden(engineStatus, remoteUrl, remote, isPrimaryChannel)
          }
        },
        onLargeFilesSkipped: (files) => {
          // Surface the guardrail loudly: these files are NOT in the backup.
          const names = files.map((file) => file.path).join(', ')
          progress.fail('Backing up', `Too large to back up (kept local): ${names}`)
        },
        onRemoteChanges: (changes) => this.#onRemoteChanges(changes),
        onReview: (paths) => progress.fail('Syncing', describeConflictCopies(paths)),
      })
      this.#setState({
        phase: 'connected',
        remoteUrl,
        remote,
        isPrimaryChannel,
        status: { state: 'idle' },
      })
      // On mobile, the background flush also pushes: a phone is often put
      // away right after an edit, and its next launch can be hours away.
      this.#adoptEngine(next, this.#mobile && isPrimaryChannel ? 'push' : 'commit')

      this.#resumeDisposers.push(activity.subscribeResume(() => void next.syncNow()))
      if (isPrimaryChannel && platform.isNativeShell) {
        this.#armProbe(next, getCredential)
      }

      void next.syncNow() // launch pull: pick up other devices' changes
    } catch (error) {
      // Tear down any partially-built lifecycle, so no zombie engine keeps
      // timers or git work running behind a disconnected UI.
      this.#teardown()
      if (!this.#disposed) {
        logger.error('backup start failed:', errorMessage(error))
        this.#setState({ phase: 'disconnected' })
      }
    }
  }

  readonly get = this.#state.get

  readonly subscribe = this.#state.subscribe

  async disconnectGraph(): Promise<void> {
    await this.#deps.git.disconnect(this.#generation)
    await this.start()
  }

  async syncNow(): Promise<void> {
    await this.#engine?.syncNow()
  }

  async connectRemote(remoteUrl: string, branch: string | null): Promise<void> {
    await this.#deps.git.setup(remoteUrl, branch, this.#generation)
    await this.start()
  }

  dispose(): void {
    this.#disposed = true
    this.#teardown()
    for (const dispose of this.#credentialDisposers.splice(0)) {
      dispose()
    }
  }

  /**
   * Restart when a sign-in store changes: a remote that was waiting for its
   * sign-in picks it up; a GitHub remote whose account signed out stops. SSH
   * and path remotes take no sign-in, so nothing restarts them.
   */
  #watchCredentials(): void {
    if (this.#credentialDisposers.length > 0) {
      return
    }
    const onChange = (): void => {
      const state = this.#state.get()
      const affected =
        state.phase === 'needsCredential' ||
        (state.phase === 'connected' &&
          (state.remote.kind === 'github' || state.remote.kind === 'https'))
      if (affected) {
        void this.start()
      }
    }
    this.#credentialDisposers.push(
      this.#deps.githubAuth.subscribe(onChange),
      this.#deps.gitHostCredentials.subscribe(onChange),
    )
  }

  #setState(next: GitSyncState): void {
    if (this.#disposed) {
      return
    }
    this.#state.set(next)
  }

  /**
   * The single teardown path. Every exit (failure, dispose, restart) takes it.
   */
  #teardown(): void {
    this.#remoteIndexEpoch += 1
    this.#clearProbe()
    this.#engine?.stop()
    this.#engine = null
    this.#unlisten?.()
    this.#unlisten = null
    for (const dispose of this.#resumeDisposers.splice(0)) {
      dispose()
    }
    this.#unregisterGitSyncFlusher?.()
    this.#unregisterGitSyncFlusher = null
  }

  #clearProbe(): void {
    if (this.#probeTimer !== null) {
      this.#deps.clock.clearTimeout(this.#probeTimer)
      this.#probeTimer = null
    }
  }

  #armProbe(engine: SyncEngine, getCredential: () => MaybePromise<GitCredential | null>): void {
    this.#probeTimer = this.#deps.clock.setTimeout(() => {
      this.#probeTimer = null
      void this.#probe(engine, getCredential)
    }, REMOTE_PROBE_MS)
  }

  /**
   * One probe tick: ask the remote for its branch tip and pull when it moved.
   * A failed probe is logged and the next one runs on schedule.
   */
  async #probe(
    engine: SyncEngine,
    getCredential: () => MaybePromise<GitCredential | null>,
  ): Promise<void> {
    const { git, activity, logger } = this.#deps
    const state = this.#state.get()
    const failed = state.phase === 'connected' && state.status.state === 'error'
    if (!activity.isHidden() && !failed) {
      try {
        const credential = await getCredential()
        const tip = await git.remoteHead(credential, this.#generation)
        if (this.#engine !== engine) {
          return
        }
        if (tip.remoteOid !== null && tip.remoteOid !== tip.trackingOid) {
          void engine.syncNow()
        }
      } catch (error) {
        if (this.#engine !== engine) {
          return
        }
        logger.info('remote probe failed:', errorMessage(error))
      }
    }
    if (this.#engine === engine) {
      this.#armProbe(engine, getCredential)
    }
  }

  #onRemoteChanges(changes: ChangedFile[]): MaybePromise<void> {
    const { fileChanges, indexLifecycle, logger } = this.#deps
    if (changes.length === 0) {
      return
    }
    // Capture before fanout: a synchronous subscriber can tear down/restart
    // the service, and work from this old merge must remain invalidated.
    const notificationEpoch = this.#remoteIndexEpoch
    // The launch pull can land before the file watcher starts, so notify
    // consumers directly. Each subscriber filters the batch by path. The notes
    // are also marked dirty for the index, which is idempotent.
    const fileChangeBatch = changes.map(({ path, kind, modifiedMs }) => {
      return modifiedMs === null || modifiedMs === undefined
        ? { path, kind }
        : { path, kind, modifiedMs }
    })
    fileChanges.emit({ changes: fileChangeBatch, source: 'pull' })
    const indexable = fileChangeBatch.filter((change) => isNotePath(change.path))
    const indexGeneration = this.#indexGeneration
    if (indexGeneration !== null && indexable.length > 0) {
      const task = this.#remoteIndexTail.then(async () => {
        // Teardown stops the engine and invalidates work that has not begun.
        // A landed merge was already fanned out synchronously above; the next
        // watcher/reconcile pass can rebuild this disposable projection.
        if (this.#disposed || notificationEpoch !== this.#remoteIndexEpoch) {
          return
        }
        indexLifecycle.markDirty(indexable, indexGeneration, this.#generation)
        await indexLifecycle.drained()
      })
      // The index writes of successive merges stay ordered. Their handled
      // promise is what the engine joins before idle; failure is logged but
      // never prevents the already-concurrent Git push of Markdown truth.
      this.#remoteIndexTail = task.catch((cause) => {
        logger.error('pulled-note index write failed:', cause)
      })
      return this.#remoteIndexTail
    }
  }

  /**
   * Wire an engine into the watcher (which feeds its debounce) and the
   * quit-time and background flusher, which commits or also pushes once.
   */
  #adoptEngine(next: SyncEngine, flush: 'commit' | 'push'): void {
    const { fileChanges, persistenceFlush } = this.#deps
    this.#engine = next
    // Spooled capture envelopes (`.reflect/inbox/`) are git-ignored and
    // drained soon, so they skip the commit debounce. The drain's own note
    // writes arrive as ordinary changes right after.
    this.#unlisten = fileChanges.subscribe(({ changes, source }) => {
      if (source === 'pull') {
        return
      }
      if (changes.some((change) => !isCaptureSpoolPath(change.path))) {
        next.noteChanged()
      }
    })
    // The flusher queues behind any running cycle, so it never lands between
    // a pull's ref move and its checkout. Desktop quit commits locally only.
    this.#unregisterGitSyncFlusher = persistenceFlush.registerFlusher('git-sync', () => {
      return flush === 'push' ? next.pushHidden() : next.commitNow()
    })
  }

  /**
   * Local history (desktop only): a graph without a syncing engine still gets
   * a repository and the debounced commit loop, so every edit stays
   * revertable. Nothing is fetched or pushed. Connecting a backup later adopts
   * this repository, history included.
   *
   * It runs on every no-engine path, including a signed-out remote, except a
   * failed `git.status`: the repo state is then unknown, and `git.setup` could
   * initialize a repository on a broken graph.
   *
   * Starting it is best effort, so it never replaces the state the caller
   * just published (for example `needsCredential`).
   */
  async #startLocalHistory(initialized: boolean): Promise<void> {
    const { git, syncEngines, platform, logger } = this.#deps
    // Real git needs the native shell; the browser-dev bridge has none.
    if (this.#mobile || !platform.isNativeShell) {
      return
    }
    try {
      if (!initialized) {
        await git.setup(null, null, this.#generation)
      }
      if (this.#disposed) {
        return
      }
      const next = syncEngines.create({
        generation: this.#generation,
        localOnly: true,
        getCredential: returnNull,
        onStatus: (engineStatus) => {
          // No UI surfaces local history, so a failing commit loop (disk full,
          // corrupted repo) must at least leave a trace for diagnosis.
          if (engineStatus.state === 'error') {
            logger.error('local history commit failed:', engineStatus.message)
          }
        },
      })
      this.#adoptEngine(next, 'commit')
      void next.syncNow() // first snapshot: commit whatever is already pending
    } catch (error) {
      // `adoptEngine` assigns the engine before it subscribes, so a
      // half-built lifecycle takes the same teardown as every other failure.
      // No zombie engine keeps timers alive behind the caller's state.
      this.#teardown()
      logger.error('local history failed to start:', errorMessage(error))
    }
  }

  async #classifyForbidden(
    status: SyncStatus,
    remoteUrl: string,
    remote: Extract<GitRemote, { kind: 'github' }>,
    isPrimaryChannel: boolean,
  ): Promise<void> {
    const next = await classifyForbiddenStatus(this.#deps.githubAuth, remote.repo)
    // Only replace the exact status this probe was asked about.
    const state = this.#state.get()
    if (next !== null && state.phase === 'connected' && state.status === status) {
      this.#setState({ phase: 'connected', remoteUrl, remote, isPrimaryChannel, status: next })
    }
  }
}

export function createGitSyncService(
  deps: GitSyncServiceDeps,
  options: GitSyncServiceOptions,
): GitSyncService {
  return new GitSyncServiceImpl(deps, options)
}

/**
 * An `auth` error that is really an HTTP 403 (libgit2 phrases it `status code: 403`).
 */
function isForbidden(status: SyncStatus): boolean {
  return isSyncError(status) && status.errorKind === 'auth' && status.message.includes('403')
}

/**
 * Whether two states are equal for the subscribers of a {@link GitSyncService}.
 */
export function sameState(a: GitSyncState, b: GitSyncState): boolean {
  if (a.phase === 'needsCredential' && b.phase === 'needsCredential') {
    return a.remoteUrl === b.remoteUrl
  }
  if (a.phase !== 'connected' || b.phase !== 'connected') {
    return a.phase === b.phase
  }
  return (
    a.remoteUrl === b.remoteUrl &&
    a.isPrimaryChannel === b.isPrimaryChannel &&
    isShallowEqual(a.status, b.status)
  )
}
