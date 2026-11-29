import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Cockpit-style local host: the panel offers its own server for automatic enrollment. It writes a
 * single-use join token to a 0600 file in its data directory; the root daemon on the same machine
 * picks it up and joins over loopback. Only root and the panel's own user can read the file.
 */
export const localJoinFile = path.join(dataDir, 'local-join.json')

export function localNodeId(): string | null {
  const id = kvGet<string>('local_node_id')
  return id && nodeState.row(id) ? id : null
}

export function ensureLocalJoin() {
  if (localNodeId()) {
    try { fs.unlinkSync(localJoinFile) } catch {}
    return
  }
  const old = kvGet<string>('local_token_id')
  if (old) db.prepare('DELETE FROM join_tokens WHERE id = ? AND used_at IS NULL').run(old)
  const token = `ccj_${randomToken(24)}`
  const id = crypto.randomUUID()
  const now = Date.now()
  db.prepare('INSERT INTO join_tokens (id, hash, label, created, expires) VALUES (?, ?, ?, ?, ?)').run(id, sha256(token), null, now, now + 3650 * 86400_000)
  kvSet('local_token_id', id)
  const tls = process.env.CONTROLCENTER_NO_TLS !== '1'
  const url = `${tls ? 'https' : 'http'}://127.0.0.1:${process.env.PORT || process.env.NITRO_PORT || 3000}`
  fs.writeFileSync(localJoinFile, JSON.stringify({ url, token, fingerprint: tls ? panelFingerprint() : '' }), { mode: 0o600 })
}

/** Called after a successful enrollment. */
export function onEnrolled(tokenId: string, nodeId: string) {
  if (tokenId !== kvGet<string>('local_token_id')) return
  kvSet('local_node_id', nodeId)
  kvDelete('local_token_id')
  try { fs.unlinkSync(localJoinFile) } catch {}
}
