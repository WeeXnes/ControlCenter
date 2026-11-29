import type { Peer } from 'crossws'

/**
 * Relays one interactive stream between a browser and a daemon: terminals, VM consoles (noVNC
 * speaks raw RFB over this socket), journal follow, job output and ISO uploads.
 *   /ws/stream?node=<id>&kind=<kind>&p=<url-encoded JSON params>
 * Browser binary frames are stream data; browser text frames are control messages (resize, finish).
 */
const handles = new WeakMap<Peer, { handle?: StreamHandle; queue: Buffer[]; opened: boolean; timer?: NodeJS.Timeout }>()

export default defineWebSocketHandler({
  open(peer) {
    const session = authBrowserPeer(peer)
    if (!session) {
      try { peer.close(4401, 'unauthorized') } catch {}
      return
    }
    const url = peerUrl(peer)
    const nodeId = url.searchParams.get('node') || ''
    const kind = url.searchParams.get('kind') || ''
    let p: Record<string, unknown> = {}
    try { p = JSON.parse(url.searchParams.get('p') || '{}') } catch {}
    if (!p || typeof p !== 'object' || Array.isArray(p)) p = {}
    const conn = hub.get(nodeId)
    if (!STREAM_KINDS.has(kind) || !conn) {
      sendText(peer, { t: 'close', e: !conn ? 'The node is offline' : 'Stream kind not allowed' })
      try { peer.close(4400, 'refused') } catch {}
      return
    }
    const ip = peerIp(peer)
    if (AUDITED_STREAMS.has(kind)) audit(ip, `stream:${kind}`, nodeId, p)

    // noVNC speaks raw RFB and can't handle text frames, so VNC streams get no control messages.
    const raw = kind === 'vnc'
    const ctl = (m: unknown) => { if (!raw) sendText(peer, m) }
    const st: { handle?: StreamHandle; queue: Buffer[]; opened: boolean; timer?: NodeJS.Timeout } = { queue: [], opened: false }
    handles.set(peer, st)
    const ws = rawSocket(peer)

    st.handle = conn.openStream(kind, p, {
      onOpened() {
        st.opened = true
        ctl({ t: 'opened' })
        for (const b of st.queue) st.handle!.write(b)
        st.queue = []
      },
      onData(data) {
        try { ws.send(data, { binary: true }) } catch {}
        // Slow browsers apply back-pressure by pausing the daemon socket briefly.
        if (ws.bufferedAmount > 8 * 1024 * 1024) {
          const d = (conn.peer as any)._internal?.ws?._socket
          d?.pause?.()
          const resume = () => { if (ws.bufferedAmount < 1024 * 1024) { d?.resume?.() } else setTimeout(resume, 50) }
          setTimeout(resume, 50)
        }
      },
      onControl(msg) {
        const { sid, ...rest } = msg
        ctl(rest)
      },
      onClose(error, code) {
        ctl({ t: 'close', e: error ?? null, code: code ?? null })
        st.handle = undefined
        const reason = String(error || 'stream ended').slice(0, 120)
        setTimeout(() => { try { peer.close(error ? 4500 : 1000, reason) } catch {} }, 100)
      },
    })

    onFrames(peer, (data, isBinary) => {
      if (!st.handle) return
      if (isBinary) {
        if (!st.opened) {
          if (st.queue.reduce((a, b) => a + b.length, 0) < 4 * 1024 * 1024) st.queue.push(data)
          return
        }
        st.handle.write(data)
        // Uploads: keep the daemon socket from ballooning; the browser waits for acks.
        if (kind === 'vol.upload' && conn.buffered() > 16 * 1024 * 1024) {
          ws._socket?.pause?.()
          const resume = () => { if (conn.buffered() < 2 * 1024 * 1024) ws._socket?.resume?.(); else setTimeout(resume, 30) }
          setTimeout(resume, 30)
        }
        return
      }
      let m: any
      try { m = JSON.parse(data.toString('utf8')) } catch { return }
      if (m?.t === 'resize') st.handle.control({ t: 'resize', cols: Number(m.cols) || 80, rows: Number(m.rows) || 24 })
      else if (m?.t === 'finish') st.handle.control({ t: 'finish' })
    })

    // Re-check the session so a revoked login also drops open terminals.
    const cookie = peerHeader(peer, 'cookie')
    st.timer = setInterval(() => {
      const s = sessionFromCookieHeader(cookie)
      if (!s || s.partial) { try { peer.close(4401, 'session ended') } catch {} }
    }, 60_000)
  },

  close(peer) {
    const st = handles.get(peer)
    if (!st) return
    clearInterval(st.timer)
    st.handle?.close()
    handles.delete(peer)
  },
})
