export default defineEventHandler(() => {
  return db.prepare('SELECT id, label, created, expires, used_at AS usedAt, used_by AS usedBy FROM join_tokens ORDER BY created DESC LIMIT 100').all()
})
