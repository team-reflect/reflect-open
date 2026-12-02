import type { MaybePromise } from '@reflect/utils'
import type { IpcBridgeService } from './ipc-service.ts'

/**
 * The service over the `host.share_logs` command
 * (`apps/ios/Sources/Web/HostCommands.swift`).
 */

/**
 * The app's log files.
 */
export interface LogsService {
  /**
   * Open the system share sheet with the log files. Resolves once the sheet
   * is presented.
   */
  share(): MaybePromise<void>
}

export interface LogsServiceDeps {
  readonly ipc: IpcBridgeService
}

class LogsServiceImpl implements LogsService {
  readonly #deps: LogsServiceDeps

  constructor(deps: LogsServiceDeps) {
    this.#deps = deps
  }

  async share(): Promise<void> {
    await this.#deps.ipc.call('host.share_logs', {})
  }
}

export function createLogsService(deps: LogsServiceDeps): LogsService {
  return new LogsServiceImpl(deps)
}
