import fs from 'node:fs'
import crypto from 'node:crypto'

let cached: { fp: string; mtime: number } | null = null

/** SHA-256 of the panel's TLS certificate, which daemons pin when they join. */
export function panelFingerprint(): string | null {
  try {
    const st = fs.statSync(certFile)
    if (cached && cached.mtime === st.mtimeMs) return cached.fp
    const cert = new crypto.X509Certificate(fs.readFileSync(certFile))
    const fp = cert.fingerprint256.replace(/:/g, '').toUpperCase()
    cached = { fp, mtime: st.mtimeMs }
    return fp
  } catch {
    return null
  }
}

export const PANEL_VERSION = '3.1.1'
