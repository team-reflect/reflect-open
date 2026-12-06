// Writes one line per test file start and end, with a wall clock timestamp, to $LAB_DIR/files.tsv.
import { appendFileSync } from 'node:fs'
import type { Reporter, TestModule } from 'vitest/node'

const out = `${process.env.LAB_DIR ?? '.'}/files.tsv`

function write(event: string, testModule: TestModule): void {
  const id = testModule.moduleId.replace(/^.*\/apps\/web\//, '')
  const state = event === 'end' ? testModule.state() : ''
  const ms = event === 'end' ? Math.round(testModule.diagnostic().duration) : ''
  appendFileSync(out, `${Date.now()}\t${event}\t${id}\t${state}\t${ms}\n`)
}

export default class FileTimelineReporter implements Reporter {
  onTestModuleStart(testModule: TestModule): void {
    write('start', testModule)
  }

  onTestModuleEnd(testModule: TestModule): void {
    write('end', testModule)
  }
}
