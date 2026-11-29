import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import type { H3Event } from 'h3'

export const SESSION_COOKIE = 'cc_session'
const IDLE_MS = 12 * 60 * 60 * 1000
const ABSOLUTE_MS = 14 * 24 * 60 * 60 * 1000
const PARTIAL_MS = 5 * 60 * 1000

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url')

export function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb)
}

// ---------------- Setup ----------------

export const isOnboarded = () => !!kvGet<string>('password_hash')

/**
 * Until a password is set, the setup page needs a one-time token that is only readable on the
 * server (printed to the log and written to a 0600 file), so nobody else can claim a fresh install.
 */
export function ensureSetupToken(): string | null {
  if (isOnboarded()) return null
  let token = kvGet<string>('setup_token')
  if (!token) {
    token = randomToken(18)
    kvSet('setup_token', token)
  }
  const file = path.join(dataDir, 'setup-token')
  try { fs.writeFileSync(file, token + '\n', { mode: 0o600 }) } catch {}
  return token
}

export function consumeSetupToken() {
  kvDelete('setup_token')
  try { fs.unlinkSync(path.join(dataDir, 'setup-token')) } catch {}
}

export function validatePasswordStrength(pw: unknown): string {
  if (typeof pw !== 'string' || pw.length < 12) throw createError({ statusCode: 400, statusMessage: 'Use at least 12 characters.' })
  if (pw.length > 256) throw createError({ statusCode: 400, statusMessage: 'Password too long.' })
  return pw
}

export async function setPassword(pw: string) {
  kvSet('password_hash', await bcrypt.hash(pw, 12))
}

let dummyHash: string | null = null

export async function checkPassword(pw: string) {
  const hash = kvGet<string>('password_hash')
  if (!hash) {
    // Same cost either way so timing doesn't reveal anything.
    dummyHash ??= await bcrypt.hash('not-the-password', 12)
    await bcrypt.compare(pw, dummyHash)
    return false
  }
  return bcrypt.compare(pw, hash)
}

// ---------------- Sessions ----------------

export interface Session { id_hash: string; created: number; last_seen: number; expires: number; ip: string; ua: string; partial: number; totp_tries: number }

export function clientIp(event: H3Event): string {
  // Only trust X-Forwarded-For when the operator says a proxy sits in front.
  const trustProxy = process.env.CONTROLCENTER_TRUST_PROXY === '1'
  return getRequestIP(event, { xForwardedFor: trustProxy }) || 'unknown'
}

function isSecure(event: H3Event) {
  return getRequestProtocol(event, { xForwardedProto: process.env.CONTROLCENTER_TRUST_PROXY === '1' }) === 'https'
}

export function createSession(event: H3Event, partial: boolean): string {
  const token = randomToken(32)
  const now = Date.now()
  db.prepare('INSERT INTO sessions (id_hash, created, last_seen, expires, ip, ua, partial) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    sha256(token), now, now, now + (partial ? PARTIAL_MS : ABSOLUTE_MS), clientIp(event), (getRequestHeader(event, 'user-agent') || '').slice(0, 200), partial ? 1 : 0,
  )
  setCookie(event, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isSecure(event),
    sameSite: 'strict',
    path: '/',
    maxAge: Math.floor((partial ? PARTIAL_MS : ABSOLUTE_MS) / 1000),
  })
  return token
}

export function lookupSession(token: string | undefined | null): Session | null {
  if (!token || token.length > 100) return null
  const s = db.prepare('SELECT * FROM sessions WHERE id_hash = ?').get(sha256(token)) as Session | undefined
  if (!s) return null
  const now = Date.now()
  if (s.expires < now || (!s.partial && now - s.last_seen > IDLE_MS)) {
    db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(s.id_hash)
    return null
  }
  if (now - s.last_seen > 60_000) db.prepare('UPDATE sessions SET last_seen = ? WHERE id_hash = ?').run(now, s.id_hash)
  return s
}

export function sessionFromEvent(event: H3Event) {
  return lookupSession(getCookie(event, SESSION_COOKIE))
}

/** Parses the session cookie from a raw Cookie header (used for WebSocket upgrades). */
export function sessionFromCookieHeader(header: string | null | undefined): Session | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === SESSION_COOKIE) return lookupSession(decodeURIComponent(v.join('=')))
  }
  return null
}

export function destroySession(event: H3Event) {
  const token = getCookie(event, SESSION_COOKIE)
  if (token) db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(sha256(token))
  deleteCookie(event, SESSION_COOKIE, { path: '/' })
}

export function destroyAllSessions(exceptHash?: string) {
  if (exceptHash) db.prepare('DELETE FROM sessions WHERE id_hash != ?').run(exceptHash)
  else db.prepare('DELETE FROM sessions').run()
}

export function requireSession(event: H3Event): Session {
  const s = event.context.session as Session | undefined
  if (!s || s.partial) throw createError({ statusCode: 401, statusMessage: 'Not signed in' })
  return s
}

setInterval(() => {
  try { db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now()) } catch {}
}, 10 * 60_000).unref()

// ---------------- TOTP (RFC 6238) ----------------

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(buf: Buffer) {
  let bits = 0, value = 0, out = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

function base32Decode(s: string) {
  const clean = s.replace(/=+$/, '').toUpperCase().replace(/\s/g, '')
  let bits = 0, value = 0
  const out: number[] = []
  for (const c of clean) {
    const i = B32.indexOf(c)
    if (i < 0) continue
    value = (value << 5) | i
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

function hotp(secret: Buffer, counter: number) {
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(counter))
  const h = crypto.createHmac('sha1', secret).update(buf).digest()
  const off = h[h.length - 1]! & 0xf
  const code = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!
  return String(code % 1_000_000).padStart(6, '0')
}

export function newTotpSecret() {
  return base32Encode(crypto.randomBytes(20))
}

/** Accepts the current step ±1 and refuses a step that was already used (no replay). */
export function verifyTotp(secretB32: string, code: string, replayKey = 'totp_last_step'): boolean {
  if (!/^\d{6}$/.test(code)) return false
  const secret = base32Decode(secretB32)
  const step = Math.floor(Date.now() / 30_000)
  const last = kvGet<number>(replayKey, 0) ?? 0
  for (const s of [step - 1, step, step + 1]) {
    if (s <= last) continue
    if (safeEqual(hotp(secret, s), code)) {
      kvSet(replayKey, s)
      return true
    }
  }
  return false
}

export function totpUri(secret: string, label = 'admin') {
  return `otpauth://totp/ControlCenter:${encodeURIComponent(label)}?secret=${secret}&issuer=ControlCenter&algorithm=SHA1&digits=6&period=30`
}

// ---------------- Recovery codes ----------------

export function newRecoveryCodes(): string[] {
  const codes = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex').match(/.{5}/g)!.join('-'))
  kvSet('recovery_codes', codes.map(sha256))
  return codes
}

export function useRecoveryCode(code: string): boolean {
  const hashes = kvGet<string[]>('recovery_codes', []) ?? []
  const h = sha256(code.trim().toLowerCase())
  const idx = hashes.findIndex((x) => safeEqual(x, h))
  if (idx < 0) return false
  hashes.splice(idx, 1)
  kvSet('recovery_codes', hashes)
  return true
}

// ---------------- Rate limiting ----------------

const buckets = new Map<string, { count: number; reset: number }>()

/** Fixed-window limiter. Returns false when the caller is over the limit. */
export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now()
  const b = buckets.get(key)
  if (!b || b.reset < now) {
    buckets.set(key, { count: 1, reset: now + windowMs })
    return true
  }
  b.count++
  return b.count <= max
}

export function assertRateLimit(key: string, max: number, windowMs: number, message = 'Too many attempts. Try again later.') {
  if (!rateLimit(key, max, windowMs)) throw createError({ statusCode: 429, statusMessage: message })
}

setInterval(() => {
  const now = Date.now()
  for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k)
}, 60_000).unref()
