import { getRealmShimStats, installRealmShim } from './realm-shim.ts'

declare global {
  interface Window {
    /**
     * The shim's fallback counts, for the portal window e2e scripts.
     */
    __realmShimStats?: typeof getRealmShimStats
  }
}

if (
  import.meta.env.TAURI_ENV_PLATFORM !== 'ios' &&
  import.meta.env.TAURI_ENV_PLATFORM !== 'android'
) {
  installRealmShim(window)
  window.__realmShimStats = getRealmShimStats
}
