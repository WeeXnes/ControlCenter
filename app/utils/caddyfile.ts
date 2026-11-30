/**
 * Caddyfile model that edits the original text in place, so formatting and comments survive.
 *
 * Disabled blocks are commented out with a leading '#', exactly as people do by hand. Nesting
 * works by comment level: a block inside a commented block has one more '#'. Each parsed block
 * remembers the raw line range it came from and the comment level of its container.
 */

export type BlockKind = 'global' | 'snippet' | 'site' | 'layer4' | 'listener' | 'block'

export interface CBlock {
  id: string
  kind: BlockKind
  header: string
  /** raw line range in the file, inclusive */
  start: number
  end: number
  /** comment level of the container (number of leading '#') */
  level: number
  /** this block itself is commented out relative to its container */
  disabled: boolean
  /** disabled itself or inside a disabled container */
  effectivelyDisabled: boolean
  /** block text normalised to comment level 0 (header line through closing brace) */
  code: string[]
  children: CBlock[]
}

interface L { idx: number; text: string }

const COMMENT_RX = /^(\s*)#/

export function isCommented(text: string) {
  return COMMENT_RX.test(text)
}
export function decomment(text: string) {
  return text.replace(/^(\s*)# ?/, (_m, ws: string) => ws)
}
/** Strips exactly one comment level, keeping the column of the content. */
function stripOne(text: string) {
  return text.replace(COMMENT_RX, '$1')
}

/** Net { minus } on a line, ignoring quoted strings and trailing comments. */
export function braceDelta(text: string): number {
  let d = 0
  let quote: string | null = null
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quote) {
      if (c === '\\') { i++; continue }
      if (c === quote) quote = null
      continue
    }
    if (c === '"' || c === '`') { quote = c; continue }
    if (c === '#' && (i === 0 || /\s/.test(text[i - 1]!))) break
    if (c === '{') d++
    else if (c === '}') d--
  }
  return d
}

function headerOf(line: string) {
  const t = line.trim()
  const i = t.lastIndexOf('{')
  return (i >= 0 ? t.slice(0, i) : t).trim()
}

let seq = 0

/** Scans lines (already normalised to the container's level) for blocks at depth 0. */
function scan(lines: L[], level: number, parentDisabled: boolean, classify: (header: string, depth: number) => BlockKind, depth: number): CBlock[] {
  const out: CBlock[] = []
  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i]!
    const commented = isCommented(cur.text)
    const code = commented ? stripOne(cur.text) : cur.text
    if (code.trim() === '' || (!commented && code.trim().startsWith('#'))) continue
    const delta = braceDelta(code)
    if (delta <= 0) continue
    // Find the matching close. Commented blocks only continue through commented lines.
    let d = delta
    let j = i
    const body: L[] = [{ idx: cur.idx, text: code }]
    let ok = true
    while (d > 0) {
      j++
      if (j >= lines.length) { ok = false; break }
      const t = lines[j]!.text
      if (commented) {
        if (!isCommented(t)) { ok = false; break }
        const c2 = stripOne(t)
        d += braceDelta(c2)
        body.push({ idx: lines[j]!.idx, text: c2 })
      } else {
        if (!isCommented(t)) d += braceDelta(t)
        body.push({ idx: lines[j]!.idx, text: t })
      }
    }
    if (!ok) continue
    const header = headerOf(code)
    const kind = classify(header, depth)
    const disabled = commented
    const blk: CBlock = {
      id: `b${++seq}`,
      kind,
      header,
      start: cur.idx,
      end: lines[j]!.idx,
      level,
      disabled,
      effectivelyDisabled: parentDisabled || disabled,
      code: body.map((b) => b.text),
      children: [],
    }
    // Children: inner lines (between header and close), normalised to this block's level.
    const inner = body.slice(1, -1)
    if (kind === 'global' || kind === 'layer4') {
      blk.children = scan(inner, level + (disabled ? 1 : 0), blk.effectivelyDisabled, (h, dp) => (kind === 'global' && h === 'layer4' ? 'layer4' : kind === 'layer4' ? 'listener' : 'block'), depth + 1)
        .filter((c) => c.kind !== 'block')
    }
    out.push(blk)
    i = j
  }
  return out
}

export interface ParsedCaddyfile {
  lines: string[]
  global: CBlock | null
  snippets: CBlock[]
  sites: CBlock[]
  layer4: CBlock[]
  listeners: CBlock[]
}

export function parseCaddyfile(text: string): ParsedCaddyfile {
  const lines = text.split('\n')
  const top = scan(lines.map((t, idx) => ({ idx, text: t })), 0, false, (h) => (h === '' ? 'global' : /^\(.+\)$/.test(h) ? 'snippet' : 'site'), 0)
  const global = top.find((b) => b.kind === 'global' && !b.disabled) || top.find((b) => b.kind === 'global') || null
  const layer4 = global ? global.children.filter((c) => c.kind === 'layer4') : []
  return {
    lines,
    global,
    snippets: top.filter((b) => b.kind === 'snippet'),
    sites: top.filter((b) => b.kind === 'site'),
    layer4,
    listeners: layer4.flatMap((g) => g.children.filter((c) => c.kind === 'listener')),
  }
}

// ---------------- Text edits ----------------

const prefix = (level: number) => '#'.repeat(level)

/** Comment a block out (one more level) or back in (one less). */
export function toggleBlock(text: string, b: CBlock, enable: boolean): string {
  const lines = text.split('\n')
  for (let i = b.start; i <= b.end; i++) {
    lines[i] = enable ? stripOne(lines[i]!) : `#${lines[i]}`
  }
  return lines.join('\n')
}

/** Replaces a block with new level-0 text, keeping its comment state and container level. */
export function replaceBlock(text: string, b: CBlock, newCode: string[]): string {
  const lines = text.split('\n')
  const lvl = b.level + (b.disabled ? 1 : 0)
  lines.splice(b.start, b.end - b.start + 1, ...newCode.map((l) => (lvl ? prefix(lvl) + l : l)))
  return lines.join('\n')
}

export function deleteBlock(text: string, b: CBlock): string {
  const lines = text.split('\n')
  let end = b.end
  // Take one following blank line with it so gaps don't pile up.
  if (lines[end + 1] !== undefined && lines[end + 1]!.trim() === '') end++
  lines.splice(b.start, end - b.start + 1)
  return lines.join('\n')
}

/** Appends a top-level block at the end of the file. */
export function appendTop(text: string, code: string[]): string {
  const t = text.replace(/\s*$/, '')
  return `${t}\n\n${code.join('\n')}\n`
}

/** Inserts lines just before a block's closing brace, at the block's inner indentation. */
export function insertIntoBlock(text: string, container: CBlock, code: string[], indent = '    '): string {
  const lines = text.split('\n')
  const lvl = container.level + (container.disabled ? 1 : 0)
  const closeIndent = (container.code[container.code.length - 1]!.match(/^\s*/)?.[0] || '')
  const ins = code.map((l) => (lvl ? prefix(lvl) : '') + closeIndent + indent + l)
  lines.splice(container.end, 0, ...ins)
  return lines.join('\n')
}

/** Re-indents level-0 code so its first line has the given indentation. */
export function reindent(code: string[], to = ''): string[] {
  const base = code[0]?.match(/^\s*/)?.[0].length || 0
  return code.map((l) => (l.trim() === '' ? '' : to + l.slice(Math.min(base, l.match(/^\s*/)![0].length))))
}

// ---------------- Sites ----------------

export interface SiteForm {
  domains: string[]
  type: 'proxy' | 'redirect' | 'respond'
  upstreams: string[]
  redirectTo: string
  redirectCode: string
  respondBody: string
  respondStatus: string
  imports: string[]
  passHeaders: boolean
  insecureTls: boolean
  readTimeout: string
  writeTimeout: string
  maxBody: string
  extra: string
}

export const emptySite = (): SiteForm => ({
  domains: [], type: 'proxy', upstreams: [''], redirectTo: '', redirectCode: 'permanent', respondBody: '', respondStatus: '200',
  imports: [], passHeaders: false, insecureTls: false, readTimeout: '', writeTimeout: '', maxBody: '', extra: '',
})

const tokens = (s: string) => s.trim().split(/\s+/).filter(Boolean)
const PASS_HEADERS = ['header_up Host {host}', 'header_up X-Real-IP {remote_host}', 'header_up X-Forwarded-For {remote_host}', 'header_up X-Forwarded-Proto {scheme}']

/** Groups a block's body into top-level directives (each with its own sub-block lines). */
export function directives(code: string[]): string[][] {
  const out: string[][] = []
  let cur: string[] | null = null
  let depth = 0
  for (const line of code.slice(1, -1)) {
    if (depth === 0) {
      if (line.trim() === '') continue
      cur = [line]
      out.push(cur)
    } else cur!.push(line)
    if (!isCommented(line)) depth += braceDelta(line)
    if (depth < 0) depth = 0
  }
  return out
}

/** Reads a site block into the form. Anything the form can't express goes into `extra`. */
export function siteToForm(b: CBlock): SiteForm {
  const f = emptySite()
  f.domains = b.header.split(/[\s,]+/).filter(Boolean)
  f.upstreams = []
  const extra: string[][] = []
  for (const d of directives(b.code)) {
    const first = d[0]!.trim()
    const t = tokens(first.replace(/\{$/, ''))
    const name = t[0]
    if (isCommented(d[0]!)) { extra.push(d); continue }
    if (name === 'import' && d.length === 1) { f.imports.push(t.slice(1).join(' ')); continue }
    if (name === 'redir' && d.length === 1 && t[1] && !t[1].startsWith('@')) { f.type = 'redirect'; f.redirectTo = t[1]; f.redirectCode = t[2] || 'temporary'; continue }
    if (name === 'respond' && d.length === 1 && t[1] && !t[1].startsWith('@') && f.type === 'proxy' && !f.upstreams.length) {
      const m = first.match(/^respond\s+("(?:[^"\\]|\\.)*"|\S+)(?:\s+(\d{3}))?$/)
      if (m) { f.type = 'respond'; f.respondBody = m[1]!.replace(/^"|"$/g, ''); f.respondStatus = m[2] || '200'; continue }
    }
    if (name === 'request_body') {
      const inner = d.slice(1, -1).map((x) => x.trim()).filter(Boolean)
      if (inner.length === 1 && inner[0]!.startsWith('max_size ')) { f.maxBody = inner[0]!.slice(9).trim(); continue }
    }
    if (name === 'reverse_proxy' && !f.upstreams.length && t[1] && !/^[@/*]/.test(t[1])) {
      const ups = t.slice(1)
      const inner = d.slice(1, -1).map((x) => x.trim()).filter((x) => x && x !== '}')
      let understood = true
      let pass = 0
      for (let k = 0; k < inner.length; k++) {
        const l = inner[k]!
        if (PASS_HEADERS.includes(l.replace(/\s+/g, ' '))) { pass++; continue }
        if (l === 'transport http {') continue
        const rt = l.match(/^read_timeout (\S+)$/)
        const wt = l.match(/^write_timeout (\S+)$/)
        if (rt) { f.readTimeout = rt[1]!; continue }
        if (wt) { f.writeTimeout = wt[1]!; continue }
        if (l === 'tls_insecure_skip_verify') { f.insecureTls = true; continue }
        understood = false
      }
      if (understood && (pass === 0 || pass === PASS_HEADERS.length)) {
        f.type = 'proxy'
        f.upstreams = ups
        f.passHeaders = pass === PASS_HEADERS.length
        continue
      }
    }
    extra.push(d)
  }
  if (!f.upstreams.length) f.upstreams = f.type === 'proxy' && !extra.length ? [''] : f.type === 'proxy' ? [] : ['']
  f.extra = extra.map((d) => reindent(d).join('\n')).join('\n')
  return f
}

export function formToSite(f: SiteForm): string[] {
  const I = '    '
  const out = [`${f.domains.join(' ')} {`]
  for (const imp of f.imports) if (imp.trim()) out.push(`${I}import ${imp.trim()}`)
  if (f.maxBody.trim()) out.push(`${I}request_body {`, `${I}${I}max_size ${f.maxBody.trim()}`, `${I}}`)
  if (f.extra.trim()) {
    if (out.length > 1) out.push('')
    for (const l of f.extra.replace(/\s+$/, '').split('\n')) out.push(l.trim() === '' ? '' : I + l)
    out.push('')
  }
  if (f.type === 'proxy') {
    const ups = f.upstreams.map((u) => u.trim()).filter(Boolean)
    if (ups.length) {
      const sub: string[] = []
      if (f.passHeaders) sub.push(...PASS_HEADERS)
      if (f.readTimeout || f.writeTimeout || f.insecureTls) {
        sub.push('transport http {')
        if (f.readTimeout) sub.push(`${I}read_timeout ${f.readTimeout}`)
        if (f.writeTimeout) sub.push(`${I}write_timeout ${f.writeTimeout}`)
        if (f.insecureTls) sub.push(`${I}tls_insecure_skip_verify`)
        sub.push('}')
      }
      if (sub.length) {
        out.push(`${I}reverse_proxy ${ups.join(' ')} {`)
        for (const s of sub) out.push(I + I + s)
        out.push(`${I}}`)
      } else out.push(`${I}reverse_proxy ${ups.join(' ')}`)
    }
  } else if (f.type === 'redirect') {
    out.push(`${I}redir ${f.redirectTo.trim()}${f.redirectCode && f.redirectCode !== 'temporary' ? ` ${f.redirectCode}` : ''}`)
  } else {
    out.push(`${I}respond "${f.respondBody.replace(/"/g, '\\"')}"${f.respondStatus ? ` ${f.respondStatus}` : ''}`)
  }
  // Collapse accidental double blanks and trailing blank before the brace.
  const clean = out.filter((l, i, a) => !(l === '' && (a[i - 1] === '' || i === a.length - 1)))
  if (clean[clean.length - 1] === '') clean.pop()
  clean.push('}')
  return clean
}

/** Quick summary of a site for lists and the map, without building a full form. */
export function siteSummary(b: CBlock) {
  const f = siteToForm(b)
  const allProxies: string[] = []
  for (const d of directives(b.code)) {
    const t = tokens(d[0]!.replace(/\{\s*$/, ''))
    if (t[0] === 'reverse_proxy') allProxies.push(...t.slice(1).filter((x) => !/^[@/*]/.test(x)))
  }
  const log = f.imports.map((i) => i.match(/^site_log\s+(\S+)/)?.[1]).find(Boolean) || null
  const tls = f.imports.find((i) => /^tls/.test(i)) || null
  return {
    domains: f.domains,
    type: allProxies.length ? 'proxy' : f.type,
    upstreams: allProxies,
    redirectTo: f.redirectTo,
    imports: f.imports,
    log,
    tls,
    custom: f.extra.trim().length > 0,
  }
}

// ---------------- Layer 4 ----------------

export interface ListenerForm {
  proto: 'tcp' | 'udp'
  listen: string
  port: string
  upstreams: string[]
  proxyProtocol: '' | 'v1' | 'v2'
  extra: boolean
}

export function listenerToForm(b: CBlock): ListenerForm {
  const h = b.header
  const proto = h.startsWith('udp/') ? 'udp' : 'tcp'
  const addr = h.replace(/^(udp|tcp)\//, '')
  const i = addr.lastIndexOf(':')
  const f: ListenerForm = { proto, listen: i > 0 ? addr.slice(0, i) : '0.0.0.0', port: i >= 0 ? addr.slice(i + 1) : addr, upstreams: [], proxyProtocol: '', extra: false }
  for (const line of b.code.slice(1, -1)) {
    if (isCommented(line)) continue
    const t = tokens(line.replace(/\{\s*$/, ''))
    if (t[0] === 'proxy') f.upstreams.push(...t.slice(1).map((u) => u.replace(/^(udp|tcp)\//, '')))
    else if (t[0] === 'proxy_protocol') f.proxyProtocol = (t[1] as any) || ''
    else if (t[0] && !['route', '}'].includes(t[0])) f.extra = true
  }
  return f
}

export function formToListener(f: ListenerForm): string[] {
  const I = '    '
  const p = f.proto === 'udp' ? 'udp/' : ''
  const ups = f.upstreams.map((u) => u.trim()).filter(Boolean).map((u) => p + u.replace(/^(udp|tcp)\//, ''))
  const out = [`${p}${f.listen || '0.0.0.0'}:${f.port} {`, `${I}route {`]
  if (f.proxyProtocol) out.push(`${I}${I}proxy ${ups.join(' ')} {`, `${I}${I}${I}proxy_protocol ${f.proxyProtocol}`, `${I}${I}}`)
  else out.push(`${I}${I}proxy ${ups.join(' ')}`)
  out.push(`${I}}`, '}')
  return out
}

// ---------------- Snippets ----------------

/** IPs of a `@name remote_ip …` matcher in a snippet (block_ips style), if it has one. */
export function snippetBlockedIps(b: CBlock): string[] | null {
  for (const line of b.code) {
    const m = line.trim().match(/^@\S+\s+remote_ip\s+(.+)$/)
    if (m) return tokens(m[1]!)
  }
  return null
}

export function setSnippetBlockedIps(b: CBlock, ips: string[]): string[] {
  return b.code.map((line) => line.replace(/^(\s*@\S+\s+remote_ip\s+).+$/, (_m, p: string) => p + ips.join(' ')))
}

// ---------------- Targets ----------------

/** Splits an upstream like "http://100.64.0.5:4382" or "udp/1.2.3.4:10104" into host and port. */
export function parseTarget(u: string): { host: string; port: string; scheme: string } {
  let s = u.trim()
  let scheme = 'http'
  const m = s.match(/^(\w+):\/\//)
  if (m) { scheme = m[1]!; s = s.slice(m[0].length) }
  if (s.startsWith('udp/')) { scheme = 'udp'; s = s.slice(4) }
  if (s.startsWith('tcp/')) { scheme = 'tcp'; s = s.slice(4) }
  s = s.split('/')[0]!
  let host = s
  let port = scheme === 'https' ? '443' : '80'
  const v6 = s.match(/^\[(.+)\]:(\d+)$/)
  if (v6) { host = v6[1]!; port = v6[2]! }
  else if (s.includes(':')) { const i = s.lastIndexOf(':'); host = s.slice(0, i); port = s.slice(i + 1) }
  return { host, port, scheme }
}

// ---------------- Diff ----------------

export interface DiffLine { t: ' ' | '+' | '-'; text: string; a?: number; b?: number }

/** Line diff (LCS) for the review dialog. */
export function lineDiff(a: string, b: string): DiffLine[] {
  const A = a.split('\n'), B = b.split('\n')
  // Trim the common head and tail to keep the table small.
  let s = 0
  while (s < A.length && s < B.length && A[s] === B[s]) s++
  let ea = A.length, eb = B.length
  while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb-- }
  const X = A.slice(s, ea), Y = B.slice(s, eb)
  const n = X.length, m = Y.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = X[i] === Y[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
  const out: DiffLine[] = []
  for (let k = Math.max(0, s - 3); k < s; k++) out.push({ t: ' ', text: A[k]!, a: k + 1, b: k + 1 })
  let i = 0, j = 0
  while (i < n || j < m) {
    if (i < n && j < m && X[i] === Y[j]) { out.push({ t: ' ', text: X[i]!, a: s + i + 1, b: s + j + 1 }); i++; j++ }
    else if (j < m && (i >= n || dp[i]![j + 1]! >= dp[i + 1]![j]!)) { out.push({ t: '+', text: Y[j]!, b: s + j + 1 }); j++ }
    else { out.push({ t: '-', text: X[i]!, a: s + i + 1 }); i++ }
  }
  for (let k = 0; k < 3 && ea + k < A.length; k++) out.push({ t: ' ', text: A[ea + k]!, a: ea + k + 1, b: eb + k + 1 })
  return out
}

// ---------------- Logs ----------------

export interface AccessEntry {
  ts: number
  level?: string
  msg?: string
  status?: number
  method?: string
  host?: string
  uri?: string
  ip?: string
  duration?: number
  size?: number
  ua?: string
  raw: string
}

/** Parses a Caddy JSON log line (access or runtime). Non-JSON lines come back raw. */
export function parseLogLine(line: string): AccessEntry {
  try {
    const j = JSON.parse(line)
    const r = j.request || {}
    const t = typeof j.ts === 'number' ? j.ts * 1000 : Date.parse(j.ts)
    return {
      ts: Number.isFinite(t) ? t : 0,
      level: j.level,
      msg: j.msg,
      status: j.status,
      method: r.method,
      host: r.host,
      uri: r.uri,
      ip: r.client_ip || r.remote_ip,
      duration: typeof j.duration === 'number' ? j.duration : undefined,
      size: j.size,
      ua: Array.isArray(r.headers?.['User-Agent']) ? r.headers['User-Agent'][0] : undefined,
      raw: line,
    }
  } catch {
    return { ts: 0, raw: line }
  }
}
