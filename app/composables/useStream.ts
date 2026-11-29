/** Opens a relayed stream to a daemon (terminal, console, journal, job output, upload). */
export function openStream(node: string, kind: string, params: Record<string, any> = {}): WebSocket {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  const url = `${proto}://${location.host}/ws/stream?node=${encodeURIComponent(node)}&kind=${encodeURIComponent(kind)}&p=${encodeURIComponent(JSON.stringify(params))}`
  const ws = new WebSocket(url)
  ws.binaryType = 'arraybuffer'
  return ws
}

/** Streams a job's output (updates, image pulls, downloads) into a reactive text buffer. */
export function useJob() {
  const output = ref('')
  const running = ref(false)
  const result = ref<{ ok: boolean; error?: string | null } | null>(null)
  const progress = ref<{ done: number; total: number } | null>(null)
  let ws: WebSocket | null = null
  const decoder = new TextDecoder()

  function start(node: string, kind: string, params: Record<string, any> = {}) {
    stop()
    output.value = ''
    result.value = null
    progress.value = null
    running.value = true
    return new Promise<boolean>((resolve) => {
      ws = openStream(node, kind, params)
      ws.onmessage = (e) => {
        if (typeof e.data === 'string') {
          const m = JSON.parse(e.data)
          if (m.t === 'progress') progress.value = { done: m.done, total: m.total }
          if (m.t === 'close') {
            result.value = { ok: !m.e && (m.code === 0 || m.code === null), error: m.e }
            running.value = false
            resolve(result.value.ok)
          }
          return
        }
        output.value += decoder.decode(e.data, { stream: true })
        if (output.value.length > 2_000_000) output.value = output.value.slice(-1_500_000)
      }
      ws.onclose = () => {
        if (running.value) {
          running.value = false
          result.value ??= { ok: false, error: 'Connection closed' }
          resolve(false)
        }
      }
    })
  }
  function stop() {
    ws?.close()
    ws = null
  }
  onBeforeUnmount(stop)
  return { output, running, result, progress, start, stop }
}
