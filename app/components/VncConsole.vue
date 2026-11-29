<script setup lang="ts">
// Graphical VM console, the same model cockpit-machines uses: noVNC in the browser, the VM's
// VNC socket reached through the daemon tunnel (VNC only listens on the host's loopback).
const props = defineProps<{ node: string; uuid: string; vmName: string }>()
const screen = ref<HTMLElement | null>(null)
const frame = ref<HTMLElement | null>(null)
const status = ref<'connecting' | 'connected' | 'disconnected' | 'password'>('connecting')
const message = ref('')
const scale = ref(true)
const viewOnly = ref(false)
const password = ref('')
const pasteText = ref('')
const showPaste = ref(false)
let rfb: any = null

async function connect() {
  disconnect()
  status.value = 'connecting'
  message.value = ''
  const { default: RFB } = await import('@novnc/novnc')
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  const url = `${proto}://${location.host}/ws/stream?node=${encodeURIComponent(props.node)}&kind=vnc&p=${encodeURIComponent(JSON.stringify({ uuid: props.uuid }))}`
  rfb = new RFB(screen.value, url, { shared: true, credentials: password.value ? { password: password.value } : undefined })
  rfb.scaleViewport = scale.value
  rfb.resizeSession = false
  rfb.viewOnly = viewOnly.value
  rfb.background = '#000000'
  rfb.focusOnClick = true
  rfb.addEventListener('connect', () => { status.value = 'connected'; rfb.focus() })
  rfb.addEventListener('disconnect', (e: any) => {
    status.value = 'disconnected'
    message.value = e.detail?.clean ? 'Disconnected' : 'Connection lost. Is the VM running?'
    rfb = null
  })
  rfb.addEventListener('credentialsrequired', () => { status.value = 'password' })
  rfb.addEventListener('securityfailure', (e: any) => { message.value = `Security failure: ${e.detail?.reason || 'unknown'}` })
}

function disconnect() {
  try { rfb?.disconnect() } catch {}
  rfb = null
}

function sendPassword() {
  rfb?.sendCredentials({ password: password.value })
  status.value = 'connecting'
}

watch(scale, (v) => { if (rfb) rfb.scaleViewport = v })
watch(viewOnly, (v) => { if (rfb) rfb.viewOnly = v })

// X11 keysyms for the "Send key" menu.
const XK = { ctrl: 0xffe3, alt: 0xffe9, del: 0xffff, bksp: 0xff08, tab: 0xff09, esc: 0xff1b, prt: 0xff61, f: (n: number) => 0xffbd + n, super: 0xffeb }
function combo(keys: number[]) {
  if (!rfb) return
  for (const k of keys) rfb.sendKey(k, null, true)
  for (const k of [...keys].reverse()) rfb.sendKey(k, null, false)
  rfb.focus()
}
const keyMenu = [
  { label: 'Ctrl + Alt + Del', keys: [XK.ctrl, XK.alt, XK.del] },
  { label: 'Ctrl + Alt + Backspace', keys: [XK.ctrl, XK.alt, XK.bksp] },
  ...Array.from({ length: 12 }, (_, i) => ({ label: `Ctrl + Alt + F${i + 1}`, keys: [XK.ctrl, XK.alt, XK.f(i + 1)] })),
  { label: 'Alt + Tab', keys: [XK.alt, XK.tab] },
  { label: 'Escape', keys: [XK.esc] },
  { label: 'Print Screen', keys: [XK.prt] },
  { label: 'Super', keys: [XK.super] },
]
const keysOpen = ref(false)

/** Types text into the guest key by key, for pasting passwords or commands. */
function typeText() {
  if (!rfb) return
  for (const ch of pasteText.value) {
    const code = ch.codePointAt(0)!
    const keysym = ch === '\n' ? 0xff0d : code < 0x100 ? code : 0x1000000 + code
    rfb.sendKey(keysym, null, true)
    rfb.sendKey(keysym, null, false)
  }
  pasteText.value = ''
  showPaste.value = false
  rfb.focus()
}

async function fullscreen() {
  if (document.fullscreenElement) await document.exitFullscreen()
  else await frame.value?.requestFullscreen()
}

onMounted(connect)
onBeforeUnmount(disconnect)
defineExpose({ reconnect: connect })
</script>

<template>
  <div ref="frame" class="term-frame vnc-frame">
    <div class="term-bar">
      <StatusDot :tone="status === 'connected' ? 'ok' : status === 'disconnected' ? 'off' : 'warn'" :pulse="status === 'connected'" />
      <span class="t1">{{ vmName }}</span>
      <span class="t3 small">{{ status === 'disconnected' ? message : status === 'password' ? 'password required' : status }}</span>
      <span class="grow" />
      <div class="menu-wrap">
        <button class="btn btn--ghost btn--sm" :disabled="status !== 'connected'" @click="keysOpen = !keysOpen"><Icon name="keyboard" :size="14" />Send key<Icon name="chevron-down" :size="12" /></button>
        <Transition name="pop">
          <div v-if="keysOpen" class="menu" @mouseleave="keysOpen = false">
            <button v-for="k in keyMenu" :key="k.label" class="menu-item" @click="combo(k.keys); keysOpen = false">{{ k.label }}</button>
          </div>
        </Transition>
      </div>
      <button class="btn btn--ghost btn--sm" :disabled="status !== 'connected'" @click="showPaste = !showPaste"><Icon name="copy" :size="14" />Type text</button>
      <label class="check small"><input v-model="scale" type="checkbox">Scale</label>
      <label class="check small"><input v-model="viewOnly" type="checkbox">View only</label>
      <button class="btn btn--ghost btn--icon btn--sm" title="Full screen" @click="fullscreen"><Icon name="maximize" :size="14" /></button>
      <button class="btn btn--ghost btn--sm" @click="connect"><Icon name="refresh" :size="14" />Reconnect</button>
    </div>
    <Transition name="fade">
      <div v-if="showPaste" class="paste row">
        <input v-model="pasteText" class="input input--sm mono grow" placeholder="Text to type into the VM (Enter is sent for new lines)" @keydown.enter.prevent="typeText">
        <button class="btn btn--sm btn--primary" @click="typeText">Type</button>
      </div>
    </Transition>
    <div class="vnc-screen grow">
      <div ref="screen" />
      <Transition name="fade">
        <div v-if="status !== 'connected'" class="vnc-overlay">
          <div v-if="status === 'connecting'" class="row t2"><span class="spin" />Connecting to the console…</div>
          <form v-else-if="status === 'password'" class="stack" style="width: 280px" @submit.prevent="sendPassword">
            <label class="label">VNC password</label>
            <input v-model="password" type="password" class="input" autofocus>
            <button class="btn btn--primary">Connect</button>
          </form>
          <div v-else class="stack" style="align-items: center">
            <span class="t2">{{ message }}</span>
            <button class="btn" @click="connect"><Icon name="refresh" :size="14" />Connect again</button>
          </div>
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.vnc-frame { height: min(78vh, 900px); }
.vnc-frame:fullscreen { height: 100vh; border-radius: 0; }
.vnc-screen { position: relative; flex: 1; min-height: 0; }
.vnc-overlay { position: absolute; inset: 0; display: grid; place-items: center; background: rgba(0, 0, 0, 0.7); }
.paste { padding: 8px 12px; border-bottom: 1px solid var(--line); background: var(--surface); --gap: 8px; }
.menu-wrap { position: relative; }
.menu { position: absolute; right: 0; top: calc(100% + 6px); background: var(--surface); border: 1px solid var(--line-strong); border-radius: 10px; padding: 4px; z-index: 10; min-width: 210px; max-height: 360px; overflow: auto; }
.menu-item { display: block; width: 100%; text-align: left; background: none; border: 0; padding: 7px 10px; border-radius: 6px; color: var(--text-2); cursor: pointer; font-size: 13px; font-family: var(--mono); }
.menu-item:hover { background: var(--surface-2); color: var(--text); }
</style>
