import failOnConsole from 'vitest-fail-on-console'

// Core logs through `LoggerService`, and the test logger records instead of
// printing. So any `console.warn` / `console.error` in a core test is a leak:
// production code that bypasses the logger, or a dependency that prints.
// eslint-disable-next-line @typescript-eslint/no-unsafe-call -- the package's declarations use an extensionless import that `NodeNext` cannot follow
failOnConsole({
  shouldFailOnWarn: true,
  shouldFailOnError: true,
})
