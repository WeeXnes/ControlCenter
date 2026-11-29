/** Browser feed: a snapshot on connect, then telemetry, VM and node changes as they happen. */
export default defineWebSocketHandler({
  open(peer) {
    if (!authBrowserPeer(peer)) {
      try { peer.close(4401, 'unauthorized') } catch {}
      return
    }
    live.add(peer)
    sendText(peer, {
      t: 'snapshot',
      nodes: nodeState.allSummaries(),
      vms: Object.fromEntries(nodeState.rows().map((r) => [r.id, nodeState.vmsWithGuests(r.id)])),
      telemetry: Object.fromEntries(nodeState.telemetry),
      series: Object.fromEntries([...nodeState.liveSeries].map(([k, v]) => [k, v.slice(-180)])),
      logs: logStore.runningState(),
    })
    // Sessions can be revoked; re-check periodically and drop the socket if this one was.
    const cookie = peerHeader(peer, 'cookie')
    const timer = setInterval(() => {
      const s = sessionFromCookieHeader(cookie)
      if (!s || s.partial) { try { peer.close(4401, 'session ended') } catch {} }
    }, 60_000)
    ;(peer as any)._ccTimer = timer
  },
  close(peer) {
    live.remove(peer)
    clearInterval((peer as any)._ccTimer)
  },
})
