import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mergeConfig } from 'vitest/config'
import { BaseSequencer, type TestSpecification } from 'vitest/node'
import base from './vitest.browser.config.ts'

const order = readFileSync(process.env.FILE_ORDER!, 'utf8').trim().split('\n').map((f) => resolve(f))

class OrderSequencer extends BaseSequencer {
  async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return order.map((f) => files.find((s) => s.moduleId === f)).filter((s) => s !== undefined)
  }
}

export default mergeConfig(base, { test: { sequence: { sequencer: OrderSequencer } } })
