import type { Peer } from 'crossws'

/** Browsers subscribed to live updates over /ws/live. */
const peers = new Set<Peer>()

export const live = {
  add(peer: Peer) { peers.add(peer) },
  remove(peer: Peer) { peers.delete(peer) },
  count() { return peers.size },
  broadcast(msg: unknown) {
    if (peers.size === 0) return
    const text = JSON.stringify(msg)
    for (const p of peers) {
      // A slow browser tab is skipped rather than allowed to queue unbounded data.
      if (bufferedAmount(p) > 4 * 1024 * 1024) continue
      try { rawSocket(p).send(text, { binary: false }) } catch {}
    }
  },
}
