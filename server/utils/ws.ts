import type { Peer } from 'crossws'

/**
 * crossws' node adapter loses the text/binary flag of incoming frames, and terminal or VNC bytes
 * can look like JSON. So the panel listens on the underlying `ws` socket, which reports isBinary.
 */
export function rawSocket(peer: Peer): any {
  const ws = (peer as any)._internal?.ws
  if (!ws) throw new Error('Unsupported WebSocket adapter (node-server preset required)')
  return ws
}

export function onFrames(peer: Peer, handler: (data: Buffer, isBinary: boolean) => void) {
  rawSocket(peer).on('message', (data: Buffer | Buffer[] | ArrayBuffer, isBinary: boolean) => {
    const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer)
    handler(buf, isBinary)
  })
}

export function sendText(peer: Peer, obj: unknown) {
  try { rawSocket(peer).send(JSON.stringify(obj), { binary: false }) } catch {}
}

export function sendBinary(peer: Peer, data: Uint8Array) {
  try { rawSocket(peer).send(data, { binary: true }) } catch {}
}

export function bufferedAmount(peer: Peer): number {
  try { return rawSocket(peer).bufferedAmount ?? 0 } catch { return 0 }
}

export function peerIp(peer: Peer): string {
  const nodeReq = (peer as any)._internal?.nodeReq
  if (process.env.CONTROLCENTER_TRUST_PROXY === '1') {
    const xff = nodeReq?.headers?.['x-forwarded-for']
    if (xff) return String(xff).split(',')[0]!.trim()
  }
  return String(nodeReq?.socket?.remoteAddress || 'unknown').replace(/^::ffff:/, '')
}

export function peerHeader(peer: Peer, name: string): string | undefined {
  const v = (peer as any)._internal?.nodeReq?.headers?.[name.toLowerCase()]
  return Array.isArray(v) ? v[0] : v
}

export function peerUrl(peer: Peer): URL {
  return new URL((peer as any).request?.url || '/', 'http://localhost')
}

/** Browser sockets must come from the panel's own origin, which blocks cross-site WebSocket hijacking. */
export function sameOrigin(peer: Peer): boolean {
  const origin = peerHeader(peer, 'origin')
  const host = peerHeader(peer, 'host')
  if (!origin || !host) return false
  try { return new URL(origin).host === host } catch { return false }
}

/** Authenticates a browser WebSocket: same origin and a full (not 2FA-pending) session. */
export function authBrowserPeer(peer: Peer) {
  if (!sameOrigin(peer)) return null
  const s = sessionFromCookieHeader(peerHeader(peer, 'cookie'))
  if (!s || s.partial) return null
  return s
}
