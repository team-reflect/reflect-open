import { fetch as tauriFetch } from '@tauri-apps/plugin-http'
import type { HttpService } from '@reflect/core'

class TauriHttpServiceImpl implements HttpService {
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers)
    if (!headers.has('Origin')) {
      headers.set('Origin', '')
    }
    return tauriFetch(input, { ...init, headers })
  }
}

/**
 * HTTP through the Tauri HTTP plugin. Requests go out from the Rust side, so
 * webview CORS does not apply (OpenAI's API sends no CORS headers). The
 * allowed hosts are scoped in `apps/tauri/capabilities/default.json`.
 *
 * The plugin stamps the webview's `Origin` on every request. Anthropic answers
 * any Origin-bearing request with a 401 for organizations with custom
 * data-retention settings, and `anthropic-dangerous-direct-browser-access`
 * cannot override that. An explicit empty `Origin` drops the header; the
 * plugin's `unsafe-headers` feature (`apps/tauri/Cargo.toml`) enables that.
 */
export function createTauriHttpService(): HttpService {
  return new TauriHttpServiceImpl()
}
