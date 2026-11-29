<script setup lang="ts">
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'

// A terminal attached to a daemon PTY stream (shell, VM serial console or container exec).
const props = withDefaults(defineProps<{ node: string; kind?: 'pty' | 'serial' | 'exec'; params?: Record<string, any>; height?: string; title?: string }>(), { kind: 'pty', params: () => ({}), height: '560px' })
const host = ref<HTMLElement | null>(null)
const status = ref<'connecting' | 'connected' | 'closed'>('connecting')
const reason = ref('')
let term: Terminal | null = null
let fit: FitAddon | null = null
let ws: WebSocket | null = null
let ro: ResizeObserver | null = null
const enc = new TextEncoder()

function css(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function connect() {
  ws?.close()
  status.value = 'connecting'
  reason.value = ''
  term!.reset()
  fit!.fit()
  ws = openStream(props.node, props.kind, { ...props.params, cols: term!.cols, rows: term!.rows })
  ws.onmessage = (e) => {
    if (typeof e.data === 'string') {
      const m = JSON.parse(e.data)
      if (m.t === 'opened') {
        status.value = 'connected'
        term!.focus()
        sendResize()
      } else if (m.t === 'close') {
        status.value = 'closed'
        reason.value = m.e || (m.code ? `exited with code ${m.code}` : 'session ended')
      }
      return
    }
    term!.write(new Uint8Array(e.data))
  }
  ws.onclose = (e) => {
    if (status.value !== 'closed') {
      status.value = 'closed'
      reason.value = e.code === 4401 ? 'not signed in' : e.reason || 'disconnected'
    }
    term?.write(`\r\n\x1b[90m[${reason.value}]\x1b[0m\r\n`)
  }
}

function sendResize() {
  if (ws?.readyState === WebSocket.OPEN && term) ws.send(JSON.stringify({ t: 'resize', cols: term.cols, rows: term.rows }))
}

onMounted(() => {
  term = new Terminal({
    cursorBlink: true,
    fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
    fontSize: 13,
    lineHeight: 1.2,
    scrollback: 10000,
    allowProposedApi: true,
    theme: {
      background: '#000000', foreground: '#e5e5e5', cursor: '#fafafa', selectionBackground: '#8ab4f855',
      black: '#1f1f1f', red: '#f87171', green: '#4ade80', yellow: '#fbbf24', blue: '#8ab4f8', magenta: '#b79cff', cyan: '#5eead4', white: '#d4d4d4',
      brightBlack: '#525252', brightRed: '#fca5a5', brightGreen: '#86efac', brightYellow: '#fde68a', brightBlue: '#bfdbfe', brightMagenta: '#ddd6fe', brightCyan: '#99f6e4', brightWhite: '#fafafa',
    },
  })
  fit = new FitAddon()
  term.loadAddon(fit)
  term.loadAddon(new WebLinksAddon())
  term.open(host.value!)
  term.onData((d) => { if (ws?.readyState === WebSocket.OPEN && status.value === 'connected') ws.send(enc.encode(d)) })
  term.onBinary((d) => { if (ws?.readyState === WebSocket.OPEN) ws.send(Uint8Array.from(d, (c) => c.charCodeAt(0))) })
  term.onResize(() => sendResize())
  ro = new ResizeObserver(() => { try { fit?.fit() } catch {} })
  ro.observe(host.value!)
  void css
  connect()
})

onBeforeUnmount(() => {
  ro?.disconnect()
  ws?.close()
  term?.dispose()
})

defineExpose({ reconnect: connect, focus: () => term?.focus() })
</script>

<template>
  <div class="term-frame" :style="{ height }">
    <div class="term-bar">
      <StatusDot :tone="status === 'connected' ? 'ok' : status === 'connecting' ? 'warn' : 'off'" :pulse="status === 'connected'" />
      <span class="t1">{{ title || (kind === 'serial' ? 'Serial console' : 'Terminal') }}</span>
      <span class="t3 small">{{ status === 'closed' ? reason : status }}</span>
      <span class="grow" />
      <slot name="actions" />
      <button class="btn btn--ghost btn--sm" @click="connect"><Icon name="refresh" :size="14" />Reconnect</button>
    </div>
    <div ref="host" class="term-body" />
  </div>
</template>
