import reactGoogleTranslate from 'eslint-plugin-react-google-translate'
import { defineESLintConfig } from '@ocavue/eslint-config'
import ts from 'typescript'

// Lint rules that keep the service architecture.
// Each block names the rule of the architecture that it protects. An exception
// is a file in a list here, with its reason: never an inline disable comment.

const SOURCE_EXTENSIONS = '{ts,tsx}'

/**
 * `vi.mock` / `vi.doMock` only for the listed module specifiers. An entry that
 * ends in `*` allows every specifier with that prefix.
 */
const viMockAllowlistRule = {
  meta: {
    type: 'problem',
    schema: [
      {
        type: 'object',
        properties: { allow: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    ],
    messages: {
      notAllowed:
        '`vi.mock` of "{{specifier}}" is not on the allowlist. Build `createTestCoreServices()` and render with `renderInApp` (seed a test double or spy on `app.<service>`), or mount the real provider in `wrapper`. Only a pure UI child or a heavy child may be mocked: list it in `eslint.config.js` with a reason.',
      notLiteral: 'Pass the module specifier of `vi.mock` as a string literal.',
    },
  },
  create(context) {
    const allow = context.options[0]?.allow ?? []
    const isAllowed = (specifier) => {
      return allow.some((entry) => {
        return entry.endsWith('*') ? specifier.startsWith(entry.slice(0, -1)) : specifier === entry
      })
    }
    return {
      CallExpression(node) {
        const { callee } = node
        if (
          callee.type !== 'MemberExpression' ||
          callee.object.type !== 'Identifier' ||
          callee.object.name !== 'vi' ||
          callee.property.type !== 'Identifier' ||
          (callee.property.name !== 'mock' && callee.property.name !== 'doMock')
        ) {
          return
        }
        const [first] = node.arguments
        if (first?.type !== 'Literal' || typeof first.value !== 'string') {
          context.report({ node, messageId: 'notLiteral' })
          return
        }
        if (!isAllowed(first.value)) {
          context.report({ node, messageId: 'notAllowed', data: { specifier: first.value } })
        }
      },
    }
  },
}

/**
 * `MaybePromise<T>` from `@reflect/utils`, not a hand-written `T | Promise<T>`.
 * The rule compares the source text of the union members. It skips the
 * definition itself: a generic type alias whose whole body is `P | Promise<P>`
 * for one of its type parameters `P`.
 */
const maybePromiseRule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      useMaybePromise: 'Use `MaybePromise<T>` from `@reflect/utils` instead of `T | Promise<T>`.',
    },
  },
  create(context) {
    const text = (node) => context.sourceCode.getText(node)
    const isDefinition = (union, value) => {
      return (
        union.parent.type === 'TSTypeAliasDeclaration' &&
        union.types.length === 2 &&
        union.parent.typeParameters?.params.some((param) => param.name.name === text(value))
      )
    }
    return {
      TSUnionType(node) {
        const members = new Set(node.types.map(text))
        for (const type of node.types) {
          const args = type.typeArguments?.params
          if (
            type.type !== 'TSTypeReference' ||
            type.typeName.type !== 'Identifier' ||
            type.typeName.name !== 'Promise' ||
            args?.length !== 1
          ) {
            continue
          }
          const values = args[0].type === 'TSUnionType' ? args[0].types : args
          if (isDefinition(node, args[0])) {
            return
          }
          if (values.every((value) => members.has(text(value)))) {
            context.report({ node, messageId: 'useMaybePromise' })
            return
          }
        }
      },
    }
  },
}

/**
 * Zod, not a type assertion, for parsed JSON: `JSON.parse(text) as T` and
 * `<T>JSON.parse(text)` skip the check that the data has the shape of `T`.
 */
const jsonParseAssertionRule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      useZod:
        'Parse JSON with a Zod schema (`schema.parse(JSON.parse(text))`), not a type assertion.',
    },
  },
  create(context) {
    const isJsonParse = (node) => {
      return (
        node.type === 'CallExpression' &&
        node.callee.type === 'MemberExpression' &&
        node.callee.object.type === 'Identifier' &&
        node.callee.object.name === 'JSON' &&
        node.callee.property.type === 'Identifier' &&
        node.callee.property.name === 'parse'
      )
    }
    const check = (node) => {
      if (isJsonParse(node.expression)) {
        context.report({ node, messageId: 'useZod' })
      }
    }
    return { TSAsExpression: check, TSTypeAssertion: check }
  },
}

/**
 * No `'use client'` / `'use server'` directives: the app is a Vite SPA with no
 * server components.
 */
const noServerDirectivesRule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      noDirective: 'Remove `{{directive}}`: the app is a Vite SPA with no server components.',
    },
  },
  create(context) {
    return {
      ExpressionStatement(node) {
        if (node.directive === 'use client' || node.directive === 'use server') {
          context.report({ node, messageId: 'noDirective', data: { directive: node.directive } })
        }
      },
    }
  },
}

/**
 * Only the composition roots import `boot.ts`: everything else reads services
 * from `useCoreServices()` / `useAppServices()` or takes them in `deps`.
 */
const bootImportRule = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      noBootImport:
        'Only `main.tsx` and `platform-root.*.tsx` import `boot.ts`. Read services from `useCoreServices()` / `useAppServices()`, or take them in `deps`.',
    },
  },
  create(context) {
    const check = (node) => {
      const source = node.source
      if (source?.type === 'Literal' && /(?:^@\/|\/)boot(?:\.ts)?$/.test(String(source.value))) {
        context.report({ node, messageId: 'noBootImport' })
      }
    }
    return {
      ImportDeclaration: check,
      ImportExpression: check,
      ExportAllDeclaration: check,
      ExportNamedDeclaration: check,
    }
  },
}

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

const TODO_MARKER = /^[\s*]*(TODO|FIXME|HACK|XXX)\b/m
const ISSUE_LINK = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+/

const todoIssueLinkRule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      noLink: 'Link `{{marker}}` to a GitHub issue, or delete it.',
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const marker = TODO_MARKER.exec(comment.value)
          if (marker && !ISSUE_LINK.test(comment.value)) {
            context.report({ loc: comment.loc, messageId: 'noLink', data: { marker: marker[1] } })
          }
        }
      },
    }
  },
}

// Commented-out code compiles once its markers are gone. Prose almost never
// does, and needs one of these characters or keywords to parse as a statement.
const CODE_HINT = /[;{}]|=>|\w\(.*\)|^\s*(?:const|let|import|export|return|if|await)\b/m

function parses(text) {
  const { diagnostics } = ts.transpileModule(text, {
    reportDiagnostics: true,
    fileName: 'comment.tsx',
    compilerOptions: { jsx: ts.JsxEmit.Preserve },
  })
  return diagnostics.length === 0
}

function isCode(text) {
  if (!CODE_HINT.test(text)) return false
  // A function body admits `return` and `await` lines.
  if (!parses(text) && !parses(`async function body() {\n${text}\n}`)) return false
  const source = ts.createSourceFile(
    'comment.tsx',
    text,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TSX,
  )
  // A lone word or name (`foo`, `a.b`) is prose; a call, declaration, or block is code.
  return source.statements.some((statement) => {
    return (
      !ts.isExpressionStatement(statement) ||
      !(
        ts.isIdentifier(statement.expression) || ts.isPropertyAccessExpression(statement.expression)
      )
    )
  })
}

const noCommentedOutCodeRule = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: {
      code: 'Delete commented-out code: git keeps the history.',
    },
  },
  create(context) {
    return {
      Program() {
        const comments = context.sourceCode.getAllComments()
        const groups = []
        for (const comment of comments) {
          if (comment.type === 'Block' && comment.value.startsWith('*')) continue
          const last = groups.at(-1)?.at(-1)
          if (
            comment.type === 'Line' &&
            last?.type === 'Line' &&
            last.loc.end.line === comment.loc.start.line - 1 &&
            last.loc.start.column === comment.loc.start.column
          ) {
            groups.at(-1).push(comment)
          } else {
            groups.push([comment])
          }
        }
        for (const group of groups) {
          const text = group.map((comment) => comment.value).join('\n')
          if (/^\s*(?:eslint|oxlint|@ts-|global\b|#__PURE__|@__PURE__)/.test(text)) continue
          if (isCode(text)) {
            context.report({
              loc: { start: group[0].loc.start, end: group.at(-1).loc.end },
              messageId: 'code',
            })
          }
        }
      },
    }
  },
}

const architecturePlugin = {
  rules: {
    'boot-import': bootImportRule,
    'json-parse-assertion': jsonParseAssertionRule,
    'maybe-promise': maybePromiseRule,
    'no-commented-out-code': noCommentedOutCodeRule,
    'no-server-directives': noServerDirectivesRule,
    'todo-issue-link': todoIssueLinkRule,
    'vi-mock-allowlist': viMockAllowlistRule,
  },
}

// ---------------------------------------------------------------------------
// `vi.mock` allowlists
// ---------------------------------------------------------------------------

/** Mocked in any web test: pure UI children and heavy children. */
const WEB_VI_MOCK_ALLOW = [
  // The ProseKit editor: a test of a screen around it uses a probe.
  '@/editor/note-editor.tsx',
  // The read-only Markdown renderer loads the same editor stack.
  '@/editor/markdown-preview.tsx',
]

/** Extra specifiers for one web test file, each with its reason. */
const WEB_VI_MOCK_ALLOW_BY_FILE = {
  // Platform adapters: the test stands in for the Tauri API under the adapter.
  'apps/web/src/services/*.test.ts': ['@tauri-apps/*'],

  // Heavy children: the pane and the task row mount the editor.
  'apps/web/src/components/daily-stream.focus.test.tsx': ['@/components/note-pane.tsx'],
  'apps/web/src/components/tasks/tasks-screen.test.tsx': ['./task-editor'],

  // The real resolver only lets `reflect-asset:` media through, which no test
  // browser can load; the mock also widens `X_MEDIA_URL_PROTOCOLS`.
  'apps/web/src/editor/note-editor.test.tsx': ['@/editor/use-x-post-resolver.ts'],
}

/**
 * The extension has no service layer: its modules reach `wxt/browser` and each
 * other directly. The list is today's mocks, so a new target still fails.
 */
const EXTENSION_VI_MOCK_ALLOW = [
  'wxt/browser',
  './bookmark-settings',
  './extract-page-text',
  './flush',
  './like-settings',
  './native',
  './use-captured-page',
  './x-save',
  '@/lib/flush',
  '@/lib/page-text',
  '@/lib/popup-preferences',
  '@/lib/save-capture',
]

function viMockBlock(files, allow) {
  return {
    files,
    plugins: { architecture: architecturePlugin },
    rules: { 'architecture/vi-mock-allowlist': ['error', { allow }] },
  }
}

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------

const CHROME_RENDERER_IMPORT_MESSAGE =
  'Declare chrome through `ChromeTopBar`, `useScreenChrome` and `useChromeModal` from `@/mobile/chrome/`. Only `ChromeRendererProvider` picks a renderer.'

const TAURI_IMPORT_MESSAGE =
  'Only the platform adapters in `apps/web/src/services/` (and `boot.ts`, `main.tsx`) import `@tauri-apps/*`. Read the service from `useCoreServices()` or take it in `ctx`.'

// A selector, not `no-restricted-imports`: that rule also reports
// `import * as React from 'react'`.
const REACT_ACT_SELECTOR = {
  selector: 'ImportDeclaration[source.value="react"] > ImportSpecifier[imported.name="act"]',
  message:
    "Import `act` from '@/test-utils/act.ts': it sets `IS_REACT_ACT_ENVIRONMENT` for the scope, so React does not warn.",
}

/** `import()` of a restricted package, which `no-restricted-imports` does not see. */
function dynamicImportSelector(pattern, message) {
  return { selector: `ImportExpression[source.value=/${pattern}/]`, message }
}

// ---------------------------------------------------------------------------
// Module-level state
// ---------------------------------------------------------------------------

const MODULE_LET_SELECTORS = [
  {
    selector:
      ':matches(Program > VariableDeclaration[kind="let"], Program > ExportNamedDeclaration > VariableDeclaration[kind="let"])',
    message:
      'No module-level mutable state in `@reflect/core`: state lives in the `#` fields of the service that `createXxxService(deps)` builds, so each `createCoreServices()` (and each test) gets its own.',
  },
]

// ---------------------------------------------------------------------------
// Code shape: no overloads, no accessors, `#` for private members
// ---------------------------------------------------------------------------

const ACCESSOR_MESSAGE = 'No accessors. Write getX() / setX().'
const ACCESSIBILITY_MESSAGE = 'Use # for private members; no accessibility modifiers.'

const SAFE_AREA_MESSAGE =
  'Use the `tailwindcss-safe-area` utilities (`pt-safe`, `px-safe-offset-4`, …), not `env(safe-area-inset-*)`.'

/** `env(safe-area-inset-*)` written in a string or a template literal. */
const SAFE_AREA_SELECTORS = [
  { selector: String.raw`Literal[value=/env\(safe-area-inset/]`, message: SAFE_AREA_MESSAGE },
  {
    selector: String.raw`TemplateElement[value.raw=/env\(safe-area-inset/]`,
    message: SAFE_AREA_MESSAGE,
  },
]

const CODE_SHAPE_SELECTORS = [
  {
    selector: 'TSDeclareFunction',
    message: 'No function overloads. Write one function per signature.',
  },
  { selector: "MethodDefinition[kind='get']", message: ACCESSOR_MESSAGE },
  { selector: "MethodDefinition[kind='set']", message: ACCESSOR_MESSAGE },
  { selector: "Property[kind='get']", message: ACCESSOR_MESSAGE },
  { selector: "Property[kind='set']", message: ACCESSOR_MESSAGE },
  { selector: 'PropertyDefinition[accessibility]', message: ACCESSIBILITY_MESSAGE },
  { selector: 'MethodDefinition[accessibility]', message: ACCESSIBILITY_MESSAGE },
  { selector: 'TSParameterProperty', message: ACCESSIBILITY_MESSAGE },
]

// ---------------------------------------------------------------------------
// Console
// ---------------------------------------------------------------------------

const NO_CONSOLE = [
  'error',
  {
    name: 'console',
    message:
      'Log through `LoggerService` (`deps.logger`, `useCoreServices().logger`, `ctx.logger`). A test asserts on `createTestLoggerService().getErrors()` / `getWarnings()`.',
  },
]

const WEB_SELECTORS = [
  REACT_ACT_SELECTOR,
  dynamicImportSelector(String.raw`^@tauri-apps\/`, TAURI_IMPORT_MESSAGE),
  ...SAFE_AREA_SELECTORS,
  ...CODE_SHAPE_SELECTORS,
]

export default defineESLintConfig(
  {
    react: {
      version: '19.3',
      reactCompiler: true,
      files: ['**/*.tsx', './apps/web/src/**/*.ts'],
    },
    markdown: false,
    packageJson: false,
    command: true,
    perfectionist: false,
    jsdoc: false,
  },
  {
    ignores: [
      './design-system/',
      '**/.wxt/',
      '**/.output/',
      'apps/ios/Extensions/',
      'packages/index-wasm/pkg/',
    ],
  },
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
      reportUnusedInlineConfigs: 'error',
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.mjs'],
    /// keep-sorted
    rules: {
      '@eslint-react/set-state-in-effect': 'off',
      '@typescript-eslint/no-base-to-string': 'off',
    },
  },
  {
    files: [`**/*.${SOURCE_EXTENSIONS}`],
    plugins: { architecture: architecturePlugin },
    rules: {
      // `import('x').T` in a type position: write a top-level `import type`.
      '@typescript-eslint/consistent-type-imports': ['warn', { disallowTypeAnnotations: true }],
      'architecture/maybe-promise': 'error',
      'architecture/no-commented-out-code': 'error',
      'architecture/no-server-directives': 'error',
      'architecture/todo-issue-link': 'error',
      '@eslint-community/eslint-comments/require-description': 'error',
      '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
      'unicorn/filename-case': ['error', { case: 'kebabCase' }],
      'no-restricted-properties': [
        'error',
        {
          object: 'AbortSignal',
          property: 'any',
          message:
            'Use `anySignal` (`apps/web/src/lib/any-signal.ts`): WebKit can collect an `AbortSignal.any` result that only listener options hold.',
        },
      ],
    },
  },
  {
    files: [`packages/core/**/*.${SOURCE_EXTENSIONS}`],
    rules: {
      'no-restricted-syntax': ['error', ...CODE_SHAPE_SELECTORS],
    },
  },

  // Rule: untrusted JSON goes through Zod. IPC and wasm results are typed by
  // the Rust command table; tests and scripts parse their own output.
  {
    files: [
      `apps/web/src/**/*.${SOURCE_EXTENSIONS}`,
      `apps/extension/**/*.${SOURCE_EXTENSIONS}`,
      `packages/{app,core,modules,utils}/src/**/*.${SOURCE_EXTENSIONS}`,
    ],
    ignores: [`**/*.test.${SOURCE_EXTENSIONS}`, '**/testing/**', '**/test-utils/**'],
    plugins: { architecture: architecturePlugin },
    rules: { 'architecture/json-parse-assertion': 'error' },
  },

  // `NoteTools` is a `type`: the AI SDK's `ToolSet` needs an index signature,
  // which an interface does not have.
  {
    files: ['packages/core/src/ai/chat/note-tools-service.ts'],
    rules: { '@typescript-eslint/consistent-type-definitions': 'off' },
  },

  // Rule: only the composition roots import `boot.ts`.
  {
    files: [`apps/web/src/**/*.${SOURCE_EXTENSIONS}`],
    ignores: ['apps/web/src/main.tsx', 'apps/web/src/platform-root.*.tsx'],
    plugins: { architecture: architecturePlugin },
    rules: { 'architecture/boot-import': 'error' },
  },

  // Generated from Rust: `Option<serde_json::Value>` prints as `unknown | null`.
  {
    files: ['packages/types/src/*-gen.ts'],
    rules: {
      '@typescript-eslint/consistent-type-definitions': 'off',
      '@typescript-eslint/no-redundant-type-constituents': 'off',
    },
  },

  // Rule: no module-level state in core. Every service is built by
  // `createCoreServices(adapters)` and holds its state in its own `#` fields.
  {
    files: [`packages/core/src/**/*.${SOURCE_EXTENSIONS}`],
    ignores: [`**/*.test.${SOURCE_EXTENSIONS}`],
    rules: {
      'no-restricted-syntax': ['error', ...MODULE_LET_SELECTORS, ...CODE_SHAPE_SELECTORS],
    },
  },

  // Rule: the desktop app reaches the platform through the adapters in
  // `services/`. Everything else gets a service from `useCoreServices()` / `ctx`.
  // Also: tests use the `act` of `test-utils/act.ts`.
  {
    files: [`apps/web/src/**/*.${SOURCE_EXTENSIONS}`],
    ignores: ['apps/web/src/test-utils/act.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['@tauri-apps/*'], message: TAURI_IMPORT_MESSAGE }] },
      ],
      'no-restricted-syntax': ['error', ...WEB_SELECTORS],
    },
  },
  {
    files: [
      // The adapters.
      `apps/web/src/services/**/*.${SOURCE_EXTENSIONS}`,
      // The composition roots: `boot.ts` picks the shell's adapters before
      // any service exists; `main.tsx` is listed with it. Neither imports
      // from Tauri today.
      'apps/web/src/boot.ts',
      'apps/web/src/main.tsx',
    ],
    rules: {
      'no-restricted-imports': 'off',
      'no-restricted-syntax': ['error', REACT_ACT_SELECTOR, ...CODE_SHAPE_SELECTORS],
    },
  },

  // Rule: screen-level code reads the history entry of its own screen. The
  // mobile stack keeps several screens mounted, and the router state is the
  // entry of the one on top. A later `no-restricted-syntax` replaces an
  // earlier one, so this block repeats the selectors of `apps/web/src`.
  {
    files: [
      `apps/web/src/mobile/screens/**/*.${SOURCE_EXTENSIONS}`,
      'apps/web/src/mobile/mobile-screen.tsx',
      'apps/web/src/mobile/chat-composer.tsx',
      'apps/web/src/components/daily-stream.tsx',
      `apps/web/src/components/tasks/**/*.${SOURCE_EXTENSIONS}`,
      'apps/web/src/lib/use-scroll-restoration.ts',
      'apps/web/src/routing/scroll-restore.tsx',
    ],
    ignores: [`**/*.test.${SOURCE_EXTENSIONS}`],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...WEB_SELECTORS,
        {
          selector: 'CallExpression[callee.name="useRouterState"]',
          message: 'Screen-level code reads its own entry: use `useScreenEntry()`.',
        },
      ],
    },
  },

  // Rule: mobile screens declare their chrome and never reach a renderer. The
  // web and native renderers live in `mobile/chrome/web/` and
  // `mobile/chrome/native/`; only `mobile/chrome/` imports them.
  {
    files: [`apps/web/src/**/*.${SOURCE_EXTENSIONS}`],
    ignores: [
      'apps/web/src/mobile/chrome/**',
      // The test helper reads the posted native state.
      'apps/web/src/test-utils/native-chrome.tsx',
      // The files where `no-restricted-imports` is off.
      `apps/web/src/services/**/*.${SOURCE_EXTENSIONS}`,
      'apps/web/src/boot.ts',
      'apps/web/src/main.tsx',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@tauri-apps/*'], message: TAURI_IMPORT_MESSAGE },
            {
              group: ['@/mobile/chrome/native/*', '@/mobile/chrome/web/*'],
              message: CHROME_RENDERER_IMPORT_MESSAGE,
            },
          ],
        },
      ],
    },
  },

  // Rule: the extension imports WXT APIs from their real `wxt/*` paths. The
  // `#imports` alias resolves only through WXT's Vite plugin.
  {
    files: [`apps/extension/**/*.${SOURCE_EXTENSIONS}`],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '#imports',
              message: 'Import from the real `wxt/*` path, e.g. `wxt/utils/define-background`.',
            },
          ],
        },
      ],
    },
  },

  // Rule: all diagnostics go through `LoggerService`, in the app and in tests.
  {
    files: [`apps/web/src/**/*.${SOURCE_EXTENSIONS}`, `packages/*/src/**/*.${SOURCE_EXTENSIONS}`],
    ignores: [
      // The console implementation of `LoggerService`, and its test.
      'packages/core/src/ports/logger-service.ts',
      'packages/core/src/ports/logger-service.test.ts',
      // Boot-time: the platform facts are read before any service exists
      // (they decide which services to build).
      'apps/web/src/services/detect-platform.ts',
      // The in-memory backend of browser dev. It stands in for the Rust side
      // of the IPC bridge and has no services.
      'apps/web/src/dev/**',
    ],
    rules: { 'no-restricted-globals': NO_CONSOLE },
  },

  // Rule: a test builds its services (`createTestCoreServices`, `renderInApp`)
  // and does not replace modules. `vi.mock` is for pure UI children and heavy
  // children only; `@reflect/core`, `@/lib/*` and the providers that are a
  // thin shell over a service are never on the list.
  viMockBlock([`packages/**/*.${SOURCE_EXTENSIONS}`], []),
  viMockBlock([`apps/web/**/*.${SOURCE_EXTENSIONS}`], WEB_VI_MOCK_ALLOW),
  ...Object.entries(WEB_VI_MOCK_ALLOW_BY_FILE).map(([file, allow]) => {
    return viMockBlock([file], [...WEB_VI_MOCK_ALLOW, ...allow])
  }),
  viMockBlock([`apps/extension/**/*.${SOURCE_EXTENSIONS}`], EXTENSION_VI_MOCK_ALLOW),
  // Rule: JSX text survives Google Translate, which swaps text nodes for
  // `<font>` elements. A conditional text node with siblings makes React crash
  // or show stale text, so join the text into one string or wrap it in an element.
  {
    files: ['**/*.tsx'],
    plugins: { 'react-google-translate': reactGoogleTranslate },
    rules: {
      'react-google-translate/no-conditional-text-nodes-with-siblings': 'error',
    },
  },
)
