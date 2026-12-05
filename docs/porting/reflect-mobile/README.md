# Porting Reflect Classic Mobile features to Reflect Open mobile

This directory documents the user-facing behavior of Reflect Classic Mobile (the
Capacitor 6 + Ionic React iOS app in the separate `reflect-mobile` repo) so
it can be ported to the Reflect Open mobile app (the Tauri 2 iOS target of this repo,
Plan 19). Each doc says what Reflect Classic mobile does in enough detail to rebuild it,
what changes in Reflect Open and why, and how it maps onto Reflect Open's architecture.

It is the mobile analog of the desktop set in [`docs/porting/`](../README.md)
and the detailed companion to the
[Reflect Classic Mobile Overview](../../reflect-classic-mobile-overview.md). These win over
anything in this directory:

- [Plan 19 (mobile companion)](../../plans/19-mobile.md): scope, steps,
  acceptance criteria; the 2026-06-12 product call is **re-implement Reflect Classic
  mobile's feature-set and design**.
- [Reflect Open Mobile Grounding Brief](../../reflect-open-mobile-grounding-brief.md):
  product brief and the Reflect Classic→Reflect Open surface mapping.
- [TDR 0003 (mobile shell)](../../decisions/0003-mobile-shell.md): Tauri 2
  mobile chosen; Capacitor is the documented fallback.
- [Product Vision](../../reflect-open-product-vision.md) ·
  [Sync Strategy](../../reflect-open-sync-strategy.md) ·
  [Indexing Strategy](../../reflect-open-indexing-strategy.md).

## Why features can't be ported directly

Reflect Open removes the three pillars Reflect Classic mobile is built on:

- **No servers, no accounts.** Every reliable Reflect Classic capture path (share
  extension, audio upload, push, OAuth token exchange) POSTed to Reflect's
  API or Firebase with natively-stored tokens. In Reflect Open the phone is a peer
  device holding real markdown files, and mobile v1 network egress is
  GitHub sync only.
- **No E2EE, no encrypted database.** Reflect Classic decrypts an encrypted
  Firestore/SQLite graph behind an unlock gate. Reflect Open notes are plain markdown
  in the app's `Documents/` (visible in Files); SQLite under `.reflect/` is
  a rebuildable per-device projection.
- **No Capacitor.** Reflect Classic's seven custom plugins and its rsync code-sharing
  with the web repo dissolve. Native capabilities (keyboard, haptics,
  camera, share, secure storage) become first-party Tauri plugins or web
  APIs; app extensions (share, widgets, intents) become native iOS targets
  beside the Tauri shell.

What survives is the **product behavior**: open to today with swipeable
days, a keyboard that behaves, instant offline search, capture that is
never lost.

## The docs

| Doc                                                                   | Reflect Classic mobile feature                         | Reflect Open status (per Plan 19)                          |
| --------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------- |
| [App shell and navigation](./app-shell-and-navigation.md)             | Tab bar, routing, boot gates, FAB          | **v1** — Daily/All shell shipped-in-progress      |
| [Daily notes](./daily-notes.md)                                       | Day carousel + calendar strip              | **v1** — Embla carousel, Reflect Classic design parity         |
| [Editor and keyboard](./editor-and-keyboard.md)                       | Mobile editor + native accessory toolbar   | **v1** editing; toolbar deliberately re-designed  |
| [Search and All Notes](./search-and-all-notes.md)                     | FTS search, filters, list, AI search chat  | **v1** list+search; filters partial, chat later   |
| [Tasks](./tasks.md)                                                   | Task groups, drag-and-drop, quick edit     | **Shipped** — desktop Plan 18 data + touch surface |
| [Note actions, sharing, export](./note-actions-sharing-and-export.md) | Pin/share/publish/trash, JSON export       | **v1** pin/share/trash; publish deferred          |
| [Audio memos](./audio-memos.md)                                       | Native recording + server transcription    | **Implemented** — raw-first + BYOK transcription  |
| [Share extension](./share-extension.md)                               | Share-sheet link capture via API           | **Done** — App Group inbox → relay → shared drain |
| [Native entry points](./native-entry-points.md)                       | Widgets, Siri, quick actions, deep links   | **Shipped** with audio; push/universal links dropped |
| [Sync, offline, and data](./sync-offline-and-data.md)                 | Firestore↔SQLite sync, Yjs, job queue      | Replaced — behavior ports, architecture doesn't   |
| [Assets and images](./assets-and-images.md)                           | Encrypted asset cache + custom scheme      | Replaced — assets are plain files                 |
| [Auth, encryption, accounts](./auth-encryption-and-accounts.md)       | Sign-in, unlock, recovery kit, tokens      | **Dropped** — no accounts, no E2EE                |

## Conventions

- Unqualified paths like `client/screens/…`, `capacitor/…`, and
  `ios/App/…` are in the **`reflect-mobile` repo**; paths like
  `apps/desktop/src/mobile/…` and `packages/core/…` are in **this repo**
  (mobile is a build target of the one app; there is no `apps/mobile`).
- "Graph" is the user's workspace: in Reflect Open a folder of markdown files with
  daily notes at `daily/YYYY-MM-DD.md`; in Reflect Classic mobile a set of encrypted
  documents with date IDs (`YYYY-MM-DD`).
- In `reflect-mobile`, `client/actions`, most of `client/models`,
  `helpers`, `lib`, `shared`, and `services` are **rsynced from the Reflect Classic web
  repo** (`sync.sh` + `sync-include.txt`). Mobile-owned code is
  `client/core/`, `client/screens/`, `client/models/ui/`,
  `client/models/capacitor/`, `components/`, `capacitor/` (plugin
  bridges), and `ios/` (Xcode project and Swift).
- Reflect Classic behavior was verified against `reflect-mobile` in 2026-07; it is a
  snapshot, not a living spec.
