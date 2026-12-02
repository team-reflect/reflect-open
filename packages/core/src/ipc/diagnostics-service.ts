import type { MaybePromise } from '@reflect/utils'
import type { PlatformFacts } from '../ports/platform-facts.ts'
import type { IpcBridgeService } from './ipc-service.ts'

/**
 * The service over the commands that hand the log files to the user:
 * `host.share_logs` on iOS (`apps/ios/Sources/Web/HostCommands.swift`) and
 * `reveal_logs` on desktop (`apps/tauri/src/logging.rs`).
 */

/**
 * The app's diagnostic data for support.
 */
export interface DiagnosticsService {
  /**
   * Hand the log files to the user: the share sheet on iOS, the log folder in
   * the file manager on desktop.
   */
  shareLogs(): MaybePromise<void>
}

export interface DiagnosticsServiceDeps {
  readonly ipc: IpcBridgeService
  readonly platform: PlatformFacts
}

class DiagnosticsServiceImpl implements DiagnosticsService {
  readonly #deps: DiagnosticsServiceDeps

  constructor(deps: DiagnosticsServiceDeps) {
    this.#deps = deps
  }

  async shareLogs(): Promise<void> {
    if (this.#deps.platform.isSwiftMobile) {
      await this.#deps.ipc.call('host.share_logs', {})
    } else {
      await this.#deps.ipc.call('reveal_logs', {})
    }
  }
}

export function createDiagnosticsService(deps: DiagnosticsServiceDeps): DiagnosticsService {
  return new DiagnosticsServiceImpl(deps)
}
