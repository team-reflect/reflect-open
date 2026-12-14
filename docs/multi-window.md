# Note windows

Modifier-click a note reference (editor `[[wiki links]]` and Markdown links,
backlinks, pinned notes, All notes and Tasks rows, calendar days, palette
results), pick "Open in New Window" from a note menu, or run
`note.openInNewWindow` (Cmd/Ctrl+Shift+O), and the note opens in its own
chrome-free window: the editor with its backlinks, no sidebar, palette, or
context panel.

## One JS heap

A note window is not a second app. The main window opens a native window with
`window.open('/portal.html?label=note-N')` and renders the note window UI into
it with React `createPortal`. Services, note sessions, the query cache, and
every store exist once, in main. A note window shows what main knows, with no
cross-window events, bootstrap, or adoption.

| File | Role |
| ---- | ---- |
| `packages/app/src/app/note-windows-service.ts` | The store of open note windows and their window-scoped services. `open(deepLink, from)` opens a window, or focuses and re-navigates the window already on that link. |
| `packages/app/src/create-app-services.ts` | Builds the window-scoped services of each window: `window`, `dialog`, `contextMenu`, `navigation`, `noteVisits`, `commands`, `deepLinkRouter`, `linkNavigation`. A note window's `AppServices` are main's, with these replaced. |
| `apps/web/src/windows/` | `NoteWindowsHost` renders a `WindowPortal` per open window. `WindowPortal` opens the window, waits for `/portal.html` to load, mirrors main's styles and root attributes, and renders into it. |
| `apps/web/src/services/tauri-windows.ts`, `browser-windows.ts` | The host adapters. Tauri drives a note window by label through `@tauri-apps/api` (`show`, `setFocus`, `setTitle`, `destroy`, `startDragging`, `plugin:webview\|print`). Browser dev uses plain popups. |
| `apps/web/src/realm/realm-shim.ts` | Makes main's libraries work on nodes of another window: cross-realm `instanceof`, per-window `ResizeObserver` and `IntersectionObserver`, custom elements, and rAF and timers that keep running while main is hidden. |
| `apps/web/public/portal.html` | The empty page a note window loads. |

## Rules for code in a note window

- Never read the global `window` or `document` in code that a note window
  renders. Use `useOwnerWindow()` or `element.ownerDocument.defaultView`.
- Base UI portals mount in the note window through `PortalContainerProvider`
  (a patch, see below). Toasts and clipboard writes go to the window that last
  took focus or input (`windows/active-window.ts`).
- Commands have a target: `focused-window` commands run in the window that
  has focus, `main-window` commands run in main and focus it. A command block
  (an open palette or dialog) applies to its own window only.
- The same note in two windows is one `NoteSession` with several editors. An
  editor calls `syncEditor` when it takes focus, and before an app-made insert.

## Closing

- A user close (red button, Cmd+W) unmounts the portal, then destroys the
  native window. The Tauri host never calls the popup's `close()`, which
  leaves a zombie window. The browser host does.
- Opening, switching, or deleting a graph closes every note window first.
- Quit flushes every note session once, in main: there is one heap to flush.

## Patches

Third-party code that reads the global `window` gets a `pnpm patch`. The list,
with the reason for each, is in `apps/web/e2e/portal-windows/README.md`.

## Tests

`apps/web/e2e/portal-windows/` holds Playwright scripts that drive note windows
in WebKit and Chromium against the browser dev server. Their README has the
commands.
