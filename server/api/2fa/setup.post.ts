import QRCode from 'qrcode'

export default defineEventHandler(async (event) => {
  requireSession(event)
  if (kvGet<boolean>('totp_enabled')) throw createError({ statusCode: 409, statusMessage: 'Two-factor is already on' })
  const secret = newTotpSecret()
  kvSet('totp_pending', secret)
  const uri = totpUri(secret)
  return { secret, uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220, color: { dark: '#000000', light: '#ffffff' } }) }
})
