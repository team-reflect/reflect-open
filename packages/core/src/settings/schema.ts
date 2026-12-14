import { getWeekStart, type Weekday } from '@reflect/utils'
import { z } from 'zod'
import { TEXT_CAPTURE_PARENT_MAX_LENGTH } from '../capture/text-capture-limits.ts'
import { isHttpBaseUrl, normalizeOpenAICompatibleBaseUrl } from '../lib/http-url.ts'
import { isMobilePlatform, type AppPlatform } from '../ports/platform-facts.ts'

/**
 * The user-settings schema. Rust persists an opaque JSON object in the OS
 * config dir; this schema owns the known keys, their defaults, and their
 * validation.
 *
 * A missing or invalid value degrades to its default (`.catch`) instead of
 * failing the whole load. Unknown keys are preserved (`looseObject`), so a
 * document from a newer app version round-trips through an older one.
 */

/**
 * How the editor renders markdown syntax characters. `hybrid` reveals them
 * only around the caret.
 *
 * The persisted name is editor-neutral on purpose: it maps to meowdown's
 * "mark mode" at the editor boundary (`hybrid` becomes `focus`), but the
 * settings document must outlive any one editor library.
 */
export const editorMarkdownSyntaxSchema = z.enum(['hide', 'show', 'hybrid']).catch('hide')

export type EditorMarkdownSyntax = z.infer<typeof editorMarkdownSyntaxSchema>

/**
 * Whether the editor shows the platform's native spell-check underlines on
 * the contenteditable.
 */
export const editorSpellCheckSchema = z.boolean().catch(true)

/**
 * Whether a note with an empty body starts the editor on a single empty
 * bullet (old Reflect's default).
 *
 * The bullet is an editor affordance only. An empty list item serializes to
 * nothing (`docToMarkdown` drops it), so an unedited note still writes an
 * empty file, and a daily-note placeholder stays uncreated until the first
 * keystroke. The seam lives in the editor, not the save pipeline, because a
 * literal `- ` in the document model would classify lossy and open read-only.
 */
export const editorDefaultBulletSchema = z.boolean().catch(true)

/**
 * Whether Return at the end of a heading starts a new bullet on the next line
 * (old Reflect's "type a title, then bullet" flow). A separate key from
 * {@link editorDefaultBulletSchema} so each can be turned off on its own.
 */
export const editorBulletAfterHeadingSchema = z.boolean().catch(true)

/**
 * Whether the caret animates smoothly between positions. Display-only.
 */
export const editorSmoothCaretAnimationSchema = z.boolean().catch(true)

/**
 * Whether selecting text shows the floating AI button. The keyboard shortcut
 * opens the AI menu either way.
 */
export const editorSelectionAiButtonSchema = z.boolean().catch(true)

/**
 * The editor's reading text size, in design-system steps around the prose
 * size. Display-only: it scales the editor body through the
 * `--editor-font-size` CSS variable on the document root.
 */
export const editorTextSizeSchema = z.enum(['small', 'medium', 'large']).catch('small')

export type EditorTextSize = z.infer<typeof editorTextSizeSchema>

/**
 * Whether note content stretches across the desktop pane instead of the
 * centered reading column.
 */
export const editorFullWidthSchema = z.boolean().catch(false)

/**
 * The clamp range for a user-adjustable sidebar width, in CSS pixels. One
 * range clamps both the stored value and the drag handle, so they agree.
 */
export interface SidebarWidthRange {
  readonly min: number
  readonly max: number
  /**
   * The width a fresh install starts from.
   */
  readonly fallback: number
}

/**
 * The workspace (left) sidebar's range. The minimum keeps the sidebar clear
 * of the macOS traffic lights, which float over its top-left corner at an
 * OS-controlled position; the maximum protects the note pane.
 */
export const SIDEBAR_WIDTH_RANGE: SidebarWidthRange = { min: 200, max: 480, fallback: 260 }

/**
 * The contextual (right) panel's range. Its minimum is higher than the
 * workspace sidebar's because the panel's month calendar needs the room.
 */
export const CONTEXT_SIDEBAR_WIDTH_RANGE: SidebarWidthRange = {
  min: 240,
  max: 480,
  fallback: 320,
}

export function clampSidebarWidth(range: SidebarWidthRange, width: number): number {
  return Math.min(range.max, Math.max(range.min, Math.round(width)))
}

function sidebarWidthValueSchema(range: SidebarWidthRange) {
  return z
    .number()
    .catch(range.fallback)
    .transform((width) => clampSidebarWidth(range, width))
}

/**
 * The workspace (left) sidebar's width in CSS pixels. Desktop-only. A
 * non-number degrades to the default; an out-of-range number clamps instead
 * of resetting, so a near-miss hand-edit keeps its intent.
 */
export const sidebarWidthSchema = sidebarWidthValueSchema(SIDEBAR_WIDTH_RANGE)

export const contextSidebarWidthSchema = sidebarWidthValueSchema(CONTEXT_SIDEBAR_WIDTH_RANGE)

export const themePreferenceSchema = z.enum(['system', 'light', 'dark']).catch('system')

export type ThemePreference = z.infer<typeof themePreferenceSchema>

export const TIME_FORMATS = ['12h', '24h'] as const

/**
 * How times of day are displayed: `12h` renders `8:22pm`, `24h` renders
 * `20:22`. Display-only; stored timestamps and daily-note keys are unaffected.
 */
export const timeFormatSchema = z.enum(TIME_FORMATS).catch('12h')

export type TimeFormat = z.infer<typeof timeFormatSchema>

export const DATE_FORMATS = ['mdy', 'dmy', 'iso'] as const

/**
 * How calendar dates are displayed: `mdy` renders `June 10th, 2026`, `dmy`
 * renders `10th June 2026`, and `iso` renders `2026-06-10`. Display-only;
 * daily-note filenames and stored dates stay ISO `YYYY-MM-DD`.
 */
export const dateFormatSchema = z.enum(DATE_FORMATS).catch('mdy')

export type DateFormat = z.infer<typeof dateFormatSchema>

export const weekStartDaySchema = z.enum(['monday', 'sunday', 'saturday']).catch('monday')

export type WeekStartDay = z.infer<typeof weekStartDaySchema>

const WEEK_START_WEEKDAYS: Record<WeekStartDay, Weekday> = { sunday: 0, monday: 1, saturday: 6 }

export function getWeekStartWeekday(weekStartDay: WeekStartDay): Weekday {
  return WEEK_START_WEEKDAYS[weekStartDay]
}

export function getUserWeekStart(date: string, weekStartDay: WeekStartDay): string {
  return getWeekStart(date, getWeekStartWeekday(weekStartDay))
}

/**
 * Tags pinned as one-click filters on the All Notes screen, in display order.
 * The defaults mirror the original app's built-in filter tabs. Matching is
 * case-insensitive at the query; entries keep the casing the user typed.
 */
export const allNotesFilterTagsSchema = z.array(z.string()).catch(['book', 'link', 'person'])

export type AllNotesFilterTags = z.infer<typeof allNotesFilterTagsSchema>

/**
 * Whether All Notes lists pinned notes before the others. `auto` follows the
 * platform, as Reflect Classic did: pinned first on mobile, by date only on
 * desktop, where the sidebar already lists them.
 */
export const allNotesPinnedFirstSchema = z.enum(['auto', 'on', 'off']).catch('auto')

export type AllNotesPinnedFirst = z.infer<typeof allNotesPinnedFirstSchema>

export function resolveAllNotesPinnedFirst(
  setting: AllNotesPinnedFirst,
  platform: AppPlatform,
): boolean {
  return setting === 'auto' ? isMobilePlatform(platform) : setting === 'on'
}

/**
 * Whether semantic search is on. Off by default because turning it on
 * downloads the embedding model, and that first network fetch is the user's
 * call (Plan 09).
 */
export const semanticSearchEnabledSchema = z.boolean().catch(false)

/**
 * Whether new eligible images and PDFs under `assets/` are described by the
 * configured AI provider into a managed `.reflect.md` description (Plan 20).
 * Only new assets referenced by public notes qualify; existing assets go
 * through the Settings backfill action instead.
 */
export const describeAssetsSchema = z.boolean().catch(true)

/**
 * Whether audio-memo transcripts get a best-effort AI formatting pass before
 * they are written as Markdown. Off keeps the provider's raw body; title
 * generation stays on either way.
 */
export const transcriptionFormatSchema = z.boolean().catch(true)

/**
 * Maximum stored transcription hint. `whisper-1` (the OpenAI fallback model)
 * reads only the last 224 prompt tokens, so a longer hint would be cut from
 * the front.
 */
export const TRANSCRIPTION_PROMPT_MAX_LENGTH = 500

export function normalizeTranscriptionPrompt(value: string): string {
  return value.trim().slice(0, TRANSCRIPTION_PROMPT_MAX_LENGTH)
}

/**
 * Free-text context for audio-memo transcription (for example names the
 * provider tends to misspell). Sent with every segment as the provider's
 * prompt (OpenAI) or appended to the instruction (Gemini).
 */
export const transcriptionPromptSchema = z
  .string()
  .catch('')
  .transform(normalizeTranscriptionPrompt)

export function normalizeQuickNoteParent(value: string): string {
  return value.replaceAll(/\s+/g, ' ').trim().slice(0, TEXT_CAPTURE_PARENT_MAX_LENGTH)
}

/**
 * The top-level daily-note bullet that quick notes from Siri, Shortcuts, and
 * the Action button nest under, as the user typed it (`Inbox` or
 * `[[Inbox]]`). Empty appends them at the end of the note. Mobile-only.
 */
export const quickNoteParentSchema = z.string().catch('').transform(normalizeQuickNoteParent)

/**
 * Whether the user has finished the mobile onboarding choice between iCloud
 * Drive and this device (Plan 19, step 6). Mobile-only.
 */
export const mobileOnboardedSchema = z.boolean().catch(false)

/**
 * Which storage root the mobile graph lives in (Plan 21): the iCloud Drive
 * container or the app-sandbox Documents directory (also the home of
 * GitHub-cloned graphs). Defaults to `'local'` so installs onboarded before
 * this key existed keep their root. Only the kind is persisted, because
 * container paths change across restore and update. Mobile-only.
 */
export const mobileStorageKindSchema = z.enum(['icloud', 'local']).catch('local')

/**
 * The name of the open iCloud graph (a container `Documents/` subdirectory).
 * A name, never a path, because container paths change across restore and
 * update. Empty means "not chosen yet": launch falls back to the first graph
 * in the container. Read only when `mobileStorage` is `'icloud'`.
 */
export const mobileGraphNameSchema = z.string().catch('')

export const autoInstallUpdatesSchema = z.boolean().catch(true)

/**
 * Whether the Apple Contacts integration is on. Turning it on triggers the OS
 * permission prompt. Lookups are live `CNContactStore` queries; nothing is
 * mirrored into the index and nothing leaves the device.
 */
export const contactsEnabledSchema = z.boolean().catch(false)

/**
 * Whether the Apple Calendar integration is on. Turning it on triggers the
 * macOS permission prompt. Access is read-only and local (EventKit); see
 * docs/porting/calendar-meetings-integration.md.
 */
export const calendarEnabledSchema = z.boolean().catch(false)

/**
 * EventKit identifiers of the calendars whose events appear beside the daily
 * note. Empty shows nothing. The Rust side skips identifiers it cannot
 * resolve, so ids of removed accounts are harmless.
 */
export const calendarIdsSchema = z.array(z.string()).catch([])

export type CalendarIds = z.infer<typeof calendarIdsSchema>

/**
 * The preset palette for a graph's identity color. Named ids instead of raw
 * hex, so the UI can map each id to values that read well in light and dark.
 */
export const graphColorSchema = z.enum([
  'indigo',
  'blue',
  'teal',
  'green',
  'amber',
  'orange',
  'red',
  'pink',
  'purple',
])

export type GraphColor = z.infer<typeof graphColorSchema>

export const GRAPH_COLOR_IDS = graphColorSchema.options

export type GraphColors = Record<string, GraphColor>

/**
 * Identity colors per graph, keyed by the graph's absolute root path. An
 * absent key means the app accent. Entries for forgotten graphs stay, so
 * re-opening a graph restores its color. A corrupt entry is dropped while the
 * rest load.
 */
export const graphColorsSchema = z
  .record(z.string(), z.unknown())
  .catch({})
  .transform((entries) => {
    const colors: GraphColors = {}
    for (const [root, value] of Object.entries(entries)) {
      const parsed = graphColorSchema.safeParse(value)
      if (parsed.success) {
        colors[root] = parsed.data
      }
    }
    return colors
  })

/**
 * The AI providers Reflect calls directly with the user's own keys (BYOK, no
 * Reflect-hosted proxy).
 */
export const aiProviderIdSchema = z.enum([
  'openai',
  'anthropic',
  'google',
  'openrouter',
  'openai-compatible',
  'chatgpt',
])

export type AiProviderId = z.infer<typeof aiProviderIdSchema>

export type ApiKeyAiProviderId = Exclude<AiProviderId, 'chatgpt'>

export type HostedAiProviderId = Exclude<AiProviderId, 'openai-compatible' | 'chatgpt'>

export const openAiCompatibleBaseUrlSchema = z
  .string()
  .trim()
  .min(1)
  .refine(isHttpBaseUrl)
  .transform(normalizeOpenAICompatibleBaseUrl)

/**
 * One configured AI provider. The API key lives in the OS keychain (addressed
 * by `id`, see `aiKeySecretName`) and never in this document; `keyHint` keeps
 * only the key's trailing characters. The app-wide default is the sibling
 * `defaultAiProviderId`, so "at most one default" holds by construction.
 */
const aiProviderConfigBaseSchema = z.object({
  id: z.string().min(1),
  model: z.string().min(1),
  keyHint: z.string().catch(''),
})

const openAiProviderConfigSchema = aiProviderConfigBaseSchema.extend({
  provider: z.literal('openai'),
})

const anthropicProviderConfigSchema = aiProviderConfigBaseSchema.extend({
  provider: z.literal('anthropic'),
})

const googleProviderConfigSchema = aiProviderConfigBaseSchema.extend({
  provider: z.literal('google'),
})

const openRouterProviderConfigSchema = aiProviderConfigBaseSchema.extend({
  provider: z.literal('openrouter'),
})

const openAiCompatibleProviderConfigSchema = aiProviderConfigBaseSchema.extend({
  provider: z.literal('openai-compatible'),
  baseUrl: openAiCompatibleBaseUrlSchema,
})

export type OpenAiCompatibleProviderConfig = z.infer<typeof openAiCompatibleProviderConfigSchema>

export const chatGptModelSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
})

export type ChatGptModel = z.infer<typeof chatGptModelSchema>

/**
 * An entry that uses the user's ChatGPT plan. Its tokens live in the keychain
 * (owned by the Rust core), so `keyHint` stays empty. `accountLabel` is for
 * display only. `models` is the account's model list from the last
 * successful fetch.
 */
const chatGptProviderConfigSchema = aiProviderConfigBaseSchema.extend({
  provider: z.literal('chatgpt'),
  accountLabel: z.string().catch(''),
  models: z.array(chatGptModelSchema).catch([]),
})

export type ChatGptProviderConfig = z.infer<typeof chatGptProviderConfigSchema>

export const aiProviderConfigSchema = z.discriminatedUnion('provider', [
  openAiProviderConfigSchema,
  anthropicProviderConfigSchema,
  googleProviderConfigSchema,
  openRouterProviderConfigSchema,
  openAiCompatibleProviderConfigSchema,
  chatGptProviderConfigSchema,
])

export type AiProviderConfig = z.infer<typeof aiProviderConfigSchema>

export type HostedAiProviderConfig = Extract<AiProviderConfig, { provider: HostedAiProviderId }>

/**
 * The `aiProviders` entry AI features use by default. A dangling or null id
 * is legal (hand-edits, removed entries); `defaultAiProvider` falls back to
 * the first entry.
 */
export const defaultAiProviderIdSchema = z.string().nullable().catch(null)

/**
 * The model the chat last used: an `aiProviders` entry plus a model id within
 * it. Null means the default entry and its configured model. A dangling
 * reference is legal (the entry may be removed); `resolveChatModel` falls back
 * to the default entry.
 */
export const chatModelSelectionSchema = z
  .object({
    configId: z.string().min(1),
    modelId: z.string().min(1),
  })
  .nullable()
  .catch(null)

export type ChatModelSelection = NonNullable<z.infer<typeof chatModelSelectionSchema>>

export const CHAT_SYSTEM_PROMPT_MAX_LENGTH = 20_000

export function normalizeChatSystemPrompt(value: string): string {
  return value.trim().slice(0, CHAT_SYSTEM_PROMPT_MAX_LENGTH)
}

/**
 * Extra instructions appended after Reflect's built-in grounding and privacy
 * rules in every AI chat system prompt. Oversized hand-edited values are
 * truncated so the prompt cannot fill the model's context window on its own.
 */
export const chatSystemPromptSchema = z.string().catch('').transform(normalizeChatSystemPrompt)

export const chatGptPlanNoticeShownSchema = z.boolean().catch(false)

/**
 * The configured AI providers. A corrupt entry is dropped while the rest
 * load, so one bad hand-edit cannot wipe every provider.
 */
export const aiProvidersSchema = z
  .array(z.unknown())
  .catch([])
  .transform((entries) => {
    return entries.flatMap((entry) => {
      const parsed = aiProviderConfigSchema.safeParse(entry)
      return parsed.success ? [parsed.data] : []
    })
  })

/**
 * Where an AI selection prompt's accepted result lands: `replace` swaps the
 * selection; `append` inserts the result after the selection's block.
 */
export const aiPromptModeSchema = z.enum(['replace', 'append']).catch('replace')

export type AiPromptMode = z.infer<typeof aiPromptModeSchema>

/**
 * One saved AI selection prompt. The body may reference the selection with
 * `{{selectedText}}` (old Reflect's syntax, so Reflect Classic prompts port
 * over verbatim); a body without the placeholder gets the selection appended.
 */
export const aiPromptSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  body: z.string().min(1),
  mode: aiPromptModeSchema,
})

export type AiPrompt = z.infer<typeof aiPromptSchema>

/**
 * The user's saved AI selection prompts. Global across graphs, because
 * prompts are workflow, not note content. A corrupt entry is dropped while
 * the rest load.
 */
export const aiPromptsSchema = z
  .array(z.unknown())
  .catch([])
  .transform((entries) => {
    return entries.flatMap((entry) => {
      const parsed = aiPromptSchema.safeParse(entry)
      return parsed.success ? [parsed.data] : []
    })
  })

export const settingsSchema = z.looseObject({
  editorMarkdownSyntax: editorMarkdownSyntaxSchema,
  editorSpellCheck: editorSpellCheckSchema,
  editorDefaultBullet: editorDefaultBulletSchema,
  editorBulletAfterHeading: editorBulletAfterHeadingSchema,
  editorSmoothCaretAnimation: editorSmoothCaretAnimationSchema,
  editorSelectionAiButton: editorSelectionAiButtonSchema,
  editorTextSize: editorTextSizeSchema,
  editorFullWidth: editorFullWidthSchema,
  sidebarWidth: sidebarWidthSchema,
  contextSidebarWidth: contextSidebarWidthSchema,
  semanticSearchEnabled: semanticSearchEnabledSchema,
  autoInstallUpdates: autoInstallUpdatesSchema,
  describeAssets: describeAssetsSchema,
  transcriptionFormat: transcriptionFormatSchema,
  transcriptionPrompt: transcriptionPromptSchema,
  quickNoteParent: quickNoteParentSchema,
  contactsEnabled: contactsEnabledSchema,
  mobileOnboarded: mobileOnboardedSchema,
  mobileStorage: mobileStorageKindSchema,
  mobileGraphName: mobileGraphNameSchema,
  theme: themePreferenceSchema,
  timeFormat: timeFormatSchema,
  dateFormat: dateFormatSchema,
  weekStartDay: weekStartDaySchema,
  allNotesFilterTags: allNotesFilterTagsSchema,
  allNotesPinnedFirst: allNotesPinnedFirstSchema,
  calendarEnabled: calendarEnabledSchema,
  calendarIds: calendarIdsSchema,
  graphColors: graphColorsSchema,
  aiProviders: aiProvidersSchema,
  defaultAiProviderId: defaultAiProviderIdSchema,
  chatModelSelection: chatModelSelectionSchema,
  chatSystemPrompt: chatSystemPromptSchema,
  aiPrompts: aiPromptsSchema,
  chatgptPlanNoticeShown: chatGptPlanNoticeShownSchema,
})

export type Settings = z.infer<typeof settingsSchema>

export const DEFAULT_SETTINGS: Settings = settingsSchema.parse({})
