<script setup lang="ts">
import type { ParsedCaddyfile } from '~/utils/caddyfile'
// TLS certificates on a node: inventory with expiry, acme.sh renew/issue, auto-deploy, upload.
const props = defineProps<{ nodeId: string }>()
const { state } = useLive()
const { confirm, toast } = useUi()
const { busy, run } = useAction()
const { loadCaddy } = useTopology()
const caps = computed(() => state.nodes[props.nodeId]?.capabilities || {})

const data = ref<any>(null)
const loading = ref(false)
const tlsRefs = ref<{ cert: string; key: string | null; sites: string[] }[]>([])

/** tls <cert> <key> lines in the Caddyfile, with the sites that use them (directly or via a snippet). */
function collectTlsRefs(p: ParsedCaddyfile) {
  const refs = new Map<string, { cert: string; key: string | null; sites: Set<string> }>()
  const tlsOf = (code: string[]) => code.map((l) => l.trim().match(/^tls\s+(\/\S+)\s+(\/\S+)/)).filter(Boolean).map((m) => ({ cert: m![1]!, key: m![2]! }))
  const snippetTls = new Map<string, { cert: string; key: string }[]>()
  for (const s of p.snippets) snippetTls.set(s.header.replace(/^\(|\)$/g, ''), tlsOf(s.code))
  const add = (r: { cert: string; key: string }, site?: string) => {
    const x = refs.get(r.cert) || { cert: r.cert, key: r.key, sites: new Set<string>() }
    if (site) x.sites.add(site)
    refs.set(r.cert, x)
  }
  for (const site of p.sites) {
    if (site.disabled) continue
    const domains = site.header.split(/[\s,]+/)[0]!
    for (const r of tlsOf(site.code)) add(r, domains)
    for (const imp of siteSummary(site).imports) for (const r of snippetTls.get(imp.split(/\s+/)[0]!) || []) add(r, domains)
  }
  for (const list of snippetTls.values()) for (const r of list) add(r)
  return [...refs.values()].map((r) => ({ cert: r.cert, key: r.key, sites: [...r.sites] }))
}

async function load() {
  loading.value = true
  try {
    if (caps.value.caddy) {
      const p = await loadCaddy(props.nodeId, true)
      tlsRefs.value = p ? collectTlsRefs(p) : []
    }
    data.value = await rpc(props.nodeId, 'certs.list', { paths: tlsRefs.value.map((r) => `${r.cert}|${r.key || ''}`) })
  } catch (e: any) { toast(e.message, 'bad') } finally { loading.value = false }
}
onMounted(load)

const days = (t: number) => Math.floor((t - Date.now()) / 86400_000)
const tone = (t: number) => (days(t) < 0 ? 'bad' : days(t) < 14 ? 'bad' : days(t) < 30 ? 'warn' : 'ok')
const sitesFor = (path: string) => tlsRefs.value.find((r) => r.cert === path)?.sites || []
const deployFor = (a: any) => (data.value?.deploys || []).find((d: any) => d.home === a.home && d.domain === a.domain)
const deployByDest = (path: string) => (data.value?.deploys || []).find((d: any) => d.certPath === path)
/** Where this exact certificate is already installed (same fingerprint), e.g. by acme.sh --install-cert. */
function installedAt(a: any): string | null {
  if (!a.cert) return null
  const f = (data.value?.files || []).find((x: any) => x.fingerprint === a.cert.fingerprint)
  return f?.path || a.installCert || null
}
/** acme.sh moved the renewal date forward but the certificate didn't change: the renewal never completed. */
function stuck(a: any) {
  return !!a.cert && days(a.cert.notAfter) < 30 && !!a.nextRenew && a.nextRenew - Date.now() > 30 * 86400_000
}
/** The file Caddy uses for this acme.sh certificate's names (from the Caddyfile or /etc/ssl). */
function caddyTarget(a: any): { certPath: string; keyPath?: string } | null {
  const names: string[] = a.cert?.sans?.length ? a.cert.sans : [a.domain]
  const ref = tlsRefs.value.find((r) => {
    const f = (data.value?.files || []).find((x: any) => x.path === r.cert)
    return f ? names.includes(f.subject) : r.cert.includes(`/${a.domain.replace(/^\*\./, '')}/`)
  })
  if (ref) return { certPath: ref.cert, keyPath: ref.key || undefined }
  const f = (data.value?.files || []).find((x: any) => names.includes(x.subject))
  return f ? { certPath: f.path, keyPath: f.keyPath || undefined } : null
}
/** An acme.sh certificate for the same names that is newer than this installed copy. */
function newerAcme(f: any) {
  return (data.value?.acme || []).find((a: any) => a.cert && a.cert.fingerprint !== f.fingerprint && a.cert.notAfter > f.notAfter
    && (a.cert.sans || []).includes(f.subject))
}

function modeLabel(m: string) {
  if (!m || m === 'no') return 'standalone (port 80)'
  if (m === 'dns') return 'DNS, manual TXT records'
  if (m.startsWith('dns_')) return `DNS API (${m.slice(4)})`
  if (m.startsWith('/')) return `webroot ${m}`
  return m
}

/** One row per certificate, deduplicated by fingerprint, for the overview. */
const rows = computed(() => {
  if (!data.value) return []
  const out: any[] = []
  const seen = new Set<string>()
  const push = (c: any, source: string, extra: any = {}) => {
    if (!c) return
    const k = `${c.fingerprint}|${c.path}`
    if (seen.has(k)) return
    seen.add(k)
    out.push({ ...c, source, ...extra })
  }
  for (const f of data.value.files) push(f, 'file', { sites: sitesFor(f.path), deploy: deployByDest(f.path), newer: newerAcme(f) })
  for (const a of data.value.acme) push(a.cert, `acme.sh · ${a.owner}`, { acme: a })
  for (const c of data.value.caddy) push(c, `Caddy auto (${c.ca?.split('-')[0] || 'ACME'})`, { managed: true })
  return out.sort((a, b) => a.notAfter - b.notAfter)
})
const expiringSoon = computed(() => [...new Map(rows.value.filter((r) => days(r.notAfter) < 30 && !r.managed && !r.newer).map((r) => [r.subject, r])).values()])
const stale = computed(() => rows.value.filter((r) => r.newer))

// ---------- acme.sh jobs ----------
const job = useJob()
const jobTitle = ref('')
const jobOpen = ref(false)
const out = ref<HTMLElement | null>(null)
watch(() => job.output.value, () => nextTick(() => { if (out.value) out.value.scrollTop = out.value.scrollHeight }))
async function acme(params: any, title: string) {
  jobTitle.value = title
  jobOpen.value = true
  const ok = await job.start(props.nodeId, 'certs.acme', params)
  // In manual DNS mode, step 1 exits non-zero by design once it has printed the TXT records.
  if (!ok && manual.value?.step === 1 && txtRecords.value.length) toast('Add the TXT records shown, then verify', 'info')
  else toast(ok ? `${title}: done` : `${title}: ${job.result.value?.error || 'failed'}`, ok ? 'ok' : 'bad')
  const before = params.action === 'finish-manual' ? manual.value?.a?.cert?.fingerprint : null
  await load()
  if (ok && before) {
    const now = (data.value?.acme || []).find((x: any) => x.home === params.home && x.domain === params.domain)
    if (now?.cert?.fingerprint === before) toast('acme.sh finished but the certificate did not change. Check the output.', 'warn', 8000)
  }
  // A renewed or issued certificate that isn't installed anywhere yet: offer to install it right away.
  if (ok && params.home && (params.domain || params.domains?.[0])) {
    const domain = params.domain || params.domains[0]
    const a = (data.value?.acme || []).find((x: any) => x.home === params.home && x.domain === domain)
    if (a && !deployFor(a) && !installedAt(a)) {
      jobOpen.value = false
      openDeploy(a, caddyTarget(a) || undefined)
    }
  }
}
const lastA = ref<any>(null)
function renew(a: any, force = false, server?: string) {
  lastA.value = a
  if (a.mode === 'dns') return manualRenew(a, server)
  acme({ action: 'renew', home: a.home, domain: a.domain, ecc: a.ecc, force: force || !!server, server }, `${force ? 'Force renew' : 'Renew'} ${a.domain}${server ? ` with ${caName(server)}` : ''}`)
}
/** Manual DNS mode: step 1 prints TXT records, step 2 (after adding them) finishes. */
const manual = ref<{ a: any; step: 1 | 2; server?: string } | null>(null)
function manualRenew(a: any, server?: string) {
  lastA.value = a
  manual.value = { a, step: 1, server }
  acme({ action: 'renew', home: a.home, domain: a.domain, ecc: a.ecc, force: true, server }, `Renew ${a.domain}${server ? ` with ${caName(server)}` : ''} (step 1: get TXT records)`)
}
function caName(server: string) {
  return /letsencrypt/i.test(server) ? "Let's Encrypt" : /zerossl/i.test(server) ? 'ZeroSSL' : /buypass/i.test(server) ? 'Buypass' : /google|pki\.goog/i.test(server) ? 'Google' : server
}
/** ZeroSSL sometimes keeps an order "processing" for hours and asks acme.sh to retry in a day. */
const caDelay = computed(() => !job.running.value && job.result.value && !job.result.value.ok && /retryafter=\d+ value is too large|CA is processing your order/i.test(job.output.value))
const txtRecords = computed(() => {
  const recs: { name: string; value: string }[] = []
  const rx = /Domain:\s*'([^']+)'[\s\S]*?TXT value:\s*'([^']+)'/g
  let m
  while ((m = rx.exec(job.output.value))) recs.push({ name: m[1]!, value: m[2]! })
  return recs
})
// Live check of the TXT records through public DNS, so a manual order is only verified once the
// CA will actually see them (a failed check burns the order and changes the values).
const dns = ref<{ seen: string[]; checkedAt: number; error?: string } | null>(null)
let dnsTimer: any = null
async function checkDns() {
  const name = txtRecords.value[0]?.name
  if (!name) return
  try {
    const r = await rpc(props.nodeId, 'certs.dnsTxt', { name })
    // A value counts once both public resolvers return it.
    const seen = (r.cloudflare || []).filter((v: string) => (r.google || []).includes(v))
    dns.value = { seen, checkedAt: Date.now(), error: r.cloudflareError || r.googleError }
  } catch (e: any) { dns.value = { seen: [], checkedAt: Date.now(), error: e.message } }
}
const allVisible = computed(() => txtRecords.value.length > 0 && txtRecords.value.every((r) => dns.value?.seen.includes(r.value)))
watch(() => manual.value?.step === 1 && txtRecords.value.length > 0 && !job.running.value, (on) => {
  clearInterval(dnsTimer)
  dns.value = null
  if (on) { checkDns(); dnsTimer = setInterval(checkDns, 10_000) }
})
onBeforeUnmount(() => clearInterval(dnsTimer))
function finishManual() {
  clearInterval(dnsTimer)
  const { a, server } = manual.value!
  manual.value = { a, step: 2, server }
  acme({ action: 'finish-manual', home: a.home, domain: a.domain, ecc: a.ecc, server }, `Renew ${a.domain} (step 2: verify)`)
}

// ---------- Issue ----------
const issueOpen = ref(false)
const issue = reactive({ home: '', domains: '', mode: 'dns-manual', provider: 'dns_cf', env: [{ k: '', v: '' }], webroot: '/var/www/html', keyLength: 'ec-256', server: 'letsencrypt' })
function openIssue() { issue.home = data.value?.acmeHomes?.[0] || ''; issueOpen.value = true }
function startIssue() {
  const env: Record<string, string> = {}
  for (const e of issue.env) if (e.k.trim()) env[e.k.trim()] = e.v
  const domains = issue.domains.split(/[\s,]+/).filter(Boolean)
  issueOpen.value = false
  if (issue.mode === 'dns-manual') manual.value = { a: { home: issue.home, domain: domains[0], ecc: issue.keyLength.startsWith('ec'), mode: 'dns' }, step: 1 }
  acme({ action: 'issue', home: issue.home, domains, mode: issue.mode, provider: issue.provider, env, webroot: issue.webroot, keyLength: issue.keyLength, server: issue.server }, `Issue ${domains[0]}`)
}

// ---------- Deploy ----------
const deployEdit = ref<any>(null)
function openDeploy(a: any, target?: { certPath: string; keyPath?: string }) {
  const existing = deployFor(a)
  const dir = `/etc/ssl/${a.domain.replace(/^\*\./, '')}`
  deployEdit.value = existing ? { ...existing } : {
    home: a.home, domain: a.domain, ecc: a.ecc, certPath: `${dir}/cert.pem`, keyPath: `${dir}/key.pem`,
    certOwner: 'root', certGroup: 'root', certMode: '644', keyOwner: 'root', keyGroup: (data.value?.groups || []).includes('ssl-cert') ? 'ssl-cert' : 'root', keyMode: '640', reloadCaddy: !!caps.value.caddy,
  }
  if (target && !existing) { deployEdit.value.certPath = target.certPath; if (target.keyPath) deployEdit.value.keyPath = target.keyPath }
}
async function saveDeploy() {
  const ok = await run('deploy', () => rpc(props.nodeId, 'certs.deploy.save', { deploy: deployEdit.value }), 'Auto-deploy saved and run')
  if (ok !== undefined) { deployEdit.value = null; load() }
}
async function runDeploy(d: any) { await run('deploy', () => rpc(props.nodeId, 'certs.deploy.run', { id: d.id }), 'Deployed'); load() }
async function removeDeploy(d: any) {
  if (!(await confirm({ title: `Stop auto-deploying ${d.domain}?`, body: 'Installed files stay where they are.', confirm: 'Stop', danger: true }))) return
  await run('deploy', () => rpc(props.nodeId, 'certs.deploy.remove', { id: d.id }), 'Auto-deploy removed')
  load()
}

// ---------- Upload ----------
const upload = ref<any>(null)
function openUpload(path?: string, keyPath?: string) {
  upload.value = { certPem: '', keyPem: '', certPath: path || '/etc/ssl/example.com/cert.pem', keyPath: keyPath || '/etc/ssl/example.com/key.pem', keyGroup: (data.value?.groups || []).includes('ssl-cert') ? 'ssl-cert' : 'root', reloadCaddy: !!caps.value.caddy }
}
async function readFile(e: Event, field: 'certPem' | 'keyPem') {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (f) upload.value[field] = await f.text()
}
async function saveUpload() {
  const ok = await run('upload', () => rpc(props.nodeId, 'certs.upload', upload.value), 'Certificate installed')
  if (ok !== undefined) { upload.value = null; load() }
}
</script>

<template>
  <div>
    <div class="row-wrap between" style="margin-bottom: 16px">
      <p class="t2 small" style="max-width: 70ch">Every certificate on this node: files your Caddyfile uses, acme.sh certificates and the ones Caddy manages itself.</p>
      <div class="row">
        <button class="btn btn--sm btn--ghost" @click="load"><span v-if="loading" class="spin" /><Icon v-else name="refresh" :size="14" /></button>
        <button class="btn btn--sm" @click="openUpload()"><Icon name="upload" :size="13" />Upload</button>
        <button class="btn btn--sm btn--primary" :disabled="!data?.acmeHomes?.length" :title="data?.acmeHomes?.length ? '' : 'acme.sh is not installed'" @click="openIssue"><Icon name="plus" :size="13" />Issue certificate</button>
      </div>
    </div>

    <div v-if="!data" class="skeleton" style="height: 220px" />
    <template v-else>
      <div v-if="stale.length" class="card row warn" style="--gap: 12px; margin-bottom: 16px">
        <Icon name="alert" class="c-warn" />
        <span class="grow">Renewed by acme.sh but not installed: {{ [...new Set(stale.map((r) => r.subject))].join(', ') }}. Caddy still serves the old files. Use "Deploy renewed cert" (it also sets up auto-deploy).</span>
      </div>
      <div v-if="expiringSoon.length" class="card row warn" style="--gap: 12px; margin-bottom: 16px">
        <Icon name="alert" class="c-warn" />
        <span class="grow">{{ expiringSoon.map((r) => `${r.subject} (${days(r.notAfter) < 0 ? 'expired' : days(r.notAfter) + ' days'})`).join(', ') }}</span>
      </div>

      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Certificate</th><th>Valid until</th><th>Issuer</th><th>Source</th><th>Used by</th><th /></tr></thead>
          <tbody>
            <tr v-for="r in rows" :key="r.fingerprint + r.path">
              <td>
                <div class="row" style="--gap: 8px"><StatusDot :tone="tone(r.notAfter)" /><span class="t1 mono small">{{ r.subject }}</span></div>
                <div v-if="r.sans.length > 1" class="t3 small mono">{{ r.sans.filter((s: string) => s !== r.subject).join(' ') }}</div>
                <div class="t3 small mono ellipsis" style="max-width: 340px" :title="r.path">{{ r.path }}</div>
              </td>
              <td style="min-width: 170px">
                <div class="num" :class="`c-${tone(r.notAfter) === 'ok' ? 'ok' : tone(r.notAfter) === 'warn' ? 'warn' : 'bad'}`">{{ days(r.notAfter) < 0 ? `expired ${-days(r.notAfter)} d ago` : `${days(r.notAfter)} days left` }}</div>
                <div class="t3 small">{{ new Date(r.notAfter).toLocaleDateString() }}</div>
                <UsageBar class="mt-8" :value="Math.max(0, Math.min(100, ((r.notAfter - Date.now()) / (r.notAfter - r.notBefore)) * 100))" :color="`var(--${tone(r.notAfter) === 'ok' ? 'success' : tone(r.notAfter) === 'warn' ? 'warning' : 'danger'})`" :threshold="false" />
              </td>
              <td class="small">{{ r.issuerOrg || r.issuer }}<div class="t3 mono small">{{ r.keyType }}</div></td>
              <td class="small">
                {{ r.source }}
                <div v-if="r.acme" class="t3 small">{{ modeLabel(r.acme.mode) }}</div>
                <div v-if="r.deploy" class="c-info small">auto-deployed from acme.sh</div>
                <div v-if="r.newer" class="c-warn small">older than the acme.sh copy (valid until {{ new Date(r.newer.cert.notAfter).toLocaleDateString() }})</div>
                <div v-if="r.keyMatches === false" class="c-bad small">key does not match</div>
              </td>
              <td class="small mono">{{ (r.sites || []).join(' ') || (r.managed ? 'Caddy' : '') }}</td>
              <td class="r">
                <div class="row" style="--gap: 4px; justify-content: flex-end">
                  <template v-if="r.acme">
                    <button class="btn btn--sm" :disabled="job.running.value" @click="renew(r.acme)">Renew</button>
                    <button class="btn btn--sm" @click="openDeploy(r.acme)">{{ deployFor(r.acme) ? 'Deploy settings' : 'Auto-deploy…' }}</button>
                  </template>
                  <button v-else-if="r.newer" class="btn btn--sm btn--primary" @click="openDeploy(r.newer, { certPath: r.path, keyPath: r.keyPath })">Deploy renewed cert</button>
                  <button v-else-if="r.source === 'file'" class="btn btn--sm btn--ghost" @click="openUpload(r.path, r.keyPath)">Replace…</button>
                </div>
              </td>
            </tr>
            <tr v-if="!rows.length"><td colspan="6" class="t3">No certificates found.</td></tr>
          </tbody>
        </table>
      </div>

      <section v-if="data.acme.length" class="section">
        <div class="section-head"><h2 class="section-title">acme.sh</h2><span class="t3 small">{{ data.acmeHomes.join(', ') }}</span></div>
        <div class="grid grid-auto" style="--min: 380px">
          <div v-for="a in data.acme" :key="a.dir" class="card stack" style="--gap: 12px">
            <div class="row between">
              <span class="row" style="--gap: 8px"><StatusDot :tone="a.cert ? tone(a.cert.notAfter) : 'off'" /><span class="t1 mono">{{ a.domain }}</span><span v-if="a.ecc" class="tag">ECC</span></span>
              <span class="small num" :class="a.cert && days(a.cert.notAfter) < 30 ? 'c-warn' : 't3'">{{ a.cert ? `${days(a.cert.notAfter)} days` : 'no certificate' }}</span>
            </div>
            <dl class="kv small">
              <dt>Challenge</dt><dd>{{ modeLabel(a.mode) }}</dd>
              <dt>CA</dt><dd>{{ caName(a.server) }}</dd>
              <dt>Next renewal</dt><dd>{{ a.nextRenew ? new Date(a.nextRenew).toLocaleDateString() : '–' }}{{ a.mode === 'dns' ? ' (manual: needs you)' : ' (acme.sh cron)' }}</dd>
              <dt>Account user</dt><dd class="mono">{{ a.owner }}</dd>
              <template v-if="deployFor(a)">
                <dt>Deploys to</dt><dd class="mono">{{ deployFor(a).certPath }}</dd>
                <dt>Last deploy</dt><dd>{{ deployFor(a).lastRun ? ago(deployFor(a).lastRun) : 'never' }} · <span :class="deployFor(a).lastResult?.startsWith('Error') ? 'c-bad' : 't2'">{{ deployFor(a).lastResult }}</span></dd>
              </template>
            </dl>
            <div v-if="stuck(a)" class="row small c-bad" style="--gap: 8px">
              <Icon name="alert" :size="13" />
              <span class="grow">The last renewal didn't complete: acme.sh scheduled the next one for {{ new Date(a.nextRenew).toLocaleDateString() }}, but the certificate is still the {{ days(a.cert.notAfter) < 0 ? 'expired' : 'old' }} one. Click Renew to start over.</span>
            </div>
            <div v-if="!deployFor(a) && a.cert && installedAt(a)" class="small t3">Installed at <span class="mono">{{ installedAt(a) }}</span>{{ a.reloadCmd ? ' by acme.sh itself' : '' }}.</div>
            <div v-else-if="!deployFor(a) && a.cert" class="row small c-warn" style="--gap: 8px">
              <Icon name="alert" :size="13" />
              <span class="grow">Not installed for Caddy{{ caddyTarget(a) ? `, which uses ${caddyTarget(a)!.certPath}` : '' }}.</span>
              <button class="btn btn--sm" @click="openDeploy(a, caddyTarget(a) || undefined)">Install</button>
            </div>
            <div class="row-wrap" style="--gap: 6px">
              <button class="btn btn--sm btn--primary" :disabled="job.running.value" @click="renew(a)">Renew</button>
              <button class="btn btn--sm btn--ghost" :disabled="job.running.value" @click="renew(a, true)">Force renew</button>
              <button class="btn btn--sm" @click="openDeploy(a)">{{ deployFor(a) ? 'Deploy settings' : 'Auto-deploy…' }}</button>
              <button v-if="deployFor(a)" class="btn btn--sm btn--ghost" :disabled="!!busy" @click="runDeploy(deployFor(a))">Deploy now</button>
              <button v-if="deployFor(a)" class="btn btn--sm btn--ghost" @click="removeDeploy(deployFor(a))">Stop auto-deploy</button>
            </div>
          </div>
        </div>
      </section>
    </template>

    <!-- acme.sh output -->
    <Drawer :open="jobOpen" :title="jobTitle" :width="860" @close="jobOpen = false">
      <div class="stack">
        <div class="row" style="--gap: 10px">
          <span v-if="job.running.value" class="spin" />
          <StatusDot v-else-if="manual?.step === 1 && txtRecords.length" tone="warn" label="waiting for your DNS records" />
          <StatusDot v-else :tone="job.result.value?.ok ? 'ok' : 'bad'" :label="job.result.value?.ok ? 'finished' : job.result.value?.error || 'failed'" />
        </div>
        <div v-if="caDelay && lastA" class="card stack warn" style="--gap: 10px">
          <div class="t1">The DNS check passed, but {{ caName(lastA.server) }} is still processing the order</div>
          <p class="t2 small">The CA asked acme.sh to come back in about a day, so acme.sh gave up. ZeroSSL does this at times. Let's Encrypt usually finishes in seconds and also supports wildcards. Switching means adding new TXT values once; renewals then go to Let's Encrypt.</p>
          <div class="row"><button class="btn btn--primary btn--sm" @click="renew(lastA, true, 'letsencrypt')">Renew with Let's Encrypt instead</button><button class="btn btn--sm btn--ghost" @click="lastA.mode === 'dns' ? finishManual() : renew(lastA, true)">Try {{ caName(lastA.server) }} again</button></div>
        </div>
        <div v-if="manual && txtRecords.length && manual.step === 1" class="card stack" style="--gap: 10px">
          <div class="t1">Add these DNS TXT records at your DNS provider</div>
          <p class="t3 small">{{ txtRecords.length > 1 ? `${txtRecords.length} TXT records with the same name, one per value.` : 'One TXT record.' }} Remove older <code>_acme-challenge</code> values.</p>
          <div v-for="r in txtRecords" :key="r.value" class="stack" style="--gap: 4px">
            <div class="row"><span class="micro" style="width: 50px">Name</span><code class="grow">{{ r.name }}</code><Copy :text="r.name" /></div>
            <div class="row">
              <span class="micro" style="width: 50px">Value</span><code class="grow">{{ r.value }}</code><Copy :text="r.value" />
              <StatusDot :tone="dns?.seen.includes(r.value) ? 'ok' : 'warn'" :pulse="!dns?.seen.includes(r.value)" :label="dns?.seen.includes(r.value) ? 'visible' : 'not visible yet'" />
            </div>
          </div>
          <p class="t3 small">
            Checking public DNS (Cloudflare and Google) every 10 s{{ dns ? `, last ${ago(dns.checkedAt)}` : '' }}.
            <span v-if="dns?.error" class="c-warn">{{ dns.error }}</span>
          </p>
          <div class="row">
            <button class="btn btn--primary" :disabled="job.running.value || !allVisible" @click="finishManual">{{ allVisible ? 'Records are live, verify & finish' : 'Waiting for DNS…' }}</button>
            <button v-if="!allVisible" class="text-btn small" :disabled="job.running.value" @click="finishManual">verify anyway</button>
          </div>
          <p v-if="!allVisible" class="t3 small">If the CA checks before the records are visible, the order fails and you'd get new values.</p>
        </div>
        <pre ref="out" class="codebox" style="max-height: 60vh; overflow: auto">{{ job.output.value || 'Starting acme.sh…' }}</pre>
      </div>
    </Drawer>

    <!-- Issue -->
    <Modal :open="issueOpen" title="Issue a certificate" :width="680" @close="issueOpen = false">
      <div class="stack" style="--gap: 16px">
        <div class="form-grid">
          <div class="field full"><label>Domains</label><input v-model="issue.domains" class="input mono" placeholder="example.com *.example.com"><span class="hint">The first one is the main name. Wildcards need a DNS challenge.</span></div>
          <div class="field"><label>acme.sh account</label><select v-model="issue.home" class="select"><option v-for="h in data?.acmeHomes" :key="h" :value="h">{{ h }}</option></select></div>
          <div class="field"><label>CA</label><select v-model="issue.server" class="select"><option value="letsencrypt">Let's Encrypt</option><option value="zerossl">ZeroSSL</option><option value="buypass">Buypass</option></select></div>
          <div class="field"><label>Key</label><select v-model="issue.keyLength" class="select"><option value="ec-256">ECDSA P-256</option><option value="2048">RSA 2048</option><option value="4096">RSA 4096</option></select></div>
          <div class="field"><label>Challenge</label><select v-model="issue.mode" class="select"><option value="dns-manual">DNS, manual TXT records</option><option value="dns-api">DNS API (automatic renewals)</option><option value="webroot">Webroot (HTTP)</option></select></div>
        </div>
        <template v-if="issue.mode === 'dns-api'">
          <div class="field"><label>Provider</label><input v-model="issue.provider" class="input mono" placeholder="dns_cf, dns_hetzner, dns_netcup …"><span class="hint">Names from acme.sh's dnsapi list. Credentials are stored by acme.sh for renewals.</span></div>
          <div class="field">
            <label>Credentials</label>
            <div v-for="(e, i) in issue.env" :key="i" class="row"><input v-model="e.k" class="input input--sm mono" style="width: 200px" placeholder="CF_Token"><input v-model="e.v" type="password" class="input input--sm mono grow" autocomplete="off"><button class="btn btn--ghost btn--icon btn--sm" @click="issue.env.splice(i, 1)"><Icon name="x" :size="13" /></button></div>
            <button class="text-btn small" style="align-self: flex-start" @click="issue.env.push({ k: '', v: '' })">+ add variable</button>
          </div>
        </template>
        <div v-else-if="issue.mode === 'webroot'" class="field"><label>Webroot</label><input v-model="issue.webroot" class="input mono"></div>
        <p v-else class="t3 small">You'll get TXT records to add at your DNS provider, then click verify. Manual-mode certificates can't renew on their own; the panel warns you 30 days before expiry. A DNS API is the hands-off option.</p>
      </div>
      <template #foot><button class="btn" @click="issueOpen = false">Cancel</button><button class="btn btn--primary" :disabled="!issue.domains.trim() || !issue.home" @click="startIssue">Issue</button></template>
    </Modal>

    <!-- Deploy -->
    <Modal :open="!!deployEdit" :title="`Install ${deployEdit?.domain} for Caddy`" :width="640" @close="deployEdit = null">
      <div v-if="deployEdit" class="stack" style="--gap: 16px">
        <p class="t2 small">Whenever acme.sh has a newer certificate (from the panel or its own cron), it is copied here with these owners and permissions, and Caddy is reloaded. This replaces scripts like <code>place_certs.sh</code>.</p>
        <div class="form-grid">
          <div class="field full"><label>Certificate (full chain)</label><input v-model="deployEdit.certPath" class="input mono"></div>
          <div class="field"><label>Owner : group</label><div class="row"><input v-model="deployEdit.certOwner" class="input input--sm mono"><input v-model="deployEdit.certGroup" class="input input--sm mono"></div></div>
          <div class="field"><label>Mode</label><input v-model="deployEdit.certMode" class="input input--sm mono"></div>
          <div class="field full"><label>Private key</label><input v-model="deployEdit.keyPath" class="input mono"></div>
          <div class="field"><label>Owner : group</label><div class="row"><input v-model="deployEdit.keyOwner" class="input input--sm mono"><input v-model="deployEdit.keyGroup" class="input input--sm mono"></div></div>
          <div class="field"><label>Mode</label><input v-model="deployEdit.keyMode" class="input input--sm mono"></div>
        </div>
        <label class="check"><input v-model="deployEdit.reloadCaddy" type="checkbox">Reload Caddy after installing</label>
      </div>
      <template #foot><button class="btn" @click="deployEdit = null">Cancel</button><button class="btn btn--primary" :disabled="busy === 'deploy'" @click="saveDeploy"><span v-if="busy === 'deploy'" class="spin" />Save &amp; deploy now</button></template>
    </Modal>

    <!-- Upload -->
    <Modal :open="!!upload" title="Install a certificate" :width="720" @close="upload = null">
      <div v-if="upload" class="stack" style="--gap: 16px">
        <div class="field"><label class="row between"><span>Certificate (PEM, full chain)</span><input type="file" accept=".pem,.crt,.cer" class="small" @change="readFile($event, 'certPem')"></label><textarea v-model="upload.certPem" class="textarea mono" rows="5" spellcheck="false" placeholder="-----BEGIN CERTIFICATE-----" /></div>
        <div class="field"><label class="row between"><span>Private key (PEM)</span><input type="file" accept=".pem,.key" class="small" @change="readFile($event, 'keyPem')"></label><textarea v-model="upload.keyPem" class="textarea mono" rows="4" spellcheck="false" placeholder="-----BEGIN PRIVATE KEY-----" /></div>
        <div class="form-grid">
          <div class="field"><label>Certificate path</label><input v-model="upload.certPath" class="input mono"></div>
          <div class="field"><label>Key path</label><input v-model="upload.keyPath" class="input mono"></div>
          <div class="field"><label>Key group</label><input v-model="upload.keyGroup" class="input mono"><span class="hint">Key is written 0640 root:group.</span></div>
          <div class="field"><label>&nbsp;</label><label class="check"><input v-model="upload.reloadCaddy" type="checkbox">Reload Caddy</label></div>
        </div>
      </div>
      <template #foot><button class="btn" @click="upload = null">Cancel</button><button class="btn btn--primary" :disabled="!upload?.certPem || busy === 'upload'" @click="saveUpload">Install</button></template>
    </Modal>
  </div>
</template>

<style scoped>
.warn { border-color: color-mix(in srgb, var(--warning) 45%, var(--line)); }
</style>
