/**
 * The sync domain: GitHub backup and sync over the Rust git primitives.
 */
export type {
  GitCredential,
  GitStatus,
  CommitOutcome,
  RemoteDelta,
  PullOutcome,
  PushOutcome,
  SkippedFile,
  ChangedFile,
} from './git-repository-service.ts'
export {
  GITHUB_APP_CLIENT_ID,
  GITHUB_APP_SLUG,
  GITHUB_AUTH_SECRET,
  githubAppInstallUrl,
  githubAuthSchema,
  githubCredential,
  type GithubAuth,
  type DeviceFlowStart,
  type DevicePollResult,
  type RunDeviceFlowOptions,
  type GithubUser,
} from './github-auth-service.ts'
export {
  parseRepoInput,
  suggestRepoName,
  newRepoUrl,
  BACKUP_REPO_DESCRIPTION,
  type GithubRepo,
} from './github-repo-service.ts'
export {
  classifyRemote,
  githubRemoteUrl,
  githubRepoOf,
  redactRemoteUrl,
  type GitRemote,
} from './remote-url.ts'
export type { GithubRepoRef } from './types.ts'
export type { PublishedGist, GistFile } from './gist-service.ts'
export {
  isSyncError,
  type SyncEngine,
  type SyncEngineOptions,
  type SyncErrorKind,
  type SyncStatus,
} from './engine.ts'
