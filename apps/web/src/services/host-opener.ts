import type { OpenerTransport } from '@reflect/app'
import type { IpcBridgeService } from '@reflect/core'

/**
 * URL handoff through the native shell's `host.open_url` command. On iOS,
 * the Files app opens the folder of a `shareddocuments://` URL.
 */
export function createHostOpenerTransport(ipc: IpcBridgeService): OpenerTransport {
  return {
    openUrl: async (url) => {
      await ipc.call('host.open_url', { url })
    },
    revealItemInDir: async (path) => {
      const folder = path.slice(0, path.lastIndexOf('/'))
      const encoded = folder.split('/').map(encodeURIComponent).join('/')
      await ipc.call('host.open_url', { url: `shareddocuments://${encoded}` })
    },
  }
}
