import type { MaybePromise } from '@reflect/utils'
import type { IpcBridgeService } from './ipc-service.ts'

/**
 * The service over the `host.share_logs` command
 * (`apps/ios/Sources/Web/HostCommands.swift`).
 */

/**
 * The app's diagnostic data for support.
 */
export interface DiagnosticsService {
  /**
   * Open the system share sheet with the log files. Resolves once the sheet
   * is presented.
   */
  shareLogs(): MaybePromise<void>
}

export interface DiagnosticsServiceDeps {
  readonly ipc: IpcBridgeService
}

class DiagnosticsServiceImpl implements DiagnosticsService {
  readonly #deps: DiagnosticsServiceDeps

  constructor(deps: DiagnosticsServiceDeps) {
    this.#deps = deps
  }

  async shareLogs(): Promise<void> {
    await this.#deps.ipc.call('host.share_logs', {})
  }
}

export function createDiagnosticsService(deps: DiagnosticsServiceDeps): DiagnosticsService {
  return new DiagnosticsServiceImpl(deps)
}
