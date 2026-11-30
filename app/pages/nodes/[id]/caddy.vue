<script setup lang="ts">
import type { CBlock } from '~/utils/caddyfile'

const props = defineProps<{ nodeId: string }>()
const route = useRoute()
const { state } = useLive()
const { confirm, toast } = useUi()
const { resolve, setCaddy } = useTopology()
const assignIp = ref<string | null>(null)
const tab = ref(String(route.query.view || 'map'))
watch(tab, (v) => navigateTo({ query: { ...route.query, view: v } }, { replace: true }))

const status = ref<any>(null)
const original = ref('')
const hash = ref('')
const path = ref('')
const text = ref('')
const loadError = ref('')
const parsed = computed(() => parseCaddyfile(text.value))
const dirty = computed(() => text.value !== original.value)

async function load() {
  loadError.value = ''
  try {
    status.value = await rpc(props.nodeId, 'caddy.status')
    const c = await rpc(props.nodeId, 'caddy.config')
    original.value = c.text
    text.value = c.text
    hash.value = c.hash
    path.value = c.path
    setCaddy(props.nodeId, c.text)
  } catch (e: any) { loadError.value = e.message }
}
onMounted(load)
onBeforeRouteLeave(async () => (dirty.value ? await confirm({ title: 'Discard staged Caddy changes?', confirm: 'Discard', danger: true }) : true))

function stage(next: string, what: string) {
  text.value = next
  toast(`${what} · staged`, 'info', 2200)
}

// ---------- Apply ----------
const reviewOpen = ref(false)
const validating = ref(false)
const validation = ref<{ ok: boolean; output: string } | null>(null)
const applying = ref(false)
const applyError = ref('')
async function review() {
  reviewOpen.value = true
  applyError.value = ''
  validation.value = null
  validating.value = true
  try { validation.value = await rpc(props.nodeId, 'caddy.validate', { text: text.value }) } catch (e: any) { validation.value = { ok: false, output: e.message } } finally { validating.value = false }
}
async function apply() {
  applying.value = true
  applyError.value = ''
  try {
    const r = await rpc(props.nodeId, 'caddy.save', { text: text.value, expectedHash: hash.value })
    original.value = text.value
    hash.value = r.hash
    setCaddy(props.nodeId, text.value)
    reviewOpen.value = false
    toast('Caddy reloaded with the new config', 'ok')
    loadBackups()
  } catch (e: any) { applyError.value = e.message } finally { applying.value = false }
}
function discard() { text.value = original.value }

// ---------- Sites ----------
const q = ref('')
const showDisabled = ref(true)
const snippetNames = computed(() => parsed.value.snippets.map((s) => s.header.replace(/^\(|\)$/g, '')))
const sites = computed(() => parsed.value.sites
  .filter((s) => showDisabled.value || !s.disabled)
  .filter((s) => !q.value || s.code.join('\n').toLowerCase().includes(q.value.toLowerCase()))
  .map((b) => ({ b, s: siteSummary(b) })))
const editSite = ref<CBlock | null>(null)
const siteOpen = ref(false)
function openSite(b: CBlock | null) { editSite.value = b; siteOpen.value = true }
function saveSite(code: string[]) {
  stage(editSite.value ? replaceBlock(text.value, editSite.value, code) : appendTop(text.value, code), editSite.value ? `Edited ${code[0]!.replace(/\s*\{\s*$/, '')}` : 'Added site')
  siteOpen.value = false
}
function toggle(b: CBlock) { stage(toggleBlock(text.value, b, b.disabled), `${b.disabled ? 'Enabled' : 'Disabled'} ${b.header}`) }
async function remove(b: CBlock) {
  if (!(await confirm({ title: `Remove ${b.header}?`, body: 'Staged until you apply. Disabling keeps it in the file instead.', confirm: 'Remove', danger: true }))) return
  stage(deleteBlock(text.value, b), `Removed ${b.header}`)
}
function duplicate(b: CBlock) {
  const code = [...reindent(b.code)]
  code[0] = code[0]!.replace(/^(\s*)(\S+)/, '$1copy.$2')
  stage(appendTop(text.value, code), `Duplicated ${b.header}`)
}

// ---------- Layer 4 ----------
const editL4 = ref<CBlock | null>(null)
const l4Open = ref(false)
const activeGroup = computed(() => parsed.value.layer4.find((g) => !g.effectivelyDisabled) || null)
function openL4(b: CBlock | null) { editL4.value = b; l4Open.value = true }
function saveL4(code: string[]) {
  let next = text.value
  if (editL4.value) next = replaceBlock(next, editL4.value, code)
  else if (activeGroup.value) next = insertIntoBlock(next, activeGroup.value, code)
  else if (parsed.value.global) next = insertIntoBlock(next, parsed.value.global, ['layer4 {', ...code.map((l) => `    ${l}`), '}'])
  else next = `{\n    layer4 {\n${code.map((l) => `        ${l}`).join('\n')}\n    }\n}\n\n${next}`
  stage(next, editL4.value ? `Edited ${editL4.value.header}` : 'Added port forward')
  l4Open.value = false
}
/** A listener inside a commented-out layer4 group is enabled by moving it into the active group. */
function toggleL4(b: CBlock) {
  const group = parsed.value.layer4.find((g) => g.children.includes(b))
  if (b.effectivelyDisabled && group?.disabled) {
    const code = reindent(b.code)
    let next = deleteBlock(text.value, b)
    const p2 = parseCaddyfile(next)
    const g2 = p2.layer4.find((g) => !g.effectivelyDisabled)
    if (g2) next = insertIntoBlock(next, g2, code)
    else if (p2.global) next = insertIntoBlock(next, p2.global, ['layer4 {', ...code.map((l) => `    ${l}`), '}'])
    stage(next, `Enabled ${b.header}`)
    return
  }
  toggle(b)
}
const listeners = computed(() => parsed.value.listeners.map((b) => ({ b, f: listenerToForm(b) })))

// ---------- Snippets ----------
const usage = (name: string) => parsed.value.sites.filter((s) => s.code.some((l) => new RegExp(`^\\s*import\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(l))).length
const ipInput = reactive<Record<string, string>>({})
function setIps(b: CBlock, ips: string[]) { stage(replaceBlock(text.value, b, setSnippetBlockedIps(b, ips)), `Updated ${b.header}`) }
const rawEdit = ref<{ b: CBlock | null; title: string; text: string; kind: 'block' | 'snippet' | 'file' } | null>(null)
function openRaw(b: CBlock | null, title: string, kind: 'block' | 'snippet' | 'file' = 'block') {
  rawEdit.value = { b, title, kind, text: kind === 'file' ? text.value : b ? reindent(b.code).join('\n') : '(name) {\n    \n}' }
}
function saveRaw() {
  const r = rawEdit.value!
  if (r.kind === 'file') stage(r.text, 'Edited Caddyfile')
  else if (r.b) stage(replaceBlock(text.value, r.b, r.text.replace(/\s+$/, '').split('\n')), `Edited ${r.b.header || 'global options'}`)
  else stage(appendTop(text.value, r.text.replace(/\s+$/, '').split('\n')), 'Added snippet')
  rawEdit.value = null
}
async function fmt() {
  try { rawEdit.value!.text = await rpc(props.nodeId, 'caddy.fmt', { text: rawEdit.value!.text }) } catch (e: any) { toast(e.message, 'bad') }
}

// ---------- Map ----------
const mapShowDisabled = ref(false)
const mapRoutes = computed(() => {
  const out: any[] = []
  for (const { b, s } of parsed.value.sites.map((b) => ({ b, s: siteSummary(b) }))) {
    if (b.disabled && !mapShowDisabled.value) continue
    for (const u of s.upstreams) {
      const t = parseTarget(u)
      out.push({ key: b.id + u, blockId: b.id, label: s.domains.join(' '), kind: 'site', target: u, port: t.port, resolved: resolve(t.host, props.nodeId), disabled: b.disabled, log: s.log, domains: s.domains })
    }
  }
  for (const { b, f } of listeners.value) {
    if (b.effectivelyDisabled && !mapShowDisabled.value) continue
    for (const u of f.upstreams) {
      const t = parseTarget(u)
      out.push({ key: b.id + u, blockId: b.id, label: `${f.proto.toUpperCase()} :${f.port}`, kind: 'l4', target: u, port: t.port, resolved: resolve(t.host, props.nodeId), disabled: b.effectivelyDisabled })
    }
  }
  return out
})
// Request counts from each site's access log, last 15 minutes.
const mapStats = ref<Record<string, { count: number; errors: number }>>({})
const statsLoading = ref(false)
async function loadStats() {
  statsLoading.value = true
  const byLog = new Map<string, any[]>()
  for (const r of mapRoutes.value) if (r.log) byLog.set(r.log, [...(byLog.get(r.log) || []), r])
  const since = Date.now() - 15 * 60_000
  const out: Record<string, { count: number; errors: number }> = {}
  await Promise.all([...byLog.entries()].map(async ([log, routes]) => {
    try {
      const r = await rpc(props.nodeId, 'caddy.logTail', { file: `${log}.log`, lines: 1500 })
      const entries = (r.lines as string[]).map(parseLogLine).filter((e) => e.ts >= since && e.status)
      for (const rt of routes) {
        const mine = entries.filter((e) => !e.host || rt.domains.includes(e.host.split(':')[0]))
        out[rt.key] = { count: mine.length, errors: mine.filter((e) => (e.status || 0) >= 500).length }
      }
    } catch {}
  }))
  mapStats.value = out
  statsLoading.value = false
}
watch(() => tab.value === 'map' && !!original.value, (v) => { if (v) loadStats() }, { immediate: true })
function selectRoute(key: string) {
  const r = mapRoutes.value.find((x) => x.key === key)
  if (!r) return
  const b = [...parsed.value.sites, ...parsed.value.listeners].find((x) => x.id === r.blockId) || null
  if (r.kind === 'l4') openL4(b)
  else openSite(b)
}

// ---------- Firewall cross-check ----------
const ufw = ref<any>(null)
onMounted(async () => { if (state.nodes[props.nodeId]?.capabilities?.ufw) ufw.value = await rpc(props.nodeId, 'ufw.status').catch(() => null) })
const blockedPorts = computed(() => {
  if (!ufw.value?.active) return []
  const needed: { port: string; proto: string; why: string }[] = []
  const active = parsed.value.sites.filter((s) => !s.disabled)
  if (active.length) needed.push({ port: '443', proto: 'tcp', why: 'HTTPS' })
  // Port 80 only matters for http→https redirects and ACME certificates.
  const ownCerts = active.every((s) => siteSummary(s).tls || s.code.some((l) => /^\s*tls\s/.test(l)))
  if (active.length) needed.push({ port: '80', proto: 'tcp', why: ownCerts ? 'http→https redirects only, optional with your own certificates' : 'HTTP and ACME certificate renewal' })
  for (const { b, f } of listeners.value) if (!b.effectivelyDisabled) needed.push({ port: f.port, proto: f.proto, why: `layer 4 ${f.proto}/${f.port}` })
  const allows = (ufw.value.rules || []).filter((r: any) => r.action === 'allow' || r.action === 'limit').filter((r: any) => r.direction !== 'out')
  const ok = (p: { port: string; proto: string }) => allows.some((r: any) => {
    const to = String(r.to)
    if (/^Anywhere/.test(to) && !/\d/.test(to)) return true
    const m = to.match(/(\d[\d,:]*)(?:\/(tcp|udp))?/)
    if (!m) return /Caddy|WWW|Nginx/i.test(to) && ['80', '443'].includes(p.port)
    if (m[2] && m[2] !== p.proto) return false
    return m[1]!.split(',').some((part) => {
      const [a, b] = part.split(':').map(Number)
      return b ? +p.port >= a! && +p.port <= b : +p.port === a
    })
  })
  return needed.filter((p) => !ok(p))
})

// ---------- Logs / backups ----------
const logFile = ref('')
function openLogs(log: string | null) { if (log) logFile.value = `${log}.log`; tab.value = 'logs' }
const backups = ref<any[]>([])
async function loadBackups() { backups.value = await rpc(props.nodeId, 'caddy.backups').catch(() => []) }
watch(tab, (t) => { if (t === 'config') loadBackups() }, { immediate: true })
async function restore(b: any) {
  if (!(await confirm({ title: `Restore ${b.name}?`, body: 'Validates it, saves the current config as a new backup, and reloads Caddy.', confirm: 'Restore' }))) return
  try {
    await rpc(props.nodeId, 'caddy.restore', { name: b.name })
    toast('Backup restored', 'ok')
    await load()
    loadBackups()
  } catch (e: any) { toast(e.message, 'bad') }
}
async function service(action: string) {
  try { await rpc(props.nodeId, 'caddy.service', { action }); toast(`caddy ${action}ed`, 'ok'); status.value = await rpc(props.nodeId, 'caddy.status') } catch (e: any) { toast(e.message, 'bad') }
}
const counts = computed(() => ({
  sites: parsed.value.sites.filter((s) => !s.disabled).length,
  sitesAll: parsed.value.sites.length,
  l4: parsed.value.listeners.filter((l) => !l.effectivelyDisabled).length,
  l4All: parsed.value.listeners.length,
}))
const nodeName = computed(() => state.nodes[props.nodeId]?.name || '')
</script>

<template>
  <div>
    <p v-if="loadError" class="c-bad">{{ loadError }}</p>
    <div v-else-if="!status" class="skeleton" style="height: 200px" />
    <div v-else-if="!status.installed" class="card empty">Caddy is not installed on this node.</div>
    <template v-else>
      <div class="row-wrap between" style="margin-bottom: 18px">
        <div class="row-wrap" style="--gap: 14px">
          <StatusDot :tone="status.active === 'active' ? 'ok' : 'bad'" :pulse="status.active === 'active'" :label="status.running ? `running (pid ${status.pid})` : status.active" />
          <span class="mono small t3">{{ status.version?.split(' ')[0] }}</span>
          <span class="mono small t3" :title="status.binary">{{ status.unit }}</span>
          <span class="mono small t3">{{ path }}</span>
          <span class="tag" :class="status.layer4 ? 'tag--info' : ''">{{ status.layer4 ? 'layer4 module' : 'no layer4 module' }}</span>
        </div>
        <div class="row">
          <button class="btn btn--sm btn--ghost" @click="service('reload')">Reload</button>
          <button class="btn btn--sm btn--ghost" @click="service('restart')">Restart</button>
        </div>
      </div>

      <nav class="tabs" style="margin-bottom: 20px">
        <button v-for="[k, l, c] in [['map', 'Route map', ''], ['sites', 'Sites', `${counts.sites}/${counts.sitesAll}`], ['l4', 'Layer 4', `${counts.l4}/${counts.l4All}`], ['snippets', 'Snippets', String(parsed.snippets.length)], ['logs', 'Logs', ''], ['config', 'Config & backups', '']]" :key="k" class="tab" :class="{ active: tab === k }" @click="tab = k">
          {{ l }}<span v-if="c" class="count">{{ c }}</span>
        </button>
      </nav>

      <!-- Map -->
      <div v-if="tab === 'map'" class="stack">
        <div v-if="blockedPorts.length" class="card row" :class="blockedPorts.every((p) => p.why.includes('optional')) ? '' : 'warn-card'" style="--gap: 12px">
          <Icon :name="blockedPorts.every((p) => p.why.includes('optional')) ? 'info' : 'alert'" :class="blockedPorts.every((p) => p.why.includes('optional')) ? 'c-info' : 'c-warn'" />
          <div class="grow">ufw has no allow rule for <span v-for="(p, i) in blockedPorts" :key="i"><span class="mono">{{ p.proto }}/{{ p.port }}</span> ({{ p.why }}){{ i < blockedPorts.length - 1 ? ', ' : '' }}</span>.</div>
          <NuxtLink :to="`/nodes/${nodeId}/firewall`" class="btn btn--sm">Open firewall</NuxtLink>
        </div>
        <div class="row-wrap between">
          <div class="row-wrap small t3" style="--gap: 16px">
            <span class="row" style="--gap: 6px"><i class="legend-dot" style="background: var(--success)" />target online</span>
            <span class="row" style="--gap: 6px"><i class="legend-dot" style="background: var(--danger)" />target offline</span>
            <span class="row" style="--gap: 6px"><i class="legend-dot" style="background: var(--text-3)" />unknown host</span>
            <span class="row" style="--gap: 6px"><i class="legend-dot" style="background: var(--c-mem)" />layer 4 (dashed)</span>
            <span>numbers: requests in the last 15 min</span>
          </div>
          <div class="row">
            <label class="check small"><input v-model="mapShowDisabled" type="checkbox">Show disabled</label>
            <button class="btn btn--sm btn--ghost" @click="loadStats"><span v-if="statsLoading" class="spin" /><Icon v-else name="refresh" :size="14" /></button>
          </div>
        </div>
        <div class="card"><CaddyRouteMap :routes="mapRoutes" :caddy-name="nodeName" :stats="mapStats" @select="selectRoute" @assign="(ip) => (assignIp = ip)" /></div>
      </div>

      <!-- Sites -->
      <div v-else-if="tab === 'sites'" class="stack">
        <div class="row-wrap between">
          <div class="row"><input v-model="q" class="input input--sm" style="width: 260px" placeholder="Search domains, targets"><label class="check small"><input v-model="showDisabled" type="checkbox">Show disabled</label></div>
          <button class="btn btn--sm btn--primary" @click="openSite(null)"><Icon name="plus" :size="14" />Add site</button>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th style="width: 44px" /><th>Domains</th><th>Routes to</th><th>TLS</th><th>Log</th><th /></tr></thead>
            <tbody>
              <tr v-for="{ b, s } in sites" :key="b.id" :class="{ off: b.disabled }">
                <td><label class="switch" :title="b.disabled ? 'Enable' : 'Disable'"><input type="checkbox" :checked="!b.disabled" @change="toggle(b)"><span /></label></td>
                <td>
                  <div v-for="d in s.domains" :key="d" class="mono t1 small">{{ d }}</div>
                  <span v-if="s.custom" class="tag" style="margin-top: 4px">custom rules</span>
                </td>
                <td>
                  <template v-if="s.type === 'proxy'">
                    <div v-for="u in s.upstreams" :key="u" class="row" style="--gap: 8px">
                      <span class="mono small">{{ u }}</span>
                      <NuxtLink v-if="resolve(parseTarget(u).host, nodeId).to" :to="resolve(parseTarget(u).host, nodeId).to!" class="tag" :class="resolve(parseTarget(u).host, nodeId).online ? 'tag--ok' : 'tag--bad'">{{ resolve(parseTarget(u).host, nodeId).name }}</NuxtLink>
                      <button v-else class="tag assign" title="Assign this address to a node or VM" @click="assignIp = parseTarget(u).host">unknown · assign</button>
                    </div>
                  </template>
                  <span v-else-if="s.type === 'redirect'" class="small c-info">redirect → <span class="mono">{{ s.redirectTo }}</span></span>
                  <span v-else class="small t3">static response</span>
                </td>
                <td class="mono small">{{ s.tls || 'auto' }}</td>
                <td><button v-if="s.log" class="text-btn mono small" @click="openLogs(s.log)">{{ s.log }}</button></td>
                <td class="r">
                  <div class="row" style="--gap: 4px; justify-content: flex-end">
                    <button class="btn btn--sm" @click="openSite(b)">Edit</button>
                    <button class="btn btn--sm btn--ghost btn--icon" title="Duplicate" @click="duplicate(b)"><Icon name="copy" :size="13" /></button>
                    <button class="btn btn--sm btn--ghost btn--icon" title="Remove" @click="remove(b)"><Icon name="trash" :size="13" /></button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Layer 4 -->
      <div v-else-if="tab === 'l4'" class="stack">
        <div class="row-wrap between">
          <span class="t3 small">{{ status.layer4 ? 'TCP/UDP forwarding with caddy-l4.' : 'This Caddy build has no layer4 module (caddy-l4); listeners here would fail validation.' }}</span>
          <button class="btn btn--sm btn--primary" @click="openL4(null)"><Icon name="plus" :size="14" />Add port forward</button>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th style="width: 44px" /><th>Listen</th><th>Forward to</th><th>PROXY</th><th /></tr></thead>
            <tbody>
              <tr v-for="{ b, f } in listeners" :key="b.id" :class="{ off: b.effectivelyDisabled }">
                <td><label class="switch"><input type="checkbox" :checked="!b.effectivelyDisabled" @change="toggleL4(b)"><span /></label></td>
                <td><span class="tag" :class="f.proto === 'udp' ? 'tag--info' : ''">{{ f.proto.toUpperCase() }}</span> <span class="mono t1">{{ f.listen }}:{{ f.port }}</span></td>
                <td>
                  <div v-for="u in f.upstreams" :key="u" class="row" style="--gap: 8px">
                    <span class="mono small">{{ u }}</span>
                    <NuxtLink v-if="resolve(parseTarget(u).host, nodeId).to" :to="resolve(parseTarget(u).host, nodeId).to!" class="tag" :class="resolve(parseTarget(u).host, nodeId).online ? 'tag--ok' : 'tag--bad'">{{ resolve(parseTarget(u).host, nodeId).name }}</NuxtLink>
                    <button v-else class="tag assign" title="Assign this address to a node or VM" @click="assignIp = parseTarget(u).host">unknown · assign</button>
                  </div>
                  <span v-if="!f.upstreams.length" class="t3 small">no active target</span>
                </td>
                <td class="mono small">{{ f.proxyProtocol || '–' }}</td>
                <td class="r"><div class="row" style="--gap: 4px; justify-content: flex-end"><button class="btn btn--sm" @click="openL4(b)">Edit</button><button class="btn btn--sm btn--ghost btn--icon" @click="remove(b)"><Icon name="trash" :size="13" /></button></div></td>
              </tr>
              <tr v-if="!listeners.length"><td colspan="5" class="t3">No layer 4 listeners.</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Snippets -->
      <div v-else-if="tab === 'snippets'" class="stack">
        <div class="row between"><span class="t3 small">Reusable blocks you <code>import</code> into sites.</span><button class="btn btn--sm" @click="openRaw(null, 'New snippet', 'snippet')"><Icon name="plus" :size="14" />Add snippet</button></div>
        <div class="grid grid-auto" style="--min: 360px">
          <div v-for="s in parsed.snippets" :key="s.id" class="card stack" style="--gap: 12px">
            <div class="row between"><span class="mono t1">{{ s.header }}</span><span class="t3 small">used by {{ usage(s.header.replace(/^\(|\)$/g, '')) }} site(s)</span></div>
            <template v-if="snippetBlockedIps(s)">
              <div class="micro">Blocked IPs</div>
              <div class="row-wrap" style="--gap: 6px">
                <span v-for="ip in snippetBlockedIps(s)" :key="ip" class="tag tag--bad">{{ ip }}<button class="text-btn" @click="setIps(s, snippetBlockedIps(s)!.filter((x) => x !== ip))">×</button></span>
              </div>
              <form class="row" @submit.prevent="ipInput[s.id] && setIps(s, [...snippetBlockedIps(s)!, ...ipInput[s.id]!.split(/[\s,]+/).filter(Boolean)]); ipInput[s.id] = ''">
                <input v-model="ipInput[s.id]" class="input input--sm mono grow" placeholder="Add IP or CIDR"><button class="btn btn--sm">Block</button>
              </form>
            </template>
            <pre v-else class="codebox" style="max-height: 180px">{{ reindent(s.code).join('\n') }}</pre>
            <div class="row" style="--gap: 6px"><button class="btn btn--sm" @click="openRaw(s, s.header, 'snippet')">Edit</button><button class="btn btn--sm btn--ghost" @click="remove(s)">Remove</button></div>
          </div>
        </div>
      </div>

      <!-- Logs -->
      <CaddyLogs v-else-if="tab === 'logs'" :node="nodeId" :initial-file="logFile" />

      <!-- Config -->
      <div v-else-if="tab === 'config'" class="grid grid-2">
        <div class="stack">
          <div class="card stack">
            <h3 class="section-title">Global options</h3>
            <p class="t3 small">Server timeouts, protocols, logging, and the layer4 app.</p>
            <div class="row"><button class="btn btn--sm" :disabled="!parsed.global" @click="openRaw(parsed.global, 'Global options')">Edit global options</button><button class="btn btn--sm" @click="openRaw(null, 'Caddyfile', 'file')">Edit whole Caddyfile</button></div>
          </div>
        </div>
        <div>
          <div class="section-head"><h3 class="section-title">Backups</h3><span class="t3 small">one per apply, last 30</span></div>
          <div class="list">
            <div v-for="b in backups" :key="b.name" class="list-item"><Icon name="history" class="t3" /><span class="mono small grow">{{ dateTime(b.mtime) }}</span><span class="num small t3">{{ bytes(b.size) }}</span><button class="btn btn--sm btn--ghost" @click="restore(b)">Restore</button></div>
            <div v-if="!backups.length" class="list-item t3">No backups yet.</div>
          </div>
        </div>
      </div>
    </template>

    <!-- Staged changes bar -->
    <Transition name="pop">
      <div v-if="dirty" class="pending">
        <StatusDot tone="warn" pulse />
        <span>Unapplied Caddy changes</span>
        <button class="btn btn--sm btn--ghost" @click="discard">Discard</button>
        <button class="btn btn--sm btn--primary" @click="review">Review &amp; apply</button>
      </div>
    </Transition>

    <CaddyAssignHost :ip="assignIp" @close="assignIp = null" />
    <CaddySiteEditor :open="siteOpen" :block="editSite" :snippets="snippetNames" :node="nodeId" @close="siteOpen = false" @save="saveSite" />
    <CaddyListenerEditor :open="l4Open" :block="editL4" :node="nodeId" @close="l4Open = false" @save="saveL4" />

    <Modal :open="!!rawEdit" :title="rawEdit?.title" :width="900" @close="rawEdit = null">
      <textarea v-if="rawEdit" v-model="rawEdit.text" class="textarea mono" spellcheck="false" style="min-height: 60vh; font-size: 12.5px" />
      <template #foot><button class="btn btn--ghost" @click="fmt">Format</button><span class="grow" /><button class="btn" @click="rawEdit = null">Cancel</button><button class="btn btn--primary" @click="saveRaw">Stage change</button></template>
    </Modal>

    <Modal :open="reviewOpen" title="Review changes" :width="980" :closable="!applying" @close="reviewOpen = false">
      <div class="stack">
        <CaddyDiffView :a="original" :b="text" />
        <div class="row" style="--gap: 10px">
          <span v-if="validating" class="row t2"><span class="spin" />Running caddy validate…</span>
          <template v-else-if="validation">
            <StatusDot :tone="validation.ok ? 'ok' : 'bad'" />
            <span :class="validation.ok ? 'c-ok' : 'c-bad'">{{ validation.ok ? 'Valid configuration' : 'Validation failed' }}</span>
          </template>
        </div>
        <pre v-if="validation && !validation.ok" class="codebox codebox--wrap c-bad" style="max-height: 200px">{{ validation.output }}</pre>
        <pre v-if="applyError" class="codebox codebox--wrap c-bad" style="max-height: 220px">{{ applyError }}</pre>
        <p class="t3 small">Applying saves a backup, writes the Caddyfile and reloads Caddy. If the reload fails, the previous config is restored automatically.</p>
      </div>
      <template #foot>
        <button class="btn" :disabled="applying" @click="reviewOpen = false">Keep editing</button>
        <button class="btn btn--primary" :disabled="applying || validating || !validation?.ok" @click="apply"><span v-if="applying" class="spin" />Apply &amp; reload</button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
tr.off td { opacity: 0.5; }
tr.off td:first-child { opacity: 1; }
.pending { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 50; display: flex; align-items: center; gap: 12px; padding: 10px 12px 10px 16px; background: var(--surface); border: 1px solid var(--line-strong); border-radius: 999px; color: var(--text); font-size: 13.5px; }
.assign { cursor: pointer; background: none; }
.assign:hover { color: var(--text); border-color: var(--text-3); }
.warn-card { border-color: color-mix(in srgb, var(--warning) 45%, var(--line)); }
</style>
