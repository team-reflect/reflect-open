# Portal note window scripts

Playwright scripts that drive note windows in the browser dev app, in WebKit
and Chromium. Each step starts a new browser on the seeded dev graph.

```sh
# In apps/web: the dev server the scripts expect (override with BASE_URL).
pnpm dev --port 14311 --strictPort

# Every step, in WebKit and Chromium.
node e2e/portal-windows/parity.mjs
node e2e/portal-windows/entry-points.mjs
node e2e/portal-windows/features.mjs

# One engine, and the steps whose name contains a filter.
node e2e/portal-windows/features.mjs webkit "block handle"
```

Each script prints one PASS or FAIL line per step and engine, then the realm
shim's fallback counts (`window.__realmShimStats()`), and exits non-zero on a
failure. A step fails on any console error or warning, except the known dev
host noise listed in `lib.mjs`.

- `parity.mjs`: opening, editing, selection, history, find, menus, commands,
  command blocks, theme.
- `entry-points.mjs`: every way to open a note window.
- `features.mjs`: toasts, clipboard, print, IME, block handle, code blocks,
  tables, images, daily notes, renames, trash, paste, file drop, context
  menu, scroll restore, cleanup after close.

## Patches

| Package | Change | Why |
| ------- | ------ | --- |
| `@base-ui/react@1.9.0` | Adds the `@base-ui/react/portal-container` export (`PortalContainerProvider`). A portal with no `container` prop and no parent portal mounts in the provided element, before `document.body`. | Popovers, menus, tooltips, and toasts of a note window mount in the note window document. `WindowPortal` provides its body; `DesktopRoot` provides the active window's body to the toaster. |
| `@meowdown/core@0.87.1` | Exports `trackInputWindow(target)`, which follows `compositionstart`, `compositionend`, `pointerdown`, and `keydown` of one window. The module calls it on `window`; `WindowPortal` calls it on each note window. | `getIsComposing()` and the input modality read these events. On main's `window` only, an IME commit in a note window (WebKit sends `Enter` after `compositionend`) did not see the composition. Found by reading the source, not by a failing script. |
| `@aria-ui/utils@0.1.8` | `useGlobalEventListener` listens on the window of the host element, not on the global `window`. | ProseKit's block handle tracks `pointerover` with it. On main's `window`, pointer moves over main closed the block handle of every note window. |
