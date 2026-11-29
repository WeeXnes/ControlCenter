export default defineEventHandler(() => {
  const s = notifier.settings()
  // The webhook URL is a secret; only show its tail.
  return { enabled: s.enabled, configured: !!s.webhookUrl, webhookHint: s.webhookUrl ? '…' + s.webhookUrl.slice(-6) : '' }
})
