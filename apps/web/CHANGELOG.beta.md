# Changelog

## [0.24.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.24.0-beta.4...v0.24.0-beta.5) (2026-12-31)


### Bug Fixes

* add sync ignore files to existing graphs ([#2582](https://github.com/team-reflect/reflect-open/issues/2582)) ([d409068](https://github.com/team-reflect/reflect-open/commit/d409068debc490880035c4fc662a1ff10acfdda7))

## [0.24.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.24.0-beta.3...v0.24.0-beta.4) (2026-12-31)


### Features

* keep `.reflect` and `.git` out of Nextcloud sync ([#2578](https://github.com/team-reflect/reflect-open/issues/2578)) ([e826d1a](https://github.com/team-reflect/reflect-open/commit/e826d1af7ab0e26f8bf9d04ab967456f667289e0))
* keep `.reflect` and `.git` out of Syncthing ([#2580](https://github.com/team-reflect/reflect-open/issues/2580)) ([9f6a8e7](https://github.com/team-reflect/reflect-open/commit/9f6a8e7a56a41f4e3794fb64a9ef1b39c9b9511b))

## [0.24.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.24.0-beta.2...v0.24.0-beta.3) (2026-12-31)


### Features

* retry a Reflect Classic import and see which notes are missing attachments ([#2568](https://github.com/team-reflect/reflect-open/issues/2568)) ([0ce7573](https://github.com/team-reflect/reflect-open/commit/0ce75732bde50c8f5444096b3007c859e9a568e1))


### Bug Fixes

* focus today's editor when ⌘D is pressed on today ([#2576](https://github.com/team-reflect/reflect-open/issues/2576)) ([58e4d72](https://github.com/team-reflect/reflect-open/commit/58e4d7294e7f6969ce52ea7eeb010f8de771e636))
* load X posts again after X changed its embed API ([#2569](https://github.com/team-reflect/reflect-open/issues/2569)) ([85e783b](https://github.com/team-reflect/reflect-open/commit/85e783bb79ea2746891f9593a198026017dcfd69))

## [0.24.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.24.0-beta.1...v0.24.0-beta.2) (2026-12-26)


### Bug Fixes

* keep a Reflect Classic import from adding files to `.git` or `.reflect` ([#2566](https://github.com/team-reflect/reflect-open/issues/2566)) ([3382d0a](https://github.com/team-reflect/reflect-open/commit/3382d0a8c2c2ee1384fde7b0058434fc7bd76894))
* keep importing from Reflect Classic when an attachment fails to download ([#2565](https://github.com/team-reflect/reflect-open/issues/2565)) ([d2152f7](https://github.com/team-reflect/reflect-open/commit/d2152f7428402a25d7f378aa34a985f456febb32))

## [0.24.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.23.0...v0.24.0-beta.1) (2026-12-22)


### Features

* toggle square checkboxes in snippets ([#2560](https://github.com/team-reflect/reflect-open/issues/2560)) ([64831c2](https://github.com/team-reflect/reflect-open/commit/64831c2ee1987c997bcd7d3141d50759e5162731))


### Bug Fixes

* keep a pinned note from showing twice after its file moves ([#2563](https://github.com/team-reflect/reflect-open/issues/2563)) ([073724f](https://github.com/team-reflect/reflect-open/commit/073724f0ebfa176bca7605e5784ca88e55580bfd))

## [0.23.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.23.0-beta.3...v0.23.0-beta.4) (2026-12-22)


### Features

* update AI model ids ([#2538](https://github.com/team-reflect/reflect-open/issues/2538)) ([96e0a8f](https://github.com/team-reflect/reflect-open/commit/96e0a8f0b05aa5eff515bc08469e75e54978c93c))


### Bug Fixes

* cover long lists and CJK text in semantic search ([#2544](https://github.com/team-reflect/reflect-open/issues/2544)) ([d60fbc9](https://github.com/team-reflect/reflect-open/commit/d60fbc9d6b65d330a9a385af323708bbd157a352))
* **extension:** keep selected text when saving X posts ([#2549](https://github.com/team-reflect/reflect-open/issues/2549)) ([a82045a](https://github.com/team-reflect/reflect-open/commit/a82045a94328da89a60affc0c697bfb8d950caef))
* hide recoverable tool errors in chat ([#2541](https://github.com/team-reflect/reflect-open/issues/2541)) ([cce44e2](https://github.com/team-reflect/reflect-open/commit/cce44e22f1939474a68fb9ea617b18cb2df71670))
* keep a chat usable after a cut-off tool call ([#2546](https://github.com/team-reflect/reflect-open/issues/2546)) ([f0a4cd3](https://github.com/team-reflect/reflect-open/commit/f0a4cd3a9a37f7555e18223cac18c8aede17cdcf))
* keep big packs when repacking the Git backup ([#2543](https://github.com/team-reflect/reflect-open/issues/2543)) ([dbb369e](https://github.com/team-reflect/reflect-open/commit/dbb369ec5d202458487e20eb5012f93dee09c82d))
* read at most 10 notes per call instead of rejecting ([#2540](https://github.com/team-reflect/reflect-open/issues/2540)) ([c9c003d](https://github.com/team-reflect/reflect-open/commit/c9c003ded2f2fad81fb9d01096e2ce89324f0985))
* restore chats that read attachments ([#2548](https://github.com/team-reflect/reflect-open/issues/2548)) ([44151ce](https://github.com/team-reflect/reflect-open/commit/44151ce1da8f285c03951f08159c58a64219518c))
* scan for local changes once per Git sync ([#2542](https://github.com/team-reflect/reflect-open/issues/2542)) ([36ffbd0](https://github.com/team-reflect/reflect-open/commit/36ffbd0de14c8e6b7b348753ab4594f422cd1a68))

## [0.23.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.23.0-beta.2...v0.23.0-beta.3) (2026-12-14)


### Features

* add pin order setting ([#2528](https://github.com/team-reflect/reflect-open/issues/2528)) ([3d06263](https://github.com/team-reflect/reflect-open/commit/3d06263d1b1c9c487601595d32701aed40172fd2))

## [0.23.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.23.0-beta.1...v0.23.0-beta.2) (2026-12-12)


### Features

* add a setting to hide the AI button on selection ([#2522](https://github.com/team-reflect/reflect-open/issues/2522)) ([1714f5c](https://github.com/team-reflect/reflect-open/commit/1714f5c37dde45c59dd47eb87af987e1d28beed8))
* group and search keyboard shortcuts ([#2525](https://github.com/team-reflect/reflect-open/issues/2525)) ([64fa654](https://github.com/team-reflect/reflect-open/commit/64fa65420dfc8e81b0401a7bc874e74e69a5a096))

## [0.23.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.22.0...v0.23.0-beta.1) (2026-12-12)


### Features

* add new AI models ([#2518](https://github.com/team-reflect/reflect-open/issues/2518)) ([612f98e](https://github.com/team-reflect/reflect-open/commit/612f98eaad5e49bbc35cb90b4fcb4b29965e8104))

## [0.22.0-beta.7](https://github.com/team-reflect/reflect-open/compare/v0.22.0-beta.6...v0.22.0-beta.7) (2026-12-12)


### Bug Fixes

* keep editor popups below the command palette ([#2515](https://github.com/team-reflect/reflect-open/issues/2515)) ([ed03d78](https://github.com/team-reflect/reflect-open/commit/ed03d78c93c52901adc1745bf4ae9b710991f12a))

## [0.22.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.22.0-beta.5...v0.22.0-beta.6) (2026-12-11)


### Bug Fixes

* **desktop:** sync the native theme with the app theme ([#2506](https://github.com/team-reflect/reflect-open/issues/2506)) ([330fe52](https://github.com/team-reflect/reflect-open/commit/330fe5267d8fdbb63a6d7eb103dbced223f317c4))

## [0.22.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.22.0-beta.4...v0.22.0-beta.5) (2026-12-07)


### Bug Fixes

* **desktop:** focus main window on cross-window commands ([#2501](https://github.com/team-reflect/reflect-open/issues/2501)) ([53874cb](https://github.com/team-reflect/reflect-open/commit/53874cb7ea3d80f6655230e3ae52d2ffcf5b2276))

## [0.22.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.22.0-beta.3...v0.22.0-beta.4) (2026-12-05)


### Features

* **desktop:** install updates in the background ([#2467](https://github.com/team-reflect/reflect-open/issues/2467)) ([f97f154](https://github.com/team-reflect/reflect-open/commit/f97f154b83aac0816faefbe9aefafab564fc4f4a))
* **desktop:** restore the caret when Back returns to a note ([#2464](https://github.com/team-reflect/reflect-open/issues/2464)) ([79d05bb](https://github.com/team-reflect/reflect-open/commit/79d05bb7bd9dc9dd8bd21a4399cf638e869a3e9b))
* **desktop:** run the system `ssh` for SSH Git remotes ([#2479](https://github.com/team-reflect/reflect-open/issues/2479)) ([a82be1b](https://github.com/team-reflect/reflect-open/commit/a82be1be5b48fefac4a75e05c535b4e1716f5152))


### Bug Fixes

* remove the bottom fade from the wiki link hover preview ([#2468](https://github.com/team-reflect/reflect-open/issues/2468)) ([265800a](https://github.com/team-reflect/reflect-open/commit/265800a2b6b1d23091e641a2d42146b46b56e196))
* send HTTPS Git through rustls on macOS, iOS and Linux ([#2478](https://github.com/team-reflect/reflect-open/issues/2478)) ([2661cd2](https://github.com/team-reflect/reflect-open/commit/2661cd2c4e7a89317ef255d30a86be278dcc78a5))

## [0.22.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.22.0-beta.2...v0.22.0-beta.3) (2026-12-03)


### Bug Fixes

* **desktop:** put the caret at the end of the title on open ([#2463](https://github.com/team-reflect/reflect-open/issues/2463)) ([9ca2cc5](https://github.com/team-reflect/reflect-open/commit/9ca2cc5fca10928624b12c6191058fdc60cd7d91))

## [0.22.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.22.0-beta.1...v0.22.0-beta.2) (2026-12-03)


### Bug Fixes

* keep Safari IME compositions alive ([#2460](https://github.com/team-reflect/reflect-open/issues/2460)) ([0399fd8](https://github.com/team-reflect/reflect-open/commit/0399fd8fd60a1800ed16d157be16868c01922cbd))

## [0.22.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.21.0...v0.22.0-beta.1) (2026-12-03)


### Features

* ask to keep iCloud notes downloaded ([#2454](https://github.com/team-reflect/reflect-open/issues/2454)) ([16ef930](https://github.com/team-reflect/reflect-open/commit/16ef93051f09544d5affaa7d56675f11a1bb3461))

## [0.21.0-beta.14](https://github.com/team-reflect/reflect-open/compare/v0.21.0-beta.13...v0.21.0-beta.14) (2026-12-02)


### Features

* **mobile:** add full swipe delete to note rows ([#2447](https://github.com/team-reflect/reflect-open/issues/2447)) ([bce260e](https://github.com/team-reflect/reflect-open/commit/bce260e932794881f02718b4071c5d37f159e286))
* share logs from Settings ([#2452](https://github.com/team-reflect/reflect-open/issues/2452)) ([fa661cd](https://github.com/team-reflect/reflect-open/commit/fa661cd7b0f82d2ff2f2367441a4a203a84bab3d))
* use a ChatGPT plan for AI ([#2451](https://github.com/team-reflect/reflect-open/issues/2451)) ([072522a](https://github.com/team-reflect/reflect-open/commit/072522afe8e54d11f421115f5aaf1adedb743664))

## [0.21.0-beta.13](https://github.com/team-reflect/reflect-open/compare/v0.21.0-beta.12...v0.21.0-beta.13) (2026-12-01)


### Features

* **mobile:** add full swipe to task rows ([#2430](https://github.com/team-reflect/reflect-open/issues/2430)) ([a28cfa2](https://github.com/team-reflect/reflect-open/commit/a28cfa2f0ff56e0b9f5adc45eebe94c9451393de))

## [0.21.0-beta.12](https://github.com/team-reflect/reflect-open/compare/v0.21.0-beta.11...v0.21.0-beta.12) (2026-12-01)


### Bug Fixes

* **ios:** keep the iPad sidebar open in landscape windows ([#2441](https://github.com/team-reflect/reflect-open/issues/2441)) ([935ef4c](https://github.com/team-reflect/reflect-open/commit/935ef4cf6f19a0012f94d2bf7287eb51f2f22fd7))
* **mobile:** send hardware keyboard arrows and Tab to the editor on iPad ([#2440](https://github.com/team-reflect/reflect-open/issues/2440)) ([2e84308](https://github.com/team-reflect/reflect-open/commit/2e843084098ea31eb51fa9594d3db4e2a5040c3c))

## [0.21.0-beta.11](https://github.com/team-reflect/reflect-open/compare/v0.21.0-beta.10...v0.21.0-beta.11) (2026-12-01)


### Features

* **desktop:** add four commands to the macOS app menu ([#2427](https://github.com/team-reflect/reflect-open/issues/2427)) ([f22fb45](https://github.com/team-reflect/reflect-open/commit/f22fb4590339fa3371aba6ff4ba7f694f981287d))
* list failed transcriptions in settings ([#2434](https://github.com/team-reflect/reflect-open/issues/2434)) ([1bfab2a](https://github.com/team-reflect/reflect-open/commit/1bfab2ad3b528982bb26917e08f1a2e05fc8314f))


### Bug Fixes

* show Transcribing only while a memo is processed ([#2431](https://github.com/team-reflect/reflect-open/issues/2431)) ([389a85e](https://github.com/team-reflect/reflect-open/commit/389a85e3d7728aad247e50c923a82be5f361ec8f))
* stop one failed memo from blocking the rest ([#2432](https://github.com/team-reflect/reflect-open/issues/2432)) ([5765c37](https://github.com/team-reflect/reflect-open/commit/5765c371ba85789152e2e25bc4e785b3d4799e1d))

## [0.21.0-beta.10](https://github.com/team-reflect/reflect-open/compare/v0.21.0-beta.9...v0.21.0-beta.10) (2026-11-30)


### Bug Fixes

* **mobile:** keep the Daily scroll position across navigation ([#2422](https://github.com/team-reflect/reflect-open/issues/2422)) ([c3b5b12](https://github.com/team-reflect/reflect-open/commit/c3b5b123b32a9a0e597b1b065343686ae84fdd8e))

## [0.21.0-beta.9](https://github.com/team-reflect/reflect-open/compare/v0.21.0-beta.8...v0.21.0-beta.9) (2026-11-29)


### Features

* **mobile:** keep tab roots mounted across tab switches ([#2415](https://github.com/team-reflect/reflect-open/issues/2415)) ([92ab269](https://github.com/team-reflect/reflect-open/commit/92ab2693b14c5e7d5f1f1d051112bb212eeaee64))
* **mobile:** make the web chrome follow the iOS shell ([#2419](https://github.com/team-reflect/reflect-open/issues/2419)) ([bc57ecc](https://github.com/team-reflect/reflect-open/commit/bc57ecca4e7d8414f4461e0af5e6cf748b6370ae))


### Bug Fixes

* **desktop:** run `reveal_main_window` off the main thread ([#2417](https://github.com/team-reflect/reflect-open/issues/2417)) ([fe32f95](https://github.com/team-reflect/reflect-open/commit/fe32f950d044480c4ea13e4c1e6da4554f67be5f))
* keep closing sheets and loading lists stable ([#2420](https://github.com/team-reflect/reflect-open/issues/2420)) ([8b3aa71](https://github.com/team-reflect/reflect-open/commit/8b3aa71197457cd14caef2f1a5f30b828ec80292))
* **mobile:** small web chrome fixes ([#2421](https://github.com/team-reflect/reflect-open/issues/2421)) ([889ff0c](https://github.com/team-reflect/reflect-open/commit/889ff0ce947b27a55c05b17e838d2bcb090ed3e6))

## [0.21.0-beta.8](https://github.com/team-reflect/reflect-open/compare/v0.21.0-beta.7...v0.21.0-beta.8) (2026-11-29)


### Features

* **desktop:** keep the palette Ask row in view ([#2411](https://github.com/team-reflect/reflect-open/issues/2411)) ([a9b5f1b](https://github.com/team-reflect/reflect-open/commit/a9b5f1b3e6a3d537f3488621a6921e115c749d1e))
* skip the loading screen on fast launches ([#2412](https://github.com/team-reflect/reflect-open/issues/2412)) ([66df38a](https://github.com/team-reflect/reflect-open/commit/66df38a870ea8a3d8d8d6344d82fecacc3dce3da))


### Bug Fixes

* **mobile:** re-read notes after a wipe or a skipped change ([#2407](https://github.com/team-reflect/reflect-open/issues/2407)) ([155a651](https://github.com/team-reflect/reflect-open/commit/155a65168af8bfdd69a7e199051f7238cf1e87e3))

## [0.21.0-beta.7](https://github.com/team-reflect/reflect-open/compare/v0.21.0-beta.6...v0.21.0-beta.7) (2026-11-29)


### Bug Fixes

* **mobile:** skip notes a backfill already verified ([#2406](https://github.com/team-reflect/reflect-open/issues/2406)) ([481b1d9](https://github.com/team-reflect/reflect-open/commit/481b1d9e5a5fbbf272e4c49d569a41d310f9b860))

## [0.21.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.21.0-beta.5...v0.21.0-beta.6) (2026-11-29)


### Bug Fixes

* **mobile:** adjust swipe action animation ([#2397](https://github.com/team-reflect/reflect-open/issues/2397)) ([8451113](https://github.com/team-reflect/reflect-open/commit/84511131e478e6d8924cf6d633646f330b25f353))
* **mobile:** hide semantic progress when no note needs embedding ([#2400](https://github.com/team-reflect/reflect-open/issues/2400)) ([8453978](https://github.com/team-reflect/reflect-open/commit/8453978e46d089b0597c06037a09b55fb542b2b2))
* **mobile:** hide swipe pills until their animation starts ([#2395](https://github.com/team-reflect/reflect-open/issues/2395)) ([773f44a](https://github.com/team-reflect/reflect-open/commit/773f44aa33ba0f09047106e981b51034cbf56228))
* **mobile:** report the files a reconcile wrote ([#2403](https://github.com/team-reflect/reflect-open/issues/2403)) ([ee07482](https://github.com/team-reflect/reflect-open/commit/ee074822e1d91cdbe4e7d1a0fb5a3a3a2a5ab332))
* **mobile:** skip writes for unchanged embedding chunks ([#2402](https://github.com/team-reflect/reflect-open/issues/2402)) ([499ce2c](https://github.com/team-reflect/reflect-open/commit/499ce2c686ad76b2d69e956a47bec557d3d6baec))

## [0.21.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.21.0-beta.4...v0.21.0-beta.5) (2026-11-28)


### Bug Fixes

* fill virtual lists to the viewport bottom ([#2393](https://github.com/team-reflect/reflect-open/issues/2393)) ([c2478ee](https://github.com/team-reflect/reflect-open/commit/c2478ee614895bcb553702bcf764e95aac4cfff5))

## [0.21.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.21.0-beta.3...v0.21.0-beta.4) (2026-11-28)


### Features

* **mobile:** keep the screen on while semantic search indexes ([#2389](https://github.com/team-reflect/reflect-open/issues/2389)) ([c348dbb](https://github.com/team-reflect/reflect-open/commit/c348dbb91fbb5d5ca6866555023062bb557498db))

## [0.21.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.21.0-beta.2...v0.21.0-beta.3) (2026-11-28)


### Features

* ask before cellular model downloads ([#2386](https://github.com/team-reflect/reflect-open/issues/2386)) ([8d372d2](https://github.com/team-reflect/reflect-open/commit/8d372d23c1c805ffccbc044061877cea9d4c53d7))
* **desktop:** embed with llama.cpp and EmbeddingGemma ([#2370](https://github.com/team-reflect/reflect-open/issues/2370)) ([e6bb3a1](https://github.com/team-reflect/reflect-open/commit/e6bb3a1fd342bf20d195c2d4a11dcc977ac641ed))
* **mobile:** semantic search on iOS ([#2381](https://github.com/team-reflect/reflect-open/issues/2381)) ([fcefe33](https://github.com/team-reflect/reflect-open/commit/fcefe33e9eb5c7f52a501b11f9c50fdacfd13c66))
* **mobile:** use hybrid search in the All tab and chat ([#2383](https://github.com/team-reflect/reflect-open/issues/2383)) ([1636799](https://github.com/team-reflect/reflect-open/commit/16367998b75d9c08b7659a5c40793a09482ff757))

## [0.21.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.21.0-beta.1...v0.21.0-beta.2) (2026-11-27)


### Features

* **desktop:** add a context menu to note rows ([#2357](https://github.com/team-reflect/reflect-open/issues/2357)) ([bc029a4](https://github.com/team-reflect/reflect-open/commit/bc029a46b3a639fba4f22edefc11b7df62d9f3ea))
* **desktop:** add a context menu to task rows ([#2355](https://github.com/team-reflect/reflect-open/issues/2355)) ([011acb1](https://github.com/team-reflect/reflect-open/commit/011acb10158552e1c0b537797f47f3f1ee55d7b9))


### Bug Fixes

* drop the asset name probe cap ([#2369](https://github.com/team-reflect/reflect-open/issues/2369)) ([df7e195](https://github.com/team-reflect/reflect-open/commit/df7e195513b94679004bb6769fa587914a5e1400))
* use Title Case for menu items and per-platform reveal labels ([#2371](https://github.com/team-reflect/reflect-open/issues/2371)) ([d694d1d](https://github.com/team-reflect/reflect-open/commit/d694d1da236db855198fefe1193d0cad6da3f250))

## [0.21.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.20.0...v0.21.0-beta.1) (2026-11-27)


### Features

* draw context menus in a plain browser ([#2361](https://github.com/team-reflect/reflect-open/issues/2361)) ([36449bc](https://github.com/team-reflect/reflect-open/commit/36449bcf0f3bfced424f6e5f37c0d1faa7e5146d))


### Bug Fixes

* create linked daily notes only in the session graph ([#2358](https://github.com/team-reflect/reflect-open/issues/2358)) ([8746729](https://github.com/team-reflect/reflect-open/commit/8746729a13e361b6df551eb091f16f8027733a4f))
* **desktop:** hide the webview context menu outside text ([#2353](https://github.com/team-reflect/reflect-open/issues/2353)) ([a58d258](https://github.com/team-reflect/reflect-open/commit/a58d258cd476023a75b1c5dbfc3685d2cd69fb3d))
* **mobile:** draw the swipe row edge on both sides ([#2347](https://github.com/team-reflect/reflect-open/issues/2347)) ([a8e031b](https://github.com/team-reflect/reflect-open/commit/a8e031b2761d3c7e1bac3650030a9f11552d32d8))
* **mobile:** keep a later swipe from reopening a swipe row ([#2348](https://github.com/team-reflect/reflect-open/issues/2348)) ([61bbc00](https://github.com/team-reflect/reflect-open/commit/61bbc00d558f55b4249d5db4f898c688d04bf690))
* show backlinks on a linked day that has no note yet ([#2352](https://github.com/team-reflect/reflect-open/issues/2352)) ([6daa992](https://github.com/team-reflect/reflect-open/commit/6daa992198e367796ff64d3439a8b1c544762dfa))

## [0.20.0-beta.7](https://github.com/team-reflect/reflect-open/compare/v0.20.0-beta.6...v0.20.0-beta.7) (2026-11-26)


### Bug Fixes

* **mobile:** apply a held row placement when a mouse press ends ([#2344](https://github.com/team-reflect/reflect-open/issues/2344)) ([cbf03f9](https://github.com/team-reflect/reflect-open/commit/cbf03f99cbad419064889753b8873513a190158e))
* **mobile:** show swipe row actions during a trackpad swipe ([#2345](https://github.com/team-reflect/reflect-open/issues/2345)) ([a327893](https://github.com/team-reflect/reflect-open/commit/a327893a7b26f8001b672eda5b5cd2a26844c734))

## [0.20.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.20.0-beta.5...v0.20.0-beta.6) (2026-11-26)


### Bug Fixes

* keep a note's session when its view unmounts ([#2335](https://github.com/team-reflect/reflect-open/issues/2335)) ([7b91b57](https://github.com/team-reflect/reflect-open/commit/7b91b5776fa237b7e1749ec8bacd76a461662c9f))
* make the task group header and its add button larger ([#2330](https://github.com/team-reflect/reflect-open/issues/2330)) ([17c7007](https://github.com/team-reflect/reflect-open/commit/17c7007d60754ece52ec73d7931dfcc911ffffa1))
* **mobile:** give a swiped row a soft shadow ([#2331](https://github.com/team-reflect/reflect-open/issues/2331)) ([113a68d](https://github.com/team-reflect/reflect-open/commit/113a68d75277b5c1f0e470257a53955eea5fa776))
* **mobile:** size a swipe action button to its content ([#2333](https://github.com/team-reflect/reflect-open/issues/2333)) ([5579c14](https://github.com/team-reflect/reflect-open/commit/5579c1497e32323ca30bcae4e35406eea15513f6))

## [0.20.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.20.0-beta.4...v0.20.0-beta.5) (2026-11-25)


### Features

* **mobile:** iOS-style pill actions for swipe rows ([#2320](https://github.com/team-reflect/reflect-open/issues/2320)) ([8170934](https://github.com/team-reflect/reflect-open/commit/817093494eaed90b8d0395ec476db74829b8ca27))


### Bug Fixes

* **core:** retry a failed note save once ([#2316](https://github.com/team-reflect/reflect-open/issues/2316)) ([9651483](https://github.com/team-reflect/reflect-open/commit/9651483378cb9eec12bc0be358b0d9a28ef373e2))
* **core:** retry every failed note save once ([#2318](https://github.com/team-reflect/reflect-open/issues/2318)) ([e94d1c7](https://github.com/team-reflect/reflect-open/commit/e94d1c7d7105fd8cdba5da56d1b53e5f6fa9b52c))
* virtualize the Tasks list ([#2319](https://github.com/team-reflect/reflect-open/issues/2319)) ([33343f9](https://github.com/team-reflect/reflect-open/commit/33343f94cd5df01ccbec87d96f0920c02f8f3056))

## [0.20.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.20.0-beta.3...v0.20.0-beta.4) (2026-11-23)


### Bug Fixes

* **cli:** keep private paths out of the ambiguity note ([#2306](https://github.com/team-reflect/reflect-open/issues/2306)) ([a2c2995](https://github.com/team-reflect/reflect-open/commit/a2c2995191fe6ef8e2610c9784b595e0f02ce459))
* **cli:** treat an older index as unusable ([#2303](https://github.com/team-reflect/reflect-open/issues/2303)) ([0ab9153](https://github.com/team-reflect/reflect-open/commit/0ab91536eeba41d6a279eecb784d7eea67672695))
* **mobile:** keep the daily page after the app is hidden ([#2314](https://github.com/team-reflect/reflect-open/issues/2314)) ([0d0f3a0](https://github.com/team-reflect/reflect-open/commit/0d0f3a02b3c61a5e0e290f58eadfb97ad5c6c26e))

## [0.20.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.20.0-beta.2...v0.20.0-beta.3) (2026-11-23)


### Features

* **cli:** add `reflect tasks` command ([#2302](https://github.com/team-reflect/reflect-open/issues/2302)) ([f338d44](https://github.com/team-reflect/reflect-open/commit/f338d4454367f4f0f66cdd42b3d7c6f46e15a334))

## [0.20.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.20.0-beta.1...v0.20.0-beta.2) (2026-11-23)


### Features

* print the current note ([#2297](https://github.com/team-reflect/reflect-open/issues/2297)) ([bd4d9fc](https://github.com/team-reflect/reflect-open/commit/bd4d9fcee3ec7b7d53d687c5ae6bfe152096f9d7))


### Bug Fixes

* repair a corrupt index file in place ([#2299](https://github.com/team-reflect/reflect-open/issues/2299)) ([a477b6d](https://github.com/team-reflect/reflect-open/commit/a477b6dbd76f0cf71a90054856d6ee05c1506aaf))

## [0.20.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.19.1...v0.20.0-beta.1) (2026-11-22)


### Features

* show recently opened notes ([#2279](https://github.com/team-reflect/reflect-open/issues/2279)) ([92fc4b7](https://github.com/team-reflect/reflect-open/commit/92fc4b702d45d88596c45457525fc559214bde30))


### Bug Fixes

* **core:** index email fields with bold or italic labels ([#2283](https://github.com/team-reflect/reflect-open/issues/2283)) ([8f4a5f3](https://github.com/team-reflect/reflect-open/commit/8f4a5f38270a7c647f16e9e85dbe759ff8c08380))

## [0.19.1-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.19.0...v0.19.1-beta.1) (2026-11-21)


### Bug Fixes

* handle indexes from newer versions ([#2276](https://github.com/team-reflect/reflect-open/issues/2276)) ([77e2fa4](https://github.com/team-reflect/reflect-open/commit/77e2fa4e9c0039c97c401dfc7d0c68a09f5a77ca))

## [0.19.0-beta.7](https://github.com/team-reflect/reflect-open/compare/v0.19.0-beta.6...v0.19.0-beta.7) (2026-11-20)


### Bug Fixes

* pass the sccache S3 key in publish jobs ([#2267](https://github.com/team-reflect/reflect-open/issues/2267)) ([2e86463](https://github.com/team-reflect/reflect-open/commit/2e864634ecb99c6bff11f9015bc2413a1c526b8b))

## [0.19.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.19.0-beta.5...v0.19.0-beta.6) (2026-11-20)


### Features

* emit index events in the dev bridge ([#2239](https://github.com/team-reflect/reflect-open/issues/2239)) ([089373f](https://github.com/team-reflect/reflect-open/commit/089373fa5a749efc807cc3aadf09f05965d66835))


### Bug Fixes

* **mobile:** commit the back swipe pop as the card leaves the screen ([#2211](https://github.com/team-reflect/reflect-open/issues/2211)) ([d0bfcb9](https://github.com/team-reflect/reflect-open/commit/d0bfcb951d7b14f45133c9883f2bcabe5cee4061))
* split search terms on JavaScript whitespace ([#2232](https://github.com/team-reflect/reflect-open/issues/2232)) ([8148f69](https://github.com/team-reflect/reflect-open/commit/8148f6923ae3f6fc0de341b75f83aca5cd2c8847))

## [0.19.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.19.0-beta.4...v0.19.0-beta.5) (2026-11-16)


### Features

* add new AI models ([#2184](https://github.com/team-reflect/reflect-open/issues/2184)) ([b522ce4](https://github.com/team-reflect/reflect-open/commit/b522ce443ffcaac5cd75eb7b84a6f7b3371cdba5))
* **ios:** draw the top bar with UINavigationBar ([#2187](https://github.com/team-reflect/reflect-open/issues/2187)) ([b7a89a3](https://github.com/team-reflect/reflect-open/commit/b7a89a3ae6772efbdfe834c3c7f0e697732d7031))
* **ios:** show the keyboard toolbar as a centered capsule ([#2188](https://github.com/team-reflect/reflect-open/issues/2188)) ([eb60395](https://github.com/team-reflect/reflect-open/commit/eb60395d8609ac0c7a4b1344f785e06f2e4c4f9d))
* push the backup when the mobile app goes to the background ([#2193](https://github.com/team-reflect/reflect-open/issues/2193)) ([115d027](https://github.com/team-reflect/reflect-open/commit/115d0272c7850345da6d6fa0fcfb82e18a013612))
* run app keyboard shortcuts on mobile ([#2199](https://github.com/team-reflect/reflect-open/issues/2199)) ([887f3ff](https://github.com/team-reflect/reflect-open/commit/887f3ff14da98d4fc15763deb46f54ca1b6a3c9c))


### Bug Fixes

* **core:** time out stalled git network calls ([#2192](https://github.com/team-reflect/reflect-open/issues/2192)) ([54db3a7](https://github.com/team-reflect/reflect-open/commit/54db3a716ee2db1fd4ec6f14e716ca0fcf8ae0e2))
* **ios:** fade the top bar title in place ([#2198](https://github.com/team-reflect/reflect-open/issues/2198)) ([219c724](https://github.com/team-reflect/reflect-open/commit/219c724d4c4bdd1b18fdda576b7de12e106f3e76))
* **ios:** fit the tab bar in narrow windows ([#2176](https://github.com/team-reflect/reflect-open/issues/2176)) ([ea19896](https://github.com/team-reflect/reflect-open/commit/ea19896a480592b80f652e65e7f795f15c16903d))
* **ios:** hide the tab bar on Settings ([#2206](https://github.com/team-reflect/reflect-open/issues/2206)) ([03b7b26](https://github.com/team-reflect/reflect-open/commit/03b7b267568fb1237645066dc070ef8e954dda5c))
* **ios:** keep notification calls off the main thread ([#2177](https://github.com/team-reflect/reflect-open/issues/2177)) ([36be9fb](https://github.com/team-reflect/reflect-open/commit/36be9fbc26203a91e58d826c5879c27111a8688d))
* **ios:** keep the bars through launch so the page does not jump ([#2204](https://github.com/team-reflect/reflect-open/issues/2204)) ([418d96e](https://github.com/team-reflect/reflect-open/commit/418d96ec6eb48f7a9fe8b42c6a4fcc0bc1a2d789))
* **ios:** keep the iPad sidebar footer height after rotation ([#2191](https://github.com/team-reflect/reflect-open/issues/2191)) ([0e193e6](https://github.com/team-reflect/reflect-open/commit/0e193e6cfbfd1e68eef6af49248c081b4d2c053f))
* **ios:** let the search field fill a top bar with no title ([#2203](https://github.com/team-reflect/reflect-open/issues/2203)) ([b47d7c9](https://github.com/team-reflect/reflect-open/commit/b47d7c983f7010101d7b9d9d81a2497820e23580))
* **ios:** show the top bar without a slide on launch ([#2201](https://github.com/team-reflect/reflect-open/issues/2201)) ([eac42f3](https://github.com/team-reflect/reflect-open/commit/eac42f36e39bdc70031bb481d2441268fcbbc5e5))
* **mobile:** keep the revealed screen still after a back swipe ([#2210](https://github.com/team-reflect/reflect-open/issues/2210)) ([b75dc9d](https://github.com/team-reflect/reflect-open/commit/b75dc9db7ad1a130473d5b8b8ce0bc6d80b44225))
* **mobile:** let the back pager take hits at rest ([#2180](https://github.com/team-reflect/reflect-open/issues/2180)) ([4b7ee39](https://github.com/team-reflect/reflect-open/commit/4b7ee398272a70548dd01b2050dad1e1af2337dc))
* pull changes while the mobile app is open ([#2190](https://github.com/team-reflect/reflect-open/issues/2190)) ([6224d47](https://github.com/team-reflect/reflect-open/commit/6224d47253216da80a5ee97b7472cf16309ad0c8))
* repack the Git backup and bound libgit2's open packs ([#2194](https://github.com/team-reflect/reflect-open/issues/2194)) ([100377e](https://github.com/team-reflect/reflect-open/commit/100377ebd3c7b0582a0ff8f5fb965845c36a7295))
* show platform shortcut keys in hints ([#2183](https://github.com/team-reflect/reflect-open/issues/2183)) ([6b86886](https://github.com/team-reflect/reflect-open/commit/6b868866a48fef27f939d3679d22cbe6d5b352f3))

## [0.19.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.19.0-beta.3...v0.19.0-beta.4) (2026-11-14)


### Features

* **ios:** return each section to its last screen ([#2168](https://github.com/team-reflect/reflect-open/issues/2168)) ([60896f3](https://github.com/team-reflect/reflect-open/commit/60896f37d403e8a1435afbb267fc9bc7c71491e1))


### Bug Fixes

* **ios:** clear the iPad window controls in compact windows ([#2174](https://github.com/team-reflect/reflect-open/issues/2174)) ([2492d6a](https://github.com/team-reflect/reflect-open/commit/2492d6af351c9289bd45f7c7031b2512a1763fe1))
* **ios:** morph corner buttons like system bar buttons ([#2173](https://github.com/team-reflect/reflect-open/issues/2173)) ([8d74054](https://github.com/team-reflect/reflect-open/commit/8d74054697037ac9817031cbcfc226629525c2a5))
* **mobile:** faster swipe release ([#2165](https://github.com/team-reflect/reflect-open/issues/2165)) ([c1403f7](https://github.com/team-reflect/reflect-open/commit/c1403f7ee0391b9e27b5b06574bd49556e7587e7))
* **mobile:** pad content beside the iPad sidebar ([#2175](https://github.com/team-reflect/reflect-open/issues/2175)) ([6345fb7](https://github.com/team-reflect/reflect-open/commit/6345fb732beb97551da166852d78b71ec1c53180))

## [0.19.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.19.0-beta.2...v0.19.0-beta.3) (2026-11-13)


### Features

* **ios:** add the iPad sidebar ([#2160](https://github.com/team-reflect/reflect-open/issues/2160)) ([f735445](https://github.com/team-reflect/reflect-open/commit/f7354458dbb98239195a520b89605e332b915756))
* **ios:** native components ([#2137](https://github.com/team-reflect/reflect-open/issues/2137)) ([0ba74c6](https://github.com/team-reflect/reflect-open/commit/0ba74c669477d9822e59d593349bb7f218afbde4))
* **ios:** rework bottom bar ([#2158](https://github.com/team-reflect/reflect-open/issues/2158)) ([8f53173](https://github.com/team-reflect/reflect-open/commit/8f531730bd7141a656ad946931c244d6a91e2f74))


### Bug Fixes

* **ios:** use the accent color for the iPad sidebar ([#2164](https://github.com/team-reflect/reflect-open/issues/2164)) ([9bffb7e](https://github.com/team-reflect/reflect-open/commit/9bffb7ef368c211f02c3a2ad216e9528fc58a025))
* **mobile:** start back swipe from the background and rows ([#2159](https://github.com/team-reflect/reflect-open/issues/2159)) ([27bac0c](https://github.com/team-reflect/reflect-open/commit/27bac0c2fcc584633391d1bceda7f0802311e7aa))

## [0.19.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.19.0-beta.1...v0.19.0-beta.2) (2026-11-12)


### Features

* **ios:** native Swift shell ([#2069](https://github.com/team-reflect/reflect-open/issues/2069)) ([dd329d2](https://github.com/team-reflect/reflect-open/commit/dd329d22305ca3e4ac5aadd1d34bb8baa05a98ef))


### Bug Fixes

* don't title memos with truncated transcript text ([#2138](https://github.com/team-reflect/reflect-open/issues/2138)) ([58dc964](https://github.com/team-reflect/reflect-open/commit/58dc964cdd4984b53f5c719fd282bdd3567bf9bc))
* **ios:** drop the deprecated receipt fallback ([#2140](https://github.com/team-reflect/reflect-open/issues/2140)) ([18930fa](https://github.com/team-reflect/reflect-open/commit/18930fad6f1d30afc7da6b93112d5babe85b6eba))
* **ios:** raise minimum iOS to 18.0 ([#2133](https://github.com/team-reflect/reflect-open/issues/2133)) ([5980ba4](https://github.com/team-reflect/reflect-open/commit/5980ba4df820d09b76c7b262bca942e36e9f6373))
* **mobile:** wait for the install channel before the paywall ([#2126](https://github.com/team-reflect/reflect-open/issues/2126)) ([683dfba](https://github.com/team-reflect/reflect-open/commit/683dfbaedbc0e89413166c996c26ef14f8c7d63d))

## [0.19.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.18.0...v0.19.0-beta.1) (2026-11-10)


### Features

* save pages from Safari on macOS ([#2036](https://github.com/team-reflect/reflect-open/issues/2036)) ([f7cb87a](https://github.com/team-reflect/reflect-open/commit/f7cb87a25985d9e5d2635bbf8efda517304a20f1))

## [0.18.0-beta.13](https://github.com/team-reflect/reflect-open/compare/v0.18.0-beta.12...v0.18.0-beta.13) (2026-11-09)


### Bug Fixes

* **desktop:** stop note switches overwriting notes and exposing private notes ([#1800](https://github.com/team-reflect/reflect-open/issues/1800)) ([8266c5d](https://github.com/team-reflect/reflect-open/commit/8266c5d3cdec6361ffa495996a70a57b9a31d050))

## [0.18.0-beta.12](https://github.com/team-reflect/reflect-open/compare/v0.18.0-beta.11...v0.18.0-beta.12) (2026-11-09)


### Features

* **desktop:** log uncaught errors to the log file ([#2034](https://github.com/team-reflect/reflect-open/issues/2034)) ([a363a14](https://github.com/team-reflect/reflect-open/commit/a363a1451c52a56295133ba96036f85ccd0a9967))
* **desktop:** show only unseen What's New items ([#2041](https://github.com/team-reflect/reflect-open/issues/2041)) ([f8bdf25](https://github.com/team-reflect/reflect-open/commit/f8bdf25b9591c2a933a2d318f322542a5b45c17c))
* **editor:** add embed menus ([#2040](https://github.com/team-reflect/reflect-open/issues/2040)) ([3fa77a7](https://github.com/team-reflect/reflect-open/commit/3fa77a7727c047ddd9b57194ada0c4eaf2cc6e75))
* **mobile:** choose the parent bullet for quick notes ([#2043](https://github.com/team-reflect/reflect-open/issues/2043)) ([fdb122c](https://github.com/team-reflect/reflect-open/commit/fdb122cda943672741d9e3a321e2d43b4cd23e80))

## [0.18.0-beta.11](https://github.com/team-reflect/reflect-open/compare/v0.18.0-beta.10...v0.18.0-beta.11) (2026-11-06)


### Features

* support GPT-6.1 Terra and Gemini Flash Lite Latest ([#2021](https://github.com/team-reflect/reflect-open/issues/2021)) ([1dfe250](https://github.com/team-reflect/reflect-open/commit/1dfe250daf2d2dd6e86e73a4abe1b3e623cb6705))


### Bug Fixes

* **mobile:** drop the snap pager pullback ([#2025](https://github.com/team-reflect/reflect-open/issues/2025)) ([8564ff8](https://github.com/team-reflect/reflect-open/commit/8564ff8c2a0b5a095232d02aa91cf7ba1fe8344d))

## [0.18.0-beta.10](https://github.com/team-reflect/reflect-open/compare/v0.18.0-beta.9...v0.18.0-beta.10) (2026-11-05)


### Features

* support all Mermaid diagram types ([#2016](https://github.com/team-reflect/reflect-open/issues/2016)) ([aeeb1e1](https://github.com/team-reflect/reflect-open/commit/aeeb1e14561deac20b81f72f93698183705485b6))

## [0.18.0-beta.9](https://github.com/team-reflect/reflect-open/compare/v0.18.0-beta.8...v0.18.0-beta.9) (2026-11-05)


### Bug Fixes

* **mobile:** keep the day carousel on its day when the editor focuses ([#2013](https://github.com/team-reflect/reflect-open/issues/2013)) ([7ed3e8c](https://github.com/team-reflect/reflect-open/commit/7ed3e8cdc39b86085798190adf2b0d7d341493df))
* **mobile:** pass the native Sentry DSN ([#2010](https://github.com/team-reflect/reflect-open/issues/2010)) ([09ddd10](https://github.com/team-reflect/reflect-open/commit/09ddd108abb920d2a61c979fb5932ce65dfbd032))
* **mobile:** sign the beta iOS app with its own entitlements ([#2011](https://github.com/team-reflect/reflect-open/issues/2011)) ([3985858](https://github.com/team-reflect/reflect-open/commit/39858585b748ef73edaba83d4505c14242802759))
* **mobile:** upload the IPA to TestFlight before the dSYMs ([#2015](https://github.com/team-reflect/reflect-open/issues/2015)) ([3c3b13b](https://github.com/team-reflect/reflect-open/commit/3c3b13bab75561b2b2c805b5ef2ad63f9f1cdc75))

## [0.18.0-beta.8](https://github.com/team-reflect/reflect-open/compare/v0.18.0-beta.7...v0.18.0-beta.8) (2026-11-05)


### Bug Fixes

* **mobile:** fix `SceneEntryPoints.swift` syntax error ([#2005](https://github.com/team-reflect/reflect-open/issues/2005)) ([5d661d9](https://github.com/team-reflect/reflect-open/commit/5d661d9ae7eb7015a3c34971687d58ed67144682))

## [0.18.0-beta.7](https://github.com/team-reflect/reflect-open/compare/v0.18.0-beta.6...v0.18.0-beta.7) (2026-11-05)


### Bug Fixes

* **mobile:** make trackpad scrolling work on iPad in landscape ([#1756](https://github.com/team-reflect/reflect-open/issues/1756)) ([7c07ffc](https://github.com/team-reflect/reflect-open/commit/7c07ffc28b0b4e4edb3bc9a77b4f5d3bd1225a30))
* **mobile:** open settings select menus at the trailing edge ([#2004](https://github.com/team-reflect/reflect-open/issues/2004)) ([e46f114](https://github.com/team-reflect/reflect-open/commit/e46f114b68ccff0abecf857dfdf3e4d0abacc9f8))
* **mobile:** use the Base UI switch in settings again ([#2003](https://github.com/team-reflect/reflect-open/issues/2003)) ([c35d3c5](https://github.com/team-reflect/reflect-open/commit/c35d3c566f8614a767ca251ed6f5e26ccfb3b01e))

## [0.18.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.18.0-beta.5...v0.18.0-beta.6) (2026-11-05)


### Features

* **design-system:** split the editor canvas from cards ([#2000](https://github.com/team-reflect/reflect-open/issues/2000)) ([65e3127](https://github.com/team-reflect/reflect-open/commit/65e3127b315659be917527a81fc1ea6b2ed1fc42))
* **mobile:** native switches and grouped settings ([#2001](https://github.com/team-reflect/reflect-open/issues/2001)) ([450afe1](https://github.com/team-reflect/reflect-open/commit/450afe11fba04aa8ca73a9c43776e68e93b5bc86))
* **mobile:** use native select menus in settings ([#1993](https://github.com/team-reflect/reflect-open/issues/1993)) ([76b3b9d](https://github.com/team-reflect/reflect-open/commit/76b3b9d93a7bbc57751820dc3d32ad3e6be1c43d))
* **mobile:** use the native date picker in the task sheet ([#1996](https://github.com/team-reflect/reflect-open/issues/1996)) ([06a5b43](https://github.com/team-reflect/reflect-open/commit/06a5b4389fa7aff5f735b893e2ba55b8c6f4b1b6))
* **mobile:** use the native month picker on the daily header ([#1994](https://github.com/team-reflect/reflect-open/issues/1994)) ([1eb267d](https://github.com/team-reflect/reflect-open/commit/1eb267d51072b088b9497c723af9026d426a650c))


### Bug Fixes

* **desktop:** stop saving scroll to a pending entry ([#1991](https://github.com/team-reflect/reflect-open/issues/1991)) ([158b9f2](https://github.com/team-reflect/reflect-open/commit/158b9f291d3213b861dd22e56d1de80fd0ee578b))

## [0.18.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.18.0-beta.4...v0.18.0-beta.5) (2026-11-05)


### Bug Fixes

* **mobile:** keep swipe-row actions under the row on iOS 26 ([#1984](https://github.com/team-reflect/reflect-open/issues/1984)) ([5304053](https://github.com/team-reflect/reflect-open/commit/53040533319f6cc445a3577b80c67a0e2cf7ae14))
* **mobile:** keep Tasks group headers above rows ([#1980](https://github.com/team-reflect/reflect-open/issues/1980)) ([e071eab](https://github.com/team-reflect/reflect-open/commit/e071eabf0ab076c9b9bbeabfe21486f70847187f))
* **mobile:** keep the scroll indicator above Tasks and All rows ([#1981](https://github.com/team-reflect/reflect-open/issues/1981)) ([9f9cd9b](https://github.com/team-reflect/reflect-open/commit/9f9cd9be548fcc640a17243160a87ef2ab451331))
* **mobile:** make off-screen day slides inert ([#1972](https://github.com/team-reflect/reflect-open/issues/1972)) ([15a32e4](https://github.com/team-reflect/reflect-open/commit/15a32e47e92a6e4a63cc13309c18167aab531878))
* **mobile:** paint swipe-row over-swipe color only while touched ([#1979](https://github.com/team-reflect/reflect-open/issues/1979)) ([fd993e9](https://github.com/team-reflect/reflect-open/commit/fd993e996a0eabb05d0e0a4a5339e50668d07098))
* **mobile:** remove drawer depth effect ([#1982](https://github.com/team-reflect/reflect-open/issues/1982)) ([1c7b58c](https://github.com/team-reflect/reflect-open/commit/1c7b58c8e51a69fb44e409d950960ede42b78492))
* **mobile:** settle after a finger lifts from a removed node ([#1969](https://github.com/team-reflect/reflect-open/issues/1969)) ([a6ca461](https://github.com/team-reflect/reflect-open/commit/a6ca461c0628b0ae48848b53ac501c7c8c8c2020))

## [0.18.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.18.0-beta.3...v0.18.0-beta.4) (2026-11-04)


### Features

* **desktop:** offer What's New in a toast after an update ([#1963](https://github.com/team-reflect/reflect-open/issues/1963)) ([982c4f1](https://github.com/team-reflect/reflect-open/commit/982c4f133d60c546c125b9f8a5d6de4e12884dcb))


### Bug Fixes

* **desktop:** keep What's New items during the close animation ([#1962](https://github.com/team-reflect/reflect-open/issues/1962)) ([cade3ef](https://github.com/team-reflect/reflect-open/commit/cade3efb0463ff8abdf7924794942c597e2d56ef))
* **mobile:** make the week strip scroll smoothly ([#1957](https://github.com/team-reflect/reflect-open/issues/1957)) ([8e1baca](https://github.com/team-reflect/reflect-open/commit/8e1bacab1862004267b3f4720d01a5b2bc4e2d92))

## [0.18.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.18.0-beta.2...v0.18.0-beta.3) (2026-11-04)


### Features

* **mobile:** add drawer depth effect ([#1954](https://github.com/team-reflect/reflect-open/issues/1954)) ([6b18f5a](https://github.com/team-reflect/reflect-open/commit/6b18f5adfde72b51ff414b41575424f49abb3651))
* **mobile:** invite users to send feedback ([#1947](https://github.com/team-reflect/reflect-open/issues/1947)) ([5912d17](https://github.com/team-reflect/reflect-open/commit/5912d1703f6ff066a9cda85d256b1c870cb784c2))


### Bug Fixes

* **mobile:** make swiping between days smoother ([#1939](https://github.com/team-reflect/reflect-open/issues/1939)) ([15aebea](https://github.com/team-reflect/reflect-open/commit/15aebea8e523661af563c978070cd6a1e735a22b))

## [0.18.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.18.0-beta.1...v0.18.0-beta.2) (2026-11-04)


### Features

* show What's New after an update ([#1944](https://github.com/team-reflect/reflect-open/issues/1944)) ([2f6759d](https://github.com/team-reflect/reflect-open/commit/2f6759dbe47ec313dc397dfb955bbd272f689452))


### Bug Fixes

* **core:** log a failed V1 import cancel ([#1951](https://github.com/team-reflect/reflect-open/issues/1951)) ([b69decb](https://github.com/team-reflect/reflect-open/commit/b69decb358d278fb166ed8d27da351fb897a6aed))
* **core:** log failed background attachment listings ([#1948](https://github.com/team-reflect/reflect-open/issues/1948)) ([405a402](https://github.com/team-reflect/reflect-open/commit/405a40280751d3d7fc80e205efc157e83b2eae73))
* **core:** log failed deletes of discarded audio memo segments ([#1950](https://github.com/team-reflect/reflect-open/issues/1950)) ([3ed8844](https://github.com/team-reflect/reflect-open/commit/3ed88445259bbf8f902fc8fba4c4c5430420c4fa))

## [0.18.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.17.0...v0.18.0-beta.1) (2026-11-04)


### Features

* **mobile:** show the remaining trial days ([#1932](https://github.com/team-reflect/reflect-open/issues/1932)) ([ecafd7b](https://github.com/team-reflect/reflect-open/commit/ecafd7bd1c4f2655c317d47d906087877d4b8143))


### Bug Fixes

* **mobile:** fill over-swiped swipe rows with the last action color ([#1933](https://github.com/team-reflect/reflect-open/issues/1933)) ([7f4bb85](https://github.com/team-reflect/reflect-open/commit/7f4bb85c346b90f5eb2b20e31a49943ad00734d6))

## [0.17.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.17.0-beta.5...v0.17.0-beta.6) (2026-11-04)


### Bug Fixes

* **mobile:** iOS All tab forgets a trashed note ([#1930](https://github.com/team-reflect/reflect-open/issues/1930)) ([267c822](https://github.com/team-reflect/reflect-open/commit/267c8220bbdbc705ad425d6fa3ed624334ee83f2))
* **mobile:** keep swipe rows from stopping half open in WebKit ([#1926](https://github.com/team-reflect/reflect-open/issues/1926)) ([a403a87](https://github.com/team-reflect/reflect-open/commit/a403a8757865c06d207041eef79b13fde57eb91c))

## [0.17.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.17.0-beta.4...v0.17.0-beta.5) (2026-11-02)


### Features

* **mobile:** add New task to the Daily screen's + menu ([#1859](https://github.com/team-reflect/reflect-open/issues/1859)) ([80b76ed](https://github.com/team-reflect/reflect-open/commit/80b76ed7706f3ca4a59854daf03f955ab4dea191))
* **mobile:** iOS All tab returns to its open Chat or note ([#1867](https://github.com/team-reflect/reflect-open/issues/1867)) ([6adfd76](https://github.com/team-reflect/reflect-open/commit/6adfd7684a608d774d2c4a56bc47a1b9b043c5a4))
* move iOS Chat into the All tab ([#1860](https://github.com/team-reflect/reflect-open/issues/1860)) ([0c774d6](https://github.com/team-reflect/reflect-open/commit/0c774d6db7c78e60f36f07b7d79a1facb1165232))


### Bug Fixes

* **desktop:** report embeddings unsupported on CPUs without AVX2 ([#1803](https://github.com/team-reflect/reflect-open/issues/1803)) ([0c4823c](https://github.com/team-reflect/reflect-open/commit/0c4823ccf8091c5342e6db58145aa9c085c6ea5c))
* **desktop:** return to the same place in the daily stream after visiting an older note ([#1798](https://github.com/team-reflect/reflect-open/issues/1798)) ([8abd552](https://github.com/team-reflect/reflect-open/commit/8abd55275674a419354246edcfc3c5ca36afc8dd))
* **mobile:** make bottom sheets smoother ([#1794](https://github.com/team-reflect/reflect-open/issues/1794)) ([8240e05](https://github.com/team-reflect/reflect-open/commit/8240e05eee5abc7a7b7dcf10fbbf909e9bf9a4e0))
* **mobile:** make row swipe actions smoother ([#1792](https://github.com/team-reflect/reflect-open/issues/1792)) ([141abdf](https://github.com/team-reflect/reflect-open/commit/141abdfe72c496378beb7cd0194665c359dd1739))
* **mobile:** make swipe back smoother ([#1793](https://github.com/team-reflect/reflect-open/issues/1793)) ([c224cb4](https://github.com/team-reflect/reflect-open/commit/c224cb45514b42494b992cb78eeead51048a8792))
* update meowdown ([#1795](https://github.com/team-reflect/reflect-open/issues/1795)) ([1bbfb2d](https://github.com/team-reflect/reflect-open/commit/1bbfb2d1d84a2ef9c3ded5ed774624344475819c))

## [0.17.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.17.0-beta.3...v0.17.0-beta.4) (2026-10-30)


### Bug Fixes

* **desktop:** close superseded updates ([#1775](https://github.com/team-reflect/reflect-open/issues/1775)) ([d946e3b](https://github.com/team-reflect/reflect-open/commit/d946e3bb147717c0d17c650d5d80b67fcb366065))
* **desktop:** embed one text per ONNX Runtime run ([#1780](https://github.com/team-reflect/reflect-open/issues/1780)) ([199302c](https://github.com/team-reflect/reflect-open/commit/199302c2a6f5a061c75579199dd1347b8774d5ac))
* **desktop:** open daily notes older than five years ([#1767](https://github.com/team-reflect/reflect-open/issues/1767)) ([3718baa](https://github.com/team-reflect/reflect-open/commit/3718baa26cbe8ddb7a6b91136eaabe293e74b36a))
* **desktop:** wrap Objective-C calls in an autorelease pool ([#1781](https://github.com/team-reflect/reflect-open/issues/1781)) ([2c6d35e](https://github.com/team-reflect/reflect-open/commit/2c6d35ec78c53a151a7f3e6195abe3e83be43759))
* **mobile:** drag the image lightbox without re-rendering per move ([#1785](https://github.com/team-reflect/reflect-open/issues/1785)) ([df93c54](https://github.com/team-reflect/reflect-open/commit/df93c54f76fe36148d55322144fdfb7f9d941392))

## [0.17.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.17.0-beta.2...v0.17.0-beta.3) (2026-10-29)


### Bug Fixes

* **desktop:** align list markers ([#1765](https://github.com/team-reflect/reflect-open/issues/1765)) ([66e32aa](https://github.com/team-reflect/reflect-open/commit/66e32aa08818784940c84c4422b7b8a538bbd454))

## [0.17.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.17.0-beta.1...v0.17.0-beta.2) (2026-10-29)


### Bug Fixes

* **core:** find titles typed without their accents in [[ suggestions ([#1757](https://github.com/team-reflect/reflect-open/issues/1757)) ([40d3580](https://github.com/team-reflect/reflect-open/commit/40d35804223cefdde3ecc7f4f8c60162a537ca0d))
* **mobile:** pass Sentry DSN for iOS ([#1747](https://github.com/team-reflect/reflect-open/issues/1747)) ([af50d4b](https://github.com/team-reflect/reflect-open/commit/af50d4b7a9be79749ee1929292589bb5c6a3928c))

## [0.17.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.16.0...v0.17.0-beta.1) (2026-10-26)


### Features

* update AI model ids ([#1737](https://github.com/team-reflect/reflect-open/issues/1737)) ([7c43a47](https://github.com/team-reflect/reflect-open/commit/7c43a47f7bcac089d1e1c6b04e92b19414f5adbb))


### Bug Fixes

* **desktop:** hide system writing suggestions in the editor ([#1733](https://github.com/team-reflect/reflect-open/issues/1733)) ([34b1cbc](https://github.com/team-reflect/reflect-open/commit/34b1cbce1c72f19064d6de0c78c3f875c3415d8f))
* **desktop:** stop the Linux file watcher looping and leaking ([#1742](https://github.com/team-reflect/reflect-open/issues/1742)) ([d7bef90](https://github.com/team-reflect/reflect-open/commit/d7bef90aeaf4b0b65e2ba3a56668df147ff0756c))
* name the username and access token in the sign-in error ([#1730](https://github.com/team-reflect/reflect-open/issues/1730)) ([6d2bac0](https://github.com/team-reflect/reflect-open/commit/6d2bac0099a7f17a7c214429aa559d13aa0b2f13))
* send a stored sign-in only to the origin it belongs to ([#1728](https://github.com/team-reflect/reflect-open/issues/1728)) ([5b7c006](https://github.com/team-reflect/reflect-open/commit/5b7c006a5e769097692bfef0acb906c0e3fc6483))
* stop iCloud conflicts duplicating an extended line ([#1736](https://github.com/team-reflect/reflect-open/issues/1736)) ([a5cbe48](https://github.com/team-reflect/reflect-open/commit/a5cbe48392ef8aab65cbafe1c419c741891c60f8))

## [0.16.0-beta.15](https://github.com/team-reflect/reflect-open/compare/v0.16.0-beta.14...v0.16.0-beta.15) (2026-10-24)


### Bug Fixes

* update meowdown ([#1721](https://github.com/team-reflect/reflect-open/issues/1721)) ([db3cd0b](https://github.com/team-reflect/reflect-open/commit/db3cd0ba4e173e4d996c802f7d6ed8fd523c82bd))

## [0.16.0-beta.14](https://github.com/team-reflect/reflect-open/compare/v0.16.0-beta.13...v0.16.0-beta.14) (2026-10-24)


### Features

* **mobile:** show the prerelease version on TestFlight builds ([#1711](https://github.com/team-reflect/reflect-open/issues/1711)) ([f55c692](https://github.com/team-reflect/reflect-open/commit/f55c692cf7d93baded86eb5c5218734e3d2eda68))


### Bug Fixes

* align leftover copy with the sync wording ([#1709](https://github.com/team-reflect/reflect-open/issues/1709)) ([cd3a093](https://github.com/team-reflect/reflect-open/commit/cd3a0936583494a80e723e366f0027ac6412fe43))
* **desktop:** drop unhelpful Settings text ([#1713](https://github.com/team-reflect/reflect-open/issues/1713)) ([9877ae1](https://github.com/team-reflect/reflect-open/commit/9877ae1358afaf5044a279b07ea27f92bb49245a))

## [0.16.0-beta.13](https://github.com/team-reflect/reflect-open/compare/v0.16.0-beta.12...v0.16.0-beta.13) (2026-10-24)


### Features

* connect a repository on any git host ([#1702](https://github.com/team-reflect/reflect-open/issues/1702)) ([636a2d5](https://github.com/team-reflect/reflect-open/commit/636a2d551179d3ba2016f0edfbef461008bcaeef))
* **mobile:** support iPhone Duo safe areas ([#1704](https://github.com/team-reflect/reflect-open/issues/1704)) ([727552a](https://github.com/team-reflect/reflect-open/commit/727552a3b6393fa3ff6346cd2f8e6ec368a6f41e))

## [0.16.0-beta.12](https://github.com/team-reflect/reflect-open/compare/v0.16.0-beta.11...v0.16.0-beta.12) (2026-10-23)


### Features

* classify remotes and resolve a sign-in per remote ([#1690](https://github.com/team-reflect/reflect-open/issues/1690)) ([25f07d3](https://github.com/team-reflect/reflect-open/commit/25f07d37e80f5839bfbe63d5190a01da63206bb6))
* **desktop:** rebuild app icons as layered artwork ([#1699](https://github.com/team-reflect/reflect-open/issues/1699)) ([eb1e5ea](https://github.com/team-reflect/reflect-open/commit/eb1e5eaac0aa4c7f9aef99dc85a88b274113213f))


### Bug Fixes

* bind a stored sign-in to scheme, host and port ([#1691](https://github.com/team-reflect/reflect-open/issues/1691)) ([f28b9ef](https://github.com/team-reflect/reflect-open/commit/f28b9efe71eb02bbe1d762dd054dcaf31ad3c5c0))

## [0.16.0-beta.11](https://github.com/team-reflect/reflect-open/compare/v0.16.0-beta.10...v0.16.0-beta.11) (2026-10-20)


### Features

* **desktop:** warn when the system web engine is too old ([#1682](https://github.com/team-reflect/reflect-open/issues/1682)) ([6a634f6](https://github.com/team-reflect/reflect-open/commit/6a634f6f87ba576ad844ba7e81888d9ea21ddf68))
* probe a remote url and keep a sign-in on its own host ([#1688](https://github.com/team-reflect/reflect-open/issues/1688)) ([da542f2](https://github.com/team-reflect/reflect-open/commit/da542f27c9ba8f18210e09e2630e18fcc1975565))


### Bug Fixes

* **ios:** keep editor menus clear of the status bar ([#1686](https://github.com/team-reflect/reflect-open/issues/1686)) ([63ac7b1](https://github.com/team-reflect/reflect-open/commit/63ac7b1f9a19d6c5265eae2b8a555b1414f34054))
* load on Safari before 16.4 ([#1681](https://github.com/team-reflect/reflect-open/issues/1681)) ([3281339](https://github.com/team-reflect/reflect-open/commit/3281339366e31a482276ee4d13df6f6046e5af34))
* show the note title on fallback `[[` link addresses ([#1673](https://github.com/team-reflect/reflect-open/issues/1673)) ([0c787cc](https://github.com/team-reflect/reflect-open/commit/0c787ccfc63f02285d45f2389f88eb40bdc199e7))

## [0.16.0-beta.10](https://github.com/team-reflect/reflect-open/compare/v0.16.0-beta.9...v0.16.0-beta.10) (2026-10-19)


### Bug Fixes

* trigger a release ([#1666](https://github.com/team-reflect/reflect-open/issues/1666)) ([f4d4b66](https://github.com/team-reflect/reflect-open/commit/f4d4b663fc2241d061202582439ee6305f46fdd5))

## [0.16.0-beta.9](https://github.com/team-reflect/reflect-open/compare/v0.16.0-beta.8...v0.16.0-beta.9) (2026-10-19)


### Bug Fixes

* trigger a release ([#1655](https://github.com/team-reflect/reflect-open/issues/1655)) ([048b6d7](https://github.com/team-reflect/reflect-open/commit/048b6d7e2fcc553c3e039fda2520699e4c862ffb))

## [0.16.0-beta.8](https://github.com/team-reflect/reflect-open/compare/v0.16.0-beta.7...v0.16.0-beta.8) (2026-10-18)


### Features

* **desktop:** add Liquid Glass app icons for iOS and macOS ([#1647](https://github.com/team-reflect/reflect-open/issues/1647)) ([2e14657](https://github.com/team-reflect/reflect-open/commit/2e14657ac3fd9bce3bf987ebd4d91f9128331a07))


### Bug Fixes

* **desktop:** drop the global reduced-motion override ([#1644](https://github.com/team-reflect/reflect-open/issues/1644)) ([f0d1216](https://github.com/team-reflect/reflect-open/commit/f0d121644af9b2a4affc6157f24910856a2aca94))

## [0.16.0-beta.7](https://github.com/team-reflect/reflect-open/compare/v0.16.0-beta.6...v0.16.0-beta.7) (2026-10-18)


### Features

* show open source licenses in settings ([#1637](https://github.com/team-reflect/reflect-open/issues/1637)) ([7978f99](https://github.com/team-reflect/reflect-open/commit/7978f9945332d81fc44bd5c2897ab5a348ca3cae))


### Bug Fixes

* **core:** harden email field regexes ([#1617](https://github.com/team-reflect/reflect-open/issues/1617)) ([509b418](https://github.com/team-reflect/reflect-open/commit/509b418ac5e1541443e00699864f4cf31cf09c1e))
* index headings with long runs of spaces without stalling ([#1580](https://github.com/team-reflect/reflect-open/issues/1580)) ([d6b39a1](https://github.com/team-reflect/reflect-open/commit/d6b39a12a0ed21f339e4ad1dbaecf299b92fa543))
* show keyboard shortcut labels correctly when a key name matches a built-in object property ([#1573](https://github.com/team-reflect/reflect-open/issues/1573)) ([2412fd9](https://github.com/team-reflect/reflect-open/commit/2412fd9bda8576036164a241757765f1b1365bcc))

## [0.16.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.16.0-beta.5...v0.16.0-beta.6) (2026-10-17)


### Bug Fixes

* update meowdown ([#1564](https://github.com/team-reflect/reflect-open/issues/1564)) ([58e2854](https://github.com/team-reflect/reflect-open/commit/58e2854118686c1d1d8588b37bbfcc1a35f225e4))

## [0.16.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.16.0-beta.4...v0.16.0-beta.5) (2026-10-16)


### Features

* add experimental Linux support ([#1559](https://github.com/team-reflect/reflect-open/issues/1559)) ([ad827f7](https://github.com/team-reflect/reflect-open/commit/ad827f7f91e941f96602d95b6202f5528e3bb607))

## [0.16.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.16.0-beta.3...v0.16.0-beta.4) (2026-10-16)


### Features

* add automatic conflict resolution ([#1552](https://github.com/team-reflect/reflect-open/issues/1552)) ([16b0e06](https://github.com/team-reflect/reflect-open/commit/16b0e06e1b50f55cf95ab49302dd7223ef524c2c))
* write logs to a file ([#1555](https://github.com/team-reflect/reflect-open/issues/1555)) ([cfa07c1](https://github.com/team-reflect/reflect-open/commit/cfa07c1b1dd6d64300e1073d5a8d68641426c244))


### Bug Fixes

* **capture:** repair placeholder capture link text in daily notes ([#1551](https://github.com/team-reflect/reflect-open/issues/1551)) ([e256c7b](https://github.com/team-reflect/reflect-open/commit/e256c7ba7eeba188c1a6b325dcac9f3c46e1516a))

## [0.16.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.16.0-beta.2...v0.16.0-beta.3) (2026-10-16)


### Bug Fixes

* trigger a new release ([#1547](https://github.com/team-reflect/reflect-open/issues/1547)) ([b741d6d](https://github.com/team-reflect/reflect-open/commit/b741d6d073a85d3871c8f12801e71534d4b5f4a0))
* trigger a release ([#1549](https://github.com/team-reflect/reflect-open/issues/1549)) ([b4237d2](https://github.com/team-reflect/reflect-open/commit/b4237d22c33e2b97b1da4142f65dce9329176625))

## [0.16.0-beta](https://github.com/team-reflect/reflect-open/compare/v0.15.0...v0.16.0-beta) (2026-10-13)


### Features

* renumber ordered lists ([#1542](https://github.com/team-reflect/reflect-open/issues/1542)) ([9243977](https://github.com/team-reflect/reflect-open/commit/9243977f42f3b183038ba6d6d8dd3437f9c460b8))

## [0.15.0-beta.9](https://github.com/team-reflect/reflect-open/compare/v0.15.0-beta.8...v0.15.0-beta.9) (2026-10-12)


### Features

* **mobile:** add the date format setting ([#1532](https://github.com/team-reflect/reflect-open/issues/1532)) ([e1351f1](https://github.com/team-reflect/reflect-open/commit/e1351f1dc0a78195fc0e26594779dd150cd73050))
* **mobile:** add the week start and time format settings ([#1533](https://github.com/team-reflect/reflect-open/issues/1533)) ([eb12782](https://github.com/team-reflect/reflect-open/commit/eb12782688b8bcec08125d27566b0616831f67fe))


### Bug Fixes

* follow the date format setting wherever a date is shown ([#1531](https://github.com/team-reflect/reflect-open/issues/1531)) ([5b2283a](https://github.com/team-reflect/reflect-open/commit/5b2283afaae59037450a3b262f46944b8e51063a))

## [0.15.0-beta.8](https://github.com/team-reflect/reflect-open/compare/v0.15.0-beta.7...v0.15.0-beta.8) (2026-10-12)


### Features

* ship a universal macOS app ([#1529](https://github.com/team-reflect/reflect-open/issues/1529)) ([043fdcc](https://github.com/team-reflect/reflect-open/commit/043fdcc02a66a86d4f938895e224ef00c02923b1))


### Bug Fixes

* **embed:** run ONNX Runtime on two intra-op threads ([#1521](https://github.com/team-reflect/reflect-open/issues/1521)) ([50ead1b](https://github.com/team-reflect/reflect-open/commit/50ead1bd3a058ed73706580efe0746668b6c9d0a))
* hide the Mac window before flushing changes ([#1425](https://github.com/team-reflect/reflect-open/issues/1425)) ([8443923](https://github.com/team-reflect/reflect-open/commit/8443923662ae52bd43c22f8a66ab8d78412e7123))
* open relative Markdown links in backlink snippets and previews ([#1518](https://github.com/team-reflect/reflect-open/issues/1518)) ([01c9039](https://github.com/team-reflect/reflect-open/commit/01c90390f405f8a59ebb54b8f2b4f8ce73553f4b))
* turn semantic search off on Intel Macs and update `fastembed` to 7.1.1 ([#1520](https://github.com/team-reflect/reflect-open/issues/1520)) ([adb4c4b](https://github.com/team-reflect/reflect-open/commit/adb4c4b52684edeb857413ed5060c909e2cf1a5d))
* update meowdown ([#1510](https://github.com/team-reflect/reflect-open/issues/1510)) ([712e7e8](https://github.com/team-reflect/reflect-open/commit/712e7e8487dc45e191edd9cb9bd3c22848ac081d))

## [0.15.0-beta.7](https://github.com/team-reflect/reflect-open/compare/v0.15.0-beta.6...v0.15.0-beta.7) (2026-10-09)


### Bug Fixes

* **tasks:** add a new `## Tasks` section above trailing blank lines ([#1512](https://github.com/team-reflect/reflect-open/issues/1512)) ([c87fee5](https://github.com/team-reflect/reflect-open/commit/c87fee59e832b1fe3b7f7ec9290369ff09711e66))

## [0.15.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.15.0-beta.5...v0.15.0-beta.6) (2026-10-09)


### Features

* **core:** expose a three-way text merge command ([#1453](https://github.com/team-reflect/reflect-open/issues/1453)) ([2d26cc5](https://github.com/team-reflect/reflect-open/commit/2d26cc5aaacc2a1643f219ee9053e27a8872690b))
* **core:** store per-host git credentials in the keychain ([#1466](https://github.com/team-reflect/reflect-open/issues/1466)) ([43e13ba](https://github.com/team-reflect/reflect-open/commit/43e13ba3ca8a601fa87b4124114bbe1b5b3e4c28))
* **editor:** delete a leading empty paragraph with Backspace in daily notes ([#1496](https://github.com/team-reflect/reflect-open/issues/1496)) ([26dcf39](https://github.com/team-reflect/reflect-open/commit/26dcf3932499c8556e6bd2ed17c8fc91ed8e56ae))
* **tasks:** add new tasks under the note's Tasks heading ([#1494](https://github.com/team-reflect/reflect-open/issues/1494)) ([09bdec7](https://github.com/team-reflect/reflect-open/commit/09bdec7b6deca7af90402efca40ab9dcffdc6410))
* **tasks:** show the headings above a task as its breadcrumb ([#1493](https://github.com/team-reflect/reflect-open/issues/1493)) ([aa4b8e0](https://github.com/team-reflect/reflect-open/commit/aa4b8e0c8a9b8c9437bd32a6497abfd9668c91cf))


### Bug Fixes

* **core:** route the quit-time commit through the sync engine ([#1467](https://github.com/team-reflect/reflect-open/issues/1467)) ([58c87ce](https://github.com/team-reflect/reflect-open/commit/58c87ce19a5251ddfbe2a770de43f4ca8033ea4b))
* **core:** stop retrying the network per edit after an auth failure ([#1456](https://github.com/team-reflect/reflect-open/issues/1456)) ([5c97f0c](https://github.com/team-reflect/reflect-open/commit/5c97f0ce4398d00d7c41892ccc55f08e24a7adec))
* **desktop:** tell a 403 from a bad token before asking to reconnect ([#1452](https://github.com/team-reflect/reflect-open/issues/1452)) ([1178359](https://github.com/team-reflect/reflect-open/commit/117835930eed09d3a48d1fbeca8398c237367441))
* **git:** check out the tree before moving the branch on fast-forward ([#1468](https://github.com/team-reflect/reflect-open/issues/1468)) ([f95e4c2](https://github.com/team-reflect/reflect-open/commit/f95e4c2765186b5b9d2456f8110bb18c448f17e7))
* **git:** untrack .reflect and withhold pre-staged oversized files ([#1470](https://github.com/team-reflect/reflect-open/issues/1470)) ([89c38e6](https://github.com/team-reflect/reflect-open/commit/89c38e6f537c3314f87425f7d1cf4b6384a8d9ff))
* **tasks:** render and edit task text as one paragraph ([#1509](https://github.com/team-reflect/reflect-open/issues/1509)) ([99c9f2c](https://github.com/team-reflect/reflect-open/commit/99c9f2c6ddd473570562149468bd523985de0fde))
* update meowdown ([#1491](https://github.com/team-reflect/reflect-open/issues/1491)) ([a678916](https://github.com/team-reflect/reflect-open/commit/a6789160fbcaebbe2ac3e130804bc64c432d1662))
* update meowdown ([#1497](https://github.com/team-reflect/reflect-open/issues/1497)) ([6603556](https://github.com/team-reflect/reflect-open/commit/66035562beeff77084700d92e68a72b3f3ef767f))

## [0.15.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.15.0-beta.4...v0.15.0-beta.5) (2026-10-07)


### Bug Fixes

* **tasks:** keep a task edit when ⌘D opens its note before the write lands ([#1446](https://github.com/team-reflect/reflect-open/issues/1446)) ([cb50175](https://github.com/team-reflect/reflect-open/commit/cb501750026c6a42d98f9f0b9ec77a4dee42d30c))

## [0.15.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.15.0-beta.3...v0.15.0-beta.4) (2026-10-05)


### Features

* add experimental Windows arm64 support ([#1441](https://github.com/team-reflect/reflect-open/issues/1441)) ([d05acd9](https://github.com/team-reflect/reflect-open/commit/d05acd9cc22681ebc52b4b2456cddc2026480569))

## [0.15.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.15.0-beta.2...v0.15.0-beta.3) (2026-10-05)


### Bug Fixes

* **ios:** mention iPad in the paywall copy ([#1436](https://github.com/team-reflect/reflect-open/issues/1436)) ([3bb44e6](https://github.com/team-reflect/reflect-open/commit/3bb44e6ec34b59653f9c803d21a0781c835d98bf))

## [0.15.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.15.0-beta.1...v0.15.0-beta.2) (2026-10-05)


### Bug Fixes

* update meowdown ([#1417](https://github.com/team-reflect/reflect-open/issues/1417)) ([b27f4b5](https://github.com/team-reflect/reflect-open/commit/b27f4b56f3deecbf4cc5150c0e602945ae94825c))

## [0.15.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.15.0-beta...v0.15.0-beta.1) (2026-10-02)


### Bug Fixes

* open the highlighted palette note in a new window with ⌘Enter ([#1420](https://github.com/team-reflect/reflect-open/issues/1420)) ([9355096](https://github.com/team-reflect/reflect-open/commit/935509666cab06d138a94235d6b52ad8ee490824))
* open the selected All Notes row in a new window with ⌘Return ([#1421](https://github.com/team-reflect/reflect-open/issues/1421)) ([c1e1b2d](https://github.com/team-reflect/reflect-open/commit/c1e1b2d791ce83b6c25e5cf49ea3bf357c4820d9))
* update meowdown ([#1415](https://github.com/team-reflect/reflect-open/issues/1415)) ([b8bb394](https://github.com/team-reflect/reflect-open/commit/b8bb394b3cd7682fb2a6d797f9ca1d661a44f524))

## [0.15.0-beta](https://github.com/team-reflect/reflect-open/compare/v0.14.0...v0.15.0-beta) (2026-10-01)


### Features

* support Claude Sonnet 5.5 and GPT-6.1 Sol ([#1403](https://github.com/team-reflect/reflect-open/issues/1403)) ([7e2e43d](https://github.com/team-reflect/reflect-open/commit/7e2e43d2e9659a0b9578185d4e54b1372d729677))


### Bug Fixes

* update meowdown ([#1383](https://github.com/team-reflect/reflect-open/issues/1383)) ([c828508](https://github.com/team-reflect/reflect-open/commit/c8285084d56880ee320e483ace62d419be559ba8))

## [0.14.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.14.0-beta.2...v0.14.0-beta.3) (2026-09-29)


### Features

* **ios:** verify a Reflect Classic subscription to unlock the app ([#1395](https://github.com/team-reflect/reflect-open/issues/1395)) ([e66f8e0](https://github.com/team-reflect/reflect-open/commit/e66f8e07a1050cf8416d2931198a062da74931dc))


### Bug Fixes

* fix native menu item actions ([#1392](https://github.com/team-reflect/reflect-open/issues/1392)) ([fcbbb44](https://github.com/team-reflect/reflect-open/commit/fcbbb44535ca76d4b9a2a379a258d2344382f2f3))
* make `Mod` mean ⌘ on Apple and Ctrl elsewhere ([#1385](https://github.com/team-reflect/reflect-open/issues/1385)) ([daf1fc1](https://github.com/team-reflect/reflect-open/commit/daf1fc1088115f02f771fd50a1064499fb8198de))
* stop Tasks rows with links from growing taller than the editor ([#1384](https://github.com/team-reflect/reflect-open/issues/1384)) ([bf852a5](https://github.com/team-reflect/reflect-open/commit/bf852a5b2d35879638069ed8dfddea14ee2cb439))
* switch graphs with ⌘1–⌘6 while a note is focused ([#1387](https://github.com/team-reflect/reflect-open/issues/1387)) ([e8254f0](https://github.com/team-reflect/reflect-open/commit/e8254f0a0c081d11a36d6e697c86a003ff4cabfa))

## [0.14.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.14.0-beta.1...v0.14.0-beta.2) (2026-09-27)


### Features

* render images and Obsidian embeds ([#1370](https://github.com/team-reflect/reflect-open/issues/1370)) ([3c7b01f](https://github.com/team-reflect/reflect-open/commit/3c7b01faae0e03cc6742624c91c146df8a83da5f))
* support Claude Opus 5.5 ([#1377](https://github.com/team-reflect/reflect-open/issues/1377)) ([f9371bf](https://github.com/team-reflect/reflect-open/commit/f9371bfaa9f3f38d0f545736f6b50a5e512c0d29))


### Bug Fixes

* update meowdown to ^0.75.1 ([#1380](https://github.com/team-reflect/reflect-open/issues/1380)) ([63ab081](https://github.com/team-reflect/reflect-open/commit/63ab081be21439eeabfc0fd5258f1b5db60958ec))

## [0.14.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.14.0-beta...v0.14.0-beta.1) (2026-09-25)


### Bug Fixes

* play YouTube videos through our relay to avoid Error 153 ([#1358](https://github.com/team-reflect/reflect-open/issues/1358)) ([35f8a05](https://github.com/team-reflect/reflect-open/commit/35f8a052a77df7fd6cddfc63e18593606511cb5c))
* tell apart same-title notes in the `[[` menu by their path ([#1367](https://github.com/team-reflect/reflect-open/issues/1367)) ([84e749b](https://github.com/team-reflect/reflect-open/commit/84e749b03c692ed0f870d85cc362c1a4a17d8a15))

## [0.14.0-beta](https://github.com/team-reflect/reflect-open/compare/v0.13.0...v0.14.0-beta) (2026-09-23)


### Features

* add GPT-6 Sol and Luna to the AI model catalog ([#1345](https://github.com/team-reflect/reflect-open/issues/1345)) ([a202263](https://github.com/team-reflect/reflect-open/commit/a2022636ed809c7287dfd1c95600913f9f2d4731))

## [0.13.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.13.0-beta.4...v0.13.0-beta.5) (2026-09-21)


### Bug Fixes

* **desktop:** open new-window requests in the browser ([#1342](https://github.com/team-reflect/reflect-open/issues/1342)) ([54446cd](https://github.com/team-reflect/reflect-open/commit/54446cd711aff306a01bf7e38cab34a554abce7d))

## [0.13.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.13.0-beta.3...v0.13.0-beta.4) (2026-09-21)


### Bug Fixes

* **desktop:** move the video lightbox close button to the right ([#1340](https://github.com/team-reflect/reflect-open/issues/1340)) ([cedca81](https://github.com/team-reflect/reflect-open/commit/cedca813a9d6a71d6bae9e194b2f18588fac0148))
* load YouTube video cards through Rust ([#1339](https://github.com/team-reflect/reflect-open/issues/1339)) ([604b62a](https://github.com/team-reflect/reflect-open/commit/604b62a90cd33368b06dc5b4e10e760542dda931))

## [0.13.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.13.0-beta.2...v0.13.0-beta.3) (2026-09-21)


### Features

* **desktop:** open YouTube videos in the lightbox ([#1336](https://github.com/team-reflect/reflect-open/issues/1336)) ([cba57a9](https://github.com/team-reflect/reflect-open/commit/cba57a983d1f3e8c43a111c977f851707bf03814))


### Bug Fixes

* load a pasted X post that has no saved archive ([#1335](https://github.com/team-reflect/reflect-open/issues/1335)) ([8af56c4](https://github.com/team-reflect/reflect-open/commit/8af56c40e07db19471c46f40c2b33700c1d7f2a1))

## [0.13.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.13.0-beta.1...v0.13.0-beta.2) (2026-09-21)


### Features

* **desktop:** open X post photos and videos in the lightbox ([#1323](https://github.com/team-reflect/reflect-open/issues/1323)) ([b2dd673](https://github.com/team-reflect/reflect-open/commit/b2dd673da5571cfa2a9cc4057f7de73f89b0d153))


### Bug Fixes

* rank backlink suggestions by link count ([#1317](https://github.com/team-reflect/reflect-open/issues/1317)) ([6dc575f](https://github.com/team-reflect/reflect-open/commit/6dc575f23558a5d9160851c0b2c9cf4723b6f576))
* rank word-start matches higher for autocomplete ([#1318](https://github.com/team-reflect/reflect-open/issues/1318)) ([0bc1969](https://github.com/team-reflect/reflect-open/commit/0bc1969b1b722919c047f6527e9d609fab83bcaf))

## [0.13.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.13.0-beta...v0.13.0-beta.1) (2026-09-18)


### Bug Fixes

* keep open-in-new-window from navigating other note windows ([#1311](https://github.com/team-reflect/reflect-open/issues/1311)) ([d564d80](https://github.com/team-reflect/reflect-open/commit/d564d80f121885db16c13376bd78cf1de633e65a))
* keep the blank line after frontmatter out of the note body ([#1303](https://github.com/team-reflect/reflect-open/issues/1303)) ([442bac0](https://github.com/team-reflect/reflect-open/commit/442bac09737b7863376fa3a75d7c610d66bea6cc))
* **mobile:** keep incoming backlinks on screen below a short note ([#1312](https://github.com/team-reflect/reflect-open/issues/1312)) ([e0ea126](https://github.com/team-reflect/reflect-open/commit/e0ea126839ea53808412d75d1be8ecba3c6b36a6))
* update meowdown ([#1298](https://github.com/team-reflect/reflect-open/issues/1298)) ([a585000](https://github.com/team-reflect/reflect-open/commit/a5850002797c647b100bc96562141dba29f6e1fd))

## [0.13.0-beta](https://github.com/team-reflect/reflect-open/compare/v0.12.0...v0.13.0-beta) (2026-09-17)


### Features

* preload X posts before mounting the note editor ([#1297](https://github.com/team-reflect/reflect-open/issues/1297)) ([2fdac9a](https://github.com/team-reflect/reflect-open/commit/2fdac9a87d9bfdb9c2e2da564f10caa28dc4594b))
* save liked X posts to daily notes ([#1288](https://github.com/team-reflect/reflect-open/issues/1288)) ([0bcf272](https://github.com/team-reflect/reflect-open/commit/0bcf2724b9239b9e2a21df5e09116999fc12de00))

## [0.12.0-beta.8](https://github.com/team-reflect/reflect-open/compare/v0.12.0-beta.7...v0.12.0-beta.8) (2026-09-16)


### Features

* **mobile:** add in-app offer code redemption ([#1294](https://github.com/team-reflect/reflect-open/issues/1294)) ([26c8732](https://github.com/team-reflect/reflect-open/commit/26c87322fe9d0772cd2b86822008eff21f256465))

## [0.12.0-beta.7](https://github.com/team-reflect/reflect-open/compare/v0.12.0-beta.6...v0.12.0-beta.7) (2026-09-16)


### Bug Fixes

* **mobile:** give StoreKit entitlement lookups 15 s and one retry ([#1293](https://github.com/team-reflect/reflect-open/issues/1293)) ([ae04441](https://github.com/team-reflect/reflect-open/commit/ae044410f720fd44a951c8499fc3e32c07b33fc9))
* **mobile:** sync with the App Store before reading entitlements on restore ([#1292](https://github.com/team-reflect/reflect-open/issues/1292)) ([33db791](https://github.com/team-reflect/reflect-open/commit/33db791ab389f698fa4cb73c52e35d254f43e7e6))
* update meowdown to ^0.71.2 ([#1275](https://github.com/team-reflect/reflect-open/issues/1275)) ([b00a870](https://github.com/team-reflect/reflect-open/commit/b00a8703a3260015ed6e733e343e4f72df0b63e4))
* update post-embed and meowdown ([#1289](https://github.com/team-reflect/reflect-open/issues/1289)) ([5e7b4cc](https://github.com/team-reflect/reflect-open/commit/5e7b4ccf9422cfc2ddc523eeb72ec13550a4ae7b))

## [0.12.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.12.0-beta.5...v0.12.0-beta.6) (2026-09-14)


### Features

* **extension:** move the X bookmark switch to an options page ([#1285](https://github.com/team-reflect/reflect-open/issues/1285)) ([f19b134](https://github.com/team-reflect/reflect-open/commit/f19b1341c6b6d15d5b08611eea8b9327eb7fb006))
* save X posts and media for offline reading ([#1284](https://github.com/team-reflect/reflect-open/issues/1284)) ([b72a93c](https://github.com/team-reflect/reflect-open/commit/b72a93cb153ed00362f0efe9f811ee9147da1e43))


### Bug Fixes

* **mobile:** avoid loading flashes on first tab switch ([#1271](https://github.com/team-reflect/reflect-open/issues/1271)) ([0dfe0b1](https://github.com/team-reflect/reflect-open/commit/0dfe0b15899c033e801b883c5c782b464d6703f4))
* update meowdown to ^0.70.0 ([#1273](https://github.com/team-reflect/reflect-open/issues/1273)) ([11ffb9d](https://github.com/team-reflect/reflect-open/commit/11ffb9d8f627a6f42d04a4aefa83c1cb92908c79))

## [0.12.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.12.0-beta.4...v0.12.0-beta.5) (2026-09-12)


### Features

* add transcription helper text for audio memos ([#1264](https://github.com/team-reflect/reflect-open/issues/1264)) ([d2d8cd5](https://github.com/team-reflect/reflect-open/commit/d2d8cd53e28880fa1a5500c0817d091afd7afe76))
* save X bookmark links directly to daily notes ([#1253](https://github.com/team-reflect/reflect-open/issues/1253)) ([4cf833c](https://github.com/team-reflect/reflect-open/commit/4cf833cbbd88507d667ee4ba665df718e3c7677c))


### Bug Fixes

* render chat replies as markdown while streaming ([#1259](https://github.com/team-reflect/reflect-open/issues/1259)) ([1181f0e](https://github.com/team-reflect/reflect-open/commit/1181f0eb38c916d2c86d6184402bbb46d59393e9))
* update meowdown to ^0.68.3 ([#1262](https://github.com/team-reflect/reflect-open/issues/1262)) ([27b45fe](https://github.com/team-reflect/reflect-open/commit/27b45fef4735bb7e80f3aa775f9a77bf3d03b2f3))
* update meowdown to ^0.69.0 ([#1267](https://github.com/team-reflect/reflect-open/issues/1267)) ([c054879](https://github.com/team-reflect/reflect-open/commit/c05487918d7941c860fa1dcd3adb3faef4210282))

## [0.12.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.12.0-beta.3...v0.12.0-beta.4) (2026-09-10)


### Bug Fixes

* show preferences shortcut in graph menu ([#1257](https://github.com/team-reflect/reflect-open/issues/1257)) ([49da07d](https://github.com/team-reflect/reflect-open/commit/49da07da284747b577b4e8b9540defc73e3607e3))
* update mobile search header styles ([#1261](https://github.com/team-reflect/reflect-open/issues/1261)) ([fbc4862](https://github.com/team-reflect/reflect-open/commit/fbc48621192c6c6c21a1806ad7542bff0051a311))

## [0.12.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.12.0-beta.2...v0.12.0-beta.3) (2026-09-09)


### Bug Fixes

* **mobile:** align the All and Tasks search bars ([#1254](https://github.com/team-reflect/reflect-open/issues/1254)) ([a52848d](https://github.com/team-reflect/reflect-open/commit/a52848d219c4ca5b719fc93a0e88a33043c99afd))
* number pinned notes with gaps ([#1247](https://github.com/team-reflect/reflect-open/issues/1247)) ([d6aefc6](https://github.com/team-reflect/reflect-open/commit/d6aefc6f81df848d35eb59c59e9de25f19d9f83c))

## [0.12.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.12.0-beta.1...v0.12.0-beta.2) (2026-09-09)


### Bug Fixes

* **mobile:** recognize a sandbox install when the app transaction is unavailable ([#1249](https://github.com/team-reflect/reflect-open/issues/1249)) ([2e584d0](https://github.com/team-reflect/reflect-open/commit/2e584d0d6b7c88853cb0fa52e50f55183c33d1e7))
* **mobile:** stop a failed StoreKit probe from reading as an App Store install ([#1248](https://github.com/team-reflect/reflect-open/issues/1248)) ([ee4eff5](https://github.com/team-reflect/reflect-open/commit/ee4eff58e396a066b6904384a1a0df91fa12c205))

## [0.12.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.12.0-beta...v0.12.0-beta.1) (2026-09-08)


### Bug Fixes

* load desktop and mobile secondary screens on demand ([#1235](https://github.com/team-reflect/reflect-open/issues/1235)) ([4a8ec26](https://github.com/team-reflect/reflect-open/commit/4a8ec2616db0e6daff366bb34228bc27d2e87a0d))
* show pin and privacy changes immediately ([#1245](https://github.com/team-reflect/reflect-open/issues/1245)) ([4bb745c](https://github.com/team-reflect/reflect-open/commit/4bb745c7534284502def2bfe8bd955b0fd06430f))

## [0.12.0-beta](https://github.com/team-reflect/reflect-open/compare/v0.11.0...v0.12.0-beta) (2026-09-07)


### Features

* change graph colors from each graph menu row ([#1234](https://github.com/team-reflect/reflect-open/issues/1234)) ([8cbc3bb](https://github.com/team-reflect/reflect-open/commit/8cbc3bbd8e21b5f86a2f1db5d6b7988d980d5695))


### Bug Fixes

* load the AI SDK and provider packages on demand ([#1230](https://github.com/team-reflect/reflect-open/issues/1230)) ([7013ce0](https://github.com/team-reflect/reflect-open/commit/7013ce0d1bffa2dd15c0a658ac512549a337b702))

## [0.11.0-beta.17](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.16...v0.11.0-beta.17) (2026-09-07)


### Features

* **mobile:** remove the paywall snooze ([#1226](https://github.com/team-reflect/reflect-open/issues/1226)) ([bff2474](https://github.com/team-reflect/reflect-open/commit/bff2474bfc6b3aacd5bf5613e139e2a89f439aa9))


### Bug Fixes

* make graph menu rows consistent and separate Preferences ([#1224](https://github.com/team-reflect/reflect-open/issues/1224)) ([740b5d6](https://github.com/team-reflect/reflect-open/commit/740b5d6393a572fbc6bbe61f10d8644c91346355))
* track whether a note has content ([#1227](https://github.com/team-reflect/reflect-open/issues/1227)) ([d358f91](https://github.com/team-reflect/reflect-open/commit/d358f9142c98a1dd0170e383d79542a2cc7010d1))

## [0.11.0-beta.16](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.15...v0.11.0-beta.16) (2026-09-06)


### Features

* discover Reflect apps from the graph menu ([#1221](https://github.com/team-reflect/reflect-open/issues/1221)) ([c67bb29](https://github.com/team-reflect/reflect-open/commit/c67bb299ebd1290551f9fd8e71ccbabfa48f54aa))
* open Reflect Academy from the graph menu ([#1222](https://github.com/team-reflect/reflect-open/issues/1222)) ([0997d4e](https://github.com/team-reflect/reflect-open/commit/0997d4edda8cfdfd439eb5dbf0874a8c6addba19))

## [0.11.0-beta.15](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.14...v0.11.0-beta.15) (2026-09-06)


### Features

* add `gemini-pro-latest` and `gemini-flash-latest` models ([#1219](https://github.com/team-reflect/reflect-open/issues/1219)) ([827f489](https://github.com/team-reflect/reflect-open/commit/827f489ce024da77d40ab7760a69b3e4c4c5f108))


### Bug Fixes

* update meowdown to ^0.68.1 ([#1197](https://github.com/team-reflect/reflect-open/issues/1197)) ([81b6f04](https://github.com/team-reflect/reflect-open/commit/81b6f04c0b15dc1380539de5b065412c64d9bfff))

## [0.11.0-beta.14](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.13...v0.11.0-beta.14) (2026-09-04)


### Features

* add GPT-6 Astra support ([#1213](https://github.com/team-reflect/reflect-open/issues/1213)) ([e051828](https://github.com/team-reflect/reflect-open/commit/e0518283d2c48166c788b80a72efad76865279d1))


### Bug Fixes

* make list hover feedback instant ([#1211](https://github.com/team-reflect/reflect-open/issues/1211)) ([87e01ba](https://github.com/team-reflect/reflect-open/commit/87e01bacde6a4178e9aa5e6ed747790f0429a7d0))

## [0.11.0-beta.13](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.12...v0.11.0-beta.13) (2026-09-03)


### Bug Fixes

* improve iOS note deletion ([#1192](https://github.com/team-reflect/reflect-open/issues/1192)) ([0c9d2eb](https://github.com/team-reflect/reflect-open/commit/0c9d2eb173ec8522bf8e9b2a9b4263c2fbad6436))
* **mobile:** load notes before subscription checks finish ([#1199](https://github.com/team-reflect/reflect-open/issues/1199)) ([113e171](https://github.com/team-reflect/reflect-open/commit/113e171d7456dfe82ce4d5d2c559fbbce4fd7da2))
* stop the iCloud metadata query from pinning fileproviderd on macOS ([#1208](https://github.com/team-reflect/reflect-open/issues/1208)) ([1fcc0b3](https://github.com/team-reflect/reflect-open/commit/1fcc0b3df9bbd83f9afe578db6aec629e84674ba))

## [0.11.0-beta.12](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.11...v0.11.0-beta.12) (2026-09-02)


### Features

* add Gemini 3.8 Flash support ([#1203](https://github.com/team-reflect/reflect-open/issues/1203)) ([5dd39d3](https://github.com/team-reflect/reflect-open/commit/5dd39d333a2980a99c0948183774bf91ffc39a8a))

## [0.11.0-beta.11](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.10...v0.11.0-beta.11) (2026-09-02)


### Bug Fixes

* build the macOS DMG as a writable image before compressing it ([#1201](https://github.com/team-reflect/reflect-open/issues/1201)) ([e5710a2](https://github.com/team-reflect/reflect-open/commit/e5710a2fb1657eea778e07a2ac4b893e51b9ff51))

## [0.11.0-beta.10](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.9...v0.11.0-beta.10) (2026-09-02)


### Features

* add Claude Fable 5.1 support ([#1193](https://github.com/team-reflect/reflect-open/issues/1193)) ([9710a1d](https://github.com/team-reflect/reflect-open/commit/9710a1d23709645876a8649a40c474b6d588cb29))
* show `//` subject titles by their first segment ([#1196](https://github.com/team-reflect/reflect-open/issues/1196)) ([c3fc643](https://github.com/team-reflect/reflect-open/commit/c3fc6431bce7d410ba94a006cb0278390a03f8cb))

## [0.11.0-beta.9](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.8...v0.11.0-beta.9) (2026-08-31)


### Features

* add collapsible iOS capture menu ([#1190](https://github.com/team-reflect/reflect-open/issues/1190)) ([b7247bd](https://github.com/team-reflect/reflect-open/commit/b7247bd0c9ab21547683d8975a3ef2f0488f7bc5))

## [0.11.0-beta.8](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.7...v0.11.0-beta.8) (2026-08-30)


### Bug Fixes

* update meowdown to ^0.67.2 ([#1186](https://github.com/team-reflect/reflect-open/issues/1186)) ([38d379d](https://github.com/team-reflect/reflect-open/commit/38d379dd16d28d630e400c9fe94b29ea754c2394))

## [0.11.0-beta.7](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.6...v0.11.0-beta.7) (2026-08-30)


### Features

* preview and edit web links in notes ([#1165](https://github.com/team-reflect/reflect-open/issues/1165)) ([d1f8bd8](https://github.com/team-reflect/reflect-open/commit/d1f8bd88b7b1033b9cd13939f532f6a3b3537c33))


### Bug Fixes

* align the selected item with its trigger ([#1178](https://github.com/team-reflect/reflect-open/issues/1178)) ([5e8e9ec](https://github.com/team-reflect/reflect-open/commit/5e8e9ec9b55a4cb0d589f98cb5a01ff47a7e7a00))
* update meowdown to ^0.67.0 ([#1181](https://github.com/team-reflect/reflect-open/issues/1181)) ([4593576](https://github.com/team-reflect/reflect-open/commit/45935761859c343f810647f61d9f9160732e6c3e))
* update meowdown to ^0.67.1 ([#1183](https://github.com/team-reflect/reflect-open/issues/1183)) ([8cf562e](https://github.com/team-reflect/reflect-open/commit/8cf562e12d5fd0e9c83bfb932e64c2d361c65ed1))

## [0.11.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.5...v0.11.0-beta.6) (2026-08-26)


### Features

* record audio memos without a duration cap ([#1167](https://github.com/team-reflect/reflect-open/issues/1167)) ([ddabded](https://github.com/team-reflect/reflect-open/commit/ddabded1713b08199d9b0472cde5cc2d5feeccc9))


### Bug Fixes

* reset the "New template" dialog when it closes ([#1168](https://github.com/team-reflect/reflect-open/issues/1168)) ([11103ee](https://github.com/team-reflect/reflect-open/commit/11103ee949578a3e388eae63c1becc316a7c508e))

## [0.11.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.4...v0.11.0-beta.5) (2026-08-22)


### Bug Fixes

* show active pinned notes in dark mode ([#1162](https://github.com/team-reflect/reflect-open/issues/1162)) ([cf10cd5](https://github.com/team-reflect/reflect-open/commit/cf10cd56ef95d443f984ab2ba50974784f722f9b))

## [0.11.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.3...v0.11.0-beta.4) (2026-08-21)


### Bug Fixes

* update meowdown to ^0.66.0 ([#1159](https://github.com/team-reflect/reflect-open/issues/1159)) ([0841eb4](https://github.com/team-reflect/reflect-open/commit/0841eb45147610dd02a914b2e32a1664975ca9b0))

## [0.11.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.2...v0.11.0-beta.3) (2026-08-20)


### Features

* **mobile:** show the paywall only on App Store installs ([#1147](https://github.com/team-reflect/reflect-open/issues/1147)) ([a705ddc](https://github.com/team-reflect/reflect-open/commit/a705ddc430ce99ed4b1f5e7574e87f4aec6bc518))


### Bug Fixes

* **desktop:** add a minimum size to the main window ([#1153](https://github.com/team-reflect/reflect-open/issues/1153)) ([d8cd866](https://github.com/team-reflect/reflect-open/commit/d8cd8664d95dba162f07a7c02e267c8f09488975))

## [0.11.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta.1...v0.11.0-beta.2) (2026-08-20)


### Bug Fixes

* fix TestFlight CI build ([#1144](https://github.com/team-reflect/reflect-open/issues/1144)) ([1fa7391](https://github.com/team-reflect/reflect-open/commit/1fa73918710b07093e6e19415dee80fafebcf172))

## [0.11.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.11.0-beta...v0.11.0-beta.1) (2026-08-19)


### Features

* **mobile:** display App Store environment ([#1111](https://github.com/team-reflect/reflect-open/issues/1111)) ([c682e64](https://github.com/team-reflect/reflect-open/commit/c682e64385234c9bf674c8e17aef8124487e5e0d))
* show a recovery screen when the UI crashes ([#1134](https://github.com/team-reflect/reflect-open/issues/1134)) ([8d76323](https://github.com/team-reflect/reflect-open/commit/8d76323f063d3b1edccf1123ffa7ec227150ee58))


### Bug Fixes

* fix `Insert template…` crash ([#1133](https://github.com/team-reflect/reflect-open/issues/1133)) ([3f88a5a](https://github.com/team-reflect/reflect-open/commit/3f88a5a5ad993d648f79af9839d70586c7079a90))
* reload open note sessions after each index reconcile ([#1141](https://github.com/team-reflect/reflect-open/issues/1141)) ([8e7ada8](https://github.com/team-reflect/reflect-open/commit/8e7ada8ee2e10e52f69bb3ef81614f646e9b4717))

## [0.11.0-beta](https://github.com/team-reflect/reflect-open/compare/v0.10.0...v0.11.0-beta) (2026-08-19)


### Features

* add swipe actions to iOS task list ([#1129](https://github.com/team-reflect/reflect-open/issues/1129)) ([7c7415e](https://github.com/team-reflect/reflect-open/commit/7c7415e3521196d83c80763f8c95891d3d94222f))

## [0.10.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.10.0-beta.4...v0.10.0-beta.5) (2026-08-17)


### Features

* add lock note to the iOS note actions drawer ([#1125](https://github.com/team-reflect/reflect-open/issues/1125)) ([1c73011](https://github.com/team-reflect/reflect-open/commit/1c730115fa8118e86323fe5c248ec8ee8afc3131))
* add swipe actions to iOS note list ([#1117](https://github.com/team-reflect/reflect-open/issues/1117)) ([dceda15](https://github.com/team-reflect/reflect-open/commit/dceda15376d1abd05cf091a00f62bcd702811df6))


### Bug Fixes

* update meowdown to ^0.65.6 ([#1127](https://github.com/team-reflect/reflect-open/issues/1127)) ([862e853](https://github.com/team-reflect/reflect-open/commit/862e85322f261a4d4b39ec20041aadd32dbfa8cb))

## [0.10.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.10.0-beta.3...v0.10.0-beta.4) (2026-08-16)


### Bug Fixes

* **mobile:** keep drawer fields above the software keyboard ([#1122](https://github.com/team-reflect/reflect-open/issues/1122)) ([17f6cd5](https://github.com/team-reflect/reflect-open/commit/17f6cd5caacbeaeda9007d54d943e6e73c8d9269))

## [0.10.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.10.0-beta.2...v0.10.0-beta.3) (2026-08-16)


### Features

* refresh the AI model catalog ([#1121](https://github.com/team-reflect/reflect-open/issues/1121)) ([f090b67](https://github.com/team-reflect/reflect-open/commit/f090b67329edcc8627bdc3270a510b4a714cefc4))

## [0.10.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.9.1-beta.2...v0.10.0-beta.2) (2026-08-16)


### Features

* quick notes from Siri and Shortcuts on iOS ([#1096](https://github.com/team-reflect/reflect-open/issues/1096)) ([bb73c12](https://github.com/team-reflect/reflect-open/commit/bb73c1250d62ea777663fdffa591d46d363b2705))


### Bug Fixes

* allow Saturday as the first day of the week ([#1118](https://github.com/team-reflect/reflect-open/issues/1118)) ([b35bdc9](https://github.com/team-reflect/reflect-open/commit/b35bdc9311499703cffdbb08be0c790463c0c092))
* update meowdown to ^0.65.5 ([#1120](https://github.com/team-reflect/reflect-open/issues/1120)) ([0f72613](https://github.com/team-reflect/reflect-open/commit/0f72613bb201baa1aac32cb0618296d07f5c3252))

## [0.9.1-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.9.1-beta.1...v0.9.1-beta.2) (2026-08-16)


### Bug Fixes

* match partial queries across note titles and content ([#1093](https://github.com/team-reflect/reflect-open/issues/1093)) ([7716e75](https://github.com/team-reflect/reflect-open/commit/7716e7505ce9456d6b6659ce4364d9ec6452dfc1))
* update meowdown to ^0.65.4 ([#1107](https://github.com/team-reflect/reflect-open/issues/1107)) ([692dc81](https://github.com/team-reflect/reflect-open/commit/692dc8170cc839c5a92464af288271f722fd0af0))

## [0.9.1-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.9.1-beta...v0.9.1-beta.1) (2026-08-14)


### Bug Fixes

* keep conflicted notes protected ([#1108](https://github.com/team-reflect/reflect-open/issues/1108)) ([92118b7](https://github.com/team-reflect/reflect-open/commit/92118b7163f440bb67c8c19974b90b4538aa6534))
* make the `sk-demo` review key cover AI chat and prompts ([#1109](https://github.com/team-reflect/reflect-open/issues/1109)) ([baa7a93](https://github.com/team-reflect/reflect-open/commit/baa7a93f978af185f90deeae5dc6407afa3465d9))
* **mobile:** raise the minimum iOS version to 16 ([#1110](https://github.com/team-reflect/reflect-open/issues/1110)) ([7dd695a](https://github.com/team-reflect/reflect-open/commit/7dd695a5ec8e96c904cade27ff20ab97ce4f20ff))
* update meowdown to ^0.65.2 ([#1102](https://github.com/team-reflect/reflect-open/issues/1102)) ([4f495e2](https://github.com/team-reflect/reflect-open/commit/4f495e264c553e87f5fb3e11ea62b711faf6fe3b))

## [0.9.1-beta](https://github.com/team-reflect/reflect-open/compare/v0.9.0...v0.9.1-beta) (2026-08-12)


### Bug Fixes

* **mobile:** add member paywall button ([#1097](https://github.com/team-reflect/reflect-open/issues/1097)) ([f7aa0a6](https://github.com/team-reflect/reflect-open/commit/f7aa0a67d59375cd52b822ee62f73d60fc6399e8))

## [0.9.0-beta.8](https://github.com/team-reflect/reflect-open/compare/v0.9.0-beta.7...v0.9.0-beta.8) (2026-08-10)


### Bug Fixes

* pick up iCloud note changes that arrive while the Mac sleeps ([#1076](https://github.com/team-reflect/reflect-open/issues/1076)) ([0bc7f6a](https://github.com/team-reflect/reflect-open/commit/0bc7f6a38cc2564def66b8d5e6adba97045634fa))
* pick up Mac note edits after the iOS app returns from background ([#1084](https://github.com/team-reflect/reflect-open/issues/1084)) ([a3d4b5a](https://github.com/team-reflect/reflect-open/commit/a3d4b5a761819164cc8d4c0e18865bb1049e8b84))
* update meowdown to ^0.65.1 ([#1078](https://github.com/team-reflect/reflect-open/issues/1078)) ([d09409b](https://github.com/team-reflect/reflect-open/commit/d09409b6eed14a793ddcaacf0312c7821f02590d))

## [0.9.0-beta.7](https://github.com/team-reflect/reflect-open/compare/v0.9.0-beta.6...v0.9.0-beta.7) (2026-08-10)


### Bug Fixes

* **ios:** fix TestFlight archive re-signing ([#1090](https://github.com/team-reflect/reflect-open/issues/1090)) ([e04046f](https://github.com/team-reflect/reflect-open/commit/e04046feab47663e06646a865a675a066e44b050))

## [0.9.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.9.0-beta.5...v0.9.0-beta.6) (2026-08-10)


### Features

* **mobile:** add iOS subscription ([#1086](https://github.com/team-reflect/reflect-open/issues/1086)) ([3e8a8df](https://github.com/team-reflect/reflect-open/commit/3e8a8dfabe4190d8856631dbb0125e08774ab3c4))


### Bug Fixes

* capture titles and descriptions from oversized pages ([#1081](https://github.com/team-reflect/reflect-open/issues/1081)) ([1d48916](https://github.com/team-reflect/reflect-open/commit/1d48916fd9279bf69ee5f13450d89707ffb4cba5))
* capture YouTube video titles via oEmbed ([#1087](https://github.com/team-reflect/reflect-open/issues/1087)) ([c0031ae](https://github.com/team-reflect/reflect-open/commit/c0031aebb65854a8e2c14f3c0da281b4ad51e10b))
* stop AI enrichment from inventing titles for captured links ([#1085](https://github.com/team-reflect/reflect-open/issues/1085)) ([5fb921e](https://github.com/team-reflect/reflect-open/commit/5fb921ed0d03e26d74dd4b6a9a18a41c8786d371))

## [0.9.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.9.0-beta.4...v0.9.0-beta.5) (2026-08-09)


### Bug Fixes

* press `Mod-Enter` on a selected backlink opens it in a new window ([#1071](https://github.com/team-reflect/reflect-open/issues/1071)) ([42e4cf6](https://github.com/team-reflect/reflect-open/commit/42e4cf641ff7c8be5918c853da959ba61961d559))

## [0.9.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.8.1-beta.4...v0.9.0-beta.4) (2026-08-09)


### Features

* add "Copy note path" keyboard shortcut ([#1069](https://github.com/team-reflect/reflect-open/issues/1069)) ([fec1851](https://github.com/team-reflect/reflect-open/commit/fec18517886d735ebdf81a7a26265e4674d6fb2d))

## [0.8.1-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.8.1-beta.3...v0.8.1-beta.4) (2026-08-07)


### Bug Fixes

* reveal chat copy action on response hover ([#1061](https://github.com/team-reflect/reflect-open/issues/1061)) ([b00d23d](https://github.com/team-reflect/reflect-open/commit/b00d23d8bf9bc9648ca1a23e4f5320d9ce9c2938))

## [0.8.1-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.8.1-beta.2...v0.8.1-beta.3) (2026-08-06)


### Bug Fixes

* **ios:** stop `nm` dSYM output from overflowing `execFileSync` maxBuffer ([#1053](https://github.com/team-reflect/reflect-open/issues/1053)) ([b6905f3](https://github.com/team-reflect/reflect-open/commit/b6905f35a686f01314882f11e70091cef4e6f685))
* resolve wiki links whose titles contain `:` or `/` ([#1039](https://github.com/team-reflect/reflect-open/issues/1039)) ([db7d843](https://github.com/team-reflect/reflect-open/commit/db7d843dc9cd0394f1306f70683ee73b85feaeda))

## [0.8.1-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.8.1-beta.1...v0.8.1-beta.2) (2026-08-06)


### Bug Fixes

* **ios:** check the native diagnostics entry point in the dSYM ([#1045](https://github.com/team-reflect/reflect-open/issues/1045)) ([8ddb4b0](https://github.com/team-reflect/reflect-open/commit/8ddb4b04fcbaab12f184c1761431851f5dc02d30))

## [0.8.1-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.8.1-beta...v0.8.1-beta.1) (2026-08-06)


### Bug Fixes

* **mobile:** create and edit AI prompts in Settings ([#1035](https://github.com/team-reflect/reflect-open/issues/1035)) ([f273114](https://github.com/team-reflect/reflect-open/commit/f273114e2ae0660c0fe9f88079f076d2768434b8))
* open any attachment file type from its pill ([#1040](https://github.com/team-reflect/reflect-open/issues/1040)) ([dcafc0c](https://github.com/team-reflect/reflect-open/commit/dcafc0cbbf57d3d22b4757d06c738b008dfab83b))
* update meowdown to ^0.64.2 ([#1037](https://github.com/team-reflect/reflect-open/issues/1037)) ([6b0949c](https://github.com/team-reflect/reflect-open/commit/6b0949c1f0530e9d7dad69632d2f4bf0068495a4))
* update meowdown to ^0.64.3 ([#1042](https://github.com/team-reflect/reflect-open/issues/1042)) ([91fd16e](https://github.com/team-reflect/reflect-open/commit/91fd16edd50e6150155095a54daea262d8c3cd8f))

## [0.8.1-beta](https://github.com/team-reflect/reflect-open/compare/v0.8.0...v0.8.1-beta) (2026-08-05)


### Bug Fixes

* **desktop:** resync today's date after system sleep ([#1032](https://github.com/team-reflect/reflect-open/issues/1032)) ([366b4cd](https://github.com/team-reflect/reflect-open/commit/366b4cd17e1fa9ac200757caf371ba326fa57419))

## [0.8.0-beta.8](https://github.com/team-reflect/reflect-open/compare/v0.8.0-beta.7...v0.8.0-beta.8) (2026-08-04)


### Bug Fixes

* update meowdown to ^0.64.1 ([#1030](https://github.com/team-reflect/reflect-open/issues/1030)) ([4f9af9a](https://github.com/team-reflect/reflect-open/commit/4f9af9a6bb1ee81f37486610089568a5b83a9205))

## [0.8.0-beta.7](https://github.com/team-reflect/reflect-open/compare/v0.8.0-beta.6...v0.8.0-beta.7) (2026-08-03)


### Features

* copy an AI chat reply to the clipboard ([#1016](https://github.com/team-reflect/reflect-open/issues/1016)) ([83c4d84](https://github.com/team-reflect/reflect-open/commit/83c4d84a08bb27c0ee3958ec6dd56977a54fa7e3))


### Bug Fixes

* **desktop:** eliminate white flash on window startup ([#882](https://github.com/team-reflect/reflect-open/issues/882)) ([e83cd86](https://github.com/team-reflect/reflect-open/commit/e83cd86a62179212dc2c30a1c5f210e8131c00f7))
* update meowdown to ^0.64.0 ([#1027](https://github.com/team-reflect/reflect-open/issues/1027)) ([45a3b39](https://github.com/team-reflect/reflect-open/commit/45a3b39203dc6e99c22da186d294c804909d3f9e))

## [0.8.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.8.0-beta.5...v0.8.0-beta.6) (2026-08-01)


### Bug Fixes

* **ios:** switch Sentry to the dynamic SPM product so TestFlight uploads pass ([#1018](https://github.com/team-reflect/reflect-open/issues/1018)) ([4658424](https://github.com/team-reflect/reflect-open/commit/4658424437255750df9dff34d4d8bd564851fa31))

## [0.8.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.8.0-beta.4...v0.8.0-beta.5) (2026-08-01)


### Bug Fixes

* compute "Similar notes" once per note per session instead of on every index change ([#1017](https://github.com/team-reflect/reflect-open/issues/1017)) ([a433408](https://github.com/team-reflect/reflect-open/commit/a4334089c4cc00e6d4217e882d87d6bfe04ab73c))
* cut iCloud sync's battery cost on large graphs ([#963](https://github.com/team-reflect/reflect-open/issues/963)) ([a81deef](https://github.com/team-reflect/reflect-open/commit/a81deefc47f25b8e9a330002f33701929b8fef0f))
* **ios:** remove redundant whole-graph work on every iCloud open ([#1010](https://github.com/team-reflect/reflect-open/issues/1010)) ([81ebd9a](https://github.com/team-reflect/reflect-open/commit/81ebd9ac97a0da53040c30671a5979693fbd51b5))
* **ios:** stop the brief input freeze right after the app opens ([#1009](https://github.com/team-reflect/reflect-open/issues/1009)) ([93f7a5f](https://github.com/team-reflect/reflect-open/commit/93f7a5f76ecf3790d8d687402c9d99d60423a5eb))
* reduce battery drain from mobile scrolling and idle polling ([#962](https://github.com/team-reflect/reflect-open/issues/962)) ([cc5e3eb](https://github.com/team-reflect/reflect-open/commit/cc5e3ebaaeaa0d0fd68adc3e93a74cd340de96e2))
* reduce CPU usage at app startup ([#1008](https://github.com/team-reflect/reflect-open/issues/1008)) ([eac6258](https://github.com/team-reflect/reflect-open/commit/eac6258adad850a40abaf29a13a83f3302cbbaec))

## [0.8.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.8.0-beta.3...v0.8.0-beta.4) (2026-08-01)


### Bug Fixes

* symbolicate native iOS crashes from TestFlight builds ([#1012](https://github.com/team-reflect/reflect-open/issues/1012)) ([08b1ca1](https://github.com/team-reflect/reflect-open/commit/08b1ca1f6deb84dbe5bb91b34bb0274c39f0c46b))

## [0.8.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.8.0-beta.2...v0.8.0-beta.3) (2026-07-31)


### Features

* **mobile:** add an image button to the keyboard toolbar ([#1001](https://github.com/team-reflect/reflect-open/issues/1001)) ([afceb0b](https://github.com/team-reflect/reflect-open/commit/afceb0be58bb61e51431bcb52e3f7f4df54edd6b))


### Bug Fixes

* update meowdown to ^0.63.1 ([#1005](https://github.com/team-reflect/reflect-open/issues/1005)) ([0491123](https://github.com/team-reflect/reflect-open/commit/0491123f21596fbda50be71f5803c41a9f7d5feb))

## [0.8.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.8.0-beta.1...v0.8.0-beta.2) (2026-07-30)


### Features

* support OpenAI-compatible AI providers ([#996](https://github.com/team-reflect/reflect-open/issues/996)) ([2ff6ce3](https://github.com/team-reflect/reflect-open/commit/2ff6ce3f6e1825819492772d6c1f1593d501fc87))

## [0.8.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.8.0-beta...v0.8.0-beta.1) (2026-07-30)


### Features

* cycle mobile editor list style ([#990](https://github.com/team-reflect/reflect-open/issues/990)) ([185a021](https://github.com/team-reflect/reflect-open/commit/185a021d74989ccffe4778aad318b389e9ddaa4d))

## [0.8.0-beta](https://github.com/team-reflect/reflect-open/compare/v0.7.0...v0.8.0-beta) (2026-07-29)


### Features

* add a checkbox text-capture kind and drain task as a round task ([#982](https://github.com/team-reflect/reflect-open/issues/982)) ([4aa6c0b](https://github.com/team-reflect/reflect-open/commit/4aa6c0b7d0d4acc9541fb2a2ed988e95f604ceb0))


### Bug Fixes

* **desktop:** keep daily notes around mounted ([#986](https://github.com/team-reflect/reflect-open/issues/986)) ([7e6efb5](https://github.com/team-reflect/reflect-open/commit/7e6efb5a0ae025d04002f4ab31d7158dc9d11851))
* update meowdown to ^0.60.0 ([#979](https://github.com/team-reflect/reflect-open/issues/979)) ([0abd282](https://github.com/team-reflect/reflect-open/commit/0abd282a44725ed0568cb6ddec73ee17f2105390))

## [0.7.0-beta.22](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.21...v0.7.0-beta.22) (2026-07-27)


### Features

* support meeting-length audio memos via segmented recording ([#971](https://github.com/team-reflect/reflect-open/issues/971)) ([eabed7b](https://github.com/team-reflect/reflect-open/commit/eabed7b40858929de61f863aef460122c2a5a1f9))

## [0.7.0-beta.21](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.20...v0.7.0-beta.21) (2026-07-27)


### Bug Fixes

* shrink the day carousel's slide belt ([#964](https://github.com/team-reflect/reflect-open/issues/964)) ([37de1d0](https://github.com/team-reflect/reflect-open/commit/37de1d094715c68963598e2cd3691df2c6b164e8))
* update meowdown to ^0.59.1 ([#974](https://github.com/team-reflect/reflect-open/issues/974)) ([b0b8cb1](https://github.com/team-reflect/reflect-open/commit/b0b8cb1be1ee15e5d91838f175542336c3c1ac1a))

## [0.7.0-beta.20](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.19...v0.7.0-beta.20) (2026-07-27)


### Features

* resolve vault links and attachments ([#956](https://github.com/team-reflect/reflect-open/issues/956)) ([37978c5](https://github.com/team-reflect/reflect-open/commit/37978c597057c7c4448d0db86890a6f850bd3156))


### Bug Fixes

* prevent Enter from sending during IME composition ([#965](https://github.com/team-reflect/reflect-open/issues/965)) ([0e4658b](https://github.com/team-reflect/reflect-open/commit/0e4658b87c9f3d7b957441973ebb1b3083f73afb))

## [0.7.0-beta.19](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.18...v0.7.0-beta.19) (2026-07-26)


### Features

* find text within notes ([#955](https://github.com/team-reflect/reflect-open/issues/955)) ([22fda1b](https://github.com/team-reflect/reflect-open/commit/22fda1bf5b85d045bc286de55f45a1f883a7a0cd))


### Bug Fixes

* keep automatic daily entries in their lists ([#940](https://github.com/team-reflect/reflect-open/issues/940)) ([48ba8c2](https://github.com/team-reflect/reflect-open/commit/48ba8c2ae7a9d15bbb7d83d7929dddb4a351edfb))
* keep note history when a graph's GitHub backup is signed out ([#950](https://github.com/team-reflect/reflect-open/issues/950)) ([8f1e475](https://github.com/team-reflect/reflect-open/commit/8f1e4758b72cf18268697a217ec18f12b8d10d7a))
* reduce mobile week-row note dot to 50% opacity ([#951](https://github.com/team-reflect/reflect-open/issues/951)) ([4c359b6](https://github.com/team-reflect/reflect-open/commit/4c359b6f405590e9347d581e66031b2da2a18e88))
* update meowdown to ^0.58.3 ([#948](https://github.com/team-reflect/reflect-open/issues/948)) ([97c50d6](https://github.com/team-reflect/reflect-open/commit/97c50d6f4a84c9871fd2442667a13eefa8d52dfe))

## [0.7.0-beta.18](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.17...v0.7.0-beta.18) (2026-07-24)


### Bug Fixes

* sync stable backlink labels when notes are retitled ([#943](https://github.com/team-reflect/reflect-open/issues/943)) ([4e04603](https://github.com/team-reflect/reflect-open/commit/4e04603a645bfba1d8a4f96e087aaad79667b684))

## [0.7.0-beta.17](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.16...v0.7.0-beta.17) (2026-07-24)


### Features

* allow GitHub sign-out with no connected graph ([#945](https://github.com/team-reflect/reflect-open/issues/945)) ([d0638e9](https://github.com/team-reflect/reflect-open/commit/d0638e9fa7fdeed350730e2a2d995d9edd9174c3))


### Bug Fixes

* reuse person notes by contact email ([#931](https://github.com/team-reflect/reflect-open/issues/931)) ([75c26ee](https://github.com/team-reflect/reflect-open/commit/75c26ee56bbbddbe1c814916445ea0a695ea260b))
* soften iOS calendar note markers ([#941](https://github.com/team-reflect/reflect-open/issues/941)) ([ed2e6c4](https://github.com/team-reflect/reflect-open/commit/ed2e6c46c64127f68a3ca78083a6602bede8cf8b))
* update meowdown to ^0.58.0 ([#934](https://github.com/team-reflect/reflect-open/issues/934)) ([a23f257](https://github.com/team-reflect/reflect-open/commit/a23f2572a75449c866620ab776e83234f50ad001))
* update meowdown to ^0.58.1 ([#935](https://github.com/team-reflect/reflect-open/issues/935)) ([fdf422e](https://github.com/team-reflect/reflect-open/commit/fdf422ec2079552473d4d71d8010d4d7938de9d4))

## [0.7.0-beta.16](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.15...v0.7.0-beta.16) (2026-07-23)


### Features

* attach Apple link previews to URL-only captures ([#929](https://github.com/team-reflect/reflect-open/issues/929)) ([3eb6113](https://github.com/team-reflect/reflect-open/commit/3eb6113b615948e506120fa2b6abbd69d11674d4))

## [0.7.0-beta.15](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.14...v0.7.0-beta.15) (2026-07-23)


### Features

* adopt existing Markdown vaults in place ([#920](https://github.com/team-reflect/reflect-open/issues/920)) ([50962f3](https://github.com/team-reflect/reflect-open/commit/50962f3598b29a184ec2077ae1149a9e875704d1))
* show daily note markers in iOS calendar ([#928](https://github.com/team-reflect/reflect-open/issues/928)) ([16ce9a3](https://github.com/team-reflect/reflect-open/commit/16ce9a3dbae539f93ae731f0a046c6b70f215379))


### Bug Fixes

* add Paste and Match Style (Cmd+Shift+V) to the macOS Edit menu ([#905](https://github.com/team-reflect/reflect-open/issues/905)) ([8be94e0](https://github.com/team-reflect/reflect-open/commit/8be94e0d332482419738c2203a70796cb4d8cc0e))
* handle iCloud dataless files ([#896](https://github.com/team-reflect/reflect-open/issues/896)) ([695ed24](https://github.com/team-reflect/reflect-open/commit/695ed24d144170b146823ec5f84b56fa86826ffc))
* keep long AI prompts within the dialog ([#930](https://github.com/team-reflect/reflect-open/issues/930)) ([645d0e2](https://github.com/team-reflect/reflect-open/commit/645d0e20b5fe67c958066d099d010d052ea2ce62))
* update meowdown to ^0.57.0 ([#907](https://github.com/team-reflect/reflect-open/issues/907)) ([cedba83](https://github.com/team-reflect/reflect-open/commit/cedba83c5dbc5ce89134f4b39967430a170878ad))
* update meowdown to ^0.57.1 ([#921](https://github.com/team-reflect/reflect-open/issues/921)) ([5d8323f](https://github.com/team-reflect/reflect-open/commit/5d8323fda418724803de01f1c7e64559e584588a))
* update meowdown to ^0.57.2 ([#925](https://github.com/team-reflect/reflect-open/issues/925)) ([7c5bed8](https://github.com/team-reflect/reflect-open/commit/7c5bed8aa3189bae849147975ad65ad3f0d9dbdd))

## [0.7.0-beta.14](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.13...v0.7.0-beta.14) (2026-07-21)


### Bug Fixes

* expand collapsed list items in backlink snippets ([#906](https://github.com/team-reflect/reflect-open/issues/906)) ([c397551](https://github.com/team-reflect/reflect-open/commit/c3975518ab6d4e92d9d88716be51ac2b993b1132))

## [0.7.0-beta.13](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.12...v0.7.0-beta.13) (2026-07-21)


### Bug Fixes

* accept Anthropic API keys from orgs that disallow browser CORS requests ([#879](https://github.com/team-reflect/reflect-open/issues/879)) ([15b6f13](https://github.com/team-reflect/reflect-open/commit/15b6f13a21d9bb2e097db57138c31b0e766448db))
* clicking a daily note's date heading focuses the note ([#904](https://github.com/team-reflect/reflect-open/issues/904)) ([2cbe463](https://github.com/team-reflect/reflect-open/commit/2cbe463e5302e9eca8282947eade40f7de5ab7df))
* make page breaks visible in the editor ([#850](https://github.com/team-reflect/reflect-open/issues/850)) ([2a48e03](https://github.com/team-reflect/reflect-open/commit/2a48e033ca5adfc4ef66126e559fe87f1ff46304))
* preserve safe editor transform diagnostics ([#851](https://github.com/team-reflect/reflect-open/issues/851)) ([628c2c7](https://github.com/team-reflect/reflect-open/commit/628c2c7077cefe0dcf08add03dd955b915e06533))
* show tagged daily notes in all notes ([#897](https://github.com/team-reflect/reflect-open/issues/897)) ([0fa6db0](https://github.com/team-reflect/reflect-open/commit/0fa6db01261c836f6d5c932e0407e52a1c9515fc))

## [0.7.0-beta.12](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.11...v0.7.0-beta.12) (2026-07-19)


### Features

* **mobile:** add AI provider consent block ([#891](https://github.com/team-reflect/reflect-open/issues/891)) ([595a215](https://github.com/team-reflect/reflect-open/commit/595a2157d920cba258a93180c2bc44e22188efe4))


### Bug Fixes

* fetch link previews like a normal browser request ([#886](https://github.com/team-reflect/reflect-open/issues/886)) ([cab03fb](https://github.com/team-reflect/reflect-open/commit/cab03fb324984d88dfb72a553e767a8db615e5ee))
* update meowdown to ^0.55.1 ([#865](https://github.com/team-reflect/reflect-open/issues/865)) ([71e2fe9](https://github.com/team-reflect/reflect-open/commit/71e2fe90f29db3372020dfec317b2c9d384b0d6e))

## [0.7.0-beta.11](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.10...v0.7.0-beta.11) (2026-07-18)


### Bug Fixes

* retry rate-limited link previews and clean up share-sheet titles ([#884](https://github.com/team-reflect/reflect-open/issues/884)) ([dfb6d29](https://github.com/team-reflect/reflect-open/commit/dfb6d29d3d76a1de088016f290cc8966da69bdfc))

## [0.7.0-beta.10](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.9...v0.7.0-beta.10) (2026-07-17)


### Bug Fixes

* enrich shared links before AI finishes ([#877](https://github.com/team-reflect/reflect-open/issues/877)) ([74a137b](https://github.com/team-reflect/reflect-open/commit/74a137b90e23c9d56b24aa6ee4caf9ca8acd24a9))

## [0.7.0-beta.9](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.8...v0.7.0-beta.9) (2026-07-17)


### Features

* format audio transcriptions automatically ([#873](https://github.com/team-reflect/reflect-open/issues/873)) ([c994a2e](https://github.com/team-reflect/reflect-open/commit/c994a2ee2d803a1b751303c67aacac6e2dfb6a4e))


### Bug Fixes

* enrich URL-only mobile link captures ([#872](https://github.com/team-reflect/reflect-open/issues/872)) ([88f163b](https://github.com/team-reflect/reflect-open/commit/88f163bb679d84d267c0005d2ad04323034e61a4))

## [0.7.0-beta.8](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.7...v0.7.0-beta.8) (2026-07-17)


### Bug Fixes

* allow linking notes whose titles contain wikilinks ([#864](https://github.com/team-reflect/reflect-open/issues/864)) ([8332444](https://github.com/team-reflect/reflect-open/commit/8332444f3242f6c68ee42cbbcdb11740378d41f2))
* preserve note aliases in links and backlinks ([#861](https://github.com/team-reflect/reflect-open/issues/861)) ([cb1a3dc](https://github.com/team-reflect/reflect-open/commit/cb1a3dc48945c486042b28555579b11ded5a2d4f))

## [0.7.0-beta.7](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.6...v0.7.0-beta.7) (2026-07-16)


### Bug Fixes

* update meowdown to ^0.52.2 ([#853](https://github.com/team-reflect/reflect-open/issues/853)) ([49546ee](https://github.com/team-reflect/reflect-open/commit/49546ee1bb7bb636e0cbcdf70863bdeb325600f9))

## [0.7.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.5...v0.7.0-beta.6) (2026-07-16)


### Bug Fixes

* prevent macOS iCloud launch crashes ([#846](https://github.com/team-reflect/reflect-open/issues/846)) ([df42bd8](https://github.com/team-reflect/reflect-open/commit/df42bd80c3759fac526fe729a0a59f3eaae9f4bc))
* update meowdown to ^0.52.1 ([#847](https://github.com/team-reflect/reflect-open/issues/847)) ([aee87be](https://github.com/team-reflect/reflect-open/commit/aee87bebbe91a5495949e900644958e8fad6335c))

## [0.7.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.4...v0.7.0-beta.5) (2026-07-16)


### Features

* add a smooth caret animation setting ([#840](https://github.com/team-reflect/reflect-open/issues/840)) ([bc1f201](https://github.com/team-reflect/reflect-open/commit/bc1f2012476cd82f7f2ef6d4294bcccca968af28))
* render Mermaid code blocks ([#841](https://github.com/team-reflect/reflect-open/issues/841)) ([a7b7c8d](https://github.com/team-reflect/reflect-open/commit/a7b7c8dd3d320d87d7c48ed2e905be08aee6030c))


### Bug Fixes

* update meowdown to ^0.51.0 ([#837](https://github.com/team-reflect/reflect-open/issues/837)) ([41b6a85](https://github.com/team-reflect/reflect-open/commit/41b6a8507fcc7e03496fbeb7afd75e5eec546c74))

## [0.7.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.3...v0.7.0-beta.4) (2026-07-16)


### Bug Fixes

* rename GitHub backup to GitHub sync in settings ([#830](https://github.com/team-reflect/reflect-open/issues/830)) ([69a3a29](https://github.com/team-reflect/reflect-open/commit/69a3a29817668275261b7b967b62576571b26955))

## [0.7.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.7.0-beta.2...v0.7.0-beta.3) (2026-07-15)


### Bug Fixes

* let the Mac close button hide the app ([#811](https://github.com/team-reflect/reflect-open/issues/811)) ([df0e6fa](https://github.com/team-reflect/reflect-open/commit/df0e6fa7a7fbffd491f6386b439952589f6b8ef0))

## [0.7.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.6.1-beta.2...v0.7.0-beta.2) (2026-07-15)


### Features

* configure AI chat system prompts ([#775](https://github.com/team-reflect/reflect-open/issues/775)) ([091519d](https://github.com/team-reflect/reflect-open/commit/091519d926148afe996997934f459b4e8251daf7))


### Bug Fixes

* allow changing AI provider default models ([#810](https://github.com/team-reflect/reflect-open/issues/810)) ([554bdea](https://github.com/team-reflect/reflect-open/commit/554bdeade18031744af8207870d079c895c2438a))
* keep app running when closing Mac window ([#808](https://github.com/team-reflect/reflect-open/issues/808)) ([e98f4d3](https://github.com/team-reflect/reflect-open/commit/e98f4d36dae621e182cf92f25b443e18bbfea321))

## [0.6.1-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.6.1-beta.1...v0.6.1-beta.2) (2026-07-14)


### Bug Fixes

* update meowdown to ^0.50.0 ([#798](https://github.com/team-reflect/reflect-open/issues/798)) ([559de5c](https://github.com/team-reflect/reflect-open/commit/559de5cf98800228c8e149cc78d252546cd345fb))

## [0.6.1-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.6.1-beta...v0.6.1-beta.1) (2026-07-14)


### Bug Fixes

* update meowdown to ^0.49.0 ([#796](https://github.com/team-reflect/reflect-open/issues/796)) ([2d1f91a](https://github.com/team-reflect/reflect-open/commit/2d1f91ad218e10fff5c7dd26a0911e8f34f5a655))

## [0.6.1-beta](https://github.com/team-reflect/reflect-open/compare/v0.6.0...v0.6.1-beta) (2026-07-14)


### Bug Fixes

* capture iOS audio memos from Bluetooth headsets ([#789](https://github.com/team-reflect/reflect-open/issues/789)) ([8a4e2ea](https://github.com/team-reflect/reflect-open/commit/8a4e2eaa6f04283c3a1669893b45e1d5655f64a2))

## [0.6.0-beta.17](https://github.com/team-reflect/reflect-open/compare/v0.6.0-beta.16...v0.6.0-beta.17) (2026-07-13)


### Bug Fixes

* complete releases after GitHub visibility delays ([#783](https://github.com/team-reflect/reflect-open/issues/783)) ([a3e913d](https://github.com/team-reflect/reflect-open/commit/a3e913d3e46f0c49a191bcf68b1cc2d97a6fb593))

## [0.6.0-beta.16](https://github.com/team-reflect/reflect-open/compare/v0.6.0-beta.15...v0.6.0-beta.16) (2026-07-13)


### Bug Fixes

* keep Apple Silicon releases Xcode-compatible ([a1c17ad](https://github.com/team-reflect/reflect-open/commit/a1c17ad2fa3fb916b719322cf6f9648555157627))

## [0.6.0-beta.15](https://github.com/team-reflect/reflect-open/compare/v0.6.0-beta.14...v0.6.0-beta.15) (2026-07-13)


### Bug Fixes

* find draft GitHub releases ([c2fc801](https://github.com/team-reflect/reflect-open/commit/c2fc801178212fa1ae5240b7012165418b225fd5))

## [0.6.0-beta.14](https://github.com/team-reflect/reflect-open/compare/v0.6.0-beta.13...v0.6.0-beta.14) (2026-07-13)


### Features

* add clear actions to mobile search fields ([#773](https://github.com/team-reflect/reflect-open/issues/773)) ([bf041b1](https://github.com/team-reflect/reflect-open/commit/bf041b177298b760689a8fd9c83ddcbcf036ace3))


### Bug Fixes

* keep macOS installer links current ([#776](https://github.com/team-reflect/reflect-open/issues/776)) ([fa0095a](https://github.com/team-reflect/reflect-open/commit/fa0095a69c4b3f0a89201183933f5abb3f717d57))

## [0.6.0-beta.13](https://github.com/team-reflect/reflect-open/compare/v0.6.0-beta.12...v0.6.0-beta.13) (2026-07-12)


### Bug Fixes

* polish the backlink hover preview card design ([#771](https://github.com/team-reflect/reflect-open/issues/771)) ([0fceefe](https://github.com/team-reflect/reflect-open/commit/0fceefe1b79963305979871c5b506a7455037fe3))
* update meowdown to ^0.47.0 ([#770](https://github.com/team-reflect/reflect-open/issues/770)) ([1369af4](https://github.com/team-reflect/reflect-open/commit/1369af4ba8be3f6bf9f21a696c3eb6454b358bbd))

## [0.6.0-beta.12](https://github.com/team-reflect/reflect-open/compare/v0.6.0-beta.11...v0.6.0-beta.12) (2026-07-12)


### Features

* add backlink hover previews ([#768](https://github.com/team-reflect/reflect-open/issues/768)) ([16c8b4f](https://github.com/team-reflect/reflect-open/commit/16c8b4f7b8a5d952391f76a174431b6707604406))


### Bug Fixes

* keep notes with many backlinks responsive ([#767](https://github.com/team-reflect/reflect-open/issues/767)) ([4ec5a69](https://github.com/team-reflect/reflect-open/commit/4ec5a694001c7023182a06653c30febdd274465f))
* **mobile:** show task context grouping ([#769](https://github.com/team-reflect/reflect-open/issues/769)) ([072f3f6](https://github.com/team-reflect/reflect-open/commit/072f3f6519fac652b5bb16a3d7beb7bf97a13f2a))
* update meowdown to ^0.45.1 ([#759](https://github.com/team-reflect/reflect-open/issues/759)) ([6e0f159](https://github.com/team-reflect/reflect-open/commit/6e0f1593236dffcf3b8302cd898e4903c72a4762))
* update meowdown to ^0.46.0 ([#766](https://github.com/team-reflect/reflect-open/issues/766)) ([a2edb38](https://github.com/team-reflect/reflect-open/commit/a2edb38deb2547df8566f378d4ffd62ee671609b))

## [0.6.0-beta.11](https://github.com/team-reflect/reflect-open/compare/v0.6.0-beta.10...v0.6.0-beta.11) (2026-07-12)


### Features

* add Claude Sonnet 5 to AI chat ([#762](https://github.com/team-reflect/reflect-open/issues/762)) ([5e9f277](https://github.com/team-reflect/reflect-open/commit/5e9f277aa4db140b3a58e544d8072f9e2cb5cece))

## [0.6.0-beta.10](https://github.com/team-reflect/reflect-open/compare/v0.6.0-beta.9...v0.6.0-beta.10) (2026-07-12)


### Features

* add GPT-5.6 models to AI chat ([#760](https://github.com/team-reflect/reflect-open/issues/760)) ([7fd7826](https://github.com/team-reflect/reflect-open/commit/7fd782627c9408b6aaac04357b7cc5ab53a9cf2c))


### Bug Fixes

* **desktop:** soften the sidebar resize handle hover ([#753](https://github.com/team-reflect/reflect-open/issues/753)) ([9a3b3ad](https://github.com/team-reflect/reflect-open/commit/9a3b3ad510e6d29d7336a8a5f4a322aff4335391))
* scroll to the caret when it sits on a backlink ([#758](https://github.com/team-reflect/reflect-open/issues/758)) ([1b29144](https://github.com/team-reflect/reflect-open/commit/1b29144f1b981235fda47823738eba0c1e796472))

## [0.6.0-beta.9](https://github.com/team-reflect/reflect-open/compare/v0.6.0-beta.8...v0.6.0-beta.9) (2026-07-11)


### Features

* **desktop:** drag to resize the sidebar and context panel ([#751](https://github.com/team-reflect/reflect-open/issues/751)) ([1b448a2](https://github.com/team-reflect/reflect-open/commit/1b448a245dfa85a16ebf142c7fdf67007171837f))


### Bug Fixes

* backlink audio memos and links from daily notes ([#745](https://github.com/team-reflect/reflect-open/issues/745)) ([98eb22f](https://github.com/team-reflect/reflect-open/commit/98eb22f4eff8372b1d777836067c56940c7411a5))
* make sidebar toggling keyboard-first ([#749](https://github.com/team-reflect/reflect-open/issues/749)) ([276906e](https://github.com/team-reflect/reflect-open/commit/276906e01acba961d6fe334db39163f4806c7818))
* update meowdown to ^0.44.1 ([#743](https://github.com/team-reflect/reflect-open/issues/743)) ([d47005a](https://github.com/team-reflect/reflect-open/commit/d47005a55b16c256cd2906052132e0d8d7ce8e6b))

## [0.6.0-beta.8](https://github.com/team-reflect/reflect-open/compare/v0.6.0-beta.7...v0.6.0-beta.8) (2026-07-11)


### Features

* **desktop:** open note references in new windows ([#731](https://github.com/team-reflect/reflect-open/issues/731)) ([05432b8](https://github.com/team-reflect/reflect-open/commit/05432b81511ccd753b160d5a9c5cfcd144633a10))


### Bug Fixes

* harden cross-device title resolution ([#744](https://github.com/team-reflect/reflect-open/issues/744)) ([25edd7e](https://github.com/team-reflect/reflect-open/commit/25edd7ece954e2dadbc4421311f94783b04741d7))
* highlight note titles in mobile search ([#733](https://github.com/team-reflect/reflect-open/issues/733)) ([c0a2e03](https://github.com/team-reflect/reflect-open/commit/c0a2e03c6dff95bea1fe5ee0017ef2604c65ed31))
* keep Return-created tasks in their groups ([#727](https://github.com/team-reflect/reflect-open/issues/727)) ([ec47836](https://github.com/team-reflect/reflect-open/commit/ec47836975fdced5547310225a8c4183f31b4246))
* prevent emoji title loss and link duplicates ([#696](https://github.com/team-reflect/reflect-open/issues/696)) ([eeeb4de](https://github.com/team-reflect/reflect-open/commit/eeeb4de38676c0692fb07960a30f541e82aa843c))
* restore mobile checklist and task toolbar cycle ([#730](https://github.com/team-reflect/reflect-open/issues/730)) ([76e02b1](https://github.com/team-reflect/reflect-open/commit/76e02b17d82cc2b1d25c485fc10560d09c81dc32))

## [0.6.0-beta.7](https://github.com/team-reflect/reflect-open/compare/v0.6.0-beta.6...v0.6.0-beta.7) (2026-07-11)


### Bug Fixes

* **mobile:** show the Settings version without the prerelease tag ([#741](https://github.com/team-reflect/reflect-open/issues/741)) ([2d3f1d7](https://github.com/team-reflect/reflect-open/commit/2d3f1d7d23db1f1f6fecb0055ddc69f3ae7cf5eb))
* update meowdown to ^0.43.0 ([#737](https://github.com/team-reflect/reflect-open/issues/737)) ([fb1c6f6](https://github.com/team-reflect/reflect-open/commit/fb1c6f624e7fefaa3b36223abb1f4ada2ef0bca6))

## [0.6.0-beta.6](https://github.com/team-reflect/reflect-open/compare/v0.6.0-beta.5...v0.6.0-beta.6) (2026-07-11)


### Features

* add an App Review demo key for audio memo and mobile key-setup guidance ([#735](https://github.com/team-reflect/reflect-open/issues/735)) ([654f1a4](https://github.com/team-reflect/reflect-open/commit/654f1a440ef7f2126d7470bb64b2b9cddc2b781d))

## [0.6.0-beta.5](https://github.com/team-reflect/reflect-open/compare/v0.6.0-beta.4...v0.6.0-beta.5) (2026-07-10)


### Features

* add hybrid option to markdown syntax setting ([#340](https://github.com/team-reflect/reflect-open/issues/340)) ([1c6d1ae](https://github.com/team-reflect/reflect-open/commit/1c6d1ae7d9e1efdf1fc6bc9772c257c2a56f880c))
* add ISO date display option ([#424](https://github.com/team-reflect/reflect-open/issues/424)) ([6fb6de9](https://github.com/team-reflect/reflect-open/commit/6fb6de993888fc70cfc0cd87b6adc7094476a1e8))
* add OpenRouter AI provider ([#472](https://github.com/team-reflect/reflect-open/issues/472)) ([4ae1502](https://github.com/team-reflect/reflect-open/commit/4ae1502fc5ba8576518f0a07e8e95bd1a72f4a2b))
* adopt meowdown layered theme and simplify editor CSS overrides ([#442](https://github.com/team-reflect/reflect-open/issues/442)) ([a71134e](https://github.com/team-reflect/reflect-open/commit/a71134ea824cd1dddeca3fcb559dc3cf6cc41c27))
* AI menu and prompts on the editor selection ([#459](https://github.com/team-reflect/reflect-open/issues/459)) ([c67a650](https://github.com/team-reflect/reflect-open/commit/c67a650cdf8aa1a99c4b1f2df3d3991c6b83bc5d))
* Apple Calendar integration — events beside the daily note ([#454](https://github.com/team-reflect/reflect-open/issues/454)) ([cdd9a96](https://github.com/team-reflect/reflect-open/commit/cdd9a9671c57fdab12d0c37dc0bbabe2fb5e7c45))
* Apple Contacts integration ([#456](https://github.com/team-reflect/reflect-open/issues/456)) ([10a9f28](https://github.com/team-reflect/reflect-open/commit/10a9f287fe87114495f0d4cfcb1444cfcbb08fb4))
* **assets:** AI description files for images and PDFs (Plan 20) ([#257](https://github.com/team-reflect/reflect-open/issues/257)) ([148d54e](https://github.com/team-reflect/reflect-open/commit/148d54e7208503d1e221091baa1e8421a6966738))
* attendee autocomplete in the add-meeting dialog; Events below Note actions ([#489](https://github.com/team-reflect/reflect-open/issues/489)) ([b6145f4](https://github.com/team-reflect/reflect-open/commit/b6145f48fa72bf584d246878377e6bf9541b6197))
* **backlinks:** toggle task checkboxes in snippets through to the source note ([#608](https://github.com/team-reflect/reflect-open/issues/608)) ([0af0e9e](https://github.com/team-reflect/reflect-open/commit/0af0e9efd2be328a6cfd33109687c3a84a952fd7))
* **backup:** make "grant repo access" a first-class connect step ([#367](https://github.com/team-reflect/reflect-open/issues/367)) ([82230e7](https://github.com/team-reflect/reflect-open/commit/82230e70ae0cb415092329e82b972f0f556c4233))
* **chat:** let AI chat read asset descriptions via read_assets ([#630](https://github.com/team-reflect/reflect-open/issues/630)) ([88ba753](https://github.com/team-reflect/reflect-open/commit/88ba7534b948aa0107aad12c9f5086209e114d06))
* delete a graph to the trash from settings ([#524](https://github.com/team-reflect/reflect-open/issues/524)) ([2a373ec](https://github.com/team-reflect/reflect-open/commit/2a373ec8bf909438099f277e418da97601f5adad))
* **desktop:** ⌘-click a note link opens it in a new window ([#560](https://github.com/team-reflect/reflect-open/issues/560)) ([aa316a7](https://github.com/team-reflect/reflect-open/commit/aa316a76b27c5ca1749f4f6a7be12a45280e1bc3))
* **desktop:** color-coded conflict view with matching resolve buttons ([#601](https://github.com/team-reflect/reflect-open/issues/601)) ([2e457a2](https://github.com/team-reflect/reflect-open/commit/2e457a2009425e3a70496a41776182040b9893ca))
* **desktop:** download Firebase attachments during Reflect V1 import ([#602](https://github.com/team-reflect/reflect-open/issues/602)) ([6de1209](https://github.com/team-reflect/reflect-open/commit/6de120923d30ef70c11d013da876619fa614caa2))
* **desktop:** import Reflect V1 exports from settings ([#516](https://github.com/team-reflect/reflect-open/issues/516)) ([7e3a3ad](https://github.com/team-reflect/reflect-open/commit/7e3a3ad0324b56cbdf0aee68f82d675711d77a24))
* **desktop:** make Daily capture arrivals append at today's end ([#597](https://github.com/team-reflect/reflect-open/issues/597)) ([d6e887e](https://github.com/team-reflect/reflect-open/commit/d6e887e18fe2080834de1697c237855c56512a8a))
* **desktop:** open All Notes filtered by tag on `#tag` click ([#355](https://github.com/team-reflect/reflect-open/issues/355)) ([ab9870f](https://github.com/team-reflect/reflect-open/commit/ab9870f66323769af18d50092213431d6257bd57))
* **desktop:** open the selected note in a new window ([#723](https://github.com/team-reflect/reflect-open/issues/723)) ([cab2feb](https://github.com/team-reflect/reflect-open/commit/cab2feb7b3ef4ed0cbc57b1103d9f621f911826b))
* **desktop:** polish the graph chooser and mobile onboarding UX ([#525](https://github.com/team-reflect/reflect-open/issues/525)) ([c396ac7](https://github.com/team-reflect/reflect-open/commit/c396ac7237369f04d5e887c885db3db2eed0dc5e))
* **desktop:** press ArrowUp/ArrowDown to cross the editor boundary ([#397](https://github.com/team-reflect/reflect-open/issues/397)) ([d1b9c85](https://github.com/team-reflect/reflect-open/commit/d1b9c8544c78bd3b0c4d0aaeb57315585998c1b2))
* **editor:** enable meowdown block handle in notes ([#296](https://github.com/team-reflect/reflect-open/issues/296)) ([c70512f](https://github.com/team-reflect/reflect-open/commit/c70512fb360bb070d5f7f0aa17cdd871b896b19e))
* enforce the notes kind/daily_date invariant at the schema level ([#467](https://github.com/team-reflect/reflect-open/issues/467)) ([ab50744](https://github.com/team-reflect/reflect-open/commit/ab5074418de55081d4a8e46bb68e9ed29195dc75))
* file attachments — paste/drop/attach arbitrary files into notes ([#457](https://github.com/team-reflect/reflect-open/issues/457)) ([39511e6](https://github.com/team-reflect/reflect-open/commit/39511e6bafb9a5362bda8b5921b5122553f69a74))
* iCloud Drive sync — foundations, conflict resolution, and app wiring (Plan 21, Phases 0–4) ([#501](https://github.com/team-reflect/reflect-open/issues/501)) ([546b30b](https://github.com/team-reflect/reflect-open/commit/546b30bfaeed81dcfa923840566e1b56115c6aad))
* incoming-backlinks section on mobile note surfaces ([#482](https://github.com/team-reflect/reflect-open/issues/482)) ([5a2526e](https://github.com/team-reflect/reflect-open/commit/5a2526e4a295322dc6eccb63ab3f1f36166bcebf))
* integrate shadcn chat components ([#420](https://github.com/team-reflect/reflect-open/issues/420)) ([ab10e2c](https://github.com/team-reflect/reflect-open/commit/ab10e2c3bbef7b1350f92953c10bdf3f455cac61))
* **ios:** connect GitHub sync for the local graph ([#559](https://github.com/team-reflect/reflect-open/issues/559)) ([e07b23e](https://github.com/team-reflect/reflect-open/commit/e07b23e5e8e285b7a87a23191e52942a02d2a34b))
* **ios:** dedicated settings screen and iOS-style graph switcher ([#536](https://github.com/team-reflect/reflect-open/issues/536)) ([1ab482c](https://github.com/team-reflect/reflect-open/commit/1ab482cf0de2eb032675e9500b64a043aadd87dc))
* **ios:** land the daily double-tap caret at the end of today's note ([#557](https://github.com/team-reflect/reflect-open/issues/557)) ([23e1f97](https://github.com/team-reflect/reflect-open/commit/23e1f975d2a64df8f5f21ca4d5d9ce2f21c13c63))
* **ios:** markdown editor + add-flow autofocus in the task quick-edit sheet ([#547](https://github.com/team-reflect/reflect-open/issues/547)) ([355c7cc](https://github.com/team-reflect/reflect-open/commit/355c7ccca1e1787be0b81c2f69c86ba9cd7c9071))
* **ios:** save links from the share sheet (App Group capture inbox) ([#520](https://github.com/team-reflect/reflect-open/issues/520)) ([2996d6c](https://github.com/team-reflect/reflect-open/commit/2996d6c2b0086e40a46652f7ef41eb151c2f62d3))
* keep local Git history for graphs without a backup remote ([#610](https://github.com/team-reflect/reflect-open/issues/610)) ([19cfa73](https://github.com/team-reflect/reflect-open/commit/19cfa73eca7fa01b9cc954299db35d527aeb14c4))
* let ios create iCloud graphs ([#514](https://github.com/team-reflect/reflect-open/issues/514)) ([f282ab9](https://github.com/team-reflect/reflect-open/commit/f282ab9b0894be5717aad43264130be9043e7198))
* light impact haptics for mobile date and tab taps ([#479](https://github.com/team-reflect/reflect-open/issues/479)) ([abb83ff](https://github.com/team-reflect/reflect-open/commit/abb83ff08e8bb12b07a571df6912581f46a07ce6))
* mobile editor input hygiene, focus contract, and touch affordances ([#477](https://github.com/team-reflect/reflect-open/issues/477)) ([d2dd15c](https://github.com/team-reflect/reflect-open/commit/d2dd15cc0e3e251cfd66a3b93ff2f3b118c5f766))
* mobile sync slice — foreground cycles, background flush, live status (Plan 19 step 10) ([#483](https://github.com/team-reflect/reflect-open/issues/483)) ([b5e3969](https://github.com/team-reflect/reflect-open/commit/b5e3969c6803120ad070d7e16f574f68a23df436))
* **mobile:** All-tab double-tap focuses search, search key dismisses keyboard ([#627](https://github.com/team-reflect/reflect-open/issues/627)) ([51bf802](https://github.com/team-reflect/reflect-open/commit/51bf80255d0f88c34bd1d911826829d9a9143517))
* **mobile:** month picker sheet and rolling month title on the daily strip ([#585](https://github.com/team-reflect/reflect-open/issues/585)) ([e654c67](https://github.com/team-reflect/reflect-open/commit/e654c675d6138eb866f4c20b947b18c69271b149))
* **mobile:** port the AI chat to iOS as a Chat tab (Plan 23) ([#564](https://github.com/team-reflect/reflect-open/issues/564)) ([c2dee0a](https://github.com/team-reflect/reflect-open/commit/c2dee0a74810d537ad207bab1c3f3cab218a6817))
* **mobile:** slide the calendar strip's selection circle between days ([#587](https://github.com/team-reflect/reflect-open/issues/587)) ([07d5bd0](https://github.com/team-reflect/reflect-open/commit/07d5bd075f452341ba4762ef3a89e49256ce26e2))
* **mobile:** Tasks tab — desktop task data with a touch surface ([#518](https://github.com/team-reflect/reflect-open/issues/518)) ([554fecb](https://github.com/team-reflect/reflect-open/commit/554fecb0c70a2c681510ee45a1f8152a11e5fafa))
* native push/pop transitions and edge back-swipe for the mobile shell ([#485](https://github.com/team-reflect/reflect-open/issues/485)) ([ffb8231](https://github.com/team-reflect/reflect-open/commit/ffb8231b34db9ff3aa0b9daac7d7ec04fbb57c4e))
* note templates — templates/ folder, palette insertion, settings management ([#458](https://github.com/team-reflect/reflect-open/issues/458)) ([eff075f](https://github.com/team-reflect/reflect-open/commit/eff075fe2cd88072ac8434c63a5e4776a2b2a06c))
* **onboarding:** clarify first-run screen with new vs. v1 paths ([#376](https://github.com/team-reflect/reflect-open/issues/376)) ([d105542](https://github.com/team-reflect/reflect-open/commit/d105542d72e30cfe0b5847ea14a16ff212fbb5f0))
* one-click agent-skill install under Settings → Agents ([#523](https://github.com/team-reflect/reflect-open/issues/523)) ([c1b2685](https://github.com/team-reflect/reflect-open/commit/c1b26857cab6878bcbbc24fd49b57822a1a84664))
* pre-fill person notes from Apple Contacts when adding a meeting ([#468](https://github.com/team-reflect/reflect-open/issues/468)) ([6a7474d](https://github.com/team-reflect/reflect-open/commit/6a7474d1c20f4da5f33ef158cb96d42e21b5722f))
* reflect:// deep links — navigation, capture writes, copy deep link ([#455](https://github.com/team-reflect/reflect-open/issues/455)) ([f4f8b02](https://github.com/team-reflect/reflect-open/commit/f4f8b023d33a91e5401ea2bf29e56b9051f20381))
* render incoming backlink snippets as rich text ([#332](https://github.com/team-reflect/reflect-open/issues/332)) ([9a3a962](https://github.com/team-reflect/reflect-open/commit/9a3a962d68824ddb794b8b3628a9810c0bb0ed08))
* resolve meeting attendees by invite email ([#526](https://github.com/team-reflect/reflect-open/issues/526)) ([51542b5](https://github.com/team-reflect/reflect-open/commit/51542b59aad2c8ddc545a2bd72f9518969993594))
* route in-note reflect:// links through the in-app deep-link pipeline ([#473](https://github.com/team-reflect/reflect-open/issues/473)) ([a4e09de](https://github.com/team-reflect/reflect-open/commit/a4e09deea4e9fab2656688b832d2261aa8c8c460))
* **settings:** default editor text size to Small ([#371](https://github.com/team-reflect/reflect-open/issues/371)) ([36e97df](https://github.com/team-reflect/reflect-open/commit/36e97df438356ec0812a9674d0b7d506601deb43))
* show task toolbar counts as badges ([#436](https://github.com/team-reflect/reflect-open/issues/436)) ([e569251](https://github.com/team-reflect/reflect-open/commit/e56925136dbd28d37121b1f0f221b189fbf3bed1))
* trigger a release ([#705](https://github.com/team-reflect/reflect-open/issues/705)) ([955d9cc](https://github.com/team-reflect/reflect-open/commit/955d9ccf104e719952ff870465bf66d2f6e75ed6))
* update meowdown to 0.12.0 with image lightbox and link opening ([#270](https://github.com/team-reflect/reflect-open/issues/270)) ([cbe085d](https://github.com/team-reflect/reflect-open/commit/cbe085d77bd44daeac6f8a81858d9ceb68f14434))
* update meowdown to 0.13.0 ([#271](https://github.com/team-reflect/reflect-open/issues/271)) ([d201c60](https://github.com/team-reflect/reflect-open/commit/d201c6088ad304ef7de987459bef2cd5aa2dab0f))
* update meowdown to 0.14.0 ([#273](https://github.com/team-reflect/reflect-open/issues/273)) ([db7a773](https://github.com/team-reflect/reflect-open/commit/db7a773fb0b4f06729475ef5917254c73b7ffd2a))
* V1-parity filter badges and list polish for the mobile All tab ([#476](https://github.com/team-reflect/reflect-open/issues/476)) ([1ec2212](https://github.com/team-reflect/reflect-open/commit/1ec22122dde4916c9ea741016bbad90f8b53e3df))
* webview-drawn mobile formatting toolbar (Plan 19 decision 8) ([#507](https://github.com/team-reflect/reflect-open/issues/507)) ([5fa6c1c](https://github.com/team-reflect/reflect-open/commit/5fa6c1cbc91c08473dbaa78e10a6203cf0d02f2d))


### Bug Fixes

* add mobile editor gutter ([#492](https://github.com/team-reflect/reflect-open/issues/492)) ([0e77c75](https://github.com/team-reflect/reflect-open/commit/0e77c75da88d2e2db2e261b59f0c9536e3d3a520))
* add mobile tasks floating add button ([#540](https://github.com/team-reflect/reflect-open/issues/540)) ([e56fc27](https://github.com/team-reflect/reflect-open/commit/e56fc27ba60d9895461afa0a83f263c3c6408784))
* align all notes subject column ([#240](https://github.com/team-reflect/reflect-open/issues/240)) ([6159e6d](https://github.com/team-reflect/reflect-open/commit/6159e6de55bb1f580a71f5370fcdc7e0c1542948))
* align task source note links ([#725](https://github.com/team-reflect/reflect-open/issues/725)) ([6a4b324](https://github.com/team-reflect/reflect-open/commit/6a4b324f5844a6409541b1085969e27146e33804))
* allow mobile conflict resolution ([#513](https://github.com/team-reflect/reflect-open/issues/513)) ([ea8823f](https://github.com/team-reflect/reflect-open/commit/ea8823fa75dd479e719c40f0cb96a189789dda2c))
* bulk toggle selected task checkboxes ([#353](https://github.com/team-reflect/reflect-open/issues/353)) ([98e4671](https://github.com/team-reflect/reflect-open/commit/98e46714526462450b075cb8508f0d28f78bc59c))
* **chat:** align search prompt with semantic setting ([#247](https://github.com/team-reflect/reflect-open/issues/247)) ([fa2b03b](https://github.com/team-reflect/reflect-open/commit/fa2b03bc6c59f5447491305dbad8dfca32c6a991))
* **chat:** never dead-end a turn; batch reads and tighten retrieval ([#238](https://github.com/team-reflect/reflect-open/issues/238)) ([387c0d7](https://github.com/team-reflect/reflect-open/commit/387c0d7cadce53a4e77d404425cec223cbcb3bc5))
* **chat:** polish new chat button and selection ([#246](https://github.com/team-reflect/reflect-open/issues/246)) ([d06176b](https://github.com/team-reflect/reflect-open/commit/d06176be043f6828b716b99d1f6ab53da5bfd7b0))
* **chooser:** drop cached iCloud listing after graph delete ([#531](https://github.com/team-reflect/reflect-open/issues/531)) ([7e19c8e](https://github.com/team-reflect/reflect-open/commit/7e19c8ec5ba8f79a9228cb49fc264d91d47962b8))
* clarify iOS onboarding storage choices ([#535](https://github.com/team-reflect/reflect-open/issues/535)) ([993cafd](https://github.com/team-reflect/reflect-open/commit/993cafdcf0395781add83f097e34ab16bc918791))
* clarify private note tooltip ([#204](https://github.com/team-reflect/reflect-open/issues/204)) ([93192d2](https://github.com/team-reflect/reflect-open/commit/93192d23f1a25aaa74f8d68775b8b838268b2dff))
* clear non-max-lines check warnings ([#502](https://github.com/team-reflect/reflect-open/issues/502)) ([2a05b41](https://github.com/team-reflect/reflect-open/commit/2a05b41ea0e4f1c9ee149e0cc5f867ae41735011))
* contain expanded lightbox images ([#327](https://github.com/team-reflect/reflect-open/issues/327)) ([d5f48df](https://github.com/team-reflect/reflect-open/commit/d5f48df018feac9501fd25c6c4409974429de298))
* correct cascade layer order ([#451](https://github.com/team-reflect/reflect-open/issues/451)) ([9c008bf](https://github.com/team-reflect/reflect-open/commit/9c008bfc4a6e669fd7d973533cd487d80b874d7c))
* **daily-note:** standardize appended sections under H2 with a real heading scale ([#378](https://github.com/team-reflect/reflect-open/issues/378)) ([b54e72d](https://github.com/team-reflect/reflect-open/commit/b54e72d6f6d43bd7e9f121c0d23e741a70b09f94))
* default TestFlight builds to timestamp numbers ([#545](https://github.com/team-reflect/reflect-open/issues/545)) ([fe3dd64](https://github.com/team-reflect/reflect-open/commit/fe3dd64a3b830dff7a5372aa760d3e46c145acab))
* **desktop:** add pinned note hover state ([#506](https://github.com/team-reflect/reflect-open/issues/506)) ([3aa168e](https://github.com/team-reflect/reflect-open/commit/3aa168eb3263458c83e9a70c3c2ccabe0d5cc528))
* **desktop:** align note subject sizing ([#277](https://github.com/team-reflect/reflect-open/issues/277)) ([b6cc2e2](https://github.com/team-reflect/reflect-open/commit/b6cc2e2a30bd4c2b196688fbd81ea1162b99525e))
* **desktop:** allow Twitter and YouTube embeds in CSP frame-src ([#284](https://github.com/team-reflect/reflect-open/issues/284)) ([6748ddd](https://github.com/team-reflect/reflect-open/commit/6748dddc80e7e6ae8a136b4e3e541d2437850653))
* **desktop:** always scroll Daily notes to today ([#726](https://github.com/team-reflect/reflect-open/issues/726)) ([b1ad9ec](https://github.com/team-reflect/reflect-open/commit/b1ad9ecdbaa23e0402695d78c70de90ce535317b))
* **desktop:** honor the `timeFormat` setting in the `/now` slash command ([#577](https://github.com/team-reflect/reflect-open/issues/577)) ([b86f692](https://github.com/team-reflect/reflect-open/commit/b86f6925a28d6d4eb19840d476cbd4ea99692cb7))
* **desktop:** keep "All notes" selected while editing a named note ([#365](https://github.com/team-reflect/reflect-open/issues/365)) ([6aa2f6c](https://github.com/team-reflect/reflect-open/commit/6aa2f6cdf94d665b1aa947a554ba1d784747f8d1))
* **desktop:** keep deep link copy keyboard-only ([#508](https://github.com/team-reflect/reflect-open/issues/508)) ([f3b881f](https://github.com/team-reflect/reflect-open/commit/f3b881ff3733754813945337a4bae51aced8ce8d))
* **desktop:** lift task toolbar above drag region ([#242](https://github.com/team-reflect/reflect-open/issues/242)) ([5afcece](https://github.com/team-reflect/reflect-open/commit/5afcece0a8abe8fbd3e315ee00752a0621036181))
* **desktop:** lift task toolbar above drag region ([#244](https://github.com/team-reflect/reflect-open/issues/244)) ([ecfdc9a](https://github.com/team-reflect/reflect-open/commit/ecfdc9a1f51967d2fcdabbab2dd556aeec0e79dd))
* **desktop:** match note title body size ([#267](https://github.com/team-reflect/reflect-open/issues/267)) ([4f92fe5](https://github.com/team-reflect/reflect-open/commit/4f92fe5fc2ea44add57608496d22b3af2f13bfeb))
* **desktop:** open autocomplete menus from toolbar trigger buttons ([#509](https://github.com/team-reflect/reflect-open/issues/509)) ([be37a2c](https://github.com/team-reflect/reflect-open/commit/be37a2c88316c4f3a126b9420f50cf2231c32515))
* **desktop:** open custom app URI scheme links from notes ([#600](https://github.com/team-reflect/reflect-open/issues/600)) ([a2fe0f7](https://github.com/team-reflect/reflect-open/commit/a2fe0f77795d6e646c1bc5150f7199702cd38f52))
* **desktop:** prevent transparent table menu background color ([#326](https://github.com/team-reflect/reflect-open/issues/326)) ([2809c8d](https://github.com/team-reflect/reflect-open/commit/2809c8d3946f7a99a060b76419b5441ed0bde442))
* **desktop:** recover invisible main window ([#716](https://github.com/team-reflect/reflect-open/issues/716)) ([96f11fb](https://github.com/team-reflect/reflect-open/commit/96f11fbbd4ab5cf966bd0fe338922c6b1bd6d94f))
* **desktop:** remove phantom blank line under wrapped wikilink chips on iOS ([#606](https://github.com/team-reflect/reflect-open/issues/606)) ([323b194](https://github.com/team-reflect/reflect-open/commit/323b194f71feabbff213ee75b79d9208906f0cf3))
* **desktop:** return graph switcher to chooser ([#512](https://github.com/team-reflect/reflect-open/issues/512)) ([9c777ca](https://github.com/team-reflect/reflect-open/commit/9c777cafca1c1848625b65d68d1fbc99ba0e6f5e))
* **desktop:** smooth daily stream scroll ([#323](https://github.com/team-reflect/reflect-open/issues/323)) ([b807f16](https://github.com/team-reflect/reflect-open/commit/b807f16bb52642df1c28f28a0950e5adb304c51f))
* **desktop:** stop checkbox text shifting on bullet conversion ([#402](https://github.com/team-reflect/reflect-open/issues/402)) ([dacc369](https://github.com/team-reflect/reflect-open/commit/dacc3693465bc3d55b786ab5f511524b9076d01d))
* **desktop:** stop the window-state jump on launch ([#239](https://github.com/team-reflect/reflect-open/issues/239)) ([20269a4](https://github.com/team-reflect/reflect-open/commit/20269a44265b1449e7eedd5b4b4156b0f747c6fe))
* **desktop:** trash notes via NSFileManager to avoid Finder error ([#334](https://github.com/team-reflect/reflect-open/issues/334)) ([61abc14](https://github.com/team-reflect/reflect-open/commit/61abc1471473e5d369d12b993a054141d6b8a0c3))
* **dev:** implement mobile_storage_local in the browser dev bridge ([#538](https://github.com/team-reflect/reflect-open/issues/538)) ([ed3804a](https://github.com/team-reflect/reflect-open/commit/ed3804a6f6fb63e9eea2d6408f35ad3ddf1255bd))
* **editor:** cap editor heading size at --text-xl ([#237](https://github.com/team-reflect/reflect-open/issues/237)) ([f4f38f3](https://github.com/team-reflect/reflect-open/commit/f4f38f3517f379b9aea7f465b98b4e4a34c965ee))
* **editor:** match note title size to the daily subject ([#290](https://github.com/team-reflect/reflect-open/issues/290)) ([0feab8e](https://github.com/team-reflect/reflect-open/commit/0feab8e50a0781798d66355dfbc80faff1986e3d))
* **editor:** scope meowdown theme tokens to root so popups inherit them ([#299](https://github.com/team-reflect/reflect-open/issues/299)) ([b3a95bd](https://github.com/team-reflect/reflect-open/commit/b3a95bde0519f315e943756d367bad3bed7c68ab))
* **editor:** widen spacing between task checkbox and label ([#373](https://github.com/team-reflect/reflect-open/issues/373)) ([00cfdac](https://github.com/team-reflect/reflect-open/commit/00cfdac360971a5f6df5af3cc44c5129f8e8968f))
* enable desktop updater support ([#343](https://github.com/team-reflect/reflect-open/issues/343)) ([cf173a7](https://github.com/team-reflect/reflect-open/commit/cf173a7b4c81cbd033fec77da24ee3f71856ddee))
* find non-Latin title substrings in search ([#718](https://github.com/team-reflect/reflect-open/issues/718)) ([3e5ce4b](https://github.com/team-reflect/reflect-open/commit/3e5ce4b01cf09d0f6b496dc530295e526193daf9))
* hide the editor block handle on iOS ([#677](https://github.com/team-reflect/reflect-open/issues/677)) ([41df38a](https://github.com/team-reflect/reflect-open/commit/41df38a2cd51db25228c7bc6f49bd09d083036fb))
* **icons:** recolor Reflect Beta icon from near-red to purple-violet ([#370](https://github.com/team-reflect/reflect-open/issues/370)) ([a94f6a6](https://github.com/team-reflect/reflect-open/commit/a94f6a68a348f79da3e28b277ae53dfe656a7ca4))
* **ios:** align mobile screen headers ([#543](https://github.com/team-reflect/reflect-open/issues/543)) ([cf9f807](https://github.com/team-reflect/reflect-open/commit/cf9f807a1385960672d2712686bf017b356642e6))
* **ios:** keep image lightbox opener within safe area ([#541](https://github.com/team-reflect/reflect-open/issues/541)) ([2549fdf](https://github.com/team-reflect/reflect-open/commit/2549fdf805c7f39b132df9cab68037f11c15a9d6))
* **ios:** keep the double-tap caret visible through the keyboard raise ([#567](https://github.com/team-reflect/reflect-open/issues/567)) ([c4d8d16](https://github.com/team-reflect/reflect-open/commit/c4d8d1630e0a9f953bb96e622d7df19a42ef1ded))
* **ios:** keep the hide-keyboard button visible in the formatting toolbar ([#544](https://github.com/team-reflect/reflect-open/issues/544)) ([6f3197f](https://github.com/team-reflect/reflect-open/commit/6f3197f2848cd317456a3068a396922363b4193f))
* **ios:** preserve the ShareExtension App Group entitlement in CI TestFlight builds ([#612](https://github.com/team-reflect/reflect-open/issues/612)) ([d1b124a](https://github.com/team-reflect/reflect-open/commit/d1b124aeacb13fae890dbdafdd2866900b54ecc7))
* keep shortcuts dialog readable ([#470](https://github.com/team-reflect/reflect-open/issues/470)) ([ac6503e](https://github.com/team-reflect/reflect-open/commit/ac6503e818506f07c6ef0a1c00cea26b3fe77e7e))
* keep today shortcut anchored after midnight ([#422](https://github.com/team-reflect/reflect-open/issues/422)) ([ae3787d](https://github.com/team-reflect/reflect-open/commit/ae3787d4a86642d7e551c01b4ae402a1ef04dd50))
* link chat citations and tags ([#188](https://github.com/team-reflect/reflect-open/issues/188)) ([f38a321](https://github.com/team-reflect/reflect-open/commit/f38a321ae470e89680c4da9fb4e858dee14fc4ce))
* link conflict warnings to affected notes ([#714](https://github.com/team-reflect/reflect-open/issues/714)) ([603b6dc](https://github.com/team-reflect/reflect-open/commit/603b6dcd4c38e617632c84a42b15434d5cd00e7d))
* **macos:** restore system window-management shortcuts by assigning NSApp menu roles after install ([#595](https://github.com/team-reflect/reflect-open/issues/595)) ([6637a84](https://github.com/team-reflect/reflect-open/commit/6637a84a6a44ffe49053978cde11216912e2ceee))
* make chat note references clickable ([#245](https://github.com/team-reflect/reflect-open/issues/245)) ([582c82b](https://github.com/team-reflect/reflect-open/commit/582c82bbc8366bca8c308a235f7be78e85c07093))
* mark prereleases as not latest ([#243](https://github.com/team-reflect/reflect-open/issues/243)) ([2e18ffc](https://github.com/team-reflect/reflect-open/commit/2e18ffc95250401eec26fdc137b0b4b7047a9b41))
* match v1 task row focus styling ([#314](https://github.com/team-reflect/reflect-open/issues/314)) ([f1beb33](https://github.com/team-reflect/reflect-open/commit/f1beb3343709e37b1939c922e1d39e0a2ed3cad9))
* **mobile:** align task checkboxes ([#584](https://github.com/team-reflect/reflect-open/issues/584)) ([d83d947](https://github.com/team-reflect/reflect-open/commit/d83d94769c6686abe0637ea48626756f437cc47c))
* **mobile:** dismiss the keyboard on return in the Tasks search too ([#636](https://github.com/team-reflect/reflect-open/issues/636)) ([bf389a8](https://github.com/team-reflect/reflect-open/commit/bf389a8ec17fe6947d270ea9f52705abaed393a8))
* **mobile:** don't focus the editor when navigating between notes ([#575](https://github.com/team-reflect/reflect-open/issues/575)) ([189f38a](https://github.com/team-reflect/reflect-open/commit/189f38a47377ddf1afac0adb0cb71f65c5520a05))
* **mobile:** keep the daily double-tap's end-of-note caret in view ([#611](https://github.com/team-reflect/reflect-open/issues/611)) ([1df5183](https://github.com/team-reflect/reflect-open/commit/1df51830b5dd512f7d43cd3547cd4c4426d536ce))
* **mobile:** keep Today taps on the current day ([#720](https://github.com/team-reflect/reflect-open/issues/720)) ([db82a6b](https://github.com/team-reflect/reflect-open/commit/db82a6bd304ba11802b8f0d7a9334c1917b20a6c))
* **mobile:** let the day-swipe snap animation finish before reporting ([#576](https://github.com/team-reflect/reflect-open/issues/576)) ([d6a3231](https://github.com/team-reflect/reflect-open/commit/d6a323173bb1ee233cb743b67da230385b811997))
* **mobile:** mount the swipe target's neighbor while the day snap animates ([#586](https://github.com/team-reflect/reflect-open/issues/586)) ([35cbe88](https://github.com/team-reflect/reflect-open/commit/35cbe88564d9c0655e978205c222cc1753d4e4c8))
* **mobile:** refine month title roll animation ([#588](https://github.com/team-reflect/reflect-open/issues/588)) ([f29f59c](https://github.com/team-reflect/reflect-open/commit/f29f59cf902b3f9eae0903df4ae2dd38a7895e65))
* **mobile:** slow the month-title roll to a full-height ticker ([#604](https://github.com/team-reflect/reflect-open/issues/604)) ([908cda9](https://github.com/team-reflect/reflect-open/commit/908cda9b38600707246f4cabd13a58cdbd731c84))
* move all notes trash action before filters ([#291](https://github.com/team-reflect/reflect-open/issues/291)) ([11520fb](https://github.com/team-reflect/reflect-open/commit/11520fbaf0592306f52efb36ba025d3898b85c29))
* open lightbox images on ios ([#556](https://github.com/team-reflect/reflect-open/issues/556)) ([fd39890](https://github.com/team-reflect/reflect-open/commit/fd398901b68086acc0da707a5f4ca09b9baf8f78))
* pin the iOS webview scroll offset so keyboard focus can't push the app off-screen ([#496](https://github.com/team-reflect/reflect-open/issues/496)) ([7743c53](https://github.com/team-reflect/reflect-open/commit/7743c53952628eac670dae064400a6c1cbeec764))
* reduce published url font size ([#186](https://github.com/team-reflect/reflect-open/issues/186)) ([63fc70c](https://github.com/team-reflect/reflect-open/commit/63fc70cb7b52cfdcacd0aeee5eefe029b1a8146b))
* **release:** bypass brittle Tauri DMG bundling ([#389](https://github.com/team-reflect/reflect-open/issues/389)) ([8e89180](https://github.com/team-reflect/reflect-open/commit/8e891806d08ca17d21902f2585dabc1ac4cce174))
* **release:** drop stale "set updater feed" plan line ([#380](https://github.com/team-reflect/reflect-open/issues/380)) ([d3057de](https://github.com/team-reflect/reflect-open/commit/d3057de745f01ffa74f5d0ff928155a682ca1cd1))
* **release:** keep macOS sidecars launchable ([#533](https://github.com/team-reflect/reflect-open/issues/533)) ([8ea6ca8](https://github.com/team-reflect/reflect-open/commit/8ea6ca8cfee81e9f1cc490b620a7de43de61f65f))
* **release:** sign DMG with CI certificate keychain ([df139cf](https://github.com/team-reflect/reflect-open/commit/df139cf7909307274ad7f9136f721e895988f4ca))
* remove button hover motion ([#549](https://github.com/team-reflect/reflect-open/issues/549)) ([06715ef](https://github.com/team-reflect/reflect-open/commit/06715efaff75443f4d77d5669b0008c16dd44de9))
* remove task row shadow ([#316](https://github.com/team-reflect/reflect-open/issues/316)) ([7fefed2](https://github.com/team-reflect/reflect-open/commit/7fefed242f1384504dabc32132d2d6d44668ce4a))
* render dropped file attachments as file pills ([#491](https://github.com/team-reflect/reflect-open/issues/491)) ([ea10496](https://github.com/team-reflect/reflect-open/commit/ea104965bc9d5bc654f25fbc1f7eb7cb2ef48204))
* reveal the caret when the keyboard changes the visible area ([#688](https://github.com/team-reflect/reflect-open/issues/688)) ([156bd26](https://github.com/team-reflect/reflect-open/commit/156bd2601c6d4cba3b2c7d0d5cb30c5654f6b2da))
* scroll focused task into view ([#312](https://github.com/team-reflect/reflect-open/issues/312)) ([34a30f9](https://github.com/team-reflect/reflect-open/commit/34a30f988025e0b3a33816ce7851b273a5407692))
* serve note images off the UI thread via a reflect-asset protocol ([#583](https://github.com/team-reflect/reflect-open/issues/583)) ([87b93b1](https://github.com/team-reflect/reflect-open/commit/87b93b1aef7a966fca56456c7541088e8977d994))
* show github backup settings for icloud graphs ([#558](https://github.com/team-reflect/reflect-open/issues/558)) ([bfb6111](https://github.com/team-reflect/reflect-open/commit/bfb6111dcf300bef6804103e28edbd37a7f0ad38))
* show the installed app version in About ([#715](https://github.com/team-reflect/reflect-open/issues/715)) ([56197be](https://github.com/team-reflect/reflect-open/commit/56197be9af13b089dec3a8bb0313d2778c740339))
* simplify backlink styles ([#684](https://github.com/team-reflect/reflect-open/issues/684)) ([45714df](https://github.com/team-reflect/reflect-open/commit/45714df0baa96fe44d981674bbc5af63b1c53f91))
* sort incoming backlinks by source recency (V1 parity) ([#522](https://github.com/team-reflect/reflect-open/issues/522)) ([753f93c](https://github.com/team-reflect/reflect-open/commit/753f93c99a3603f5baba5275fe89fcb245550251))
* target mobile link-filter badges by picked path, not title ([#480](https://github.com/team-reflect/reflect-open/issues/480)) ([d386fee](https://github.com/team-reflect/reflect-open/commit/d386fee551aff00b009eacd68531b6ce5f4f6c7c))
* **tasks:** reconcile Task View's struck rows with tasks reopened at the source note ([#527](https://github.com/team-reflect/reflect-open/issues/527)) ([870e80c](https://github.com/team-reflect/reflect-open/commit/870e80c25f871f9f9ae922b3dec06d1e14627ad7))
* tidy similar notes sidebar ([#195](https://github.com/team-reflect/reflect-open/issues/195)) ([6c436a2](https://github.com/team-reflect/reflect-open/commit/6c436a2fcbf86682577e50e7bef09b70912119fe))
* tone down trash note action color ([#203](https://github.com/team-reflect/reflect-open/issues/203)) ([0ab1f70](https://github.com/team-reflect/reflect-open/commit/0ab1f70a3d8bc4ced8ef7b25c64fd9e4c9e2908e))
* trigger the release build from the desktop package outputs ([#698](https://github.com/team-reflect/reflect-open/issues/698)) ([6d64062](https://github.com/team-reflect/reflect-open/commit/6d64062085f8469844519d0edde996b6d7f0e332))
* update iOS onboarding folder copy ([#552](https://github.com/team-reflect/reflect-open/issues/552)) ([fab9567](https://github.com/team-reflect/reflect-open/commit/fab95672c42e51afc31680801b304148bb22428a))
* update meowdown to ^0.42.1 ([#692](https://github.com/team-reflect/reflect-open/issues/692)) ([66fad1c](https://github.com/team-reflect/reflect-open/commit/66fad1c920aea8c2084c1905aba3f2ade9b3ee2d))
* update meowdown to ^0.42.1 ([#700](https://github.com/team-reflect/reflect-open/issues/700)) ([1e8b4c6](https://github.com/team-reflect/reflect-open/commit/1e8b4c6f4e35a9d540a12509bcfc7ae61b11afd6))
* **update:** clear stale Install action while update downloads ([#375](https://github.com/team-reflect/reflect-open/issues/375)) ([1808ced](https://github.com/team-reflect/reflect-open/commit/1808ced4b9cb3176915e71cbafcbea21389bbc03))
* use hide markdown syntax setting ([#317](https://github.com/team-reflect/reflect-open/issues/317)) ([cddb3b3](https://github.com/team-reflect/reflect-open/commit/cddb3b3b4716ad917520a71577afc011f0900176))
* **windows:** seed the note window's first route — no daily-note flash ([#565](https://github.com/team-reflect/reflect-open/issues/565)) ([381bf56](https://github.com/team-reflect/reflect-open/commit/381bf56d682ce16c2482faaa1a43897d4254e2cc))
* wrap forget graph dialog path ([#519](https://github.com/team-reflect/reflect-open/issues/519)) ([0f70efc](https://github.com/team-reflect/reflect-open/commit/0f70efc425452a2c38bcdba6dcdb2f921fe8c143))


### Performance Improvements

* focused performance pass — memoization, DB indexes, startup deferral ([#233](https://github.com/team-reflect/reflect-open/issues/233)) ([ba7105c](https://github.com/team-reflect/reflect-open/commit/ba7105cb3cb1f4b960d431fbbd3d7be956539dc6))
* **index:** stamp echoes with real mtimes and self-heal stored ones ([#555](https://github.com/team-reflect/reflect-open/issues/555)) ([87cfb3d](https://github.com/team-reflect/reflect-open/commit/87cfb3ddc26d8282bf852a269350cedffab260b3))
* **ios:** fix first-launch freeze on large iCloud graphs ([#532](https://github.com/team-reflect/reflect-open/issues/532)) ([a3c239f](https://github.com/team-reflect/reflect-open/commit/a3c239f0013e84ea04ea3398cca781e7eaee7dbf))
* **ios:** overlap the mobile boot chain — warm platform/chunk/storage, dedupe the settings load ([#546](https://github.com/team-reflect/reflect-open/issues/546)) ([13016c0](https://github.com/team-reflect/reflect-open/commit/13016c0c32f88d3d6199d2edc5a22f4f3574676d))
* **ios:** pace the first-sync burst — sequenced downloads, throttled refetches, spaced sweeps ([#539](https://github.com/team-reflect/reflect-open/issues/539)) ([60bd760](https://github.com/team-reflect/reflect-open/commit/60bd760b9f25d2d4ca6feb563261c2a2c573052b))
* memoize hot-path render churn (daily stream, palette, sidebar, calendar) ([#294](https://github.com/team-reflect/reflect-open/issues/294)) ([f76be20](https://github.com/team-reflect/reflect-open/commit/f76be20ea53304a80d6ee03e82cd7f5cf5c345af))
* **mobile:** native reconcile scan + work-gated index-progress pill ([#568](https://github.com/team-reflect/reflect-open/issues/568)) ([8544cb0](https://github.com/team-reflect/reflect-open/commit/8544cb02888a8f59aff32c4af9f0b2e15cd9f5a2))

## [0.5.0-beta.4](https://github.com/team-reflect/reflect-open/compare/v0.5.0-beta.3...v0.5.0-beta.4) (2026-07-10)


### Bug Fixes

* **desktop:** recover invisible main window ([#716](https://github.com/team-reflect/reflect-open/issues/716)) ([96f11fb](https://github.com/team-reflect/reflect-open/commit/96f11fbbd4ab5cf966bd0fe338922c6b1bd6d94f))
* find non-Latin title substrings in search ([#718](https://github.com/team-reflect/reflect-open/issues/718)) ([3e5ce4b](https://github.com/team-reflect/reflect-open/commit/3e5ce4b01cf09d0f6b496dc530295e526193daf9))
* link conflict warnings to affected notes ([#714](https://github.com/team-reflect/reflect-open/issues/714)) ([603b6dc](https://github.com/team-reflect/reflect-open/commit/603b6dcd4c38e617632c84a42b15434d5cd00e7d))
* **mobile:** keep Today taps on the current day ([#720](https://github.com/team-reflect/reflect-open/issues/720)) ([db82a6b](https://github.com/team-reflect/reflect-open/commit/db82a6bd304ba11802b8f0d7a9334c1917b20a6c))
* show the installed app version in About ([#715](https://github.com/team-reflect/reflect-open/issues/715)) ([56197be](https://github.com/team-reflect/reflect-open/commit/56197be9af13b089dec3a8bb0313d2778c740339))

## [0.5.0-beta.3](https://github.com/team-reflect/reflect-open/compare/v0.5.0-beta.2...v0.5.0-beta.3) (2026-07-10)


### Features

* trigger a release ([#705](https://github.com/team-reflect/reflect-open/issues/705)) ([955d9cc](https://github.com/team-reflect/reflect-open/commit/955d9ccf104e719952ff870465bf66d2f6e75ed6))

## [0.5.0-beta.2](https://github.com/team-reflect/reflect-open/compare/v0.5.0-beta.1...v0.5.0-beta.2) (2026-07-10)


### Bug Fixes

* update meowdown to ^0.42.1 ([#700](https://github.com/team-reflect/reflect-open/issues/700)) ([1e8b4c6](https://github.com/team-reflect/reflect-open/commit/1e8b4c6f4e35a9d540a12509bcfc7ae61b11afd6))

## [0.5.0-beta.1](https://github.com/team-reflect/reflect-open/compare/v0.5.0-beta...v0.5.0-beta.1) (2026-07-09)


### Bug Fixes

* trigger the release build from the desktop package outputs ([#698](https://github.com/team-reflect/reflect-open/issues/698)) ([6d64062](https://github.com/team-reflect/reflect-open/commit/6d64062085f8469844519d0edde996b6d7f0e332))

## [0.5.0-beta](https://github.com/team-reflect/reflect-open/compare/v0.4.0...v0.5.0-beta) (2026-07-09)


### Features

* add hybrid option to markdown syntax setting ([#340](https://github.com/team-reflect/reflect-open/issues/340)) ([1c6d1ae](https://github.com/team-reflect/reflect-open/commit/1c6d1ae7d9e1efdf1fc6bc9772c257c2a56f880c))
* add ISO date display option ([#424](https://github.com/team-reflect/reflect-open/issues/424)) ([6fb6de9](https://github.com/team-reflect/reflect-open/commit/6fb6de993888fc70cfc0cd87b6adc7094476a1e8))
* add OpenRouter AI provider ([#472](https://github.com/team-reflect/reflect-open/issues/472)) ([4ae1502](https://github.com/team-reflect/reflect-open/commit/4ae1502fc5ba8576518f0a07e8e95bd1a72f4a2b))
* adopt meowdown layered theme and simplify editor CSS overrides ([#442](https://github.com/team-reflect/reflect-open/issues/442)) ([a71134e](https://github.com/team-reflect/reflect-open/commit/a71134ea824cd1dddeca3fcb559dc3cf6cc41c27))
* AI menu and prompts on the editor selection ([#459](https://github.com/team-reflect/reflect-open/issues/459)) ([c67a650](https://github.com/team-reflect/reflect-open/commit/c67a650cdf8aa1a99c4b1f2df3d3991c6b83bc5d))
* Apple Calendar integration — events beside the daily note ([#454](https://github.com/team-reflect/reflect-open/issues/454)) ([cdd9a96](https://github.com/team-reflect/reflect-open/commit/cdd9a9671c57fdab12d0c37dc0bbabe2fb5e7c45))
* Apple Contacts integration ([#456](https://github.com/team-reflect/reflect-open/issues/456)) ([10a9f28](https://github.com/team-reflect/reflect-open/commit/10a9f287fe87114495f0d4cfcb1444cfcbb08fb4))
* **assets:** AI description files for images and PDFs (Plan 20) ([#257](https://github.com/team-reflect/reflect-open/issues/257)) ([148d54e](https://github.com/team-reflect/reflect-open/commit/148d54e7208503d1e221091baa1e8421a6966738))
* attendee autocomplete in the add-meeting dialog; Events below Note actions ([#489](https://github.com/team-reflect/reflect-open/issues/489)) ([b6145f4](https://github.com/team-reflect/reflect-open/commit/b6145f48fa72bf584d246878377e6bf9541b6197))
* **backlinks:** toggle task checkboxes in snippets through to the source note ([#608](https://github.com/team-reflect/reflect-open/issues/608)) ([0af0e9e](https://github.com/team-reflect/reflect-open/commit/0af0e9efd2be328a6cfd33109687c3a84a952fd7))
* **backup:** make "grant repo access" a first-class connect step ([#367](https://github.com/team-reflect/reflect-open/issues/367)) ([82230e7](https://github.com/team-reflect/reflect-open/commit/82230e70ae0cb415092329e82b972f0f556c4233))
* **chat:** let AI chat read asset descriptions via read_assets ([#630](https://github.com/team-reflect/reflect-open/issues/630)) ([88ba753](https://github.com/team-reflect/reflect-open/commit/88ba7534b948aa0107aad12c9f5086209e114d06))
* delete a graph to the trash from settings ([#524](https://github.com/team-reflect/reflect-open/issues/524)) ([2a373ec](https://github.com/team-reflect/reflect-open/commit/2a373ec8bf909438099f277e418da97601f5adad))
* **desktop:** ⌘-click a note link opens it in a new window ([#560](https://github.com/team-reflect/reflect-open/issues/560)) ([aa316a7](https://github.com/team-reflect/reflect-open/commit/aa316a76b27c5ca1749f4f6a7be12a45280e1bc3))
* **desktop:** color-coded conflict view with matching resolve buttons ([#601](https://github.com/team-reflect/reflect-open/issues/601)) ([2e457a2](https://github.com/team-reflect/reflect-open/commit/2e457a2009425e3a70496a41776182040b9893ca))
* **desktop:** download Firebase attachments during Reflect V1 import ([#602](https://github.com/team-reflect/reflect-open/issues/602)) ([6de1209](https://github.com/team-reflect/reflect-open/commit/6de120923d30ef70c11d013da876619fa614caa2))
* **desktop:** import Reflect V1 exports from settings ([#516](https://github.com/team-reflect/reflect-open/issues/516)) ([7e3a3ad](https://github.com/team-reflect/reflect-open/commit/7e3a3ad0324b56cbdf0aee68f82d675711d77a24))
* **desktop:** make Daily capture arrivals append at today's end ([#597](https://github.com/team-reflect/reflect-open/issues/597)) ([d6e887e](https://github.com/team-reflect/reflect-open/commit/d6e887e18fe2080834de1697c237855c56512a8a))
* **desktop:** open All Notes filtered by tag on `#tag` click ([#355](https://github.com/team-reflect/reflect-open/issues/355)) ([ab9870f](https://github.com/team-reflect/reflect-open/commit/ab9870f66323769af18d50092213431d6257bd57))
* **desktop:** polish the graph chooser and mobile onboarding UX ([#525](https://github.com/team-reflect/reflect-open/issues/525)) ([c396ac7](https://github.com/team-reflect/reflect-open/commit/c396ac7237369f04d5e887c885db3db2eed0dc5e))
* **desktop:** press ArrowUp/ArrowDown to cross the editor boundary ([#397](https://github.com/team-reflect/reflect-open/issues/397)) ([d1b9c85](https://github.com/team-reflect/reflect-open/commit/d1b9c8544c78bd3b0c4d0aaeb57315585998c1b2))
* **editor:** enable meowdown block handle in notes ([#296](https://github.com/team-reflect/reflect-open/issues/296)) ([c70512f](https://github.com/team-reflect/reflect-open/commit/c70512fb360bb070d5f7f0aa17cdd871b896b19e))
* enforce the notes kind/daily_date invariant at the schema level ([#467](https://github.com/team-reflect/reflect-open/issues/467)) ([ab50744](https://github.com/team-reflect/reflect-open/commit/ab5074418de55081d4a8e46bb68e9ed29195dc75))
* file attachments — paste/drop/attach arbitrary files into notes ([#457](https://github.com/team-reflect/reflect-open/issues/457)) ([39511e6](https://github.com/team-reflect/reflect-open/commit/39511e6bafb9a5362bda8b5921b5122553f69a74))
* iCloud Drive sync — foundations, conflict resolution, and app wiring (Plan 21, Phases 0–4) ([#501](https://github.com/team-reflect/reflect-open/issues/501)) ([546b30b](https://github.com/team-reflect/reflect-open/commit/546b30bfaeed81dcfa923840566e1b56115c6aad))
* incoming-backlinks section on mobile note surfaces ([#482](https://github.com/team-reflect/reflect-open/issues/482)) ([5a2526e](https://github.com/team-reflect/reflect-open/commit/5a2526e4a295322dc6eccb63ab3f1f36166bcebf))
* integrate shadcn chat components ([#420](https://github.com/team-reflect/reflect-open/issues/420)) ([ab10e2c](https://github.com/team-reflect/reflect-open/commit/ab10e2c3bbef7b1350f92953c10bdf3f455cac61))
* **ios:** connect GitHub sync for the local graph ([#559](https://github.com/team-reflect/reflect-open/issues/559)) ([e07b23e](https://github.com/team-reflect/reflect-open/commit/e07b23e5e8e285b7a87a23191e52942a02d2a34b))
* **ios:** dedicated settings screen and iOS-style graph switcher ([#536](https://github.com/team-reflect/reflect-open/issues/536)) ([1ab482c](https://github.com/team-reflect/reflect-open/commit/1ab482cf0de2eb032675e9500b64a043aadd87dc))
* **ios:** land the daily double-tap caret at the end of today's note ([#557](https://github.com/team-reflect/reflect-open/issues/557)) ([23e1f97](https://github.com/team-reflect/reflect-open/commit/23e1f975d2a64df8f5f21ca4d5d9ce2f21c13c63))
* **ios:** markdown editor + add-flow autofocus in the task quick-edit sheet ([#547](https://github.com/team-reflect/reflect-open/issues/547)) ([355c7cc](https://github.com/team-reflect/reflect-open/commit/355c7ccca1e1787be0b81c2f69c86ba9cd7c9071))
* **ios:** save links from the share sheet (App Group capture inbox) ([#520](https://github.com/team-reflect/reflect-open/issues/520)) ([2996d6c](https://github.com/team-reflect/reflect-open/commit/2996d6c2b0086e40a46652f7ef41eb151c2f62d3))
* keep local Git history for graphs without a backup remote ([#610](https://github.com/team-reflect/reflect-open/issues/610)) ([19cfa73](https://github.com/team-reflect/reflect-open/commit/19cfa73eca7fa01b9cc954299db35d527aeb14c4))
* let ios create iCloud graphs ([#514](https://github.com/team-reflect/reflect-open/issues/514)) ([f282ab9](https://github.com/team-reflect/reflect-open/commit/f282ab9b0894be5717aad43264130be9043e7198))
* light impact haptics for mobile date and tab taps ([#479](https://github.com/team-reflect/reflect-open/issues/479)) ([abb83ff](https://github.com/team-reflect/reflect-open/commit/abb83ff08e8bb12b07a571df6912581f46a07ce6))
* mobile editor input hygiene, focus contract, and touch affordances ([#477](https://github.com/team-reflect/reflect-open/issues/477)) ([d2dd15c](https://github.com/team-reflect/reflect-open/commit/d2dd15cc0e3e251cfd66a3b93ff2f3b118c5f766))
* mobile sync slice — foreground cycles, background flush, live status (Plan 19 step 10) ([#483](https://github.com/team-reflect/reflect-open/issues/483)) ([b5e3969](https://github.com/team-reflect/reflect-open/commit/b5e3969c6803120ad070d7e16f574f68a23df436))
* **mobile:** All-tab double-tap focuses search, search key dismisses keyboard ([#627](https://github.com/team-reflect/reflect-open/issues/627)) ([51bf802](https://github.com/team-reflect/reflect-open/commit/51bf80255d0f88c34bd1d911826829d9a9143517))
* **mobile:** month picker sheet and rolling month title on the daily strip ([#585](https://github.com/team-reflect/reflect-open/issues/585)) ([e654c67](https://github.com/team-reflect/reflect-open/commit/e654c675d6138eb866f4c20b947b18c69271b149))
* **mobile:** port the AI chat to iOS as a Chat tab (Plan 23) ([#564](https://github.com/team-reflect/reflect-open/issues/564)) ([c2dee0a](https://github.com/team-reflect/reflect-open/commit/c2dee0a74810d537ad207bab1c3f3cab218a6817))
* **mobile:** slide the calendar strip's selection circle between days ([#587](https://github.com/team-reflect/reflect-open/issues/587)) ([07d5bd0](https://github.com/team-reflect/reflect-open/commit/07d5bd075f452341ba4762ef3a89e49256ce26e2))
* **mobile:** Tasks tab — desktop task data with a touch surface ([#518](https://github.com/team-reflect/reflect-open/issues/518)) ([554fecb](https://github.com/team-reflect/reflect-open/commit/554fecb0c70a2c681510ee45a1f8152a11e5fafa))
* native push/pop transitions and edge back-swipe for the mobile shell ([#485](https://github.com/team-reflect/reflect-open/issues/485)) ([ffb8231](https://github.com/team-reflect/reflect-open/commit/ffb8231b34db9ff3aa0b9daac7d7ec04fbb57c4e))
* note templates — templates/ folder, palette insertion, settings management ([#458](https://github.com/team-reflect/reflect-open/issues/458)) ([eff075f](https://github.com/team-reflect/reflect-open/commit/eff075fe2cd88072ac8434c63a5e4776a2b2a06c))
* **onboarding:** clarify first-run screen with new vs. v1 paths ([#376](https://github.com/team-reflect/reflect-open/issues/376)) ([d105542](https://github.com/team-reflect/reflect-open/commit/d105542d72e30cfe0b5847ea14a16ff212fbb5f0))
* one-click agent-skill install under Settings → Agents ([#523](https://github.com/team-reflect/reflect-open/issues/523)) ([c1b2685](https://github.com/team-reflect/reflect-open/commit/c1b26857cab6878bcbbc24fd49b57822a1a84664))
* pre-fill person notes from Apple Contacts when adding a meeting ([#468](https://github.com/team-reflect/reflect-open/issues/468)) ([6a7474d](https://github.com/team-reflect/reflect-open/commit/6a7474d1c20f4da5f33ef158cb96d42e21b5722f))
* reflect:// deep links — navigation, capture writes, copy deep link ([#455](https://github.com/team-reflect/reflect-open/issues/455)) ([f4f8b02](https://github.com/team-reflect/reflect-open/commit/f4f8b023d33a91e5401ea2bf29e56b9051f20381))
* render incoming backlink snippets as rich text ([#332](https://github.com/team-reflect/reflect-open/issues/332)) ([9a3a962](https://github.com/team-reflect/reflect-open/commit/9a3a962d68824ddb794b8b3628a9810c0bb0ed08))
* resolve meeting attendees by invite email ([#526](https://github.com/team-reflect/reflect-open/issues/526)) ([51542b5](https://github.com/team-reflect/reflect-open/commit/51542b59aad2c8ddc545a2bd72f9518969993594))
* route in-note reflect:// links through the in-app deep-link pipeline ([#473](https://github.com/team-reflect/reflect-open/issues/473)) ([a4e09de](https://github.com/team-reflect/reflect-open/commit/a4e09deea4e9fab2656688b832d2261aa8c8c460))
* **settings:** default editor text size to Small ([#371](https://github.com/team-reflect/reflect-open/issues/371)) ([36e97df](https://github.com/team-reflect/reflect-open/commit/36e97df438356ec0812a9674d0b7d506601deb43))
* show task toolbar counts as badges ([#436](https://github.com/team-reflect/reflect-open/issues/436)) ([e569251](https://github.com/team-reflect/reflect-open/commit/e56925136dbd28d37121b1f0f221b189fbf3bed1))
* update meowdown to 0.12.0 with image lightbox and link opening ([#270](https://github.com/team-reflect/reflect-open/issues/270)) ([cbe085d](https://github.com/team-reflect/reflect-open/commit/cbe085d77bd44daeac6f8a81858d9ceb68f14434))
* update meowdown to 0.13.0 ([#271](https://github.com/team-reflect/reflect-open/issues/271)) ([d201c60](https://github.com/team-reflect/reflect-open/commit/d201c6088ad304ef7de987459bef2cd5aa2dab0f))
* update meowdown to 0.14.0 ([#273](https://github.com/team-reflect/reflect-open/issues/273)) ([db7a773](https://github.com/team-reflect/reflect-open/commit/db7a773fb0b4f06729475ef5917254c73b7ffd2a))
* V1-parity filter badges and list polish for the mobile All tab ([#476](https://github.com/team-reflect/reflect-open/issues/476)) ([1ec2212](https://github.com/team-reflect/reflect-open/commit/1ec22122dde4916c9ea741016bbad90f8b53e3df))
* webview-drawn mobile formatting toolbar (Plan 19 decision 8) ([#507](https://github.com/team-reflect/reflect-open/issues/507)) ([5fa6c1c](https://github.com/team-reflect/reflect-open/commit/5fa6c1cbc91c08473dbaa78e10a6203cf0d02f2d))


### Bug Fixes

* add mobile editor gutter ([#492](https://github.com/team-reflect/reflect-open/issues/492)) ([0e77c75](https://github.com/team-reflect/reflect-open/commit/0e77c75da88d2e2db2e261b59f0c9536e3d3a520))
* add mobile tasks floating add button ([#540](https://github.com/team-reflect/reflect-open/issues/540)) ([e56fc27](https://github.com/team-reflect/reflect-open/commit/e56fc27ba60d9895461afa0a83f263c3c6408784))
* align all notes subject column ([#240](https://github.com/team-reflect/reflect-open/issues/240)) ([6159e6d](https://github.com/team-reflect/reflect-open/commit/6159e6de55bb1f580a71f5370fcdc7e0c1542948))
* allow mobile conflict resolution ([#513](https://github.com/team-reflect/reflect-open/issues/513)) ([ea8823f](https://github.com/team-reflect/reflect-open/commit/ea8823fa75dd479e719c40f0cb96a189789dda2c))
* bulk toggle selected task checkboxes ([#353](https://github.com/team-reflect/reflect-open/issues/353)) ([98e4671](https://github.com/team-reflect/reflect-open/commit/98e46714526462450b075cb8508f0d28f78bc59c))
* **chat:** align search prompt with semantic setting ([#247](https://github.com/team-reflect/reflect-open/issues/247)) ([fa2b03b](https://github.com/team-reflect/reflect-open/commit/fa2b03bc6c59f5447491305dbad8dfca32c6a991))
* **chat:** never dead-end a turn; batch reads and tighten retrieval ([#238](https://github.com/team-reflect/reflect-open/issues/238)) ([387c0d7](https://github.com/team-reflect/reflect-open/commit/387c0d7cadce53a4e77d404425cec223cbcb3bc5))
* **chat:** polish new chat button and selection ([#246](https://github.com/team-reflect/reflect-open/issues/246)) ([d06176b](https://github.com/team-reflect/reflect-open/commit/d06176be043f6828b716b99d1f6ab53da5bfd7b0))
* **chooser:** drop cached iCloud listing after graph delete ([#531](https://github.com/team-reflect/reflect-open/issues/531)) ([7e19c8e](https://github.com/team-reflect/reflect-open/commit/7e19c8ec5ba8f79a9228cb49fc264d91d47962b8))
* clarify iOS onboarding storage choices ([#535](https://github.com/team-reflect/reflect-open/issues/535)) ([993cafd](https://github.com/team-reflect/reflect-open/commit/993cafdcf0395781add83f097e34ab16bc918791))
* clarify private note tooltip ([#204](https://github.com/team-reflect/reflect-open/issues/204)) ([93192d2](https://github.com/team-reflect/reflect-open/commit/93192d23f1a25aaa74f8d68775b8b838268b2dff))
* clear non-max-lines check warnings ([#502](https://github.com/team-reflect/reflect-open/issues/502)) ([2a05b41](https://github.com/team-reflect/reflect-open/commit/2a05b41ea0e4f1c9ee149e0cc5f867ae41735011))
* contain expanded lightbox images ([#327](https://github.com/team-reflect/reflect-open/issues/327)) ([d5f48df](https://github.com/team-reflect/reflect-open/commit/d5f48df018feac9501fd25c6c4409974429de298))
* correct cascade layer order ([#451](https://github.com/team-reflect/reflect-open/issues/451)) ([9c008bf](https://github.com/team-reflect/reflect-open/commit/9c008bfc4a6e669fd7d973533cd487d80b874d7c))
* **daily-note:** standardize appended sections under H2 with a real heading scale ([#378](https://github.com/team-reflect/reflect-open/issues/378)) ([b54e72d](https://github.com/team-reflect/reflect-open/commit/b54e72d6f6d43bd7e9f121c0d23e741a70b09f94))
* default TestFlight builds to timestamp numbers ([#545](https://github.com/team-reflect/reflect-open/issues/545)) ([fe3dd64](https://github.com/team-reflect/reflect-open/commit/fe3dd64a3b830dff7a5372aa760d3e46c145acab))
* **desktop:** add pinned note hover state ([#506](https://github.com/team-reflect/reflect-open/issues/506)) ([3aa168e](https://github.com/team-reflect/reflect-open/commit/3aa168eb3263458c83e9a70c3c2ccabe0d5cc528))
* **desktop:** align note subject sizing ([#277](https://github.com/team-reflect/reflect-open/issues/277)) ([b6cc2e2](https://github.com/team-reflect/reflect-open/commit/b6cc2e2a30bd4c2b196688fbd81ea1162b99525e))
* **desktop:** allow Twitter and YouTube embeds in CSP frame-src ([#284](https://github.com/team-reflect/reflect-open/issues/284)) ([6748ddd](https://github.com/team-reflect/reflect-open/commit/6748dddc80e7e6ae8a136b4e3e541d2437850653))
* **desktop:** honor the `timeFormat` setting in the `/now` slash command ([#577](https://github.com/team-reflect/reflect-open/issues/577)) ([b86f692](https://github.com/team-reflect/reflect-open/commit/b86f6925a28d6d4eb19840d476cbd4ea99692cb7))
* **desktop:** keep "All notes" selected while editing a named note ([#365](https://github.com/team-reflect/reflect-open/issues/365)) ([6aa2f6c](https://github.com/team-reflect/reflect-open/commit/6aa2f6cdf94d665b1aa947a554ba1d784747f8d1))
* **desktop:** keep deep link copy keyboard-only ([#508](https://github.com/team-reflect/reflect-open/issues/508)) ([f3b881f](https://github.com/team-reflect/reflect-open/commit/f3b881ff3733754813945337a4bae51aced8ce8d))
* **desktop:** lift task toolbar above drag region ([#242](https://github.com/team-reflect/reflect-open/issues/242)) ([5afcece](https://github.com/team-reflect/reflect-open/commit/5afcece0a8abe8fbd3e315ee00752a0621036181))
* **desktop:** lift task toolbar above drag region ([#244](https://github.com/team-reflect/reflect-open/issues/244)) ([ecfdc9a](https://github.com/team-reflect/reflect-open/commit/ecfdc9a1f51967d2fcdabbab2dd556aeec0e79dd))
* **desktop:** match note title body size ([#267](https://github.com/team-reflect/reflect-open/issues/267)) ([4f92fe5](https://github.com/team-reflect/reflect-open/commit/4f92fe5fc2ea44add57608496d22b3af2f13bfeb))
* **desktop:** open autocomplete menus from toolbar trigger buttons ([#509](https://github.com/team-reflect/reflect-open/issues/509)) ([be37a2c](https://github.com/team-reflect/reflect-open/commit/be37a2c88316c4f3a126b9420f50cf2231c32515))
* **desktop:** open custom app URI scheme links from notes ([#600](https://github.com/team-reflect/reflect-open/issues/600)) ([a2fe0f7](https://github.com/team-reflect/reflect-open/commit/a2fe0f77795d6e646c1bc5150f7199702cd38f52))
* **desktop:** prevent transparent table menu background color ([#326](https://github.com/team-reflect/reflect-open/issues/326)) ([2809c8d](https://github.com/team-reflect/reflect-open/commit/2809c8d3946f7a99a060b76419b5441ed0bde442))
* **desktop:** remove phantom blank line under wrapped wikilink chips on iOS ([#606](https://github.com/team-reflect/reflect-open/issues/606)) ([323b194](https://github.com/team-reflect/reflect-open/commit/323b194f71feabbff213ee75b79d9208906f0cf3))
* **desktop:** return graph switcher to chooser ([#512](https://github.com/team-reflect/reflect-open/issues/512)) ([9c777ca](https://github.com/team-reflect/reflect-open/commit/9c777cafca1c1848625b65d68d1fbc99ba0e6f5e))
* **desktop:** smooth daily stream scroll ([#323](https://github.com/team-reflect/reflect-open/issues/323)) ([b807f16](https://github.com/team-reflect/reflect-open/commit/b807f16bb52642df1c28f28a0950e5adb304c51f))
* **desktop:** stop checkbox text shifting on bullet conversion ([#402](https://github.com/team-reflect/reflect-open/issues/402)) ([dacc369](https://github.com/team-reflect/reflect-open/commit/dacc3693465bc3d55b786ab5f511524b9076d01d))
* **desktop:** stop the window-state jump on launch ([#239](https://github.com/team-reflect/reflect-open/issues/239)) ([20269a4](https://github.com/team-reflect/reflect-open/commit/20269a44265b1449e7eedd5b4b4156b0f747c6fe))
* **desktop:** trash notes via NSFileManager to avoid Finder error ([#334](https://github.com/team-reflect/reflect-open/issues/334)) ([61abc14](https://github.com/team-reflect/reflect-open/commit/61abc1471473e5d369d12b993a054141d6b8a0c3))
* **dev:** implement mobile_storage_local in the browser dev bridge ([#538](https://github.com/team-reflect/reflect-open/issues/538)) ([ed3804a](https://github.com/team-reflect/reflect-open/commit/ed3804a6f6fb63e9eea2d6408f35ad3ddf1255bd))
* **editor:** cap editor heading size at --text-xl ([#237](https://github.com/team-reflect/reflect-open/issues/237)) ([f4f38f3](https://github.com/team-reflect/reflect-open/commit/f4f38f3517f379b9aea7f465b98b4e4a34c965ee))
* **editor:** match note title size to the daily subject ([#290](https://github.com/team-reflect/reflect-open/issues/290)) ([0feab8e](https://github.com/team-reflect/reflect-open/commit/0feab8e50a0781798d66355dfbc80faff1986e3d))
* **editor:** scope meowdown theme tokens to root so popups inherit them ([#299](https://github.com/team-reflect/reflect-open/issues/299)) ([b3a95bd](https://github.com/team-reflect/reflect-open/commit/b3a95bde0519f315e943756d367bad3bed7c68ab))
* **editor:** widen spacing between task checkbox and label ([#373](https://github.com/team-reflect/reflect-open/issues/373)) ([00cfdac](https://github.com/team-reflect/reflect-open/commit/00cfdac360971a5f6df5af3cc44c5129f8e8968f))
* enable desktop updater support ([#343](https://github.com/team-reflect/reflect-open/issues/343)) ([cf173a7](https://github.com/team-reflect/reflect-open/commit/cf173a7b4c81cbd033fec77da24ee3f71856ddee))
* hide the editor block handle on iOS ([#677](https://github.com/team-reflect/reflect-open/issues/677)) ([41df38a](https://github.com/team-reflect/reflect-open/commit/41df38a2cd51db25228c7bc6f49bd09d083036fb))
* **icons:** recolor Reflect Beta icon from near-red to purple-violet ([#370](https://github.com/team-reflect/reflect-open/issues/370)) ([a94f6a6](https://github.com/team-reflect/reflect-open/commit/a94f6a68a348f79da3e28b277ae53dfe656a7ca4))
* **ios:** align mobile screen headers ([#543](https://github.com/team-reflect/reflect-open/issues/543)) ([cf9f807](https://github.com/team-reflect/reflect-open/commit/cf9f807a1385960672d2712686bf017b356642e6))
* **ios:** keep image lightbox opener within safe area ([#541](https://github.com/team-reflect/reflect-open/issues/541)) ([2549fdf](https://github.com/team-reflect/reflect-open/commit/2549fdf805c7f39b132df9cab68037f11c15a9d6))
* **ios:** keep the double-tap caret visible through the keyboard raise ([#567](https://github.com/team-reflect/reflect-open/issues/567)) ([c4d8d16](https://github.com/team-reflect/reflect-open/commit/c4d8d1630e0a9f953bb96e622d7df19a42ef1ded))
* **ios:** keep the hide-keyboard button visible in the formatting toolbar ([#544](https://github.com/team-reflect/reflect-open/issues/544)) ([6f3197f](https://github.com/team-reflect/reflect-open/commit/6f3197f2848cd317456a3068a396922363b4193f))
* **ios:** preserve the ShareExtension App Group entitlement in CI TestFlight builds ([#612](https://github.com/team-reflect/reflect-open/issues/612)) ([d1b124a](https://github.com/team-reflect/reflect-open/commit/d1b124aeacb13fae890dbdafdd2866900b54ecc7))
* keep shortcuts dialog readable ([#470](https://github.com/team-reflect/reflect-open/issues/470)) ([ac6503e](https://github.com/team-reflect/reflect-open/commit/ac6503e818506f07c6ef0a1c00cea26b3fe77e7e))
* keep today shortcut anchored after midnight ([#422](https://github.com/team-reflect/reflect-open/issues/422)) ([ae3787d](https://github.com/team-reflect/reflect-open/commit/ae3787d4a86642d7e551c01b4ae402a1ef04dd50))
* link chat citations and tags ([#188](https://github.com/team-reflect/reflect-open/issues/188)) ([f38a321](https://github.com/team-reflect/reflect-open/commit/f38a321ae470e89680c4da9fb4e858dee14fc4ce))
* **macos:** restore system window-management shortcuts by assigning NSApp menu roles after install ([#595](https://github.com/team-reflect/reflect-open/issues/595)) ([6637a84](https://github.com/team-reflect/reflect-open/commit/6637a84a6a44ffe49053978cde11216912e2ceee))
* make chat note references clickable ([#245](https://github.com/team-reflect/reflect-open/issues/245)) ([582c82b](https://github.com/team-reflect/reflect-open/commit/582c82bbc8366bca8c308a235f7be78e85c07093))
* mark prereleases as not latest ([#243](https://github.com/team-reflect/reflect-open/issues/243)) ([2e18ffc](https://github.com/team-reflect/reflect-open/commit/2e18ffc95250401eec26fdc137b0b4b7047a9b41))
* match v1 task row focus styling ([#314](https://github.com/team-reflect/reflect-open/issues/314)) ([f1beb33](https://github.com/team-reflect/reflect-open/commit/f1beb3343709e37b1939c922e1d39e0a2ed3cad9))
* merge master into next (resolve Cargo.toml conflicts) ([44518c2](https://github.com/team-reflect/reflect-open/commit/44518c2ff629f87372aae31b08b2ca5243d71862))
* **mobile:** align task checkboxes ([#584](https://github.com/team-reflect/reflect-open/issues/584)) ([d83d947](https://github.com/team-reflect/reflect-open/commit/d83d94769c6686abe0637ea48626756f437cc47c))
* **mobile:** dismiss the keyboard on return in the Tasks search too ([#636](https://github.com/team-reflect/reflect-open/issues/636)) ([bf389a8](https://github.com/team-reflect/reflect-open/commit/bf389a8ec17fe6947d270ea9f52705abaed393a8))
* **mobile:** don't focus the editor when navigating between notes ([#575](https://github.com/team-reflect/reflect-open/issues/575)) ([189f38a](https://github.com/team-reflect/reflect-open/commit/189f38a47377ddf1afac0adb0cb71f65c5520a05))
* **mobile:** keep the daily double-tap's end-of-note caret in view ([#611](https://github.com/team-reflect/reflect-open/issues/611)) ([1df5183](https://github.com/team-reflect/reflect-open/commit/1df51830b5dd512f7d43cd3547cd4c4426d536ce))
* **mobile:** let the day-swipe snap animation finish before reporting ([#576](https://github.com/team-reflect/reflect-open/issues/576)) ([d6a3231](https://github.com/team-reflect/reflect-open/commit/d6a323173bb1ee233cb743b67da230385b811997))
* **mobile:** mount the swipe target's neighbor while the day snap animates ([#586](https://github.com/team-reflect/reflect-open/issues/586)) ([35cbe88](https://github.com/team-reflect/reflect-open/commit/35cbe88564d9c0655e978205c222cc1753d4e4c8))
* **mobile:** refine month title roll animation ([#588](https://github.com/team-reflect/reflect-open/issues/588)) ([f29f59c](https://github.com/team-reflect/reflect-open/commit/f29f59cf902b3f9eae0903df4ae2dd38a7895e65))
* **mobile:** slow the month-title roll to a full-height ticker ([#604](https://github.com/team-reflect/reflect-open/issues/604)) ([908cda9](https://github.com/team-reflect/reflect-open/commit/908cda9b38600707246f4cabd13a58cdbd731c84))
* move all notes trash action before filters ([#291](https://github.com/team-reflect/reflect-open/issues/291)) ([11520fb](https://github.com/team-reflect/reflect-open/commit/11520fbaf0592306f52efb36ba025d3898b85c29))
* open lightbox images on ios ([#556](https://github.com/team-reflect/reflect-open/issues/556)) ([fd39890](https://github.com/team-reflect/reflect-open/commit/fd398901b68086acc0da707a5f4ca09b9baf8f78))
* pin the iOS webview scroll offset so keyboard focus can't push the app off-screen ([#496](https://github.com/team-reflect/reflect-open/issues/496)) ([7743c53](https://github.com/team-reflect/reflect-open/commit/7743c53952628eac670dae064400a6c1cbeec764))
* reduce published url font size ([#186](https://github.com/team-reflect/reflect-open/issues/186)) ([63fc70c](https://github.com/team-reflect/reflect-open/commit/63fc70cb7b52cfdcacd0aeee5eefe029b1a8146b))
* **release:** bypass brittle Tauri DMG bundling ([#389](https://github.com/team-reflect/reflect-open/issues/389)) ([8e89180](https://github.com/team-reflect/reflect-open/commit/8e891806d08ca17d21902f2585dabc1ac4cce174))
* **release:** drop stale "set updater feed" plan line ([#380](https://github.com/team-reflect/reflect-open/issues/380)) ([d3057de](https://github.com/team-reflect/reflect-open/commit/d3057de745f01ffa74f5d0ff928155a682ca1cd1))
* **release:** keep macOS sidecars launchable ([#533](https://github.com/team-reflect/reflect-open/issues/533)) ([8ea6ca8](https://github.com/team-reflect/reflect-open/commit/8ea6ca8cfee81e9f1cc490b620a7de43de61f65f))
* **release:** sign DMG with CI certificate keychain ([df139cf](https://github.com/team-reflect/reflect-open/commit/df139cf7909307274ad7f9136f721e895988f4ca))
* remove button hover motion ([#549](https://github.com/team-reflect/reflect-open/issues/549)) ([06715ef](https://github.com/team-reflect/reflect-open/commit/06715efaff75443f4d77d5669b0008c16dd44de9))
* remove task row shadow ([#316](https://github.com/team-reflect/reflect-open/issues/316)) ([7fefed2](https://github.com/team-reflect/reflect-open/commit/7fefed242f1384504dabc32132d2d6d44668ce4a))
* render dropped file attachments as file pills ([#491](https://github.com/team-reflect/reflect-open/issues/491)) ([ea10496](https://github.com/team-reflect/reflect-open/commit/ea104965bc9d5bc654f25fbc1f7eb7cb2ef48204))
* replace "Mark as public" with "Un-mark as private" in note actions ([#146](https://github.com/team-reflect/reflect-open/issues/146)) ([b52da27](https://github.com/team-reflect/reflect-open/commit/b52da27aa928b9df454f1fff893ddc358db33ee7))
* reveal the caret when the keyboard changes the visible area ([#688](https://github.com/team-reflect/reflect-open/issues/688)) ([156bd26](https://github.com/team-reflect/reflect-open/commit/156bd2601c6d4cba3b2c7d0d5cb30c5654f6b2da))
* scroll focused task into view ([#312](https://github.com/team-reflect/reflect-open/issues/312)) ([34a30f9](https://github.com/team-reflect/reflect-open/commit/34a30f988025e0b3a33816ce7851b273a5407692))
* serve note images off the UI thread via a reflect-asset protocol ([#583](https://github.com/team-reflect/reflect-open/issues/583)) ([87b93b1](https://github.com/team-reflect/reflect-open/commit/87b93b1aef7a966fca56456c7541088e8977d994))
* show github backup settings for icloud graphs ([#558](https://github.com/team-reflect/reflect-open/issues/558)) ([bfb6111](https://github.com/team-reflect/reflect-open/commit/bfb6111dcf300bef6804103e28edbd37a7f0ad38))
* simplify backlink styles ([#684](https://github.com/team-reflect/reflect-open/issues/684)) ([45714df](https://github.com/team-reflect/reflect-open/commit/45714df0baa96fe44d981674bbc5af63b1c53f91))
* sort incoming backlinks by source recency (V1 parity) ([#522](https://github.com/team-reflect/reflect-open/issues/522)) ([753f93c](https://github.com/team-reflect/reflect-open/commit/753f93c99a3603f5baba5275fe89fcb245550251))
* target mobile link-filter badges by picked path, not title ([#480](https://github.com/team-reflect/reflect-open/issues/480)) ([d386fee](https://github.com/team-reflect/reflect-open/commit/d386fee551aff00b009eacd68531b6ce5f4f6c7c))
* **tasks:** reconcile Task View's struck rows with tasks reopened at the source note ([#527](https://github.com/team-reflect/reflect-open/issues/527)) ([870e80c](https://github.com/team-reflect/reflect-open/commit/870e80c25f871f9f9ae922b3dec06d1e14627ad7))
* tidy similar notes sidebar ([#195](https://github.com/team-reflect/reflect-open/issues/195)) ([6c436a2](https://github.com/team-reflect/reflect-open/commit/6c436a2fcbf86682577e50e7bef09b70912119fe))
* tone down trash note action color ([#203](https://github.com/team-reflect/reflect-open/issues/203)) ([0ab1f70](https://github.com/team-reflect/reflect-open/commit/0ab1f70a3d8bc4ced8ef7b25c64fd9e4c9e2908e))
* update iOS onboarding folder copy ([#552](https://github.com/team-reflect/reflect-open/issues/552)) ([fab9567](https://github.com/team-reflect/reflect-open/commit/fab95672c42e51afc31680801b304148bb22428a))
* update meowdown to ^0.42.1 ([#692](https://github.com/team-reflect/reflect-open/issues/692)) ([66fad1c](https://github.com/team-reflect/reflect-open/commit/66fad1c920aea8c2084c1905aba3f2ade9b3ee2d))
* **update:** clear stale Install action while update downloads ([#375](https://github.com/team-reflect/reflect-open/issues/375)) ([1808ced](https://github.com/team-reflect/reflect-open/commit/1808ced4b9cb3176915e71cbafcbea21389bbc03))
* use hide markdown syntax setting ([#317](https://github.com/team-reflect/reflect-open/issues/317)) ([cddb3b3](https://github.com/team-reflect/reflect-open/commit/cddb3b3b4716ad917520a71577afc011f0900176))
* **windows:** seed the note window's first route — no daily-note flash ([#565](https://github.com/team-reflect/reflect-open/issues/565)) ([381bf56](https://github.com/team-reflect/reflect-open/commit/381bf56d682ce16c2482faaa1a43897d4254e2cc))
* wrap forget graph dialog path ([#519](https://github.com/team-reflect/reflect-open/issues/519)) ([0f70efc](https://github.com/team-reflect/reflect-open/commit/0f70efc425452a2c38bcdba6dcdb2f921fe8c143))


### Performance Improvements

* focused performance pass — memoization, DB indexes, startup deferral ([#233](https://github.com/team-reflect/reflect-open/issues/233)) ([ba7105c](https://github.com/team-reflect/reflect-open/commit/ba7105cb3cb1f4b960d431fbbd3d7be956539dc6))
* **index:** stamp echoes with real mtimes and self-heal stored ones ([#555](https://github.com/team-reflect/reflect-open/issues/555)) ([87cfb3d](https://github.com/team-reflect/reflect-open/commit/87cfb3ddc26d8282bf852a269350cedffab260b3))
* **ios:** fix first-launch freeze on large iCloud graphs ([#532](https://github.com/team-reflect/reflect-open/issues/532)) ([a3c239f](https://github.com/team-reflect/reflect-open/commit/a3c239f0013e84ea04ea3398cca781e7eaee7dbf))
* **ios:** overlap the mobile boot chain — warm platform/chunk/storage, dedupe the settings load ([#546](https://github.com/team-reflect/reflect-open/issues/546)) ([13016c0](https://github.com/team-reflect/reflect-open/commit/13016c0c32f88d3d6199d2edc5a22f4f3574676d))
* **ios:** pace the first-sync burst — sequenced downloads, throttled refetches, spaced sweeps ([#539](https://github.com/team-reflect/reflect-open/issues/539)) ([60bd760](https://github.com/team-reflect/reflect-open/commit/60bd760b9f25d2d4ca6feb563261c2a2c573052b))
* memoize hot-path render churn (daily stream, palette, sidebar, calendar) ([#294](https://github.com/team-reflect/reflect-open/issues/294)) ([f76be20](https://github.com/team-reflect/reflect-open/commit/f76be20ea53304a80d6ee03e82cd7f5cf5c345af))
* **mobile:** native reconcile scan + work-gated index-progress pill ([#568](https://github.com/team-reflect/reflect-open/issues/568)) ([8544cb0](https://github.com/team-reflect/reflect-open/commit/8544cb02888a8f59aff32c4af9f0b2e15cd9f5a2))
