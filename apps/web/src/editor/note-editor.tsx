import type { MaybePromise } from '@reflect/utils'
import { FormattingToolbarBridge } from '@/editor/formatting-toolbar-bridge.tsx'
import { MediaLightbox } from '@/editor/media-lightbox.tsx'
import { MenuBoundaryContext } from '@/editor/menu-boundary.ts'
import { useWikilinkResolver } from '@/editor/resolve-wikilink.ts'
import { useXPostResolver, X_MEDIA_URL_PROTOCOLS } from '@/editor/use-x-post-resolver.ts'
import { lightboxItemFromXPostMedia } from '@/editor/x-post-media-lightbox-item.ts'
import { useYouTubeVideoResolver } from '@/editor/youtube-video-resolver.ts'
import { useCoreServices } from '@/services/services-provider.tsx'
import { cn } from '@/lib/utils.ts'
import type {
  AcceptPendingReplacementOptions,
  ExitBoundaryHandler,
  FileInfoResolver,
  FileLinkResolver,
  ImageClickHandler,
  ImageUrlResolver,
  LinkClickHandler,
  LinkPreviewResolver,
  MarkMode,
  SearchStatus,
  StartPendingReplacementOptions,
  TypedEditor,
  WikiEmbedResolver,
  WikilinkHoverHit,
  XPostMediaClickHandler,
  YouTubeVideoClickHandler,
} from '@meowdown/core'
import {
  MarkdownEditor,
  useLightbox,
  WikilinkHoverCard,
  type EditorHandle,
  type PendingReplacementResolveHandler,
  type SelectionMenuSearchHandler,
  type SlashMenuSearchHandler,
  type TagSearchHandler,
  type WikilinkSearchHandler,
} from '@meowdown/react'
import { errorMessage, type TimeFormat } from '@reflect/core'
import {
  use,
  useCallback,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react'

type WikilinkHoverRenderer = (hit: WikilinkHoverHit) => MaybePromise<ReactNode>

// See apps/youtube-relay/README.md.
const YOUTUBE_RELAY_URL = 'https://youtube-relay-reflect.vercel.app/'

/**
 * Reflect's note editor: a thin wrapper over `@meowdown/react`'s
 * `<MarkdownEditor>`. meowdown owns the editing surface (wiki-link clicks,
 * image rendering/persistence, headings, placeholder, the `[[` menu); this
 * wrapper only adapts Reflect's prop shapes and exposes the imperative handle
 * the document pipeline binds to.
 *
 * The component is **uncontrolled**: `initialContent` is read once. Showing a
 * different note or reloading after an external change goes through the
 * imperative {@link NoteEditorHandle} (or a remount via `key`), never a prop
 * change. `setMarkdown` is silent (meowdown does not fire `onDocChange` for a
 * programmatic replacement), so an external reload never loops back as an edit.
 */

/** Named caret targets accepted by {@link NoteEditorHandle.setSelection}. */
export type NoteSelectionPosition = 'start' | 'end' | 'titleEnd'

// FIXME: rename titleEndPosition to getTitleEndPosition
// FIXME: getTitleEndPosition should accept a doc: ProseKitNode and not an editor
function titleEndPosition(editor: TypedEditor | undefined): number | null {
  if (!editor?.mounted) {
    return null
  }
  const first = editor.state.doc.firstChild
  // FIXME: 1. find literal string that represens a node/mark name. use the following way to ensure the type safety: if (!first) return null; if (isNodeOfType(first, 'heading') && first.content.size > 0) {return 1 + first.content.size}
  if (first?.type.name !== 'heading' || first.attrs.level !== 1 || first.content.size === 0) {
    return null // FIXME: remove the checking for "first.attrs.level !== 1"
  }
  return 1 + first.content.size
}

/** Imperative surface for note switching, reload, and save flushes. */
export interface NoteEditorHandle {
  /**
   * Reconcile pending native input, then serialize the current document to
   * Markdown. If reconciliation changes the document, `onDocChange` may run
   * synchronously before this method returns.
   */
  getMarkdown(this: void): string
  /** Replace the document (note switch / external reload). */
  setMarkdown(markdown: string): void
  /**
   * Insert a parsed markdown fragment at the cursor as one undoable edit —
   * how commands add content to the focused note (Insert template…,
   * Attach file…). An active selection collapses first and is never deleted:
   * these are host-initiated inserts, not pastes. Unlike {@link setMarkdown},
   * this fires `onDocChange`, so the insertion flows into the save pipeline like
   * typing. Empty/whitespace-only markdown is a no-op.
   */
  insertMarkdown(this: void, markdown: string): void
  focus(this: void): void
  /**
   * Move the caret to a named position and scroll it into view: `'start'`
   * (document start), `'end'` (document end), or `'titleEnd'` (the end of a
   * non-empty level-1 heading, falling back to `'start'`).
   */
  setSelection(position: NoteSelectionPosition): void
  /** The current selection's text (blocks separated by blank lines). */
  getSelectedText(): string
  /** Open the selection AI menu (no-op on an empty selection). */
  openSelectionMenu(): void
  /** Stage a pending replacement over a range; false when the range is invalid. */
  startPendingReplacement(options: StartPendingReplacementOptions): boolean
  /** Append streamed text to the staged replacement's preview. */
  appendPendingReplacementText(text: string): void
  /** Apply the staged replacement as one edit; `mode` overrides its placement. */
  acceptPendingReplacement(options?: AcceptPendingReplacementOptions): void
  /** Clear the staged replacement without touching the document. */
  discardPendingReplacement(): void
  /** Select the next find match, wrapping at the document end. */
  findNext(this: void): void
  /** Select the previous find match, wrapping at the document start. */
  findPrevious(this: void): void
}

interface NoteEditorProps {
  /** Initial markdown, read only on first render (uncontrolled). */
  initialContent: string
  /**
   * Called on each document change, except one made by
   * {@link NoteEditorHandle.setMarkdown}. Read the Markdown with
   * {@link NoteEditorHandle.getMarkdown}.
   */
  onDocChange?: () => void
  /**
   * Edit one paragraph of inline Markdown (the task editors). A typed block
   * prefix (`+ [ ] `, `# `, `- `, a fence) stays text, pasted blocks flatten
   * into the paragraph, and the document serializes to paragraph Markdown. Off by
   * default: a note is a whole document.
   */
  singleParagraph?: boolean
  /** How markdown syntax characters are shown. */
  markMode?: MarkMode
  /** Whether the browser underlines misspelled words (default on). */
  spellCheck?: boolean
  /** Whether the caret animates between positions (default on). */
  smoothCaretAnimation?: boolean
  /**
   * Clock format for the time the `/now` slash command inserts (the
   * `timeFormat` setting). Defaults to `12h`.
   */
  timeFormat?: TimeFormat
  /**
   * Whether Enter at the end of a heading starts a bullet on the next line
   * (the `editorBulletAfterHeading` setting). Off by default.
   */
  bulletAfterHeading?: boolean
  /**
   * Whether Backspace in an empty first paragraph deletes that paragraph, so
   * the rest of the note moves up one line. Off by default. Daily notes opt
   * in on every surface: the day's heading sits outside the editor, so nothing
   * else can remove a leading empty line.
   */
  backspaceDeletesEmptyFirstBlock?: boolean
  /**
   * Whether to show meowdown's per-block gutter handle: a grip to drag-reorder
   * blocks and a "+" to insert a paragraph below. Off by default. The main note
   * editor opts in; one-line surfaces like the inline task editor leave it off so
   * no stray grip appears beside them. Always off on the touch surface, which
   * has no hover to reveal the grip.
   */
  blockHandle?: boolean
  /**
   * Resolve an image `![…](…)` source to a displayable URL, possibly later;
   * unresolved images are skipped.
   */
  resolveImageUrl?: ImageUrlResolver
  /**
   * Classify Obsidian `![[target]]` embeds as images, file pills, or note
   * chips; `undefined` leaves the source literal.
   */
  resolveWikiEmbed?: WikiEmbedResolver
  /**
   * Vet an image `src` as a graph-relative asset path for {@link openAsset}.
   * Returns null for remote or unsafe sources.
   */
  resolveAssetOpenPath?: (src: string) => string | null
  /** Open a vetted graph-relative asset path in the OS default application. */
  openAsset?: (path: string) => MaybePromise<void>
  /**
   * Persist a pasted/dropped file (any kind) and return its markdown
   * destination, or null to decline. meowdown inserts `![](dest)` for images
   * and `[name](dest)` for everything else.
   */
  saveFile?: ((file: File) => Promise<string | null>) | undefined
  /**
   * Claim a `[label](url)` link as a file attachment, rendered as an inline
   * file pill instead of a plain link. Clicking a pill routes through the
   * same href handling as a link click (asset opener, deep links, OS
   * opener). Must be pure; read once on first render, like `initialContent`.
   */
  resolveFileLink?: FileLinkResolver
  /** Resolve the file size a rendered file pill shows next to its name. */
  resolveFileInfo?: FileInfoResolver
  /**
   * Click on a `[[wiki link]]`. `event` is the originating click (or the
   * Mod-Enter key press that followed the link) — handlers read its
   * modifiers, e.g. ⌘-click opens the target in a new window.
   */
  onWikiLinkClick?: (options: { target: string; openInNewWindow: boolean }) => void
  /**
   * Click or Mod-Enter on a rendered Markdown link or file pill. Omitted,
   * links do nothing.
   */
  onLinkClick?: LinkClickHandler
  /** Resolve privacy-gated metadata for an HTTP(S) link popup. */
  readonly resolveLinkPreview?: LinkPreviewResolver | undefined
  /**
   * Resolve the passive body of Meowdown's editor-scoped wiki-link hover
   * card. Resolving `null` (missing, ambiguous, or unavailable targets)
   * renders no card. Must be a stable function: a new identity re-runs the
   * resolution for the currently hovered link.
   */
  renderWikilinkHoverCard?: WikilinkHoverRenderer | undefined
  /** Click on an inline `#tag`. The tag name arrives without the leading `#`. */
  onTagClick?: (tag: string) => void
  /** Search notes for the `[[` autocomplete menu. */
  onWikilinkSearch?: WikilinkSearchHandler
  /** Search tags for the `#` autocomplete menu. */
  onTagSearch?: TagSearchHandler
  /**
   * Search prompts for the selection AI menu. Omitting it disables the menu
   * and its selection affordance entirely (e.g. for `private: true` notes).
   */
  onSelectionMenuSearch?: SelectionMenuSearchHandler | undefined
  /** Extra controls in the pending-replacement preview footer (e.g. Retry). */
  pendingReplacementActions?: ReactNode
  /** Called when a staged replacement is accepted or discarded. */
  onPendingReplacementResolve?: PendingReplacementResolveHandler
  /** Host rows for the `/` insert menu (note templates). */
  onSlashMenuSearch?: SlashMenuSearchHandler
  /** Handler when pressing ArrowUp/ArrowDown at the document edge. */
  onExitBoundary?: ExitBoundaryHandler | undefined
  /**
   * Ghost text over a leading empty H1 (the new-note flow's "Untitled");
   * omitted for documents without title semantics (the daily stream).
   */
  titlePlaceholder?: string
  /**
   * Extra classes for the editable root. The contenteditable is the editor's
   * root, so e.g. a `min-h-*` here makes the whole reserved area
   * click-to-focus (the daily stream uses this for per-day sizing).
   */
  className?: string
  /**
   * Text to find in this note. Every match is highlighted and the first one at
   * or after the caret is selected; an empty string (the default) clears the
   * highlights and leaves the caret alone.
   */
  searchQuery?: string
  /** Called when this note's match count or selected match changes. */
  onSearchChange?: (status: SearchStatus) => void
  /** Imperative handle (React 19 ref-as-prop). */
  handleRef?: Ref<NoteEditorHandle>
  /**
   * Extra nodes rendered inside meowdown's ProseKit context (rich modes) — e.g.
   * a feature keymap via `useKeymap`. They mount alongside the always-on
   * bullet-after-heading keymap.
   */
  children?: ReactNode
}

export function NoteEditor({
  initialContent,
  singleParagraph = false,
  onDocChange,
  markMode = 'hide',
  spellCheck = true,
  smoothCaretAnimation = true,
  timeFormat = '12h',
  bulletAfterHeading = false,
  backspaceDeletesEmptyFirstBlock = false,
  blockHandle = false,
  resolveImageUrl,
  resolveWikiEmbed,
  resolveAssetOpenPath,
  openAsset,
  saveFile,
  resolveFileLink,
  resolveFileInfo,
  onWikiLinkClick,
  onLinkClick,
  resolveLinkPreview,
  renderWikilinkHoverCard,
  onTagClick,
  onWikilinkSearch,
  onTagSearch,
  onSelectionMenuSearch,
  pendingReplacementActions,
  onPendingReplacementResolve,
  onSlashMenuSearch,
  onExitBoundary,
  children,
  titlePlaceholder,
  className,
  searchQuery,
  onSearchChange,
  handleRef,
}: NoteEditorProps): ReactElement {
  const { platform, logger } = useCoreServices()
  const touchEditor = platform.surface.touchEditor
  const menuBoundary = use(MenuBoundaryContext)
  const resolveXPost = useXPostResolver()
  const resolveWikilink = useWikilinkResolver()
  const innerRef = useRef<EditorHandle>(null)

  // Latest callbacks, read through refs so a changing prop identity never
  // rebuilds meowdown's extensions (the uncontrolled-editor contract).
  // TODO: This violates "Rule of hooks". Refactor this later.
  const onDocChangeRef = useRef(onDocChange)
  const onWikiLinkClickRef = useRef(onWikiLinkClick)
  const onTagClickRef = useRef(onTagClick)
  const resolveImageUrlRef = useRef(resolveImageUrl)
  const resolveWikiEmbedRef = useRef(resolveWikiEmbed)
  const resolveAssetOpenPathRef = useRef(resolveAssetOpenPath)
  const openAssetRef = useRef(openAsset)
  const saveFileRef = useRef(saveFile)
  const resolveFileInfoRef = useRef(resolveFileInfo)
  const onExitBoundaryRef = useRef(onExitBoundary)
  useLayoutEffect(() => {
    onDocChangeRef.current = onDocChange
    onWikiLinkClickRef.current = onWikiLinkClick
    onTagClickRef.current = onTagClick
    resolveImageUrlRef.current = resolveImageUrl
    resolveWikiEmbedRef.current = resolveWikiEmbed
    resolveAssetOpenPathRef.current = resolveAssetOpenPath
    openAssetRef.current = openAsset
    saveFileRef.current = saveFile
    resolveFileInfoRef.current = resolveFileInfo
    onExitBoundaryRef.current = onExitBoundary
  })

  const resolveYouTubeVideo = useYouTubeVideoResolver()
  const lightbox = useLightbox()
  const openLightbox = lightbox.open
  // Captured when the lightbox opens, so a later graph switch cannot retarget it.
  const [openLightboxImage, setOpenLightboxImage] = useState<(() => void) | null>(null)

  useImperativeHandle(
    handleRef,
    (): NoteEditorHandle => ({
      getMarkdown: () => innerRef.current?.getMarkdown() ?? '',
      setMarkdown: (markdown) => innerRef.current?.setMarkdown(markdown),
      // meowdown ≥0.33 collapses an active selection itself, so an insert
      // can never delete selected text — plain delegation is the whole story.
      insertMarkdown: (markdown) => innerRef.current?.insertMarkdown(markdown),
      focus: () => innerRef.current?.focus(),
      setSelection: (position) => {
        {
          /*FIXME: extract most logic if set selection into a top level function */
        }
        const inner = innerRef.current
        if (inner === null) {
          return
        }
        if (position !== 'titleEnd') {
          inner.setSelection(position)
          return
        }
        const titleEnd = titleEndPosition(inner.getEditor())
        inner.setSelection(
          titleEnd === null ? 'start' : { type: 'text', anchor: titleEnd, head: titleEnd },
        )
      },
      getSelectedText: () => innerRef.current?.getSelectedText() ?? '',
      openSelectionMenu: () => innerRef.current?.openSelectionMenu(),
      startPendingReplacement: (options) => {
        return innerRef.current?.startPendingReplacement(options) ?? false
      },
      appendPendingReplacementText: (text) => innerRef.current?.appendPendingReplacementText(text),
      acceptPendingReplacement: (options) => innerRef.current?.acceptPendingReplacement(options),
      discardPendingReplacement: () => innerRef.current?.discardPendingReplacement(),
      findNext: () => innerRef.current?.findNext(),
      findPrevious: () => innerRef.current?.findPrevious(),
    }),
    [],
  )

  const handleDocChange = useCallback(() => {
    onDocChangeRef.current?.()
  }, [])

  const handleExitBoundary: ExitBoundaryHandler = useCallback(
    (options) => onExitBoundaryRef.current?.(options) ?? false,
    [],
  )

  const handleWikilinkClick = useCallback(
    (payload: { target: string; event: MouseEvent | KeyboardEvent; mod: boolean }) => {
      return onWikiLinkClickRef.current?.({ target: payload.target, openInNewWindow: payload.mod })
    },
    [],
  )
  const handleTagClick = useCallback(
    (payload: { tag: string }) => onTagClickRef.current?.(payload.tag),
    [],
  )
  const handleResolveImageUrl: ImageUrlResolver = useCallback(
    (src) => resolveImageUrlRef.current?.(src),
    [],
  )
  const handleResolveWikiEmbed: WikiEmbedResolver = useCallback(
    (embed) => resolveWikiEmbedRef.current?.(embed),
    [],
  )
  const handleFilePaste = useCallback(
    async (file: File) => (await saveFileRef.current?.(file)) ?? undefined,
    [],
  )
  const handleResolveFileInfo: FileInfoResolver = useCallback(
    (href) => resolveFileInfoRef.current?.(href),
    [],
  )
  const handleImageClick: ImageClickHandler = useCallback(
    // Touch surfaces deliver the tap's `touchend` instead of a click —
    // meowdown cancels it so iOS WebKit can't focus the editor (and raise
    // the keyboard) under the opening lightbox.
    ({ src, alt, element }) => {
      void Promise.resolve(resolveImageUrlRef.current?.(src)).then((displayUrl) => {
        if (displayUrl === undefined) {
          return
        }
        const openPath = resolveAssetOpenPathRef.current?.(src) ?? null
        const openImage = openAssetRef.current ?? null
        setOpenLightboxImage(() => {
          return openPath !== null && openImage !== null
            ? () => {
                void Promise.resolve(openImage(openPath)).catch((cause) => {
                  logger.error('open image failed:', errorMessage(cause))
                })
              }
            : null
        })
        openLightbox({ type: 'image', src: displayUrl, alt }, element)
      })
    },
    [logger, openLightbox],
  )

  const handleXPostMediaClick: XPostMediaClickHandler = useCallback(
    (event) => {
      // Without this the card opens the photo URL or plays the video in place.
      event.preventDefault()
      setOpenLightboxImage(null)
      openLightbox(lightboxItemFromXPostMedia(event.detail.media), event.detail.element)
    },
    [openLightbox],
  )

  const handleYouTubeVideoClick: YouTubeVideoClickHandler = useCallback(
    (event) => {
      // Without this the card plays the video in place.
      event.preventDefault()
      setOpenLightboxImage(null)
      const { video, short, videoId, element } = event.detail
      openLightbox(
        {
          type: 'frame',
          src: `${YOUTUBE_RELAY_URL}#v=${videoId}`,
          title: video.title || 'YouTube video',
          poster: video.thumbnail_url,
          width: short ? 9 : 16,
          height: short ? 16 : 9,
        },
        element,
      )
    },
    [openLightbox],
  )

  return (
    <>
      <MarkdownEditor
        resolveXPost={resolveXPost}
        resolveYouTubeVideo={resolveYouTubeVideo}
        mediaUrlProtocols={X_MEDIA_URL_PROTOCOLS}
        handleRef={innerRef}
        mode={markMode}
        initialMarkdown={initialContent}
        singleParagraph={singleParagraph}
        // On the touch surface spellcheck is pinned off regardless of the
        // setting: iOS derives the keyboard's smart-quotes/smart-dashes traits
        // from it at focus time, and smart punctuation corrupts markdown
        // syntax ([[ wiki links, code spans, --- fences) — Plan 19 gate.
        // Autocorrect is independent and stays on.
        spellCheck={touchEditor ? false : spellCheck}
        autoCorrect={touchEditor ? true : undefined}
        autoCapitalize={touchEditor ? 'sentences' : undefined}
        // Hides system writing suggestions such as the macOS "Write with Siri" prompt.
        writingSuggestions={false}
        searchQuery={searchQuery ?? ''}
        onSearchChange={onSearchChange}
        // Reflect's implementation-neutral `12h`/`24h` maps to meowdown's
        // `12`/`24` here at the boundary, like `markModeFromSyntax`.
        timeFormat={timeFormat === '24h' ? '24' : '12'}
        caretGlide={smoothCaretAnimation}
        bulletAfterHeading={bulletAfterHeading}
        backspaceDeletesEmptyFirstBlock={backspaceDeletesEmptyFirstBlock}
        // Pinned off on the touch surface regardless of the caller: the grip is
        // revealed on hover and drag-reorders blocks with a pointer, neither of
        // which a touch webview can express. Turning it off also drops the drop
        // indicator, which meowdown gates on the same prop.
        blockHandle={touchEditor ? false : blockHandle}
        editorClassName={cn('reflect-editor', className)}
        placeholder={titlePlaceholder}
        onDocChange={handleDocChange}
        onWikilinkClick={handleWikilinkClick}
        onTagClick={handleTagClick}
        onLinkClick={onLinkClick}
        onFileClick={onLinkClick}
        resolveLinkPreview={resolveLinkPreview}
        onImageClick={handleImageClick}
        onXPostMediaClick={handleXPostMediaClick}
        onYouTubeVideoClick={handleYouTubeVideoClick}
        onWikilinkSearch={onWikilinkSearch}
        onTagSearch={onTagSearch}
        onSelectionMenuSearch={onSelectionMenuSearch}
        collisionBoundary={menuBoundary}
        pendingReplacementActions={pendingReplacementActions}
        onPendingReplacementResolve={onPendingReplacementResolve}
        onSlashMenuSearch={onSlashMenuSearch}
        resolveImageUrl={handleResolveImageUrl}
        resolveWikiEmbed={handleResolveWikiEmbed}
        resolveWikilink={resolveWikilink}
        onFilePaste={handleFilePaste}
        resolveFileLink={resolveFileLink}
        resolveFileInfo={handleResolveFileInfo}
        onExitBoundary={handleExitBoundary}
      >
        {/* Only a pane that persists files gets the toolbar's attach button;
            `handleFilePaste` is the same handler meowdown pastes through. */}
        <FormattingToolbarBridge saveFile={saveFile !== undefined ? handleFilePaste : undefined} />
        {renderWikilinkHoverCard !== undefined ? (
          <WikilinkHoverCard>{renderWikilinkHoverCard}</WikilinkHoverCard>
        ) : null}
        {children}
      </MarkdownEditor>
      <MediaLightbox lightbox={lightbox} onOpenImage={openLightboxImage} />
    </>
  )
}
