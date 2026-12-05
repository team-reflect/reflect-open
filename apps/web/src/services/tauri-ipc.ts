import type { MaybePromise } from '@reflect/utils'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import type { IpcBridge } from '@reflect/core'
import { noop } from '@ocavue/utils'

/**
 * Adapts Tauri's IPC primitives to the `@reflect/core` bridge contract. This is
 * the only place the desktop app touches `@tauri-apps/api` for command/event
 * transport; everything else goes through the typed `@reflect/core` bindings.
 */
export function createTauriIpcTransport(): IpcBridge {
  return {
    invoke: (command, args) => invoke(command, args),
    // A Uint8Array payload rides Tauri's raw-body IPC path (no JSON, no
    // base64); metadata travels in headers since a raw body has no args.
    invokeBinary: (command, body, headers) => invoke(command, body, { headers }),
    listen: async (event, handler) => {
      // Listen on this window's label, not Tauri's default `Any` target. An
      // `Any` listener skips the `emit_to` filter, so a `window:navigate` for one
      // note window would reach every window. A label target still receives
      // `app.emit` broadcasts (tauri 2.11.5, @tauri-apps/api 2.11.1):
      // https://github.com/tauri-apps/tauri/blob/6f6ab1207bb3923c2721fbc67d2fdb1c8deb0c7a/packages/api/src/event.ts#L120-L123
      // https://github.com/team-reflect/reflect-open/blob/bce502838c62a2b540a0847e86b155913a30c51d/apps/desktop/src-tauri/src/windows.rs#L319
      // https://github.com/tauri-apps/tauri/blob/7cd71369c00978a3783b6ae3e9972358abbe4ae6/crates/tauri/src/event/mod.rs#L97-L103
      // https://github.com/tauri-apps/tauri/blob/7cd71369c00978a3783b6ae3e9972358abbe4ae6/crates/tauri/src/manager/mod.rs#L604-L637
      // https://github.com/tauri-apps/tauri/blob/7cd71369c00978a3783b6ae3e9972358abbe4ae6/crates/tauri/src/manager/mod.rs#L577-L581
      // https://github.com/tauri-apps/tauri/blob/7cd71369c00978a3783b6ae3e9972358abbe4ae6/crates/tauri/src/event/listener.rs#L284-L288
      // https://github.com/tauri-apps/tauri/blob/7cd71369c00978a3783b6ae3e9972358abbe4ae6/crates/tauri/src/event/listener.rs#L306-L311
      // https://github.com/tauri-apps/tauri/blob/7cd71369c00978a3783b6ae3e9972358abbe4ae6/crates/tauri/src/manager/mod.rs#L548
      // https://github.com/tauri-apps/tauri/blob/7cd71369c00978a3783b6ae3e9972358abbe4ae6/crates/tauri/src/event/listener.rs#L296-L302
      const unlisten = await listen(event, (incoming) => handler(incoming.payload), {
        target: getCurrentWebviewWindow().label,
      })
      return () => {
        // Tauri types unlisten() as `() => void`, but at runtime it is async and
        // rejects when a listener is torn down while its registration script
        // lands (tauri-apps/tauri#13746). The teardown is benign, so swallow it.
        void Promise.resolve(unlisten() as MaybePromise<void>).catch(noop)
      }
    },
  }
}
