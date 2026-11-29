export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  if (body?.publicUrl !== undefined) {
    const v = String(body.publicUrl || '').trim()
    if (v && !/^https:\/\/[\w.-]+(:\d+)?\/?$/.test(v)) throw createError({ statusCode: 400, statusMessage: 'Use a URL like https://panel.example.com:4382' })
    kvSet('panel_public_url', v.replace(/\/$/, ''))
  }
  if (body?.fingerprint !== undefined) {
    const fp = String(body.fingerprint || '').replace(/[:\s]/g, '').toUpperCase()
    if (fp && !/^[0-9A-F]{64}$/.test(fp)) throw createError({ statusCode: 400, statusMessage: 'Fingerprint must be 64 hex characters' })
    if (fp) kvSet('panel_fingerprint_override', fp)
    else kvDelete('panel_fingerprint_override')
  }
  auditEvent(event, 'panel.update', null, body)
  return { ok: true }
})
