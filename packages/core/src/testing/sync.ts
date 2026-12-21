import type { MaybePromise } from '@reflect/utils'
import { AppError } from '../errors.ts'
import { WritableStore } from '../store.ts'
import type { Unlisten } from '../unlisten.ts'
import type {
  ICloudNativeService,
  IcloudDownloadScope,
  IcloudScanOptions,
  IcloudStatus,
  IcloudSweepOutcome,
} from '../ipc/icloud-native-service.ts'
import type { ClockService } from '../ports/clock-service.ts'
import type { HttpService } from '../ports/http-service.ts'
import { sameState, type GitSyncService, type GitSyncState } from '../sync/git-sync-service.ts'
import type {
  ConnectExistingRepoOptions,
  ConnectExistingResult,
  ConnectNewRepoOptions,
  GithubConnector,
} from '../sync/github-connector.ts'
import type {
  ConnectGitHostInput,
  GitHostConnector,
  GitHostSignIn,
} from '../sync/git-host-connector.ts'
import type { ICloudSyncService } from '../sync/icloud-sync-service.ts'
import type { SecretStoreService } from '../secrets/secret-store-service.ts'
import type {
  CommitOutcome,
  GitCredential,
  GitRepositoryService,
  GitStatus,
  NoteHistoryPage,
  NoteRevision,
  PullOutcome,
  PushOutcome,
  RemoteDelta,
  RemoteTip,
} from '../sync/git-repository-service.ts'
import {
  createGithubAuthService,
  GITHUB_AUTH_SECRET,
  type DeviceFlowStart,
  type DevicePollResult,
  type GithubAuth,
  type GithubAuthService,
  type GithubAuthState,
  type GithubUser,
  type RunDeviceFlowOptions,
} from '../sync/github-auth-service.ts'
import type { GithubRepoRef } from '../sync/types.ts'
import { createTestClockService } from './clock.ts'
import { createTestHttpService } from './http.ts'
import { createTestSecretStoreService } from './secrets.ts'

type GitMethod = keyof GitRepositoryService

/**
 * One recorded {@link GitRepositoryService} call.
 */
export type GitRepositoryCall = {
  [M in GitMethod]: { readonly method: M; readonly args: Parameters<GitRepositoryService[M]> }
}[GitMethod]

/**
 * Answers one {@link GitRepositoryService} method.
 */
export type GitRepositoryHandler<M extends GitMethod> = (
  ...args: Parameters<GitRepositoryService[M]>
) => Awaited<ReturnType<GitRepositoryService[M]>> | ReturnType<GitRepositoryService[M]>

export interface TestGitRepositoryService extends GitRepositoryService {
  calls(): readonly GitRepositoryCall[]
  onStatus(handler: GitRepositoryHandler<'status'>): void
  onSetup(handler: GitRepositoryHandler<'setup'>): void
  onDisconnect(handler: GitRepositoryHandler<'disconnect'>): void
  onCommitAll(handler: GitRepositoryHandler<'commitAll'>): void
  onFetch(handler: GitRepositoryHandler<'fetch'>): void
  onRemoteHead(handler: GitRepositoryHandler<'remoteHead'>): void
  onPush(handler: GitRepositoryHandler<'push'>): void
  onPull(handler: GitRepositoryHandler<'pull'>): void
  onNoteHistory(handler: GitRepositoryHandler<'noteHistory'>): void
  onNoteRevision(handler: GitRepositoryHandler<'noteRevision'>): void
}

/**
 * An in-memory {@link GitRepositoryService} that records every call. By
 * default `setup` and `disconnect` update the status, `commitAll` finds a
 * clean tree, `fetch` reports no delta, `push` succeeds, `pull` is
 * up to date, every note has no history and reading a revision rejects with
 * `notFound`; the `onXxx` setters replace one method's answer.
 */
class TestGitRepositoryServiceImpl implements TestGitRepositoryService {
  #status: GitStatus
  readonly #log: GitRepositoryCall[] = []
  readonly #handlers: { [M in GitMethod]: GitRepositoryHandler<M> } = {
    status: () => ({ ...this.#status }),
    setup: (remoteUrl, branch) => {
      this.#status = {
        ...this.#status,
        initialized: true,
        remoteUrl,
        branch: branch ?? this.#status.branch ?? 'main',
      }
      return { ...this.#status }
    },
    disconnect: () => {
      this.#status = { ...this.#status, remoteUrl: null }
      return { ...this.#status }
    },
    commitAll: (): CommitOutcome => ({
      committed: false,
      sha: null,
      ahead: 0,
      skippedLargeFiles: [],
    }),
    fetch: (): RemoteDelta => ({ ahead: 0, behind: 0 }),
    remoteHead: (): RemoteTip => ({ remoteOid: null, trackingOid: null, defaultBranch: null }),
    push: (): PushOutcome => ({ pushed: true, nonFastForward: false, rejectionMessage: null }),
    pull: (): PullOutcome => ({
      kind: 'merged',
      committed: false,
      ahead: 0,
      skippedLargeFiles: [],
      reviewPaths: [],
      changedFiles: [],
    }),
    noteHistory: (): NoteHistoryPage => ({ revisions: [], nextCursor: null }),
    noteRevision: (revision) => {
      throw new AppError('notFound', `${revision.path} is not in revision ${revision.oid}`)
    },
  }

  constructor(initialStatus?: Partial<GitStatus>) {
    this.#status = {
      initialized: false,
      branch: null,
      remoteUrl: null,
      ahead: 0,
      behind: 0,
      ...initialStatus,
    }
  }

  async status(generation: number): Promise<GitStatus> {
    this.#log.push({ method: 'status', args: [generation] })
    return await this.#handlers.status(generation)
  }

  async setup(
    remoteUrl: string | null,
    branch: string | null,
    generation: number,
  ): Promise<GitStatus> {
    this.#log.push({ method: 'setup', args: [remoteUrl, branch, generation] })
    return await this.#handlers.setup(remoteUrl, branch, generation)
  }

  async disconnect(generation: number): Promise<GitStatus> {
    this.#log.push({ method: 'disconnect', args: [generation] })
    return await this.#handlers.disconnect(generation)
  }

  async commitAll(fallbackMessage: string, generation: number): Promise<CommitOutcome> {
    this.#log.push({ method: 'commitAll', args: [fallbackMessage, generation] })
    return await this.#handlers.commitAll(fallbackMessage, generation)
  }

  async fetch(credential: GitCredential | null, generation: number): Promise<RemoteDelta> {
    this.#log.push({ method: 'fetch', args: [credential, generation] })
    return await this.#handlers.fetch(credential, generation)
  }

  async remoteHead(
    credential: GitCredential | null,
    generation: number,
    url?: string,
  ): Promise<RemoteTip> {
    this.#log.push({
      method: 'remoteHead',
      args: url === undefined ? [credential, generation] : [credential, generation, url],
    })
    return await this.#handlers.remoteHead(credential, generation, url)
  }

  async push(credential: GitCredential | null, generation: number): Promise<PushOutcome> {
    this.#log.push({ method: 'push', args: [credential, generation] })
    return await this.#handlers.push(credential, generation)
  }

  async pull(fallbackMessage: string, generation: number): Promise<PullOutcome> {
    this.#log.push({ method: 'pull', args: [fallbackMessage, generation] })
    return await this.#handlers.pull(fallbackMessage, generation)
  }

  async noteHistory(
    path: string,
    after: string | null,
    limit: number,
    generation: number,
  ): Promise<NoteHistoryPage> {
    this.#log.push({ method: 'noteHistory', args: [path, after, limit, generation] })
    return await this.#handlers.noteHistory(path, after, limit, generation)
  }

  async noteRevision(revision: NoteRevision, generation: number): Promise<string> {
    this.#log.push({ method: 'noteRevision', args: [revision, generation] })
    return await this.#handlers.noteRevision(revision, generation)
  }

  calls(): readonly GitRepositoryCall[] {
    return [...this.#log]
  }

  onStatus(handler: GitRepositoryHandler<'status'>): void {
    this.#handlers.status = handler
  }

  onSetup(handler: GitRepositoryHandler<'setup'>): void {
    this.#handlers.setup = handler
  }

  onDisconnect(handler: GitRepositoryHandler<'disconnect'>): void {
    this.#handlers.disconnect = handler
  }

  onCommitAll(handler: GitRepositoryHandler<'commitAll'>): void {
    this.#handlers.commitAll = handler
  }

  onFetch(handler: GitRepositoryHandler<'fetch'>): void {
    this.#handlers.fetch = handler
  }

  onRemoteHead(handler: GitRepositoryHandler<'remoteHead'>): void {
    this.#handlers.remoteHead = handler
  }

  onPush(handler: GitRepositoryHandler<'push'>): void {
    this.#handlers.push = handler
  }

  onPull(handler: GitRepositoryHandler<'pull'>): void {
    this.#handlers.pull = handler
  }

  onNoteHistory(handler: GitRepositoryHandler<'noteHistory'>): void {
    this.#handlers.noteHistory = handler
  }

  onNoteRevision(handler: GitRepositoryHandler<'noteRevision'>): void {
    this.#handlers.noteRevision = handler
  }
}

export function createTestGitRepositoryService(
  initialStatus?: Partial<GitStatus>,
): TestGitRepositoryService {
  return new TestGitRepositoryServiceImpl(initialStatus)
}

type ICloudCommand = Exclude<
  keyof ICloudNativeService,
  'subscribeConflicts' | 'subscribeWatchFailed'
>

/**
 * One recorded {@link ICloudNativeService} command call.
 */
export type ICloudNativeCall = {
  [M in ICloudCommand]: { readonly method: M; readonly args: Parameters<ICloudNativeService[M]> }
}[ICloudCommand]

export interface TestICloudNativeService extends ICloudNativeService {
  calls(): readonly ICloudNativeCall[]
  setStatus(status: Partial<IcloudStatus>): void
  /**
   * What `downloadPending` and `pendingCount` report from now on.
   */
  setPendingCount(count: number): void
  /**
   * What `firstPending` reports from now on.
   */
  setFirstPending(path: string | null): void
  onConflictsScan(handler: (options: IcloudScanOptions) => MaybePromise<IcloudSweepOutcome>): void
  emitConflicts(paths: string[]): void
  emitWatchFailed(): void
}

/**
 * An in-memory {@link ICloudNativeService}. The container is unavailable
 * unless `status` says otherwise; `adoptGraph` answers `<documentsRoot>/Notes`
 * and rejects with an `io` error while unavailable; sweeps change nothing.
 */
class TestICloudNativeServiceImpl implements TestICloudNativeService {
  #status: IcloudStatus
  #pending: number
  #firstPending: string | null = null
  #scan: (scanOptions: IcloudScanOptions) => MaybePromise<IcloudSweepOutcome> = () => ({
    changed: [],
    copies: [],
    autoResolved: 0,
  })
  readonly #log: ICloudNativeCall[] = []
  readonly #conflictListeners = new Set<(paths: string[]) => void>()
  readonly #watchFailedListeners = new Set<() => void>()

  constructor(options?: { status?: Partial<IcloudStatus>; pendingCount?: number }) {
    this.#status = {
      available: false,
      documentsRoot: null,
      existingGraphRoots: [],
      ...options?.status,
    }
    this.#pending = options?.pendingCount ?? 0
  }

  status(): IcloudStatus {
    this.#log.push({ method: 'status', args: [] })
    return { ...this.#status, existingGraphRoots: [...this.#status.existingGraphRoots] }
  }

  adoptGraph(generation: number): Promise<string> {
    this.#log.push({ method: 'adoptGraph', args: [generation] })
    if (!this.#status.available || this.#status.documentsRoot === null) {
      return Promise.reject(new AppError('io', 'test iCloud: the container is unavailable'))
    }
    return Promise.resolve(`${this.#status.documentsRoot}/Notes`)
  }

  async conflictsScan(scanOptions: IcloudScanOptions): Promise<IcloudSweepOutcome> {
    this.#log.push({ method: 'conflictsScan', args: [scanOptions] })
    return await this.#scan(scanOptions)
  }

  watchStart(root: string): void {
    this.#log.push({ method: 'watchStart', args: [root] })
  }

  watchStop(): void {
    this.#log.push({ method: 'watchStop', args: [] })
  }

  downloadPending(root: string, scope: IcloudDownloadScope): number {
    this.#log.push({ method: 'downloadPending', args: [root, scope] })
    return this.#pending
  }

  pendingCount(root: string, scope: IcloudDownloadScope): number {
    this.#log.push({ method: 'pendingCount', args: [root, scope] })
    return this.#pending
  }

  firstPending(root: string): string | null {
    this.#log.push({ method: 'firstPending', args: [root] })
    return this.#firstPending
  }

  requestDownloads(paths: string[]): number {
    this.#log.push({ method: 'requestDownloads', args: [paths] })
    return paths.length
  }

  subscribeConflicts(listener: (paths: string[]) => void): Unlisten {
    // Wrapped for identity, so one function added twice detaches independently.
    const deliver = (paths: string[]): void => {
      listener(paths)
    }
    this.#conflictListeners.add(deliver)
    return () => {
      this.#conflictListeners.delete(deliver)
    }
  }

  subscribeWatchFailed(listener: () => void): Unlisten {
    const deliver = (): void => {
      listener()
    }
    this.#watchFailedListeners.add(deliver)
    return () => {
      this.#watchFailedListeners.delete(deliver)
    }
  }

  calls(): readonly ICloudNativeCall[] {
    return [...this.#log]
  }

  setStatus(next: Partial<IcloudStatus>): void {
    this.#status = { ...this.#status, ...next }
  }

  setPendingCount(count: number): void {
    this.#pending = count
  }

  setFirstPending(path: string | null): void {
    this.#firstPending = path
  }

  onConflictsScan(handler: (options: IcloudScanOptions) => MaybePromise<IcloudSweepOutcome>): void {
    this.#scan = handler
  }

  emitConflicts(paths: string[]): void {
    for (const listener of this.#conflictListeners) {
      listener([...paths])
    }
  }

  emitWatchFailed(): void {
    for (const listener of this.#watchFailedListeners) {
      listener()
    }
  }
}

export function createTestICloudNativeService(options?: {
  status?: Partial<IcloudStatus>
  pendingCount?: number
}): TestICloudNativeService {
  return new TestICloudNativeServiceImpl(options)
}

export interface TestGithubAuthOptions {
  /**
   * The credential stored at the start; none by default. Ignored when `secretStore` is given.
   */
  auth?: GithubAuth
  /**
   * Defaults to an in-memory keychain holding `auth`.
   */
  secretStore?: SecretStoreService
  /**
   * Defaults to an HTTP fake with no routes.
   */
  http?: HttpService
  /**
   * Defaults to a test clock.
   */
  clock?: ClockService
}

export interface TestGithubAuthService extends GithubAuthService {
  /**
   * Answer `runDeviceFlow` with `handler` instead of running the flow over
   * HTTP; `null` restores the real flow.
   */
  onRunDeviceFlow(handler: GithubAuthService['runDeviceFlow'] | null): void
}

/**
 * The real {@link GithubAuthService} over an in-memory keychain, an HTTP fake
 * and a test clock. `onRunDeviceFlow` scripts the device flow.
 */
class TestGithubAuthServiceImpl implements TestGithubAuthService {
  readonly #inner: GithubAuthService
  #deviceFlow: GithubAuthService['runDeviceFlow'] | null = null

  constructor(options?: TestGithubAuthOptions) {
    this.#inner = createGithubAuthService({
      secretStore:
        options?.secretStore ??
        createTestSecretStoreService(
          options?.auth === undefined ? {} : { [GITHUB_AUTH_SECRET]: JSON.stringify(options.auth) },
        ),
      http: options?.http ?? createTestHttpService(),
      clock: options?.clock ?? createTestClockService(),
    })
  }

  readonly get = (): GithubAuthState => this.#inner.get()

  load(): Promise<GithubAuth | null> {
    return this.#inner.load()
  }

  save(auth: GithubAuth): Promise<void> {
    return this.#inner.save(auth)
  }

  clear(): Promise<void> {
    return this.#inner.clear()
  }

  readonly subscribe = (listener: () => void): Unlisten => this.#inner.subscribe(listener)

  getToken(): Promise<string | null> {
    return this.#inner.getToken()
  }

  peekToken(): Promise<string | null | undefined> {
    return this.#inner.peekToken()
  }

  deviceFlowStart(clientId?: string): Promise<DeviceFlowStart> {
    return this.#inner.deviceFlowStart(clientId)
  }

  deviceFlowPoll(deviceCode: string, clientId?: string): Promise<DevicePollResult> {
    return this.#inner.deviceFlowPoll(deviceCode, clientId)
  }

  runDeviceFlow(flowOptions: RunDeviceFlowOptions): Promise<GithubAuth | null> {
    return (this.#deviceFlow ?? this.#inner.runDeviceFlow)(flowOptions)
  }

  getAuthenticatedUser(token: string): Promise<GithubUser> {
    return this.#inner.getAuthenticatedUser(token)
  }

  getSignedInUser(): Promise<GithubUser | null> {
    return this.#inner.getSignedInUser()
  }

  onRunDeviceFlow(handler: GithubAuthService['runDeviceFlow'] | null): void {
    this.#deviceFlow = handler
  }
}

export function createTestGithubAuthService(
  options?: TestGithubAuthOptions,
): TestGithubAuthService {
  return new TestGithubAuthServiceImpl(options)
}

/**
 * One recorded {@link TestGitSyncService} action.
 */
export type GitSyncCall =
  | { readonly method: 'start' | 'disconnectGraph' | 'syncNow' | 'dispose' }
  | { readonly method: 'connectRemote'; readonly remoteUrl: string; readonly branch: string | null }

export interface TestGitSyncService extends GitSyncService {
  /**
   * Publish `state` and notify subscribers.
   */
  setState(state: GitSyncState): void
  /**
   * Every action called, in order.
   */
  calls(): readonly GitSyncCall[]
}

/**
 * A scripted {@link GitSyncService}: it runs no engine and touches no
 * repository. The state starts at `state` (`loading` by default) and moves
 * only through `setState`; every action is recorded.
 */
class TestGitSyncServiceImpl implements TestGitSyncService {
  readonly #state: WritableStore<GitSyncState>
  readonly #log: GitSyncCall[] = []

  constructor(options?: { state?: GitSyncState }) {
    this.#state = new WritableStore<GitSyncState>(options?.state ?? { phase: 'loading' }, sameState)
  }

  start(): void {
    this.#log.push({ method: 'start' })
  }

  readonly get = (): GitSyncState => this.#state.get()

  readonly subscribe = (listener: () => void): Unlisten => this.#state.subscribe(listener)

  connectRemote(remoteUrl: string, branch: string | null): Promise<void> {
    this.#log.push({ method: 'connectRemote', remoteUrl, branch })
    return Promise.resolve()
  }

  disconnectGraph(): void {
    this.#log.push({ method: 'disconnectGraph' })
  }

  syncNow(): void {
    this.#log.push({ method: 'syncNow' })
  }

  dispose(): void {
    this.#log.push({ method: 'dispose' })
  }

  setState(next: GitSyncState): void {
    this.#state.set(next)
  }

  calls(): readonly GitSyncCall[] {
    return [...this.#log]
  }
}

export function createTestGitSyncService(options?: { state?: GitSyncState }): TestGitSyncService {
  return new TestGitSyncServiceImpl(options)
}

/**
 * One recorded {@link TestGithubConnector} action.
 */
export type GithubConnectorCall =
  | { readonly method: 'connectNewRepo'; readonly name: string }
  | {
      readonly method: 'connectExistingRepo'
      readonly ref: GithubRepoRef
      readonly allowPublic: boolean
    }

export interface TestGithubConnector extends GithubConnector {
  /**
   * Every action called, in order.
   */
  calls(): readonly GithubConnectorCall[]
  /**
   * Answer `connectNewRepo`; it resolves `connected` by default.
   */
  onConnectNewRepo(handler: GithubConnector['connectNewRepo']): void
  /**
   * Answer `connectExistingRepo`; it resolves `connected` by default.
   */
  onConnectExistingRepo(handler: GithubConnector['connectExistingRepo']): void
}

/**
 * A scripted {@link GithubConnector}: it calls no API and records every action.
 */
class TestGithubConnectorImpl implements TestGithubConnector {
  readonly #log: GithubConnectorCall[] = []
  #connectNew: GithubConnector['connectNewRepo'] = () => Promise.resolve('connected')
  #connectExisting: GithubConnector['connectExistingRepo'] = (): Promise<ConnectExistingResult> => {
    return Promise.resolve('connected')
  }

  async connectNewRepo(
    name: string,
    options?: ConnectNewRepoOptions,
  ): Promise<'connected' | 'manualCreateNeeded'> {
    this.#log.push({ method: 'connectNewRepo', name })
    return await this.#connectNew(name, options)
  }

  async connectExistingRepo(
    ref: GithubRepoRef,
    connectOptions?: ConnectExistingRepoOptions,
  ): Promise<ConnectExistingResult> {
    this.#log.push({
      method: 'connectExistingRepo',
      ref,
      allowPublic: connectOptions?.allowPublic ?? false,
    })
    return await this.#connectExisting(ref, connectOptions)
  }

  calls(): readonly GithubConnectorCall[] {
    return [...this.#log]
  }

  onConnectNewRepo(handler: GithubConnector['connectNewRepo']): void {
    this.#connectNew = handler
  }

  onConnectExistingRepo(handler: GithubConnector['connectExistingRepo']): void {
    this.#connectExisting = handler
  }
}

export function createTestGithubConnector(): TestGithubConnector {
  return new TestGithubConnectorImpl()
}

/**
 * One recorded {@link TestGitHostConnector} action.
 */
export type GitHostConnectorCall =
  | ({ readonly method: 'connectGitHost' } & ConnectGitHostInput)
  | ({ readonly method: 'updateGitHostSignIn' } & GitHostSignIn)

export interface TestGitHostConnector extends GitHostConnector {
  /**
   * Every action called, in order.
   */
  calls(): readonly GitHostConnectorCall[]
  /**
   * Answer `connectGitHost`; it resolves by default.
   */
  onConnectGitHost(handler: GitHostConnector['connectGitHost']): void
  /**
   * Answer `updateGitHostSignIn`; it resolves by default.
   */
  onUpdateGitHostSignIn(handler: GitHostConnector['updateGitHostSignIn']): void
}

/**
 * A scripted {@link GitHostConnector}: it probes nothing and records every input.
 */
class TestGitHostConnectorImpl implements TestGitHostConnector {
  readonly #log: GitHostConnectorCall[] = []
  #connect: GitHostConnector['connectGitHost'] = () => Promise.resolve()
  #update: GitHostConnector['updateGitHostSignIn'] = () => Promise.resolve()

  async connectGitHost(input: ConnectGitHostInput): Promise<void> {
    this.#log.push({ method: 'connectGitHost', ...input })
    await this.#connect(input)
  }

  async updateGitHostSignIn(signIn: GitHostSignIn): Promise<void> {
    this.#log.push({ method: 'updateGitHostSignIn', ...signIn })
    await this.#update(signIn)
  }

  calls(): readonly GitHostConnectorCall[] {
    return [...this.#log]
  }

  onConnectGitHost(handler: GitHostConnector['connectGitHost']): void {
    this.#connect = handler
  }

  onUpdateGitHostSignIn(handler: GitHostConnector['updateGitHostSignIn']): void {
    this.#update = handler
  }
}

export function createTestGitHostConnector(): TestGitHostConnector {
  return new TestGitHostConnectorImpl()
}

export interface TestICloudSyncService extends ICloudSyncService {
  /**
   * Every lifecycle method called, in order.
   */
  calls(): readonly ('start' | 'dispose')[]
}

/**
 * A scripted {@link ICloudSyncService}: it sweeps nothing and records its lifecycle calls.
 */
class TestICloudSyncServiceImpl implements TestICloudSyncService {
  readonly #log: ('start' | 'dispose')[] = []

  start(): void {
    this.#log.push('start')
  }

  dispose(): void {
    this.#log.push('dispose')
  }

  calls(): readonly ('start' | 'dispose')[] {
    return [...this.#log]
  }
}

export function createTestICloudSyncService(): TestICloudSyncService {
  return new TestICloudSyncServiceImpl()
}
