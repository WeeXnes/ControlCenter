import type { Peer } from 'crossws'

export interface StreamSink {
  onOpened?(): void
  onData(data: Buffer): void
  onControl?(msg: any): void
  onClose(error?: string | null, code?: number | null): void
}

export interface StreamHandle {
  sid: number
  write(data: Uint8Array): void
  control(msg: Record<string, unknown>): void
  close(): void
}

const MAX_PANEL_SID = 0x70000000

/** One authenticated daemon connection. RPCs and streams are multiplexed over it. */
export class NodeConn {
  private seq = 0
  private nextSid = 1
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; method: string }>()
  private streams = new Map<number, StreamSink>()
  readonly connectedAt = Date.now()
  lastFrameAt = Date.now()

  constructor(readonly nodeId: string, readonly peer: Peer, readonly ip: string, readonly version: string) {}

  rpc<T = any>(method: string, p: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(createError({ statusCode: 504, statusMessage: `${method} timed out on the node` }))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer, method })
      sendText(this.peer, { t: 'req', id, m: method, p })
    })
  }

  openStream(kind: string, p: Record<string, unknown>, sink: StreamSink): StreamHandle {
    const sid = this.nextSid++
    if (this.nextSid >= MAX_PANEL_SID) this.nextSid = 1
    this.streams.set(sid, sink)
    sendText(this.peer, { t: 'open', sid, kind, p })
    const header = Buffer.alloc(4)
    header.writeUInt32BE(sid)
    return {
      sid,
      write: (data) => {
        if (!this.streams.has(sid)) return
        sendBinary(this.peer, Buffer.concat([header, Buffer.from(data.buffer, data.byteOffset, data.byteLength)]))
      },
      control: (msg) => sendText(this.peer, { ...msg, sid }),
      close: () => {
        if (this.streams.delete(sid)) sendText(this.peer, { t: 'close', sid })
      },
    }
  }

  /** Back-pressure signal for bulk transfers like ISO uploads. */
  buffered() {
    return bufferedAmount(this.peer)
  }

  handleBinary(buf: Buffer) {
    if (buf.length < 4) return
    const sid = buf.readUInt32BE(0)
    this.streams.get(sid)?.onData(buf.subarray(4))
  }

  handleText(m: any) {
    switch (m.t) {
      case 'res': {
        const p = this.pending.get(m.id)
        if (!p) return
        clearTimeout(p.timer)
        this.pending.delete(m.id)
        if (m.ok) p.resolve(m.r)
        else p.reject(createError({ statusCode: 502, statusMessage: String(m.e || `${p.method} failed`).slice(0, 1000) }))
        return
      }
      case 'opened':
        this.streams.get(m.sid)?.onOpened?.()
        return
      case 'close': {
        const s = this.streams.get(m.sid)
        if (!s) return
        this.streams.delete(m.sid)
        s.onClose(m.e ?? null, m.code ?? null)
        return
      }
      case 'open': {
        // Streams the daemon starts itself; only log uploads are accepted.
        const sid = Number(m.sid)
        if (!(sid >= 0x80000000) || m.kind !== 'logfile') {
          sendText(this.peer, { t: 'close', sid, e: 'refused' })
          return
        }
        const sink = logStore.openIncoming(this.nodeId, m.p || {})
        if (!sink) {
          sendText(this.peer, { t: 'close', sid, e: 'refused' })
          return
        }
        this.streams.set(sid, sink)
        return
      }
      case 'telemetry':
        nodeState.ingestTelemetry(this.nodeId, m.d)
        return
      case 'vms':
        nodeState.ingestVms(this.nodeId, Array.isArray(m.d) ? m.d : [], m.e)
        return
      case 'host':
        nodeState.ingestHost(this.nodeId, m.d)
        return
      case 'pong':
        return
      default:
        if (typeof m.sid === 'number') this.streams.get(m.sid)?.onControl?.(m)
    }
  }

  shutdown(reason: string) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer)
      p.reject(createError({ statusCode: 503, statusMessage: `Node disconnected (${reason})` }))
    }
    this.pending.clear()
    for (const [, s] of this.streams) {
      try { s.onClose(`Node disconnected (${reason})`, null) } catch {}
    }
    this.streams.clear()
  }
}

class Hub {
  private conns = new Map<string, NodeConn>()

  get(nodeId: string) {
    return this.conns.get(nodeId)
  }

  require(nodeId: string): NodeConn {
    const c = this.conns.get(nodeId)
    if (!c) throw createError({ statusCode: 409, statusMessage: 'The node is offline' })
    return c
  }

  isOnline(nodeId: string) {
    return this.conns.has(nodeId)
  }

  onlineIds() {
    return [...this.conns.keys()]
  }

  attach(conn: NodeConn) {
    const old = this.conns.get(conn.nodeId)
    if (old && old.peer !== conn.peer) {
      old.shutdown('replaced by a new connection')
      try { old.peer.close(4000, 'replaced') } catch {}
    }
    this.conns.set(conn.nodeId, conn)
    nodeState.onConnect(conn.nodeId, conn.ip)
  }

  detach(nodeId: string, peer: Peer) {
    const c = this.conns.get(nodeId)
    if (!c || c.peer !== peer) return
    this.conns.delete(nodeId)
    c.shutdown('connection closed')
    nodeState.onDisconnect(nodeId)
  }

  kick(nodeId: string, reason: string) {
    const c = this.conns.get(nodeId)
    if (!c) return
    try { c.peer.close(4001, reason) } catch {}
    this.detach(nodeId, c.peer)
  }
}

export const hub = new Hub()

// Ping every 20 s; a daemon that hasn't sent anything for 90 s is considered gone.
setInterval(() => {
  const now = Date.now()
  for (const id of hub.onlineIds()) {
    const c = hub.get(id)
    if (!c) continue
    if (now - c.lastFrameAt > 90_000) {
      hub.kick(id, 'timeout')
      continue
    }
    sendText(c.peer, { t: 'ping', ts: now })
  }
}, 20_000).unref()
