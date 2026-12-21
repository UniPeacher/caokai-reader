/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface AndroidReaderBridge {
  onThemeChanged?: (theme: string, bgHex: string) => void
  setKeepScreenOn?: (enabled: boolean) => void
  getAppVersion?: () => string
  isOfflineApp?: () => boolean
}
interface ExternalEpub { url: string; filename: string }
interface Window {
  AndroidReader?: AndroidReaderBridge
  __caokaiImportExternalEpub?: (url: string, filename: string) => Promise<void>
  __caokaiPendingExternalEpub?: ExternalEpub[]
}
