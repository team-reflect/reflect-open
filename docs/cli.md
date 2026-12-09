# The `reflect` CLI

A small, self-contained read/discovery CLI over a Reflect graph (Plan 14). It
reads the graph's markdown files directly and opens `.reflect/index.sqlite`
strictly read-only, so no running desktop app is required. It never writes:
markdown edits are the write path, and the desktop app refreshes the index.

```
reflect today              # print today's daily note
reflect search <query>     # ranked full-text search over the index
reflect show <note>        # print a note by date, path, title, or alias
reflect path <note>        # resolve a note to its absolute path
reflect open <note>        # open a note in the app (reflect:// deep link)
reflect tasks              # list the open tasks of the graph
```

`reflect --help` lists the flags, graph resolution order, and exit codes
(`apps/cli/src/main.rs`). Built from `apps/cli` (`cargo build -p reflect-cli`);
bundled with the desktop app as a Tauri sidecar (macOS:
`Reflect.app/Contents/MacOS/reflect`, Linux `.deb`: `/usr/bin/reflect`). For
local development: `cargo install --path apps/cli`.

## Design choices

- **No fallback to the desktop app's recent-graphs config.** The graph comes
  only from `--graph`, `$REFLECT_GRAPH`, or a `.reflect/` walk-up, so the CLI
  stays deterministic for scripts and agents.
- **Private notes are invisible.** Notes with `private: true` give no content,
  no paths, and no search hits, and no flag overrides this. `show`, `today`,
  `path`, and `open` explain on stderr and exit `3`. The check reads the
  resolved file's own frontmatter, never just the index row, so a stale index
  can't leak a just-flagged note.
- **stdout carries only data** (content, paths, or JSON). Warnings and errors
  go to stderr.
- **The CLI never runs the indexer.** `search` and `tasks` exit `4` without an
  index (open the graph in Reflect to build it). When files diverge from the
  index, results still return with a stderr warning and `"stale": true`.
- **Search ranks like the app.** Terms match literally (FTS5 operators have no
  meaning) at word starts, so `car` finds `Car log`, never `Oscar party`.
- **`today --path` and `path YYYY-MM-DD` print the would-be daily path** before
  the file exists. Dailies are created lazily, so this is how scripts create
  them.
- **`open` uses the most durable address**: the date for dailies, the
  frontmatter `id` when present (it survives renames), else the path
  ([docs/deep-links.md](deep-links.md)). The CLI does not mint ids; "Copy deep
  link" in the app does. `--print` prints the URL without launching the app.
- **`tasks` lists the round (`+ [ ]`) tasks from the index**, by note path and
  then in document order. `--done` lists the completed tasks, `--all` both,
  and `--note <note>` the tasks of one note. Task text and breadcrumbs (the
  headings above the task, then its parent list items) are Markdown. `dueDate`
  is the first `[[YYYY-MM-DD]]` link of the task, and `date` the daily date of
  its note.
- Ambiguous `show`/`path` matches resolve to the first path alphabetically and
  list the others on stderr.

## For agents

The commands above plus `--json` are the supported automation surface. The JSON
shapes are locked by `apps/cli/tests/cli.rs`. Field names and exit codes are
stable: new fields may be added, existing ones won't change meaning. Reading a
private note is not possible through this surface by design. Don't work around
it by reading graph files directly unless the user asked for that.

Settings → Agents installs a per-graph agent skill
(`~/.agents/skills/reflect-<graph-slug>/SKILL.md`) that teaches coding agents
this contract. A `reflect-managed` sha256 marker lets the app refresh its own
installs without overwriting a hand-edited one
(`apps/tauri/src/skill.rs`).

### Optional headless hybrid search

The separate `reflect-agent-hybrid` binary adds local semantic matches to
ranked full-text search. It is opt-in at build time and is not bundled with
the desktop app. The standard `reflect search` command stays keyword-only.

From the workspace root after installing dependencies, build the binary and
bundle its note projector (Node 22.18 or later):

```sh
cargo build --locked --release -p reflect-cli --features agent-hybrid --bin reflect-agent-hybrid
node node_modules/.pnpm/rolldown@1.3.4/node_modules/rolldown/bin/cli.mjs \
  packages/core/src/embeddings/agent-projector.ts --platform node --format esm \
  --file agent-projector.mjs
```

Use the pinned EmbeddingGemma GGUF from
[`crates/embed/src/lib.rs`](../crates/embed/src/lib.rs). With absolute paths
in `GRAPH`, `MODEL`, and `PROJECTOR`, run the writer after syncing the graph,
then query the index:

```sh
target/release/reflect-agent-hybrid --graph "$GRAPH" --model "$MODEL" \
  refresh --node "$(command -v node)" --projector "$PROJECTOR"
target/release/reflect-agent-hybrid --graph "$GRAPH" --model "$MODEL" \
  search --json -- "query"
```

Only `refresh` writes the index. It reuses vectors for unchanged chunks;
serialize it with other writers to the same graph and expose only `search`
to read-only agents. Model inputs and vectors stay local. Search excludes
private notes and rechecks the current files before returning hits. A note
edited since its last hybrid refresh can still match by keyword, but its old
embedding passages are not returned. The same check covers changes to the
note's attachment descriptions. Exact titles rank first. JSON includes the
actual `mode` (`hybrid` or `keyword`) and
`lexical` and `semantic` flags for each result. Search falls back to keywords
when no usable semantic matches are available, including during an incomplete
refresh or when local inference fails.

## Development notes

- The CLI deliberately duplicates a thin read-side contract from
  `@reflect/core` (path conventions, fold keys, frontmatter coercions, title
  derivation, SHA-256 hashing, FTS match syntax). Each Rust module names its
  TS counterpart. The shared parity corpus in
  [`fixtures/parity/`](../fixtures/parity/README.txt) pins the contract: TS
  generates `expected.json` from the real core pipeline and the Rust tests
  assert against it. Don't grow the surface.
- tauri-build requires the sidecar binary
  (`apps/tauri/binaries/`, gitignored) to exist before the desktop
  crate compiles. `pnpm tauri dev`/`build` stage it automatically. Before a
  bare `cargo build/test --workspace`, run `pnpm --filter @reflect/tauri
  sidecar` once.
