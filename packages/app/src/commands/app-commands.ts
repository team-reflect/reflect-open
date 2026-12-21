export type AppCommandId =
  | 'graph.switch1'
  | 'graph.switch2'
  | 'graph.switch3'
  | 'graph.switch4'
  | 'graph.switch5'
  | 'graph.switch6'
  | 'graph.switch7'
  | 'graph.switch8'
  | 'graph.switch9'
  | 'nav.today'
  | 'nav.allNotes'
  | 'nav.tasks'
  | 'note.new'
  | 'note.openInNewWindow'
  | 'note.find'
  | 'note.findNext'
  | 'note.findPrevious'
  | 'chat.open'
  | 'chat.new'
  | 'history.back'
  | 'history.forward'
  | 'palette.open'
  | 'note.togglePin'
  | 'note.togglePrivate'
  | 'note.publishGist'
  | 'note.showHistory'
  | 'note.attachFile'
  | 'note.copyDeepLink'
  | 'note.copyPath'
  | 'note.print'
  | 'note.random'
  | 'template.insert'
  | 'template.new'
  | 'audioMemo.toggle'
  | 'theme.toggle'
  | 'sidebar.toggle'
  | 'settings.open'
  | 'whatsNew.show'
  | 'update.check'
  | 'shortcuts.show'
  | 'semantic.enable'
  | 'index.rebuild'
  | 'dev.toggleDevtools'

/**
 * Which window owns a command: `main-window` always runs in (and focuses) the
 * main workspace window; `focused-window` acts on whichever window has focus.
 */
export type AppCommandTarget = 'main-window' | 'focused-window'

/**
 * How the palette, the native menu, and the keybindings present a command.
 */
export interface AppCommand {
  /**
   * Stable id, e.g. `nav.today`.
   */
  readonly id: AppCommandId
  /**
   * Palette display title.
   */
  readonly title: string
  /**
   * Window that runs this command.
   */
  readonly target: AppCommandTarget
  /**
   * Extra match terms for palette filtering.
   */
  readonly keywords?: readonly string[] | undefined
  /**
   * Keymap-registry binding (app scope), e.g. `Mod-d`.
   */
  readonly keybinding?: string | undefined
}

const graphSwitchKeywords = ['graph', 'workspace', 'switch', 'recent'] as const

/**
 * The declarations of the app commands, in palette order.
 */
export const APP_COMMANDS = {
  'graph.switch1': {
    id: 'graph.switch1',
    title: 'Switch to Graph 1',
    target: 'main-window',
    keywords: graphSwitchKeywords,
    keybinding: 'Mod-1',
  },
  'graph.switch2': {
    id: 'graph.switch2',
    title: 'Switch to Graph 2',
    target: 'main-window',
    keywords: graphSwitchKeywords,
    keybinding: 'Mod-2',
  },
  'graph.switch3': {
    id: 'graph.switch3',
    title: 'Switch to Graph 3',
    target: 'main-window',
    keywords: graphSwitchKeywords,
    keybinding: 'Mod-3',
  },
  'graph.switch4': {
    id: 'graph.switch4',
    title: 'Switch to Graph 4',
    target: 'main-window',
    keywords: graphSwitchKeywords,
    keybinding: 'Mod-4',
  },
  'graph.switch5': {
    id: 'graph.switch5',
    title: 'Switch to Graph 5',
    target: 'main-window',
    keywords: graphSwitchKeywords,
    keybinding: 'Mod-5',
  },
  'graph.switch6': {
    id: 'graph.switch6',
    title: 'Switch to Graph 6',
    target: 'main-window',
    keywords: graphSwitchKeywords,
    keybinding: 'Mod-6',
  },
  'graph.switch7': {
    id: 'graph.switch7',
    title: 'Switch to Graph 7',
    target: 'main-window',
    keywords: graphSwitchKeywords,
    keybinding: 'Mod-7',
  },
  'graph.switch8': {
    id: 'graph.switch8',
    title: 'Switch to Graph 8',
    target: 'main-window',
    keywords: graphSwitchKeywords,
    keybinding: 'Mod-8',
  },
  'graph.switch9': {
    id: 'graph.switch9',
    title: 'Switch to Graph 9',
    target: 'main-window',
    keywords: graphSwitchKeywords,
    keybinding: 'Mod-9',
  },
  'nav.today': {
    id: 'nav.today',
    title: 'Go to Today',
    target: 'main-window',
    keywords: ['daily', 'now'],
    keybinding: 'Mod-d',
  },
  'nav.allNotes': {
    id: 'nav.allNotes',
    title: 'All Notes',
    target: 'main-window',
    keywords: ['notes', 'list', 'browse', 'library'],
    keybinding: 'Mod-Shift-a',
  },
  'nav.tasks': {
    id: 'nav.tasks',
    title: 'Tasks',
    target: 'main-window',
    keywords: ['todo', 'todos', 'checklist', 'checkbox', 'open'],
    keybinding: 'Mod-t',
  },
  'note.new': {
    id: 'note.new',
    title: 'New Note',
    target: 'main-window',
    keywords: ['create'],
    keybinding: 'Mod-n',
  },
  'note.openInNewWindow': {
    id: 'note.openInNewWindow',
    title: 'Open Note in New Window',
    target: 'focused-window',
    keywords: ['window', 'duplicate', 'pop out'],
    keybinding: 'Mod-Shift-o',
  },
  'note.find': {
    id: 'note.find',
    title: 'Find in Note…',
    target: 'focused-window',
    keywords: ['search', 'text', 'page'],
    keybinding: 'Mod-f',
  },
  'note.findNext': {
    id: 'note.findNext',
    title: 'Find Next',
    target: 'focused-window',
    keywords: ['search', 'match', 'forward'],
    keybinding: 'Mod-g',
  },
  'note.findPrevious': {
    id: 'note.findPrevious',
    title: 'Find Previous',
    target: 'focused-window',
    keywords: ['search', 'match', 'backward'],
    keybinding: 'Mod-Shift-g',
  },
  'chat.open': {
    id: 'chat.open',
    title: 'Chat',
    target: 'main-window',
    keywords: ['ai', 'assistant', 'copilot', 'ask'],
    keybinding: 'Mod-j',
  },
  'chat.new': {
    id: 'chat.new',
    title: 'New Chat',
    target: 'main-window',
    keywords: ['ai', 'assistant', 'copilot', 'conversation'],
    keybinding: 'Mod-Shift-n',
  },
  'history.back': {
    id: 'history.back',
    title: 'Back',
    target: 'focused-window',
    keybinding: 'Mod-[',
  },
  'history.forward': {
    id: 'history.forward',
    title: 'Forward',
    target: 'focused-window',
    keybinding: 'Mod-]',
  },
  'palette.open': {
    id: 'palette.open',
    title: 'Search…',
    target: 'main-window',
    keywords: ['find', 'open'],
    keybinding: 'Mod-k',
  },
  'note.togglePin': {
    id: 'note.togglePin',
    title: 'Pin or Unpin Note',
    target: 'focused-window',
    keywords: ['pinned', 'favorite', 'bookmark', 'sidebar'],
    // The original app's pin shortcut.
    keybinding: 'Mod-o',
  },
  // No default keybinding for the next three: the palette keeps them
  // keyboard-reachable without spending a shortcut.
  'note.togglePrivate': {
    id: 'note.togglePrivate',
    title: 'Mark or Unmark Note as Private',
    target: 'focused-window',
    keywords: ['privacy', 'lock', 'secret', 'hide', 'ai'],
  },
  'note.publishGist': {
    id: 'note.publishGist',
    title: 'Share with Private Link',
    target: 'focused-window',
    keywords: ['gist', 'github', 'share', 'publish', 'private link', 'export'],
  },
  // The past versions of the focused note, from the graph's git history.
  // No default keybinding either.
  'note.showHistory': {
    id: 'note.showHistory',
    title: 'Show Note History',
    target: 'main-window',
    keywords: ['history', 'versions', 'revisions', 'restore', 'undo', 'git', 'backup'],
  },
  'note.attachFile': {
    id: 'note.attachFile',
    title: 'Attach File…',
    target: 'focused-window',
    keywords: ['upload', 'attachment', 'import', 'pdf', 'document', 'insert'],
  },
  'note.copyDeepLink': {
    id: 'note.copyDeepLink',
    title: 'Copy Deep Link',
    target: 'focused-window',
    keywords: ['url', 'share', 'clipboard', 'reflect://', 'address'],
    // The original app's copy-link shortcut.
    keybinding: 'Alt-Mod-l',
  },
  'note.copyPath': {
    id: 'note.copyPath',
    title: 'Copy Note Path',
    target: 'focused-window',
    keywords: ['file', 'absolute', 'filesystem', 'clipboard', 'location'],
    // Finder's Copy-as-Pathname chord.
    keybinding: 'Alt-Mod-c',
  },
  'note.print': {
    id: 'note.print',
    title: 'Print Note…',
    target: 'focused-window',
    keywords: ['printer', 'paper', 'pdf', 'export'],
    keybinding: 'Mod-p',
  },
  'note.random': {
    id: 'note.random',
    title: 'Open Random Note',
    target: 'main-window',
    keywords: ['shuffle', 'serendipity'],
  },
  'template.insert': {
    id: 'template.insert',
    title: 'Insert Template…',
    target: 'main-window',
    keywords: ['snippet', 'boilerplate', 'stamp'],
  },
  'template.new': {
    id: 'template.new',
    title: 'New Template',
    target: 'main-window',
    keywords: ['template', 'snippet', 'boilerplate', 'create'],
  },
  'audioMemo.toggle': {
    id: 'audioMemo.toggle',
    title: 'Record Audio Memo',
    target: 'main-window',
    keywords: ['voice', 'mic', 'dictate', 'transcribe', 'speech', 'capture'],
    keybinding: 'Mod-Shift-r',
  },
  'theme.toggle': {
    id: 'theme.toggle',
    title: 'Toggle Theme',
    target: 'main-window',
    keywords: ['dark', 'light', 'appearance'],
  },
  'sidebar.toggle': {
    id: 'sidebar.toggle',
    title: 'Toggle Sidebar',
    target: 'main-window',
    keywords: ['collapse', 'expand', 'navigation', 'focus'],
    keybinding: 'Mod-\\',
  },
  'settings.open': {
    id: 'settings.open',
    title: 'Open Settings',
    target: 'main-window',
    keywords: ['preferences', 'config', 'options'],
    keybinding: 'Mod-,',
  },
  'whatsNew.show': {
    id: 'whatsNew.show',
    title: 'What’s New',
    target: 'main-window',
    keywords: ['changelog', 'release notes', 'update', 'version'],
  },
  'update.check': {
    id: 'update.check',
    title: 'Check for Updates…',
    target: 'main-window',
    keywords: ['update', 'upgrade', 'version', 'release'],
  },
  'shortcuts.show': {
    id: 'shortcuts.show',
    title: 'Keyboard Shortcuts',
    target: 'main-window',
    keywords: ['cheat', 'sheet', 'keys', 'bindings', 'hotkeys', 'help'],
    keybinding: 'Mod-/',
  },
  'semantic.enable': {
    id: 'semantic.enable',
    title: 'Enable Semantic Search',
    target: 'main-window',
    keywords: ['embeddings', 'ai', 'similar', 'model'],
  },
  'index.rebuild': {
    id: 'index.rebuild',
    title: 'Rebuild Search Index',
    target: 'main-window',
    keywords: ['reindex', 'refresh'],
  },
  'dev.toggleDevtools': {
    id: 'dev.toggleDevtools',
    title: 'Developer Tools',
    target: 'focused-window',
    keywords: ['devtools', 'inspector', 'debug', 'console', 'inspect', 'web inspector'],
    keybinding: 'Mod-Shift-i',
  },
} as const satisfies { readonly [Id in AppCommandId]: AppCommand & { readonly id: Id } }
