export default defineEventHandler(() => kvGet<Record<string, any>>('ip_aliases', {}) || {})
