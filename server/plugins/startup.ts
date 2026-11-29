export default defineNitroPlugin((nitro) => {
  const token = ensureSetupToken()
  if (token) {
    console.log('\n  ControlCenter is not set up yet.')
    console.log(`  Open the panel and use this setup token: ${token}`)
    console.log(`  (also stored in ${dataDir}/setup-token)\n`)
  }
  try { ensureLocalJoin() } catch (e) { console.error('[ControlCenter] local join:', e) }
  const fp = panelFingerprint()
  if (fp) console.log(`[ControlCenter] TLS fingerprint (SHA-256): ${fp}`)
  nitro.hooks.hook('close', () => {
    try { nodeState.flushAll() } catch {}
  })
})
