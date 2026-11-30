import crypto from 'node:crypto'
import { describe, it, expect, inject, beforeAll } from 'vitest'

const BASE = inject('baseUrl')
const SETUP_TOKEN = inject('setupToken')
const ORIGIN = BASE
const PASSWORD = 'correct horse battery staple'
let cookie = ''

async function req(method: string, path: string, opts: { body?: any; cookie?: string; origin?: string | null } = {}) {
  const headers: Record<string, string> = {}
  if (opts.body !== undefined) headers['content-type'] = 'application/json'
  if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN
  if (opts.cookie ?? cookie) headers.cookie = opts.cookie ?? cookie
  const res = await fetch(BASE + path, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, redirect: 'manual' })
  let data: any = null
  const text = await res.text()
  try { data = JSON.parse(text) } catch { data = text }
  return { status: res.status, data, headers: res.headers }
}

function sessionFrom(res: { headers: Headers }) {
  const raw = res.headers.get('set-cookie') || ''
  const m = raw.match(/cc_session=([^;]+)/)
  return m ? `cc_session=${m[1]}` : ''
}

function hotp(secretB32: string, counter: number) {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0, value = 0
  const out: number[] = []
  for (const c of secretB32) {
    value = (value << 5) | B32.indexOf(c)
    bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(counter))
  const h = crypto.createHmac('sha1', Buffer.from(out)).update(buf).digest()
  const o = h[h.length - 1]! & 0xf
  return String((((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!) % 1_000_000).padStart(6, '0')
}

function wsOpen(path: string, headers: Record<string, string> = {}) {
  const ws = new WebSocket(BASE.replace('http', 'ws') + path, { headers } as any)
  ws.binaryType = 'arraybuffer'
  const messages: any[] = []
  const closed = new Promise<number>((resolve) => { ws.onclose = (e) => resolve(e.code) })
  ws.onmessage = (e) => { if (typeof e.data === 'string') messages.push(JSON.parse(e.data)) }
  const next = async (t: string, ms = 5000) => {
    const start = Date.now()
    while (Date.now() - start < ms) {
      const i = messages.findIndex((m) => m.t === t)
      if (i >= 0) return messages.splice(i, 1)[0]
      await new Promise((r) => setTimeout(r, 20))
    }
    throw new Error(`no ${t} message`)
  }
  return { ws, closed, next, opened: new Promise<void>((r) => { ws.onopen = () => r() }) }
}

const PROTECTED: [string, string][] = [
  ['GET', '/api/nodes'], ['GET', '/api/join-tokens'], ['POST', '/api/join-tokens'], ['GET', '/api/audit'], ['GET', '/api/panel'],
  ['PUT', '/api/panel'], ['GET', '/api/logs/sources'], ['POST', '/api/logs/sources'], ['POST', '/api/logs/collect-all'],
  ['GET', '/api/logs/read?source=x&path=/etc/passwd'], ['GET', '/api/logs/download?source=x&path=/etc/passwd'],
  ['GET', '/api/notify/settings'], ['PUT', '/api/notify/settings'], ['GET', '/api/notify/rules'], ['POST', '/api/2fa/setup'],
  ['POST', '/api/auth/password'], ['GET', '/api/auth/sessions'], ['GET', '/api/topology/aliases'], ['PUT', '/api/topology/aliases'],
  ['POST', '/api/nodes/00000000-0000-0000-0000-000000000000/rpc'], ['DELETE', '/api/nodes/00000000-0000-0000-0000-000000000000'],
]

describe('before setup', () => {
  it('sends hardening headers', async () => {
    const r = await req('GET', '/api/auth/status')
    expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
    expect(r.headers.get('x-frame-options')).toBe('DENY')
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(r.headers.get('cache-control')).toBe('no-store')
  })

  it('refuses setup without the server-side setup token', async () => {
    expect((await req('POST', '/api/auth/setup', { body: { setupToken: 'guess', password: PASSWORD } })).status).toBe(403)
  })

  it('refuses weak passwords', async () => {
    expect((await req('POST', '/api/auth/setup', { body: { setupToken: SETUP_TOKEN, password: 'short' } })).status).toBe(400)
  })

  it('sets up with the token and issues a strict, httpOnly session cookie', async () => {
    const r = await req('POST', '/api/auth/setup', { body: { setupToken: SETUP_TOKEN, password: PASSWORD } })
    expect(r.status).toBe(200)
    const sc = r.headers.get('set-cookie') || ''
    expect(sc).toMatch(/HttpOnly/i)
    expect(sc).toMatch(/SameSite=Strict/i)
    cookie = sessionFrom(r)
    expect(cookie).not.toBe('')
  })

  it('cannot be set up twice', async () => {
    expect((await req('POST', '/api/auth/setup', { body: { setupToken: SETUP_TOKEN, password: PASSWORD }, cookie: 'x=y' })).status).toBe(409)
  })
})

describe('authentication', () => {
  for (const [m, p] of PROTECTED) {
    it(`${m} ${p} needs a session`, async () => {
      const r = await req(m, p, { cookie: 'cc_session=forged', body: m === 'GET' ? undefined : {} })
      expect(r.status).toBe(401)
    })
  }

  it('rejects cross-origin state changes (CSRF)', async () => {
    expect((await req('POST', '/api/join-tokens', { body: {}, origin: null })).status).toBe(403)
    expect((await req('POST', '/api/join-tokens', { body: {}, origin: 'https://evil.example' })).status).toBe(403)
  })

  it('rejects a wrong password', async () => {
    expect((await req('POST', '/api/auth/login', { body: { password: 'nope nope nope' }, cookie: 'x=y' })).status).toBe(401)
  })

  it('logs in with the right password', async () => {
    const r = await req('POST', '/api/auth/login', { body: { password: PASSWORD }, cookie: 'x=y' })
    expect(r.status).toBe(200)
    expect(r.data.requires2fa).toBe(false)
  })
})

describe('node enrollment and the daemon tunnel', () => {
  let nodeId = ''
  const key = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const pub = key.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  let token = ''

  beforeAll(async () => {
    const r = await req('POST', '/api/join-tokens', { body: { label: 'test', ttlMinutes: 10 } })
    token = r.data.token
  })

  it('never lists join token secrets', async () => {
    const r = await req('GET', '/api/join-tokens')
    expect(JSON.stringify(r.data)).not.toContain(token)
  })

  it('rejects unknown tokens', async () => {
    expect((await req('POST', '/api/enroll', { body: { token: 'ccj_wrong', publicKey: pub }, origin: null, cookie: 'x=y' })).status).toBe(403)
  })

  it('rejects keys that are not ECDSA P-256', async () => {
    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
    expect((await req('POST', '/api/enroll', { body: { token, publicKey: rsa }, origin: null, cookie: 'x=y' })).status).toBe(400)
  })

  it('enrolls once and refuses token reuse', async () => {
    const r = await req('POST', '/api/enroll', { body: { token, publicKey: pub, host: { hostname: 'testhost' } }, origin: null, cookie: 'x=y' })
    expect(r.status).toBe(200)
    nodeId = r.data.machineId
    expect((await req('POST', '/api/enroll', { body: { token, publicKey: pub }, origin: null, cookie: 'x=y' })).status).toBe(403)
  })

  it('rejects a daemon with a bad signature', async () => {
    const c = wsOpen('/ws/daemon')
    const hello = await c.next('hello')
    expect(hello.nonce.length).toBeGreaterThanOrEqual(32)
    const other = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const sig = crypto.sign('sha256', Buffer.from(`controlcenter-daemon-auth:v2:${hello.nonce}:${nodeId}`), { key: other.privateKey, dsaEncoding: 'ieee-p1363' })
    c.ws.send(JSON.stringify({ t: 'auth', machineId: nodeId, sig: sig.toString('base64') }))
    expect((await c.next('error')).e).toMatch(/signature/i)
    expect(await c.closed).toBe(4003)
  })

  it('rejects unknown node ids', async () => {
    const c = wsOpen('/ws/daemon')
    await c.next('hello')
    c.ws.send(JSON.stringify({ t: 'auth', machineId: crypto.randomUUID(), sig: 'AAAA' }))
    expect((await c.next('error')).e).toMatch(/unknown node/i)
  })

  it('accepts the enrolled key, and RPC proxying is allowlisted', async () => {
    const c = wsOpen('/ws/daemon')
    const hello = await c.next('hello')
    const sig = crypto.sign('sha256', Buffer.from(`controlcenter-daemon-auth:v2:${hello.nonce}:${nodeId}`), { key: key.privateKey, dsaEncoding: 'ieee-p1363' })
    c.ws.send(JSON.stringify({ t: 'auth', machineId: nodeId, sig: sig.toString('base64') }))
    await c.next('ready')

    expect((await req('POST', `/api/nodes/${nodeId}/rpc`, { body: { method: 'evil.exec', params: {} } })).status).toBe(400)

    // A fake daemon answers host.info, proving the round trip and that writes get audited.
    c.ws.onmessage = (e) => {
      const m = JSON.parse(e.data as string)
      if (m.t === 'req') c.ws.send(JSON.stringify({ t: 'res', id: m.id, ok: true, r: { method: m.m } }))
    }
    const ok = await req('POST', `/api/nodes/${nodeId}/rpc`, { body: { method: 'host.info', params: {} } })
    expect(ok.status).toBe(200)
    expect(ok.data.result.method).toBe('host.info')
    await req('POST', `/api/nodes/${nodeId}/rpc`, { body: { method: 'svc.action', params: { unit: 'x.service', action: 'restart', password: 'secret123' } } })
    const audit = await req('GET', '/api/audit')
    const entry = audit.data.find((a: any) => a.action === 'rpc:svc.action')
    expect(entry).toBeTruthy()
    expect(JSON.stringify(entry.detail)).not.toContain('secret123')

    // A daemon may not push files the panel didn't ask for.
    c.ws.send(JSON.stringify({ t: 'open', sid: 0x80000001, kind: 'logfile', p: { sourceId: 'x', path: '/etc/shadow' } }))
    const refused = await new Promise<any>((resolve) => { c.ws.onmessage = (e) => resolve(JSON.parse(e.data as string)) })
    expect(refused).toMatchObject({ t: 'close', e: 'refused' })
    c.ws.close()
  })

  it('refuses log paths that escape the store', async () => {
    const src = await req('POST', '/api/logs/sources', { body: { node: nodeId, name: 'x', paths: ['/var/log'] } })
    expect(src.status).toBe(200)
    for (const p of ['/../../etc/passwd', 'etc/passwd', '/var/../../../etc/passwd']) {
      const r = await req('GET', `/api/logs/read?source=${src.data.id}&path=${encodeURIComponent(p)}`)
      expect(r.status).toBe(400)
    }
    expect((await req('POST', '/api/logs/sources', { body: { node: nodeId, name: 'y', paths: ['relative/path'] } })).status).toBe(400)
  })
})

describe('browser WebSockets', () => {
  it('refuse connections without a session', async () => {
    const c = wsOpen('/ws/live', { origin: ORIGIN })
    expect(await c.closed).toBe(4401)
  })

  it('refuse cross-site connections even with a cookie', async () => {
    const c = wsOpen('/ws/live', { origin: 'https://evil.example', cookie })
    expect(await c.closed).toBe(4401)
  })

  it('send a snapshot to an authenticated same-origin client', async () => {
    const c = wsOpen('/ws/live', { origin: ORIGIN, cookie })
    expect((await c.next('snapshot')).nodes).toBeInstanceOf(Array)
    c.ws.close()
  })

  it('refuse stream kinds that are not allowlisted', async () => {
    const c = wsOpen(`/ws/stream?node=x&kind=evil`, { origin: ORIGIN, cookie })
    expect(await c.closed).toBe(4400)
  })
})

describe('settings validation', () => {
  it('only accepts Discord webhook URLs (no SSRF)', async () => {
    for (const url of ['http://127.0.0.1:8080/x', 'https://evil.example/api/webhooks/1/a', 'file:///etc/passwd']) {
      expect((await req('PUT', '/api/notify/settings', { body: { webhookUrl: url } })).status).toBe(400)
    }
  })
})

describe('two-factor authentication', () => {
  let secret = ''
  let usedCode = ''

  it('enables TOTP with password and code', async () => {
    const s = await req('POST', '/api/2fa/setup')
    secret = s.data.secret
    const step = Math.floor(Date.now() / 30_000)
    expect((await req('POST', '/api/2fa/enable', { body: { code: hotp(secret, step), password: 'wrong password!' } })).status).toBe(401)
    const r = await req('POST', '/api/2fa/enable', { body: { code: hotp(secret, step), password: PASSWORD } })
    expect(r.status).toBe(200)
    expect(r.data.recoveryCodes).toHaveLength(8)
  })

  it('a password-only login gets a partial session that cannot use the API', async () => {
    const r = await req('POST', '/api/auth/login', { body: { password: PASSWORD }, cookie: 'x=y' })
    expect(r.data.requires2fa).toBe(true)
    const partial = sessionFrom(r)
    expect((await req('GET', '/api/nodes', { cookie: partial })).status).toBe(401)
    const ws = wsOpen('/ws/live', { origin: ORIGIN, cookie: partial })
    expect(await ws.closed).toBe(4401)

    usedCode = hotp(secret, Math.floor(Date.now() / 30_000) + 1)
    const v = await req('POST', '/api/auth/totp', { body: { code: usedCode }, cookie: partial })
    expect(v.status).toBe(200)
    const full = sessionFrom(v)
    expect(full).not.toBe(partial) // no session fixation
    expect((await req('GET', '/api/nodes', { cookie: full })).status).toBe(200)
    expect((await req('GET', '/api/nodes', { cookie: partial })).status).toBe(401)
  })

  it('refuses a replayed code', async () => {
    const r = await req('POST', '/api/auth/login', { body: { password: PASSWORD }, cookie: 'x=y' })
    const partial = sessionFrom(r)
    expect((await req('POST', '/api/auth/totp', { body: { code: usedCode }, cookie: partial })).status).toBe(401)
  })
})

describe('sessions', () => {
  it('logout invalidates the session server-side', async () => {
    const before = cookie
    expect((await req('GET', '/api/nodes', { cookie: before })).status).toBe(200)
    await req('POST', '/api/auth/logout', { body: {}, cookie: before })
    expect((await req('GET', '/api/nodes', { cookie: before })).status).toBe(401)
  })

  it('rate-limits password guessing', async () => {
    let last = 0
    for (let i = 0; i < 10; i++) last = (await req('POST', '/api/auth/login', { body: { password: `guess-${i}-xxxx` }, cookie: 'x=y' })).status
    expect(last).toBe(429)
  })
})
