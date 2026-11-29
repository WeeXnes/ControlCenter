import crypto from 'node:crypto'
import type { Peer } from 'crossws'

interface PeerState { nonce: string; nodeId?: string; conn?: NodeConn; timer?: NodeJS.Timeout; ip: string }
const states = new WeakMap<Peer, PeerState>()

function reject(peer: Peer, reason: string) {
  sendText(peer, { t: 'error', e: reason })
  setTimeout(() => { try { peer.close(4003, 'rejected') } catch {} }, 50)
}

/**
 * Daemon tunnel. Authentication is challenge-response: the panel sends a fresh nonce and the
 * daemon signs it with the P-256 key it registered when it joined. Nothing else is accepted
 * until the signature checks out.
 */
export default defineWebSocketHandler({
  open(peer) {
    const ip = peerIp(peer)
    if (!rateLimit(`daemon-ws:${ip}`, 30, 60_000)) {
      try { peer.close(4029, 'rate limited') } catch {}
      return
    }
    const st: PeerState = { nonce: crypto.randomBytes(32).toString('base64url'), ip }
    st.timer = setTimeout(() => { if (!st.nodeId) reject(peer, 'Authentication timed out') }, 10_000)
    states.set(peer, st)

    onFrames(peer, (data, isBinary) => {
      const s = states.get(peer)
      if (!s) return
      if (s.conn) {
        s.conn.lastFrameAt = Date.now()
        if (isBinary) { s.conn.handleBinary(data); return }
        let m: any
        try { m = JSON.parse(data.toString('utf8')) } catch { return }
        try { s.conn.handleText(m) } catch (e) { console.error('[daemon] frame error', e) }
        return
      }
      // Before authentication only one small text frame is allowed.
      if (isBinary || data.length > 4096) return reject(peer, 'Unexpected frame before authentication')
      let m: any
      try { m = JSON.parse(data.toString('utf8')) } catch { return reject(peer, 'Bad frame') }
      if (m.t !== 'auth' || typeof m.machineId !== 'string' || typeof m.sig !== 'string') return reject(peer, 'Expected auth')
      const row = nodeState.row(m.machineId)
      if (!row || row.revoked) {
        audit(ip, 'daemon.auth', m.machineId, { reason: 'unknown node' }, false)
        return reject(peer, 'Unknown node: it was removed from the panel or never enrolled. Join again with a new token.')
      }
      let valid = false
      try {
        const key = crypto.createPublicKey({ key: Buffer.from(row.public_key, 'base64'), format: 'der', type: 'spki' })
        valid = crypto.verify('sha256', Buffer.from(`controlcenter-daemon-auth:v2:${s.nonce}:${row.id}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(m.sig, 'base64'))
      } catch {}
      if (!valid) {
        audit(ip, 'daemon.auth', row.id, { reason: 'bad signature' }, false)
        return reject(peer, 'Signature check failed')
      }
      clearTimeout(s.timer)
      s.nodeId = row.id
      s.conn = new NodeConn(row.id, peer, ip, String(m.version || ''))
      hub.attach(s.conn)
      sendText(peer, { t: 'ready', name: row.name, config: { telemetryIntervalMs: 2000 } })
    })

    sendText(peer, { t: 'hello', nonce: st.nonce, panel: PANEL_VERSION })
  },

  close(peer) {
    const s = states.get(peer)
    if (!s) return
    clearTimeout(s.timer)
    if (s.nodeId) hub.detach(s.nodeId, peer)
    states.delete(peer)
  },

  error(peer) {
    const s = states.get(peer)
    if (s?.nodeId) hub.detach(s.nodeId, peer)
  },
})
