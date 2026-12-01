import {
  isSessionReady,
  partTranscriptName,
  decodePartResult,
  encodePartResult,
  groupAudioMemoSessions,
  stitchSessionTranscript,
  type AudioMemoIdentity,
  type AudioMemoPart,
  type AudioMemoPartResult,
  type AudioMemoSession,
} from './audio-memo-session.ts'
import { audioMemoFromPath, audioMemoPartFromPath } from './audio-memo.ts'
import type { AiCredentialService } from '../ai/ai-credential-service.ts'
import type { AiProviderConfigService } from '../ai/ai-provider-config-service.ts'
import {
  TRANSCRIPTION_MAX_SEGMENT_BYTES,
  type TranscriptionProvider,
} from '../ai/provider-config.ts'
import { isTranscriptionOversize, isTranscriptionRejected } from '../ai/transcribe-http.ts'
import {
  audioMemoEnrichmentConfig,
  type AudioMemoEnrichmentCredentials,
  type TranscriptEnrichmentService,
} from '../ai/transcript-enrichment-service.ts'
import type { TranscriptionService } from '../ai/transcription-service.ts'
import type { BackgroundReconcilerFactory } from '../reconcile/background-reconciler.ts'
import type { ClockService } from '../ports/clock-service.ts'
import type { ActivityPort } from '../ports/activity-port.ts'
import type { ProgressPort } from '../ports/progress-port.ts'
import { isSilentStop, type ReconcileStop } from '../reconcile/reconcile.ts'
import type { BacklinkTargetService } from '../capture/backlink-target-service.ts'
import { errorMessage, isAppError, toAppError } from '../errors.ts'
import type { AssetStoreService } from '../graph/asset-store-service.ts'
import type { NoteDocumentService } from '../documents/note-document-service.ts'
import type { NoteFileService } from '../graph/note-file-service.ts'
import { AUDIO_MEMOS_DIR, dailyPath } from '../graph/paths.ts'
import type { FileChangeService } from '../indexing/file-change-service.ts'
import { WritableStore, type Store } from '../store.ts'
import { wikiLinkSafe } from '../markdown/edit.ts'
import { appendListItem } from '../markdown/list-insert.ts'
import type { SettingsService } from '../settings/settings-service.ts'
import { returnNull } from '@ocavue/utils'

/**
 * The category note every audio-memo section backlinks.
 */
const MEMOS_NOTE_TITLE = 'Audio memos'

/**
 * Failed attempts after which a segment is settled as a failure.
 */
const MAX_PART_FAILURES = 3

/**
 * The wait between two attempts on a segment.
 */
const RETRY_WAIT_MS = 60 * 60_000

/**
 * One reconcile pass of {@link AudioMemoTranscriptionService}.
 */
export interface ReconcileAudioMemosInput {
  /**
   * `GraphInfo.generation`, pins every write to the issuing graph.
   */
  generation: number
  /**
   * Whether a best-effort text-model pass formats each fresh transcript.
   */
  formatTranscript: boolean
  /**
   * User transcription hint, sent with every segment.
   */
  transcriptionPrompt: string
  /**
   * Abort gate, checked between memos (graph switch / unmount).
   */
  isStale?: () => boolean
  /**
   * Runs before the pass reads a recording or writes a note.
   */
  onWork?: () => void
  /**
   * Session bases whose failed segments are transcribed again now, without the wait.
   */
  forced: ReadonlySet<string>
}

/**
 * A recording with a segment that failed to transcribe.
 */
export interface FailedAudioMemo {
  base: string
  title: string
  /**
   * Why a segment was settled as failed, or `null` while a retry is still due.
   */
  message: string | null
}

export interface ReconcileAudioMemosOutcome {
  /**
   * Memos that had no transcription when the pass started.
   */
  pending: number
  /**
   * Memos this pass transcribed and backlinked.
   */
  transcribed: number
  /**
   * Memos whose every segment failed for good — tombstoned with a failure note.
   */
  rejected: number
  /**
   * Why memos remain pending: the first failure of the pass or another stop. `null` when
   * there is none.
   */
  stopped: ReconcileStop | null
}

export interface AudioMemoTranscriptionServiceDeps {
  readonly noteFile: NoteFileService
  readonly noteDocuments: NoteDocumentService
  readonly assetStore: AssetStoreService
  readonly backlinkTarget: BacklinkTargetService
  readonly transcription: TranscriptionService
  readonly transcriptEnrichment: TranscriptEnrichmentService
  readonly aiProviderConfig: AiProviderConfigService
  readonly aiCredentials: AiCredentialService
  readonly settings: SettingsService
  readonly reconcilers: BackgroundReconcilerFactory
  readonly activity: ActivityPort
  readonly fileChanges: FileChangeService
  readonly progress: ProgressPort
  readonly clock: ClockService
}

/**
 * The background-transcription lifecycle for one graph session. Built on
 * `BackgroundReconcilerFactory` (shared with capture and asset
 * descriptions): the single-flight loop, focus/online retries, and teardown live
 * there; this adds the transcription pass, the config gate (no IO without a
 * transcription-capable model), and the `transcribing` flag the mic spinner
 * reads: true from the first recording read or note write of a pass until the loop drains.
 */
export interface AudioMemoTranscriptionSession extends Store<boolean> {
  /**
   * Attach the triggers (focus, online, visible, file changes) and run the launch pass.
   */
  start(): void
  /**
   * Request a pass; coalesces while one runs (at most one follow-up).
   */
  schedule(): void
  /**
   * Transcribe one recording's failed segments again in the next pass;
   * resolves when that pass has ended, or on dispose.
   */
  retry(base: string): Promise<void>
  /**
   * Tear down triggers and abort an in-flight pass at its next gate.
   */
  dispose(): void
}

export interface AudioMemoTranscriptionSessionOptions {
  /**
   * The open graph's generation. Every pass's reads and writes pin to it.
   */
  generation: number
}

/**
 * The transcription half of the audio-memo pipeline, which is raw-first like
 * the capture-inbox spool: the recording itself is the durable artifact, and
 * transcription is async enrichment that can fail and retry a few times.
 *
 * A memo's transcription is a note with the **same basename**
 * (`notes/<base>.md`). Any memo without one resolves or creates the
 * `Audio memos` category note, is transcribed (BYOK provider), optionally
 * formatted and named in one best-effort small-model pass, written to its
 * transcription note, and backlinked from its day's daily note — transcript
 * note first, because it carries the result: a failure between the two
 * writes leaves an unlinked note, never a tombstoned memo whose transcript
 * was dropped. A failed segment (offline, bad key) leaves its memo pending
 * and the pass moves on to the next memo. The segment is retried after
 * `RETRY_WAIT_MS`, and its `MAX_PART_FAILURES`th failure settles it like a
 * refusal. A recording the provider *refuses* (oversized, unsupported
 * container) is tombstoned with a failure note at once — retrying the same
 * bytes can't help. The recording itself is never removed.
 *
 * Deleting a transcription note does **not** resurrect it: the daily-note
 * backlink doubles as the tombstone (a memo is only pending while *neither*
 * its note nor its backlink exists). Deleting both regenerates the
 * transcription on the next pass — the documented way to redo one. The
 * backlink targets the memo's *base name*, declared as a frontmatter alias
 * on the transcription note: bases are unique per recording, so two memos
 * stopped within the same second (whose display titles collide) can never
 * tombstone each other, and the link survives a note-title rename.
 *
 * Privacy: the captured audio and its fresh transcript (for naming and optional
 * formatting) are sent to user-configured providers — never any existing note
 * content. All output is written locally, so recording is allowed even when the
 * daily note is `private: true`.
 */
export interface AudioMemoTranscriptionService {
  /**
   * Transcribe every pending session and assemble the finished ones. Segments
   * without a cached transcript are transcribed and cached one by one — so a
   * session still being recorded transcribes as it grows, and a pass that dies
   * at segment 7 of 24 never re-bills the first six. Every closed, gap-free
   * session then becomes one transcription note plus its daily-note backlink.
   * The note is written **first** — it carries the result, so a failure
   * between the two writes leaves an unlinked note (recoverable from All
   * Notes), never a backlink-tombstoned session whose transcript was dropped.
   * A segment the provider refuses is cached as a terminal failure and
   * surfaces as one line in the assembled note — one bad container never
   * sinks the meeting. Any other failure leaves that session pending and
   * the pass continues with the next one; `stopped` reports the first such
   * failure. Never throws.
   *
   * A transcription service that answers a whole-session transcript for the
   * key (the App Review demo) skips all of that: the session gets that
   * transcript under its timestamp title, with no segment read, no provider
   * call, and no cache write.
   */
  reconcile(input: ReconcileAudioMemosInput): Promise<ReconcileAudioMemosOutcome>
  /**
   * Recordings with a failed segment, newest first.
   */
  listFailed(generation: number): Promise<FailedAudioMemo[]>
  /**
   * Build the lifecycle for one graph session. `dispose()` is terminal.
   */
  openSession(options: AudioMemoTranscriptionSessionOptions): AudioMemoTranscriptionSession
}

/**
 * Matches the plain and aliased form of the memo's backlink. The probe is the
 * memo's base, never its display title — titles have second precision and a
 * sibling memo from the same second must not read as this memo's tombstone.
 */
function hasBacklink(source: string, memo: AudioMemoIdentity): boolean {
  return source.includes(`[[${memo.base}`)
}

/**
 * The note declares its base name as an alias so the daily-note link
 * (`[[<base>|…]]`) resolves through the index — and keeps resolving if the
 * user renames the title.
 */
function transcriptionNote(
  memo: AudioMemoIdentity,
  title: string,
  body: string,
  recordings: string,
): string {
  return `---\naliases: [${memo.base}]\n---\n\n# ${title}\n\n${recordings}\n\n${body}\n`
}

/**
 * The note's link line: every segment stays reachable from the transcript.
 */
function recordingLinks(session: AudioMemoSession): string {
  return session.parts
    .map((part, index) => {
      return index === 0 ? `[Recording](${part.path})` : `[Part ${index + 1}](${part.path})`
    })
    .join(' · ')
}

interface TranscribeSessionPartsInput {
  session: AudioMemoSession
  provider: TranscriptionProvider
  apiKey: string
  /**
   * User transcription hint, if any.
   */
  prompt: string
  generation: number
  /**
   * Abort gate, consulted before and after every slow await.
   */
  isStale: () => boolean
  onWork: (() => void) | undefined
  /**
   * Attempt failed segments now: skip the wait, and give a settled segment one more attempt.
   */
  force: boolean
}

type TranscribeSessionPartsOutcome =
  /**
   * Every segment has a terminal result, in part order. `gained` is true when this call
   * produced a transcript.
   */
  | { status: 'done'; results: AudioMemoPartResult[]; gained: boolean }
  /**
   * A segment's bytes aren't locally readable yet; assembly must wait.
   */
  | { status: 'partial' }
  /**
   * A segment's last failed attempt is too recent to retry.
   */
  | { status: 'waiting' }
  | { status: 'stale' }
  /**
   * A segment tripped the size guard — skip the session, never tombstone.
   */
  | { status: 'oversize' }

interface AudioMemoTranscriptionSessionDeps {
  readonly aiProviderConfig: AiProviderConfigService
  readonly settings: SettingsService
  readonly reconcilers: BackgroundReconcilerFactory
  readonly activity: ActivityPort
  readonly fileChanges: FileChangeService
  readonly progress: ProgressPort
  readonly reconcile: (input: ReconcileAudioMemosInput) => Promise<ReconcileAudioMemosOutcome>
}

class AudioMemoTranscriptionSessionImpl implements AudioMemoTranscriptionSession {
  readonly #deps: AudioMemoTranscriptionSessionDeps
  readonly #generation: number
  readonly #transcribing = new WritableStore(false)
  /**
   * Last surfaced stop message. Focus/online retries must not re-toast it.
   */
  #surfacedStop: string | null = null
  readonly #forced = new Set<string>()
  readonly #retrySettlers: Array<() => void> = []
  readonly #loop: ReturnType<BackgroundReconcilerFactory['create']>

  constructor(
    deps: AudioMemoTranscriptionSessionDeps,
    options: AudioMemoTranscriptionSessionOptions,
  ) {
    this.#deps = deps
    this.#generation = options.generation
    this.#loop = deps.reconcilers.create({
      pass: (isStale) => this.#pass(isStale),
      onSettled: () => {
        this.#transcribing.set(false)
      },
    })
  }

  start(): void {
    const { activity, fileChanges } = this.#deps
    const loop = this.#loop
    if (loop.isStale()) {
      return
    }
    loop.schedule() // the launch pass: memos left pending by earlier sessions
    loop.retryOnWake() // the network's natural retry signals (focus/online)
    // Foregrounding on iOS doesn't reliably fire `focus`/`online` on the
    // webview, becoming visible does. A memo captured (or its
    // transcription failed offline) while backgrounded gets its retry when
    // the app comes back.
    loop.onDispose(
      activity.subscribeVisible(() => {
        loop.schedule()
      }),
    )
    loop.onDispose(
      fileChanges.subscribe(({ changes }) => {
        const hasNewRecording = changes.some(
          (change) => change.kind === 'upsert' && audioMemoFromPath(change.path) !== null,
        )
        if (hasNewRecording) {
          loop.schedule()
        }
      }),
    )
  }

  schedule(): void {
    this.#loop.schedule()
  }

  retry(base: string): Promise<void> {
    if (this.#loop.isStale()) {
      return Promise.resolve()
    }
    const settled = Promise.withResolvers<void>()
    this.#forced.add(base)
    this.#retrySettlers.push(settled.resolve)
    this.#loop.schedule()
    return settled.promise
  }

  readonly get = this.#transcribing.get
  readonly subscribe = this.#transcribing.subscribe

  dispose(): void {
    this.#loop.dispose()
    this.#settleRetries(this.#retrySettlers.splice(0))
  }

  #settleRetries(settlers: Array<() => void>): void {
    for (const settle of settlers) {
      settle()
    }
  }

  #surfaceStop(stopped: ReconcileStop | null): void {
    if (stopped === null) {
      this.#surfacedStop = null
      return
    }
    // Expected stops (network/config/stale) stay silent: offline retries on a
    // later pass, and a missing provider/key already disables
    // the mic with the reason as its tooltip.
    if (isSilentStop(stopped) || this.#surfacedStop === stopped.message) {
      return
    }
    this.#surfacedStop = stopped.message
    this.#deps.progress.fail('Transcribing audio memo', stopped.message)
  }

  /**
   * One pass: transcribe pending memos, gated behind a transcription-capable model.
   */
  async #pass(isStale: () => boolean): Promise<void> {
    const settlers = this.#retrySettlers.splice(0)
    const forced = new Set(this.#forced)
    this.#forced.clear()
    try {
      await this.#runPass(isStale, forced)
    } catch (cause) {
      // The loop ends on a throw, so no later pass settles the queued retries.
      this.#forced.clear()
      this.#settleRetries(this.#retrySettlers.splice(0))
      throw cause
    } finally {
      this.#settleRetries(settlers)
    }
  }

  async #runPass(isStale: () => boolean, forced: ReadonlySet<string>): Promise<void> {
    const { aiProviderConfig, settings, reconcile } = this.#deps
    // Gate before any IO: without a transcription-capable model every pass
    // would list the graph just to stop on `config`.
    if (aiProviderConfig.transcriptionConfig() === null) {
      return
    }
    // The settings are read at the start of every pass rather than captured
    // once: a toggle or a hint edit applies to the very next pass.
    const current = settings.get()
    const outcome = await reconcile({
      generation: this.#generation,
      formatTranscript: current.transcriptionFormat,
      transcriptionPrompt: current.transcriptionPrompt,
      isStale,
      onWork: () => {
        this.#transcribing.set(true)
      },
      forced,
    })
    this.#surfaceStop(outcome.stopped)
  }
}

class AudioMemoTranscriptionServiceImpl implements AudioMemoTranscriptionService {
  readonly #deps: AudioMemoTranscriptionServiceDeps

  constructor(deps: AudioMemoTranscriptionServiceDeps) {
    this.#deps = deps
  }

  async reconcile(input: ReconcileAudioMemosInput): Promise<ReconcileAudioMemosOutcome> {
    const {
      backlinkTarget,
      transcription,
      transcriptEnrichment,
      aiProviderConfig,
      aiCredentials,
      clock,
    } = this.#deps
    let sessions: AudioMemoSession[]
    try {
      sessions = await this.#listPendingSessions(input.generation, input.forced)
    } catch (cause) {
      return {
        pending: 0,
        transcribed: 0,
        rejected: 0,
        stopped: { reason: toAppError(cause).kind, message: errorMessage(cause) },
      }
    }
    if (sessions.length === 0) {
      return { pending: 0, transcribed: 0, rejected: 0, stopped: null }
    }

    // Re-resolved on every pass (not once at record time): a pass after the
    // user fixes their model configuration must see the fix. Keys are read at
    // most once per entry per pass.
    const target = await aiProviderConfig.resolveTranscriptionTarget(
      aiCredentials.createPassReader(),
    )
    if (target === 'no-provider') {
      return {
        pending: sessions.length,
        transcribed: 0,
        rejected: 0,
        stopped: { reason: 'config', message: 'No OpenAI or Gemini model is configured.' },
      }
    }
    if (target === 'no-key') {
      const preferred = aiProviderConfig.transcriptionConfig()
      return {
        pending: sessions.length,
        transcribed: 0,
        rejected: 0,
        stopped: {
          reason: 'config',
          message: `The API key for the configured ${preferred?.provider ?? 'transcription'} model is missing from the keychain.`,
        },
      }
    }
    const { config, apiKey } = target
    const enrichmentConfig = aiProviderConfig.audioMemoEnrichmentConfig()
    const enrichmentApiKey =
      enrichmentConfig === null
        ? null
        : enrichmentConfig.id === config.id
          ? apiKey
          : await aiCredentials.read(enrichmentConfig).catch(returnNull)
    const fallbackEnrichmentConfig = audioMemoEnrichmentConfig(config)
    const enrichmentCredentials: AudioMemoEnrichmentCredentials | null =
      enrichmentConfig !== null && enrichmentApiKey !== null
        ? { config: enrichmentConfig, apiKey: enrichmentApiKey }
        : fallbackEnrichmentConfig !== null
          ? { config: fallbackEnrichmentConfig, apiKey }
          : null

    let transcribed = 0
    let rejected = 0
    let sawOversize = false
    let firstStop: ReconcileStop | null = null
    let memosNoteTitle: string | null = null
    // The gate is consulted again after every slow await (the asset read, the
    // provider call), not just per session: a graph switch mid-transcription
    // must not bill another provider call or touch any note. Reads and writes
    // are additionally generation-pinned in Rust, so even the unguardable gap
    // between a gate check and the IPC call cannot cross graphs.
    const stale = (): boolean => input.isStale?.() === true
    const stalled = (): ReconcileAudioMemosOutcome => ({
      pending: sessions.length,
      transcribed,
      rejected,
      stopped: { reason: 'stale', message: 'the graph session ended mid-pass' },
    })
    const nowMs = clock.now()
    for (const session of sessions) {
      if (stale()) {
        return stalled()
      }
      const memo = session.memo
      try {
        const sessionTranscript = transcription.sessionTranscript(apiKey)
        if (sessionTranscript !== null) {
          // A whole-session transcript (the App Review demo) — no provider
          // calls, no per-segment cache.
          if (!isSessionReady(session, nowMs)) {
            continue
          }
          input.onWork?.()
          memosNoteTitle ??= await backlinkTarget.ensure(MEMOS_NOTE_TITLE, input.generation)
          if (stale()) return stalled()
          const note = transcriptionNote(
            memo,
            memo.title,
            sessionTranscript,
            recordingLinks(session),
          )
          await this.#writeNote(memo.notePath, note, input.generation)
          await this.#ensureDailyBacklink(memo, memo.title, memosNoteTitle, input.generation)
          transcribed += 1
          continue
        }
        const parts = await this.#transcribeSessionParts({
          session,
          provider: config.provider,
          apiKey,
          prompt: input.transcriptionPrompt,
          generation: input.generation,
          isStale: stale,
          onWork: input.onWork,
          force: input.forced.has(memo.base),
        })
        if (parts.status === 'stale') {
          return stalled()
        }
        if (parts.status === 'oversize') {
          sawOversize = true
          continue
        }
        if (
          parts.status === 'partial' ||
          parts.status === 'waiting' ||
          !isSessionReady(session, nowMs)
        ) {
          // Still recording, a segment isn't locally readable yet, or a
          // failed segment waits for its retry — the finished segments are
          // cached; assembly waits for a later pass.
          continue
        }
        if (
          input.forced.has(memo.base) &&
          !parts.gained &&
          (await this.#deps.noteFile.exists(memo.notePath))
        ) {
          // A retry that gained no transcript keeps the note the memo already has.
          continue
        }
        const anyRejected = parts.results.some((result) => result.text === undefined)
        input.onWork?.()
        memosNoteTitle ??= await backlinkTarget.ensure(MEMOS_NOTE_TITLE, input.generation)
        if (stale()) return stalled()
        const allRejected = parts.results.every((result) => result.text === undefined)
        const stitched = stitchSessionTranscript(parts.results)
        let title = memo.title
        let body = stitched
        if (!anyRejected) {
          if (stitched === '') {
            body = 'No speech detected.'
          } else {
            const enriched = await transcriptEnrichment.enrich({
              transcript: stitched,
              enrichmentCredentials,
              formatTranscript: input.formatTranscript,
              fallbackTitle: memo.title,
              isStale: stale,
            })
            title = enriched.title
            body = enriched.body
          }
        }
        if (stale()) {
          return stalled()
        }
        await this.#writeNote(
          memo.notePath,
          transcriptionNote(memo, title, body, recordingLinks(session)),
          input.generation,
        )
        await this.#ensureDailyBacklink(memo, title, memosNoteTitle, input.generation)
        if (allRejected) {
          rejected += 1
        } else {
          transcribed += 1
        }
      } catch (cause) {
        // A graph switch mid-flight surfaces as whatever the in-flight call
        // threw (usually `network`, from the gated send), but the truth is
        // the session ended. Classify by the gate, not the symptom.
        if (stale()) {
          return stalled()
        }
        firstStop ??= { reason: toAppError(cause).kind, message: errorMessage(cause) }
      }
    }
    const oversizeStop: ReconcileStop | null = sawOversize
      ? {
          reason: 'oversize',
          message:
            'A recording segment is larger than the transcription size guard allows; it stays pending.',
        }
      : null
    return {
      pending: sessions.length,
      transcribed,
      rejected,
      stopped: firstStop ?? oversizeStop,
    }
  }

  async listFailed(generation: number): Promise<FailedAudioMemo[]> {
    const sessions = await this.#listSessions(generation)
    const failures = await Promise.all(
      sessions.map((session) => this.#readFailedParts(session, generation)),
    )
    const failed: FailedAudioMemo[] = []
    for (const [i, session] of sessions.entries()) {
      const parts = failures[i] ?? []
      if (parts.length === 0) {
        continue
      }
      const { base, title } = session.memo
      const message = parts.find((part) => part.rejected !== undefined)?.rejected ?? null
      failed.push({ base, title, message })
    }
    return failed.reverse()
  }

  /**
   * The segment caches of `session` that hold a failure.
   */
  async #readFailedParts(
    session: AudioMemoSession,
    generation: number,
  ): Promise<AudioMemoPartResult[]> {
    const caches = await Promise.all(
      session.parts.map((part) => this.#readPartTranscript(part, generation)),
    )
    return caches
      .filter((cache) => cache !== null)
      .filter((cache) => {
        return (
          cache.text === undefined && (cache.rejected !== undefined || (cache.failures ?? 0) > 0)
        )
      })
  }

  openSession(options: AudioMemoTranscriptionSessionOptions): AudioMemoTranscriptionSession {
    const { aiProviderConfig, settings, reconcilers, activity, fileChanges, progress } = this.#deps
    return new AudioMemoTranscriptionSessionImpl(
      {
        aiProviderConfig,
        settings,
        reconcilers,
        activity,
        fileChanges,
        progress,
        reconcile: (input) => this.reconcile(input),
      },
      options,
    )
  }

  /**
   * The day's note source at `generation`, where "no note yet" reads as empty.
   */
  async #dailyNoteSource(date: string, generation: number): Promise<string> {
    const { noteFile } = this.#deps
    try {
      return await noteFile.read(dailyPath(date), generation)
    } catch (cause) {
      if (isAppError(cause) && cause.kind === 'notFound') {
        return ''
      }
      throw cause
    }
  }

  /**
   * Sessions awaiting transcription, oldest first: recordings under
   * `audio-memos/` grouped by session base, with no same-named transcription
   * note and no daily-note backlink (the backlink is the tombstone — see the
   * service doc). Every read is pinned to `generation` — recordings, notes, and
   * daily-note tombstones must come from one graph session, never a mix across
   * a switch.
   */
  async #listPendingSessions(
    generation: number,
    forced: ReadonlySet<string>,
  ): Promise<AudioMemoSession[]> {
    const { noteFile } = this.#deps
    const [sessions, notes] = await Promise.all([
      this.#listSessions(generation),
      noteFile.listNotes(generation),
    ])
    const existingNotes = new Set(notes.map((file) => file.path))
    const pending: AudioMemoSession[] = []
    for (const session of sessions) {
      if (
        forced.has(session.memo.base) &&
        (await this.#readFailedParts(session, generation)).length > 0
      ) {
        pending.push(session)
        continue
      }
      if (existingNotes.has(session.memo.notePath)) {
        continue
      }
      if (!hasBacklink(await this.#dailyNoteSource(session.memo.date, generation), session.memo)) {
        pending.push(session)
      }
    }
    return pending
  }

  /**
   * Every recording session under `audio-memos/`, oldest first.
   */
  async #listSessions(generation: number): Promise<AudioMemoSession[]> {
    const recordings = await this.#deps.noteFile.listDir(AUDIO_MEMOS_DIR, generation)
    const parts = recordings
      .map((file): AudioMemoPart | null => {
        const parsed = audioMemoPartFromPath(file.path)
        if (parsed === null) {
          return null
        }
        return {
          memo: parsed.memo,
          path: file.path,
          part: parsed.part,
          end: parsed.end,
          placeholder: file.placeholder === true,
          sizeBytes: file.size,
          modifiedMs: file.modifiedMs,
        }
      })
      .filter((part): part is AudioMemoPart => part !== null)
    return groupAudioMemoSessions(parts)
  }

  /**
   * Make `source` the text of the note at `path`, creating the note when it is missing.
   */
  async #writeNote(path: string, source: string, generation: number): Promise<void> {
    await this.#deps.noteDocuments.commitSourceEdit(path, () => source, {
      generation,
      createIfMissing: true,
    })
  }

  /**
   * Append the memo's wikilink once under `## [[Audio memos]]`, creating the
   * heading and daily file as needed.
   */
  async #ensureDailyBacklink(
    memo: AudioMemoIdentity,
    title: string,
    memosNoteTitle: string,
    generation: number,
  ): Promise<void> {
    const displayTitle = wikiLinkSafe(title) || memo.title
    await this.#deps.noteDocuments.commitSourceEdit(
      dailyPath(memo.date),
      (source) => {
        if (hasBacklink(source, memo)) {
          return source
        }
        return appendListItem(source, {
          kind: 'bullet',
          markdown: `[[${memo.base}|${displayTitle}]]`,
          section: { titles: [memosNoteTitle, MEMOS_NOTE_TITLE], linked: true },
        })
      },
      { generation, createIfMissing: true },
    )
  }

  /**
   * Read a segment's cached result, or `null` when none is stored yet.
   */
  async #readPartTranscript(
    part: AudioMemoPart,
    generation: number,
  ): Promise<AudioMemoPartResult | null> {
    const { assetStore } = this.#deps
    let raw: string
    try {
      raw = await assetStore.readTranscriptCache(partTranscriptName(part), generation)
    } catch (cause) {
      if (isAppError(cause) && cause.kind === 'notFound') {
        return null
      }
      throw cause
    }
    return decodePartResult(raw)
  }

  async #writePartTranscript(
    part: AudioMemoPart,
    result: AudioMemoPartResult,
    generation: number,
  ): Promise<void> {
    const { assetStore } = this.#deps
    await assetStore.writeTranscriptCache(
      partTranscriptName(part),
      encodePartResult(result),
      generation,
    )
  }

  /**
   * Transcribe every uncached segment of one session, caching each result as
   * it lands. Cached segments cost nothing, so retries after a mid-session
   * failure only pay for what is still missing — and a session that is still
   * recording gets its finished segments transcribed while it grows. An
   * unexpected provider error (network, auth) is counted in the segment's
   * cache entry and thrown for the caller to classify, until the count
   * settles the segment as a failure.
   */
  async #transcribeSessionParts(
    input: TranscribeSessionPartsInput,
  ): Promise<TranscribeSessionPartsOutcome> {
    const { assetStore, transcription, clock } = this.#deps
    const results: AudioMemoPartResult[] = []
    let gained = false
    for (const part of input.session.parts) {
      if (input.isStale()) {
        return { status: 'stale' }
      }
      const cached = await this.#readPartTranscript(part, input.generation)
      if (cached?.text !== undefined || (cached?.rejected !== undefined && !input.force)) {
        results.push(cached)
        continue
      }
      const previousFailures =
        cached?.rejected === undefined ? (cached?.failures ?? 0) : MAX_PART_FAILURES - 1
      if (
        !input.force &&
        previousFailures > 0 &&
        clock.now() < (cached?.failedAt ?? 0) + RETRY_WAIT_MS
      ) {
        return { status: 'waiting' }
      }
      if (part.placeholder) {
        return { status: 'partial' }
      }
      if (part.sizeBytes > TRANSCRIPTION_MAX_SEGMENT_BYTES) {
        return { status: 'oversize' }
      }
      if (part.sizeBytes === 0) {
        // A stop can flush an empty final segment purely as the end marker —
        // there is nothing to send a provider.
        await this.#writePartTranscript(part, { text: '' }, input.generation)
        results.push({ text: '' })
        continue
      }
      input.onWork?.()
      const bytes = await assetStore.readBytes(part.path, input.generation)
      if (input.isStale()) {
        return { status: 'stale' }
      }
      let result: AudioMemoPartResult
      try {
        const text = await transcription.transcribe({
          provider: input.provider,
          apiKey: input.apiKey,
          prompt: input.prompt,
          audio: new Blob([bytes], { type: part.memo.mimeType }),
          mimeType: part.memo.mimeType,
          isStale: input.isStale,
        })
        result = { text }
      } catch (cause) {
        if (isTranscriptionOversize(cause)) {
          return { status: 'oversize' }
        }
        if (!isTranscriptionRejected(cause)) {
          if (input.isStale()) {
            throw cause
          }
          const failures = previousFailures + 1
          if (failures < MAX_PART_FAILURES) {
            await this.#writePartTranscript(
              part,
              { failures, failedAt: clock.now() },
              input.generation,
            )
            throw cause
          }
        }
        // Terminal for this segment: cache the failure so it is one failure
        // line in the note, not a retry loop.
        result = { rejected: errorMessage(cause) }
      }
      if (input.isStale()) {
        return { status: 'stale' }
      }
      await this.#writePartTranscript(part, result, input.generation)
      gained ||= result.text !== undefined
      results.push(result)
    }
    return { status: 'done', results, gained }
  }
}

export function createAudioMemoTranscriptionService(
  deps: AudioMemoTranscriptionServiceDeps,
): AudioMemoTranscriptionService {
  return new AudioMemoTranscriptionServiceImpl(deps)
}
