import type { BuildPlatform } from '@reflect/core'

/**
 * One user-facing change.
 */
export interface WhatsNewItem {
  /**
   * Stays the same for the life of the item. Change it to show the item again.
   */
  readonly id: string
  readonly title: string
  readonly body: string
  readonly platforms: readonly BuildPlatform[]
}

const ALL_PLATFORMS: readonly BuildPlatform[] = ['darwin', 'windows', 'linux', 'ios', 'android']

const MENUS_TITLE = 'Menus for code blocks, images, and embeds'
const MENUS_BODY =
  'Code blocks, images, X posts, and YouTube videos now have a menu to copy, convert, or delete them.'

/**
 * User-facing changes keyed by marketing version. A beta appends to its
 * marketing version's list, and each update shows only the items not seen yet.
 */
export const WHATS_NEW: Readonly<Record<string, readonly WhatsNewItem[]>> = {
  '0.24.0': [
    {
      id: 'backlink-square-checkboxes',
      title: 'Clickable checkboxes in backlinks',
      body: 'You can now check off square checkboxes in Incoming backlinks.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'classic-import-retry',
      title: 'Easier import from Reflect Classic',
      body: 'Import an unzipped export, try again when a download fails, and see which notes are missing attachments.',
      platforms: ['darwin', 'windows', 'linux'],
    },
    {
      id: 'sync-folder-compatibility',
      title: 'Works better with Nextcloud and Syncthing',
      body: 'Reflect now keeps its local index and history out of a notes folder that Nextcloud or Syncthing syncs.',
      platforms: ['darwin', 'windows', 'linux'],
    },
    {
      id: 'today-shortcut-focus',
      title: 'Cursor in today’s note',
      body: 'Fixed a bug where going to today while already on today left the editor without a cursor.',
      platforms: ['darwin', 'windows', 'linux'],
    },
  ],
  '0.23.0': [
    {
      id: 'faster-git-sync',
      title: 'Faster Git sync',
      body: 'Syncing with Git now takes less time, most of all when you have many notes and attachments.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'ai-models-2026-12-22',
      title: 'New AI models',
      body: 'Now available: Claude Opus 5.6, Claude Sonnet 5.6, Gemini Helium, Gemini 4 Neon, GPT-6.3 Astra, GPT-6.2 Astra, and GPT-6.2 Sol.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'selection-ai-button-setting',
      title: 'AI button on selection',
      body: 'The AI button next to selected text now shows only once an AI provider is set up, and you can turn it off in Settings.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'all-notes-date-order',
      title: 'List pinned notes first',
      body: 'A new setting lets you choose whether pinned notes come first in All Notes.',
      platforms: ['darwin', 'windows', 'linux'],
    },
    {
      id: 'search-keyboard-shortcuts',
      title: 'Search keyboard shortcuts',
      body: 'Browse shortcuts by category or search by action or key combination.',
      platforms: ['darwin', 'windows', 'linux'],
    },
  ],
  '0.22.0': [
    {
      id: 'background-updates',
      title: 'Automatic updates',
      body: 'Reflect now installs updates in the background. Restart to use the new version, or turn this off in Settings.',
      platforms: ['darwin'],
    },
    {
      id: 'updates-in-settings',
      title: 'Updates in Settings',
      body: 'Settings now shows your version and lets you check for and install updates.',
      platforms: ['windows', 'linux'],
    },
    {
      id: 'windows-title-bar-theme',
      title: 'Title bar theme',
      body: 'The window title bar now follows your Reflect theme.',
      platforms: ['windows'],
    },
    {
      id: 'icloud-keep-downloaded',
      title: 'iCloud download hint',
      body: 'If notes keep waiting to download from iCloud, Settings asks you to turn on Keep Downloaded.',
      platforms: ['darwin', 'ios'],
    },
    {
      id: 'system-ssh',
      title: 'SSH Git remotes',
      body: 'SSH remotes now use your system SSH, so your SSH config, agent, and hardware keys work.',
      platforms: ['darwin', 'linux'],
    },
    {
      id: 'back-restores-cursor',
      title: 'Back keeps your cursor',
      body: 'Going Back or Forward to a note now puts the cursor where you left it.',
      platforms: ['darwin', 'windows', 'linux'],
    },
    {
      id: 'title-cursor-on-open',
      title: 'Cursor in the title',
      body: 'Fixed a bug where an opened note put the cursor at the start of its title, so Enter split the title.',
      platforms: ['darwin', 'windows', 'linux'],
    },
    {
      id: 'note-window-shortcuts',
      title: 'Shortcuts in note windows',
      body: 'Fixed a bug where app shortcuts in a note window did nothing or left the main window in the background.',
      platforms: ['darwin', 'windows', 'linux'],
    },
  ],
  '0.21.0': [
    {
      id: 'chatgpt-plan',
      title: 'Use your ChatGPT plan',
      body: 'Sign in with ChatGPT in Settings to use your ChatGPT plan for AI features, with no API key.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'mobile-swipe-to-delete',
      title: 'Swipe to delete',
      body: 'Swipe a task or a note fully left to delete it.',
      platforms: ['ios'],
    },
    {
      id: 'semantic-search-mobile',
      title: 'Semantic search',
      body: 'Turn on Semantic search in Settings, and search in All Notes finds notes by meaning, not only by exact words.',
      platforms: ['ios'],
    },
    {
      id: 'semantic-search-desktop',
      title: 'A new semantic search model',
      body: 'Semantic search now uses a new model that understands over 100 languages.',
      platforms: ['darwin', 'windows', 'linux'],
    },
    {
      id: 'right-click-menus',
      title: 'Right-click menus',
      body: 'Right-click a task, a note in All Notes, or a pinned note to act on it quickly.',
      platforms: ['darwin', 'windows', 'linux'],
    },
    {
      id: 'palette-ask-macos',
      title: 'Ask from the search palette',
      body: 'Type a question in ⌘K and press ⌘J to send it to Chat.',
      platforms: ['darwin'],
    },
    {
      id: 'palette-ask-windows-linux',
      title: 'Ask from the search palette',
      body: 'Type a question in Ctrl+K and press Ctrl+J to send it to Chat.',
      platforms: ['windows', 'linux'],
    },
    {
      id: 'retry-transcriptions',
      title: 'Retry failed transcriptions',
      body: 'Settings now lists audio memos that failed to transcribe, so you can try them again.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'faster-typing',
      title: 'Faster typing',
      body: 'Typing in long notes is now faster and more responsive.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'mobile-keep-place',
      title: 'Keep your place',
      body: 'Daily, All, and Tasks now keep their scroll position when you switch tabs or close a note.',
      platforms: ['ios'],
    },
    {
      id: 'share-logs',
      title: 'Share logs',
      body: 'You can now share Reflect’s logs from Settings.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'linked-day-backlinks',
      title: 'Backlinks on empty days',
      body: 'Fixed a bug where tasks and notes linking to a future day did not appear on that day.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'ipad-hardware-keyboard',
      title: 'iPad keyboard',
      body: 'Fixed a bug where arrow keys moved the sidebar selection instead of the cursor when using a hardware keyboard on iPad.',
      platforms: ['ios'],
    },
  ],
  '0.20.0': [
    {
      id: 'recently-opened-notes-macos',
      title: 'Recently opened notes',
      body: 'Press ⌘K to see the notes you opened most recently.',
      platforms: ['darwin'],
    },
    {
      id: 'recently-opened-notes-windows-linux',
      title: 'Recently opened notes',
      body: 'Press Ctrl+K to see the notes you opened most recently.',
      platforms: ['windows', 'linux'],
    },
    {
      id: 'recently-opened-notes-ipad',
      title: 'Recently opened notes',
      body: 'On iPad, Quick Open shows the notes you opened most recently.',
      platforms: ['ios'],
    },
    {
      id: 'faster-note-switching',
      title: 'Faster note switching',
      body: 'Jump between notes without waiting. A note you return to is ready right away, with your edits in place.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'faster-tasks-list',
      title: 'Faster Tasks list',
      body: 'The Tasks list scrolls smoothly, even with thousands of tasks.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'print-note-macos',
      title: 'Print notes',
      body: 'Press ⌘P to print the current note.',
      platforms: ['darwin'],
    },
    {
      id: 'print-note-windows-linux',
      title: 'Print notes',
      body: 'Press Ctrl+P to print the current note.',
      platforms: ['windows', 'linux'],
    },
    {
      id: 'cli-tasks',
      title: 'Tasks in the CLI',
      body: 'Agents can now run `reflect tasks` to list your open tasks. Set it up in Settings → Agents.',
      platforms: ['darwin', 'windows', 'linux'],
    },
  ],
  '0.19.0': [
    {
      id: 'claude-fable-5-2',
      title: 'New AI models',
      body: 'New AI models: Claude Fable 5.2, Gemini 4 Hydrogen, and Gemini 4 Carbon.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'liquid-glass',
      title: 'A fresh new look',
      body: 'A new Liquid Glass design.',
      platforms: ['ios'],
    },
    {
      id: 'mobile-keyboard-shortcuts',
      title: 'Keyboard shortcuts',
      body: 'Desktop keyboard shortcuts now work with a hardware keyboard.',
      platforms: ['ios'],
    },
    {
      id: 'mobile-faster-sync',
      title: 'Faster sync',
      body: 'Your notes now sync faster across devices.',
      platforms: ['ios'],
    },
  ],
  '0.18.0': [
    {
      id: 'smoother-gestures',
      title: 'Faster, smoother gestures',
      body: 'Swipes, sheets, and image dragging respond faster and move more smoothly.',
      platforms: ['ios'],
    },
    {
      id: 'gpt-6-1-terra',
      title: 'New AI models',
      body: 'You can now choose GPT-6.1 Terra and Gemini Flash Lite Latest as your AI model.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'mermaid-all-types',
      title: 'Every Mermaid diagram type',
      body: 'Mind maps, pie charts, Gantt charts, timelines, Sankey diagrams, and all other Mermaid diagram types now render in your notes.',
      platforms: ALL_PLATFORMS,
    },
    {
      id: 'quick-note-parent',
      title: 'Choose where quick notes go',
      body: 'Notes from Siri, Shortcuts, and the Action button can now go under a bullet of your choice in today’s note. Set it in Settings under Quick notes.',
      platforms: ['ios'],
    },
    {
      id: 'ipad-trackpad-scroll',
      title: 'Trackpad scrolling on iPad',
      body: 'On an iPad in landscape, two-finger trackpad scrolling now moves notes in the right direction.',
      platforms: ['ios'],
    },
    {
      id: 'node-menus-macos',
      title: MENUS_TITLE,
      body: `${MENUS_BODY} Press ⌘/ to open it.`,
      platforms: ['darwin'],
    },
    {
      id: 'node-menus-windows-linux',
      title: MENUS_TITLE,
      body: `${MENUS_BODY} Press Ctrl+/ to open it.`,
      platforms: ['windows', 'linux'],
    },
    {
      id: 'node-menus-ios',
      title: MENUS_TITLE,
      body: `${MENUS_BODY} With a keyboard, press ⌘/ to open it.`,
      platforms: ['ios'],
    },
    {
      id: 'safari-capture',
      title: 'Save pages from Safari',
      body: 'Turn on Reflect Capture in Safari Settings to save pages to your daily note.',
      platforms: ['darwin'],
    },
  ],
}
