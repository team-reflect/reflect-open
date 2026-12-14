import type { NoteSessionActions } from '@/editor/use-note-session.ts'
import { useCallback, useMemo, useRef, useState, type ReactElement } from 'react'
import type { ExitBoundaryHandler, SearchStatus } from '@meowdown/core'
import type { SelectionHint } from '@meowdown/react'
import { NoteSaveAlerts } from '@/components/note-save-alerts.tsx'
import { SuggestedContactCard } from '@/components/suggested-contact-card.tsx'
import { EditorAiKeymap } from '@/editor/ai-menu/editor-ai-keymap.tsx'
import { EditorFocusListener } from '@/editor/editor-focus-listener.tsx'
import { useEditorAiMenu } from '@/editor/ai-menu/use-editor-ai-menu.tsx'
import { editorBodyWithDefaultBullet } from '@/editor/default-bullet.ts'
import {
  registerNoteEditorHandle,
  unregisterNoteEditorHandle,
} from '@/editor/editor-handle-registry.ts'
import { markModeFromSyntax } from '@/editor/mark-mode.ts'
import { NoteEditor, type NoteEditorHandle } from '@/editor/note-editor.tsx'
import { selectTitleEnd } from '@/editor/title-end-selection.ts'
import { useAssetPersistence } from '@/editor/use-asset-persistence.ts'
import { useEditorAutocomplete } from '@/editor/use-editor-autocomplete.ts'
import { useTagNavigation } from '@/editor/use-tag-navigation.ts'
import { useScreenSelection } from '@/routing/router.tsx'
import { useTemplateSlashItems } from '@/editor/use-template-slash-items.ts'
import { useMarkdownLinkClick } from '@/editor/use-markdown-link-click.ts'
import { useWikiLinkNavigation } from '@/editor/use-wiki-link-navigation.ts'
import { useWikiLinkHoverPreview } from '@/editor/use-wiki-link-hover-preview.tsx'
import { cn } from '@/lib/utils.ts'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { useNoteSearchQuery, useNoteSearchReport } from '@/providers/note-find-provider.tsx'
import { useSetting } from '@/providers/settings-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'
import { useOwnerWindow } from '@/windows/owner-window.ts'

interface SessionEditorViewProps {
  /**
   * The session's path. Every path-addressed feature of the editor (assets,
   * links, AI, the handle registry, Find) uses this one.
   */
  path: string
  session: NoteSessionActions
  /**
   * The note's `private: true` flag, as its session holds it.
   */
  isPrivate: boolean
  saveError: string | null
  dailyNote: boolean
  autoFocus: boolean
  autoFocusSelection: 'start' | 'end'
  onAutoFocused: (() => void) | undefined
  restoreSelection: boolean
  /**
   * Classes for the chrome around the editor (alerts, cards).
   */
  gutterClassName: string | undefined
  editorClassName: string | undefined
  dailyDate: string | undefined
  registerHandle: ((date: string, handle: NoteEditorHandle | null) => void) | undefined
  onExitBoundary: ((date: string, direction: 'up' | 'down') => boolean) | undefined
}

/**
 * The editor of one note session. Mounted once per session (the pane keys it
 * on the session's id), so everything here belongs to that session alone:
 * a rename re-renders it under the new path, a note switch replaces it.
 */
export function SessionEditorView({
  path,
  session,
  isPrivate,
  saveError,
  dailyNote,
  autoFocus,
  autoFocusSelection,
  onAutoFocused,
  restoreSelection,
  gutterClassName,
  editorClassName,
  dailyDate,
  registerHandle,
  onExitBoundary,
}: SessionEditorViewProps): ReactElement {
  const graph = useGraphInfo()
  const [initialContent] = useState(() => session.editorSeed() ?? '')
  const [seedRevision] = useState(() => session.editorRevision())
  const editorRevisionRef = useRef(seedRevision)
  const dateFormat = useSetting('dateFormat')
  const timeFormat = useSetting('timeFormat')
  const editorMarkdownSyntax = useSetting('editorMarkdownSyntax')
  const editorSpellCheck = useSetting('editorSpellCheck')
  const editorSmoothCaretAnimation = useSetting('editorSmoothCaretAnimation')
  const editorDefaultBullet = useSetting('editorDefaultBullet')
  const editorBulletAfterHeading = useSetting('editorBulletAfterHeading')
  const { platform, linkPreview } = useCoreServices()
  const ownerWindow = useOwnerWindow()

  const {
    resolveImageUrl,
    resolveWikiEmbed,
    resolveAssetOpenPath,
    resolveFileLink,
    openAsset,
    saveFile,
    resolveFileInfo,
    saveError: assetSaveError,
  } = useAssetPersistence(path)
  const renderWikilinkHoverCard = useWikiLinkHoverPreview({
    dateFormat,
  })
  const onWikiLinkClick = useWikiLinkNavigation()
  const onLinkClick = useMarkdownLinkClick(path)
  const onTagClick = useTagNavigation()
  const { onWikilinkSearch, onTagSearch } = useEditorAutocomplete()
  const hasGraph = graph !== null
  const resolveLinkPreview = useMemo(
    () => (hasGraph ? linkPreview.createResolver(path) : undefined),
    [hasGraph, linkPreview, path],
  )

  // Find is one session per window: only the targeted note gets a query, and
  // only its status reaches the Find bar.
  const searchQuery = useNoteSearchQuery(path)
  const reportSearchStatus = useNoteSearchReport()
  const handleSearchChange = useCallback(
    (status: SearchStatus) => reportSearchStatus(path, status),
    [path, reportSearchStatus],
  )

  const editorRef = useRef<NoteEditorHandle | null>(null)
  // Template rows read the editor at select time, so a late resolve after the
  // unmount inserts nowhere rather than somewhere stale.
  const getEditor = useCallback(() => editorRef.current, [])
  const onSlashMenuSearch = useTemplateSlashItems(getEditor)
  const aiMenu = useEditorAiMenu({ path, isPrivate, editorRef })

  const { saveSelection, loadSelection } = useScreenSelection()
  // The caret starts where it was left, or else after the title.
  const initialSelection: SelectionHint = (doc) => {
    const saved = restoreSelection ? loadSelection() : null
    if (saved) {
      return saved
    }
    return !dailyNote && autoFocus ? selectTitleEnd(doc) : 'start'
  }

  const handleRef = useCallback(
    (handle: NoteEditorHandle) => {
      const detachEditor = session.attachEditor(handle, editorRevisionRef.current)
      editorRef.current = handle
      // Commands insert through the registry, maybe into an editor that is
      // behind another window's editor of this note: it catches up first.
      const registered: NoteEditorHandle = {
        ...handle,
        insertMarkdown: (markdown) => {
          session.syncEditor(handle)
          handle.insertMarkdown(markdown)
        },
      }
      registerNoteEditorHandle(ownerWindow, path, registered)
      if (dailyDate !== undefined) {
        registerHandle?.(dailyDate, handle)
      }
      if (autoFocus) {
        // By default the caret keeps the editor's initial selection (for a
        // seeded new note, the empty H1, so typing names the note). An `end`
        // selection moves it and the scroll to the content end.
        handle.focus()
        if (autoFocusSelection === 'end') {
          handle.setSelection('end')
        }
        onAutoFocused?.()
      }
      return () => {
        // Runs while the handle is still live, so the session can still read
        // the editor's last input.
        if (restoreSelection) {
          const selection = handle.getSelection()
          if (selection) {
            saveSelection(selection)
          }
        }
        detachEditor()
        editorRevisionRef.current = session.editorRevision()
        editorRef.current = null
        unregisterNoteEditorHandle(ownerWindow, path, registered)
        if (dailyDate !== undefined) {
          registerHandle?.(dailyDate, null)
        }
      }
    },
    [
      session,
      ownerWindow,
      path,
      dailyDate,
      registerHandle,
      autoFocus,
      autoFocusSelection,
      onAutoFocused,
      restoreSelection,
      saveSelection,
    ],
  )
  const onDocChange = useCallback(() => {
    const handle = editorRef.current
    if (handle !== null) {
      session.editorChanged(handle)
    }
  }, [session])
  // Another window's editor of this note may have typed since this one did.
  const onEditorFocus = useCallback(() => {
    const handle = editorRef.current
    if (handle !== null) {
      session.syncEditor(handle)
    }
  }, [session])

  const handleExitBoundary: ExitBoundaryHandler | undefined = useMemo(() => {
    if (!dailyDate || !onExitBoundary) {
      return
    }
    return ({ direction }) => {
      return onExitBoundary(dailyDate, direction)
    }
  }, [dailyDate, onExitBoundary])

  // The seed only changes what the editor shows; persistence is untouched, so a
  // not-yet-created daily placeholder stays uncreated until the user types. See
  // `default-bullet.ts`.
  const editorSeed = editorBodyWithDefaultBullet(initialContent, editorDefaultBullet)

  return (
    <>
      {/* App feedback, not note content: kept off paper. */}
      <div className={cn(gutterClassName, 'print:hidden')}>
        <NoteSaveAlerts saveError={saveError} assetSaveError={assetSaveError} />

        {/* Daily notes are date-titled, so a contact never matches one; skipping
            the mount keeps the stream lean. Keyed by path so a rename does not
            carry one card's busy/error state into the next note's card. */}
        {!dailyNote ? <SuggestedContactCard key={path} path={path} /> : null}
      </div>

      <NoteEditor
        initialContent={editorSeed}
        onDocChange={onDocChange}
        markMode={markModeFromSyntax(editorMarkdownSyntax)}
        spellCheck={editorSpellCheck}
        searchQuery={searchQuery}
        onSearchChange={handleSearchChange}
        smoothCaretAnimation={editorSmoothCaretAnimation}
        timeFormat={timeFormat}
        bulletAfterHeading={editorBulletAfterHeading}
        backspaceDeletesEmptyFirstBlock={dailyNote}
        blockHandle={true}
        resolveImageUrl={resolveImageUrl}
        resolveWikiEmbed={resolveWikiEmbed}
        resolveAssetOpenPath={resolveAssetOpenPath}
        openAsset={openAsset}
        saveFile={saveFile}
        // Claims links to local attachments (what saveFile inserts for a
        // dropped non-image file, or a vault's own attachment links) so they
        // render as file pills.
        resolveFileLink={resolveFileLink}
        resolveFileInfo={resolveFileInfo}
        onWikiLinkClick={onWikiLinkClick}
        onLinkClick={onLinkClick}
        resolveLinkPreview={resolveLinkPreview}
        renderWikilinkHoverCard={
          graph !== null && !platform.surface.touchEditor ? renderWikilinkHoverCard : undefined
        }
        onTagClick={onTagClick}
        onWikilinkSearch={onWikilinkSearch}
        onTagSearch={onTagSearch}
        onSelectionMenuSearch={aiMenu.onSelectionMenuSearch}
        selectionMenuAffordance={aiMenu.selectionMenuAffordance}
        pendingReplacementActions={aiMenu.pendingReplacementActions}
        onPendingReplacementResolve={aiMenu.onPendingReplacementResolve}
        onSlashMenuSearch={onSlashMenuSearch}
        // The date is a daily note's subject, so an empty leading H1 there is
        // just an empty heading.
        {...(dailyNote ? {} : { titlePlaceholder: 'Untitled' })}
        initialSelection={initialSelection}
        // `reflect-note-surface` opts this primary editor into the reading
        // text size (Settings → Editor); compact MarkdownView previews that
        // also carry `reflect-editor` keep their own context size.
        className={cn('reflect-note-surface', gutterClassName, editorClassName)}
        handleRef={handleRef}
        onExitBoundary={handleExitBoundary}
      >
        <EditorAiKeymap onTrigger={aiMenu.openMenu} />
        <EditorFocusListener onFocus={onEditorFocus} />
      </NoteEditor>
    </>
  )
}
