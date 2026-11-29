<script setup lang="ts">
useHead({ title: 'Settings' })
const route = useRoute()
const { state, nodeList } = useLive()
const { confirm, toast } = useUi()
const { busy, run } = useAction()
const tab = ref(String(route.query.tab || 'nodes'))
watch(tab, (t) => navigateTo({ query: { tab: t } }, { replace: true }))

const panel = ref<any>(null)
async function loadPanel() { panel.value = await api('/api/panel') }
onMounted(loadPanel)
const panelUrl = computed(() => panel.value?.publicUrl || location.origin)

// ---------- Nodes & enrollment ----------
const tokens = ref<any[]>([])
async function loadTokens() { tokens.value = await api('/api/join-tokens') }
onMounted(loadTokens)
const addOpen = ref(route.query.add === '1')
const join = reactive({ label: '', ttl: 60 })
const issued = ref<any>(null)
const waitingSince = ref(0)
async function createToken() {
  const r = await run('tok', () => api('/api/join-tokens', { method: 'POST', body: { label: join.label, ttlMinutes: join.ttl } }))
  if (!r) return
  issued.value = r
  waitingSince.value = Date.now()
  loadTokens()
}
const installCmd = 'curl -fsSL https://code.weexnes.dev/ControlCenter/ControlCenter.Daemon/~raw/master/install.sh | sudo bash'
const joinCmd = computed(() => issued.value ? `sudo controlcenter-daemon join ${panelUrl.value} ${issued.value.token}${issued.value.fingerprint ? ` --fingerprint ${issued.value.fingerprint}` : ''}` : '')
const joined = computed(() => (waitingSince.value ? nodeList.value.find((n) => n.enrolledAt >= waitingSince.value - 1000) : null))
function closeAdd() { addOpen.value = false; issued.value = null; join.label = ''; waitingSince.value = 0 }
async function revokeToken(t: any) {
  await run('rt', () => api(`/api/join-tokens/${t.id}`, { method: 'DELETE' }))
  loadTokens()
}
async function removeNode(n: any) {
  if (!(await confirm({ title: `Remove ${n.name}?`, body: 'Its key is revoked immediately; the daemon disconnects and cannot reconnect without a new join token. Metric history is deleted.', confirm: 'Remove node', danger: true, typed: n.name }))) return
  const deleteLogs = await confirm({ title: 'Also delete its collected logs?', confirm: 'Delete logs', danger: true })
  await run('rm', () => api(`/api/nodes/${n.id}`, { method: 'DELETE', body: { deleteLogs } }), `${n.name} removed`)
}
const tokenState = (t: any) => (t.usedAt ? 'used' : t.expires < Date.now() ? 'expired' : 'valid')

// ---------- Security ----------
const pw = reactive({ current: '', next: '', confirm: '' })
async function changePw() {
  if (pw.next !== pw.confirm) return toast('The new passwords do not match', 'bad')
  const ok = await run('pw', () => api('/api/auth/password', { method: 'POST', body: { current: pw.current, password: pw.next } }), 'Password changed. Other sessions were signed out.')
  if (ok) Object.assign(pw, { current: '', next: '', confirm: '' })
}
const status = ref<any>(null)
async function loadStatus() { status.value = await api('/api/auth/status') }
onMounted(loadStatus)
const tfa = reactive({ setup: null as any, code: '', password: '', recovery: [] as string[], disableCode: '', disablePw: '' })
async function start2fa() { tfa.setup = await run('2fa', () => api('/api/2fa/setup', { method: 'POST' })) }
async function enable2fa() {
  const r = await run('2fa', () => api('/api/2fa/enable', { method: 'POST', body: { code: tfa.code, password: tfa.password } }), 'Two-factor authentication is on')
  if (r) { tfa.recovery = r.recoveryCodes; tfa.setup = null; tfa.code = ''; tfa.password = ''; loadStatus() }
}
async function disable2fa() {
  const r = await run('2fa', () => api('/api/2fa/disable', { method: 'POST', body: { code: tfa.disableCode, password: tfa.disablePw } }), 'Two-factor authentication is off')
  if (r) { tfa.disableCode = ''; tfa.disablePw = ''; loadStatus() }
}
const sessions = ref<any[]>([])
async function loadSessions() { sessions.value = await api('/api/auth/sessions') }
watch(tab, (t) => { if (t === 'security') loadSessions() }, { immediate: true })
async function revokeSession(id?: string) {
  await run('s', () => api('/api/auth/sessions', { method: 'DELETE', body: id ? { id } : { all: true } }), 'Signed out')
  loadSessions()
}

// ---------- Notifications ----------
const notify = ref<any>(null)
const webhook = ref('')
const rules = ref<any[]>([])
async function loadNotify() {
  notify.value = await api('/api/notify/settings')
  rules.value = await api('/api/notify/rules')
}
watch(tab, (t) => { if (t === 'notifications') loadNotify() }, { immediate: true })
async function saveNotify(enabled?: boolean) {
  const body: any = {}
  if (enabled !== undefined) body.enabled = enabled
  if (webhook.value) body.webhookUrl = webhook.value
  await run('n', () => api('/api/notify/settings', { method: 'PUT', body }), 'Saved')
  webhook.value = ''
  loadNotify()
}
async function testNotify() { await run('nt', () => api('/api/notify/test', { method: 'POST' }), 'Test message sent') }
const rule = reactive({ name: '', trigger: 'offline', target: 'all', threshold: 90, forMinutes: 5, cooldownMinutes: 30 })
async function addRule() {
  await run('r', () => api('/api/notify/rules', { method: 'POST', body: { ...rule, name: rule.name || `${rule.trigger} · ${rule.target === 'all' ? 'all nodes' : state.nodes[rule.target]?.name}` } }), 'Rule added')
  rule.name = ''
  loadNotify()
}
async function toggleRule(r: any) { await api('/api/notify/rules', { method: 'POST', body: { ...r, enabled: !r.enabled } }); loadNotify() }
async function deleteRule(r: any) { await api(`/api/notify/rules/${r.id}`, { method: 'DELETE' }); loadNotify() }
const triggers: Record<string, string> = { offline: 'Node goes offline', online: 'Node comes online', cpu: 'CPU above', mem: 'Memory above', disk: 'Any disk above', temp: 'Temperature above', vm_stopped: 'VM stops', vm_crashed: 'VM crashes' }
const hasThreshold = (t: string) => ['cpu', 'mem', 'disk', 'temp'].includes(t)

// ---------- Audit ----------
const audit = ref<any[]>([])
const auditFilter = ref('')
async function loadAudit(more = false) {
  const before = more && audit.value.length ? audit.value[audit.value.length - 1].id : undefined
  const rows = await api('/api/audit', { query: { limit: 200, before } })
  audit.value = more ? audit.value.concat(rows) : rows
}
watch(tab, (t) => { if (t === 'audit') loadAudit() }, { immediate: true })
const auditShown = computed(() => audit.value.filter((a) => !auditFilter.value || `${a.action} ${a.target} ${a.ip} ${JSON.stringify(a.detail)}`.toLowerCase().includes(auditFilter.value.toLowerCase())))
const targetName = (id: string | null) => (id && state.nodes[id]?.name) || id || ''

// ---------- Panel ----------
const pp = reactive({ publicUrl: '', fingerprint: '' })
watch(panel, (p) => { if (p) { pp.publicUrl = p.publicUrl || ''; pp.fingerprint = '' } }, { immediate: true })
async function savePanel() {
  await run('p', () => api('/api/panel', { method: 'PUT', body: { publicUrl: pp.publicUrl, ...(pp.fingerprint ? { fingerprint: pp.fingerprint } : {}) } }), 'Saved')
  loadPanel()
}
</script>

<template>
  <div class="content">
    <div class="page-head"><div><h1 class="page-title">Settings</h1></div></div>
    <nav class="tabs">
      <button v-for="[k, l] in [['nodes', 'Nodes'], ['security', 'Security'], ['notifications', 'Notifications'], ['audit', 'Audit log'], ['panel', 'Panel']]" :key="k" class="tab" :class="{ active: tab === k }" @click="tab = k">{{ l }}</button>
    </nav>

    <!-- Nodes -->
    <div v-if="tab === 'nodes'" class="stack" style="--gap: 32px">
      <div>
        <div class="section-head"><h2 class="section-title">Enrolled nodes</h2><button class="btn btn--primary btn--sm" @click="addOpen = true"><Icon name="plus" :size="14" />Add node</button></div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Name</th><th>Status</th><th>OS</th><th>Daemon</th><th>Address</th><th>Enrolled</th><th /></tr></thead>
            <tbody>
              <tr v-for="n in nodeList" :key="n.id">
                <td><NuxtLink :to="`/nodes/${n.id}`" class="t1">{{ n.name }}</NuxtLink><div class="mono t3 small">{{ n.id }}</div></td>
                <td><StatusDot :tone="n.online ? 'ok' : 'off'" :label="n.online ? 'online' : `seen ${ago(n.lastSeen)}`" /></td>
                <td class="small">{{ n.os }}</td>
                <td class="mono small">{{ n.daemonVersion }}</td>
                <td class="mono small">{{ n.lastIp }}</td>
                <td class="small">{{ dateTime(n.enrolledAt) }}</td>
                <td class="r"><button class="btn btn--sm btn--danger" @click="removeNode(n)">Remove</button></td>
              </tr>
              <tr v-if="!nodeList.length"><td colspan="7" class="t3">No nodes enrolled.</td></tr>
            </tbody>
          </table>
        </div>
      </div>
      <div>
        <div class="section-head"><h2 class="section-title">Join tokens</h2><span class="t3 small">Single use, stored hashed</span></div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Label</th><th>Created</th><th>Expires</th><th>State</th><th /></tr></thead>
            <tbody>
              <tr v-for="t in tokens" :key="t.id">
                <td>{{ t.label || '–' }}</td><td class="small">{{ dateTime(t.created) }}</td><td class="small">{{ dateTime(t.expires) }}</td>
                <td><StatusDot :tone="tokenState(t) === 'valid' ? 'warn' : tokenState(t) === 'used' ? 'ok' : 'off'" :label="tokenState(t) === 'used' ? `used by ${targetName(t.usedBy)}` : tokenState(t)" /></td>
                <td class="r"><button v-if="tokenState(t) === 'valid'" class="btn btn--sm btn--ghost" @click="revokeToken(t)">Revoke</button></td>
              </tr>
              <tr v-if="!tokens.length"><td colspan="5" class="t3">No tokens.</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- Security -->
    <div v-else-if="tab === 'security'" class="stack" style="--gap: 32px; max-width: 760px">
      <form class="card stack" @submit.prevent="changePw">
        <h3 class="section-title">Admin password</h3>
        <div class="form-grid">
          <div class="field full"><label>Current password</label><input v-model="pw.current" type="password" class="input" autocomplete="current-password"></div>
          <div class="field"><label>New password</label><input v-model="pw.next" type="password" class="input" autocomplete="new-password" minlength="12"></div>
          <div class="field"><label>Repeat</label><input v-model="pw.confirm" type="password" class="input" autocomplete="new-password"></div>
        </div>
        <div class="row between"><span class="hint">At least 12 characters. Changing it signs out every other session.</span><button class="btn btn--primary" :disabled="!pw.current || pw.next.length < 12 || busy === 'pw'">Change password</button></div>
      </form>

      <div class="card stack">
        <div class="row between"><h3 class="section-title">Two-factor authentication</h3><StatusDot :tone="status?.twoFactor ? 'ok' : 'warn'" :label="status?.twoFactor ? 'on' : 'off'" /></div>
        <template v-if="tfa.recovery.length">
          <p class="t2">Store these recovery codes somewhere safe. Each works once if you lose your phone. They won't be shown again.</p>
          <div class="codebox" style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px"><span v-for="c in tfa.recovery" :key="c">{{ c }}</span></div>
          <div class="row"><Copy :text="tfa.recovery.join('\n')" /><button class="btn btn--sm" @click="tfa.recovery = []">I've saved them</button></div>
        </template>
        <template v-else-if="!status?.twoFactor">
          <p class="t2">Require a code from an authenticator app (TOTP) at sign-in.</p>
          <button v-if="!tfa.setup" class="btn" style="align-self: flex-start" @click="start2fa">Set up</button>
          <div v-else class="twofa">
            <img :src="tfa.setup.qr" alt="QR code for your authenticator app" width="180" height="180" class="qr">
            <div class="stack">
              <div class="field"><label>Or enter this key</label><div class="row"><code class="small">{{ tfa.setup.secret }}</code><Copy :text="tfa.setup.secret" /></div></div>
              <div class="field"><label>Code from the app</label><input v-model="tfa.code" class="input mono" inputmode="numeric" maxlength="6"></div>
              <div class="field"><label>Your password</label><input v-model="tfa.password" type="password" class="input" autocomplete="current-password"></div>
              <button class="btn btn--primary" :disabled="tfa.code.length !== 6 || !tfa.password" @click="enable2fa">Turn on</button>
            </div>
          </div>
        </template>
        <form v-else class="row-wrap" @submit.prevent="disable2fa">
          <input v-model="tfa.disablePw" type="password" class="input input--sm" style="width: 200px" placeholder="Password" autocomplete="current-password">
          <input v-model="tfa.disableCode" class="input input--sm mono" style="width: 120px" placeholder="Code" maxlength="6">
          <button class="btn btn--sm btn--danger" :disabled="!tfa.disablePw || tfa.disableCode.length !== 6">Turn off</button>
        </form>
      </div>

      <div>
        <div class="section-head"><h3 class="section-title">Active sessions</h3><button class="btn btn--sm btn--danger" @click="revokeSession()">Sign out all others</button></div>
        <div class="list">
          <div v-for="s in sessions" :key="s.id" class="list-item">
            <StatusDot :tone="s.current ? 'ok' : 'off'" />
            <div class="grow" style="min-width: 0"><div class="t1 small ellipsis">{{ s.ua || 'Unknown client' }}</div><div class="t3 small mono">{{ s.ip }} · active {{ ago(s.lastSeen) }} · signed in {{ dateTime(s.created) }}</div></div>
            <span v-if="s.current" class="tag tag--ok">this session</span>
            <button v-else class="btn btn--sm btn--ghost" @click="revokeSession(s.id)">Sign out</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Notifications -->
    <div v-else-if="tab === 'notifications'" class="stack" style="--gap: 32px; max-width: 900px">
      <div class="card stack">
        <div class="row between"><h3 class="section-title">Discord</h3>
          <label class="check"><span class="switch"><input type="checkbox" :checked="notify?.enabled" @change="saveNotify(($event.target as HTMLInputElement).checked)"><span /></span>Enabled</label>
        </div>
        <div class="field"><label>Webhook URL {{ notify?.configured ? `(set, ends in ${notify.webhookHint})` : '' }}</label>
          <div class="row"><input v-model="webhook" class="input mono grow" placeholder="https://discord.com/api/webhooks/…" type="password" autocomplete="off"><button class="btn" :disabled="!webhook" @click="saveNotify()">Save</button><button class="btn btn--ghost" :disabled="!notify?.configured" @click="testNotify">Send test</button></div>
        </div>
      </div>
      <div>
        <div class="section-head"><h3 class="section-title">Rules</h3></div>
        <form class="card row-wrap" @submit.prevent="addRule">
          <select v-model="rule.trigger" class="select select--sm" style="width: 190px"><option v-for="(l, k) in triggers" :key="k" :value="k">{{ l }}</option></select>
          <input v-if="hasThreshold(rule.trigger)" v-model.number="rule.threshold" type="number" class="input input--sm num" style="width: 80px">
          <span v-if="hasThreshold(rule.trigger)" class="t3 small">{{ rule.trigger === 'temp' ? '°C for' : '% for' }}</span>
          <input v-if="hasThreshold(rule.trigger)" v-model.number="rule.forMinutes" type="number" class="input input--sm num" style="width: 70px">
          <span v-if="hasThreshold(rule.trigger)" class="t3 small">min on</span>
          <select v-model="rule.target" class="select select--sm" style="width: 170px"><option value="all">all nodes</option><option v-for="n in nodeList" :key="n.id" :value="n.id">{{ n.name }}</option></select>
          <span class="t3 small">cooldown</span><input v-model.number="rule.cooldownMinutes" type="number" class="input input--sm num" style="width: 70px"><span class="t3 small">min</span>
          <button class="btn btn--sm btn--primary">Add rule</button>
        </form>
        <div class="list mt-16">
          <div v-for="r in rules" :key="r.id" class="list-item">
            <span class="switch"><input type="checkbox" :checked="r.enabled" @change="toggleRule(r)"><span /></span>
            <div class="grow"><div class="t1">{{ r.name }}</div><div class="t3 small">{{ triggers[r.trigger] }}{{ hasThreshold(r.trigger) ? ` ${r.threshold}${r.trigger === 'temp' ? '°C' : '%'} for ${r.forMinutes} min` : '' }} · {{ r.target === 'all' ? 'all nodes' : state.nodes[r.target]?.name }} · cooldown {{ r.cooldownMinutes }} min</div></div>
            <button class="btn btn--sm btn--ghost" @click="deleteRule(r)">Delete</button>
          </div>
          <div v-if="!rules.length" class="list-item t3">No rules.</div>
        </div>
      </div>
    </div>

    <!-- Audit -->
    <div v-else-if="tab === 'audit'">
      <div class="section-head"><input v-model="auditFilter" class="input input--sm" style="max-width: 320px" placeholder="Filter"><button class="btn btn--sm btn--ghost" @click="loadAudit()"><Icon name="refresh" :size="14" /></button></div>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Time</th><th>Action</th><th>Target</th><th>From</th><th>Details</th></tr></thead>
          <tbody>
            <tr v-for="a in auditShown" :key="a.id">
              <td class="small num" style="white-space: nowrap">{{ dateTime(a.ts) }}</td>
              <td><span class="row" style="--gap: 8px"><StatusDot :tone="a.ok ? (a.action.startsWith('stream:') ? 'info' : 'ok') : 'bad'" /><span class="mono small t1">{{ a.action }}</span></span></td>
              <td class="small">{{ targetName(a.target) }}</td>
              <td class="mono small">{{ a.ip }}</td>
              <td class="mono small t3 wrap-any" style="max-width: 420px">{{ a.detail ? JSON.stringify(a.detail) : '' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <button v-if="audit.length >= 200" class="btn btn--sm mt-16" @click="loadAudit(true)">Load older</button>
    </div>

    <!-- Panel -->
    <div v-else-if="tab === 'panel'" class="stack" style="--gap: 24px; max-width: 760px">
      <div class="card stack">
        <dl class="kv">
          <dt>Version</dt><dd class="mono">{{ panel?.version }}</dd>
          <dt>Data directory</dt><dd class="mono">{{ panel?.dataDir }}</dd>
          <dt>TLS fingerprint</dt><dd class="row mono small" style="--gap: 6px">{{ panel?.fingerprint || 'unknown' }}<Copy v-if="panel?.fingerprint" :text="panel.fingerprint" /></dd>
          <dt>Live clients</dt><dd class="num">{{ panel?.liveClients }}</dd>
        </dl>
      </div>
      <form class="card stack" @submit.prevent="savePanel">
        <div class="field"><label>Public URL for daemons</label><input v-model="pp.publicUrl" class="input mono" :placeholder="panelUrl"><span class="hint">The address nodes use to reach this panel, used in join commands. Leave empty to use the address in your browser.</span></div>
        <div class="field"><label>Fingerprint override</label><input v-model="pp.fingerprint" class="input mono" placeholder="Only if a reverse proxy terminates TLS with a different certificate"><span class="hint">Daemons pin this SHA-256. With a publicly trusted certificate you can omit pinning entirely.</span></div>
        <div class="row" style="justify-content: flex-end"><button class="btn btn--primary">Save</button></div>
      </form>
    </div>

    <Modal :open="addOpen" title="Add a node" :width="720" @close="closeAdd">
      <div v-if="!issued" class="stack">
        <p class="t2">Creates a one-time join token. The daemon trades it for its own key pair and pins this panel's certificate, so nothing else can impersonate either side.</p>
        <div class="form-grid">
          <div class="field"><label>Name (optional)</label><input v-model="join.label" class="input" placeholder="uses the hostname if empty"></div>
          <div class="field"><label>Valid for</label><select v-model.number="join.ttl" class="select"><option :value="15">15 minutes</option><option :value="60">1 hour</option><option :value="1440">1 day</option><option :value="10080">7 days</option></select></div>
        </div>
      </div>
      <div v-else class="stack" style="--gap: 20px">
        <div class="step"><span class="n">1</span><div class="grow stack" style="--gap: 8px">
          <div class="t1">Install the daemon on the server</div>
          <div class="cmd"><code>{{ installCmd }}</code><Copy :text="installCmd" /></div>
          <span class="hint">Or on Arch: <code>yay -S controlcenter-daemon</code></span>
        </div></div>
        <div class="step"><span class="n">2</span><div class="grow stack" style="--gap: 8px">
          <div class="t1">Join it to this panel</div>
          <div class="cmd"><code class="wrap-any">{{ joinCmd }}</code><Copy :text="joinCmd" /></div>
          <span class="hint">The token works once and expires {{ dateTime(issued.expires) }}. It installs and starts the systemd service.</span>
        </div></div>
        <div class="step"><span class="n">3</span><div class="grow">
          <div v-if="joined" class="row c-ok" style="--gap: 10px"><StatusDot tone="ok" pulse /><span>{{ joined.name }} joined{{ joined.online ? ' and is online' : '' }}.</span><NuxtLink :to="`/nodes/${joined.id}`" class="btn btn--sm" @click="closeAdd">Open</NuxtLink></div>
          <div v-else class="row t2" style="--gap: 10px"><span class="spin" />Waiting for the node to connect…</div>
        </div></div>
      </div>
      <template #foot>
        <button class="btn" @click="closeAdd">{{ issued ? 'Close' : 'Cancel' }}</button>
        <button v-if="!issued" class="btn btn--primary" :disabled="busy === 'tok'" @click="createToken">Create join command</button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.twofa { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 24px; align-items: start; }
.qr { border-radius: 10px; background: #fff; padding: 6px; }
.step { display: flex; gap: 14px; }
.step .n { width: 24px; height: 24px; border-radius: 50%; border: 1px solid var(--line-strong); display: grid; place-items: center; font-family: var(--mono); font-size: 12px; color: var(--text); flex-shrink: 0; }
.cmd { display: flex; align-items: center; gap: 8px; background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
.cmd code { flex: 1; font-size: 12.5px; }
@media (max-width: 640px) { .twofa { grid-template-columns: minmax(0, 1fr); } }
</style>
