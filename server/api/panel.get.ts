export default defineEventHandler(() => ({
  version: PANEL_VERSION,
  fingerprint: kvGet<string>('panel_fingerprint_override') || panelFingerprint(),
  publicUrl: kvGet<string>('panel_public_url', '') || '',
  dataDir,
  liveClients: live.count(),
}))
