const PUBLIC_API = new Set(['/api/auth/status', '/api/auth/login', '/api/auth/setup', '/api/enroll'])
const PARTIAL_OK = new Set(['/api/auth/totp', '/api/auth/logout', '/api/auth/status'])
const CSRF_EXEMPT = new Set(['/api/enroll'])

const CSP = [
  "default-src 'self'",
  // Nuxt's SPA shell bootstraps with a small inline script.
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ')

export default defineEventHandler((event) => {
  const h = event.node.res
  h.setHeader('Content-Security-Policy', CSP)
  h.setHeader('X-Content-Type-Options', 'nosniff')
  h.setHeader('X-Frame-Options', 'DENY')
  h.setHeader('Referrer-Policy', 'no-referrer')
  h.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  h.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  h.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()')
  if (getRequestProtocol(event, { xForwardedProto: process.env.CONTROLCENTER_TRUST_PROXY === '1' }) === 'https') {
    h.setHeader('Strict-Transport-Security', 'max-age=31536000')
  }

  const path = getRequestURL(event).pathname
  if (!path.startsWith('/api/')) return
  h.setHeader('Cache-Control', 'no-store')

  // CSRF: state-changing requests must come from this origin. SameSite=Strict cookies back this up.
  const method = event.method
  if (method !== 'GET' && method !== 'HEAD' && !CSRF_EXEMPT.has(path)) {
    const host = getRequestHeader(event, 'host')
    const origin = getRequestHeader(event, 'origin') || getRequestHeader(event, 'referer')
    let ok = false
    try { ok = !!origin && !!host && new URL(origin).host === host } catch {}
    if (!ok) throw createError({ statusCode: 403, statusMessage: 'Cross-origin request refused' })
  }

  const session = sessionFromEvent(event)
  event.context.session = session
  if (PUBLIC_API.has(path)) return
  if (!session) throw createError({ statusCode: 401, statusMessage: 'Not signed in' })
  if (session.partial && !PARTIAL_OK.has(path)) throw createError({ statusCode: 401, statusMessage: 'Two-factor verification required' })
})
