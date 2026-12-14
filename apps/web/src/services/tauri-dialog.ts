import type {
  ConfirmOptions,
  DialogService,
  PickFilesOptions,
  PickFolderOptions,
} from '@reflect/app'
import type { IpcBridgeService } from '@reflect/core'

export interface TauriDialogServiceDeps {
  readonly ipc: IpcBridgeService
  /**
   * The window the dialogs attach to.
   */
  readonly windowLabel: string
}

class TauriDialogServiceImpl implements DialogService {
  readonly #deps: TauriDialogServiceDeps

  constructor(deps: TauriDialogServiceDeps) {
    this.#deps = deps
  }

  pickFiles({ multiple, title, filters }: PickFilesOptions): Promise<readonly string[] | null> {
    const { ipc, windowLabel } = this.#deps
    return ipc.call('dialog_pick_files', {
      windowLabel,
      title,
      multiple,
      filters: (filters ?? []).map((filter) => ({
        name: filter.name,
        extensions: [...filter.extensions],
      })),
    })
  }

  pickFolder({ title, defaultPath }: PickFolderOptions): Promise<string | null> {
    const { ipc, windowLabel } = this.#deps
    return ipc.call('dialog_pick_folder', { windowLabel, title, defaultPath: defaultPath ?? null })
  }

  confirm({ title, message, confirm, cancel, destructive }: ConfirmOptions): Promise<boolean> {
    const { ipc, windowLabel } = this.#deps
    return ipc.call('dialog_ask', {
      windowLabel,
      title,
      message,
      okLabel: confirm,
      cancelLabel: cancel,
      destructive,
    })
  }
}

/**
 * Native open panels and alerts, attached to one window.
 */
export function createTauriDialogService(deps: TauriDialogServiceDeps): DialogService {
  return new TauriDialogServiceImpl(deps)
}
