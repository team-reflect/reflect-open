import {
  countPortalWindows,
  getRealmShimStats,
  installRealmShim,
  isDocumentVisible,
} from './realm-shim.ts'

declare global {
  interface Window {
    /**
     * The shim's fallback counts, for the portal window e2e scripts.
     */
    __realmShimStats?: typeof getRealmShimStats
    /**
     * The count of registered portal windows, for the e2e scripts.
     */
    __realmShimPortals?: typeof countPortalWindows
  }
}

if (
  import.meta.env.TAURI_ENV_PLATFORM !== 'ios' &&
  import.meta.env.TAURI_ENV_PLATFORM !== 'android'
) {
  installRealmShim(window, isDocumentVisible)
  window.__realmShimStats = getRealmShimStats
  window.__realmShimPortals = countPortalWindows
}
