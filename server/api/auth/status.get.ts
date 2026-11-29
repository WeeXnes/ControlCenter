export default defineEventHandler((event) => {
  const s = event.context.session as any
  return {
    onboarded: isOnboarded(),
    authenticated: !!s && !s.partial,
    pending2fa: !!s && !!s.partial,
    twoFactor: !!kvGet<boolean>('totp_enabled'),
    version: PANEL_VERSION,
  }
})
