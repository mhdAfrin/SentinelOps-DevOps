const crypto = require('node:crypto')
const { pool } = require('../config/database')

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

function constantTimeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

/**
 * Validates scoped bearer tokens for host agents and the restricted recovery worker.
 * Supports DB-backed `agent_credentials` (hashed, revocable, expirable) plus
 * environment token compatibility during transition.
 */
function requireScopedCredential(requiredScope) {
  return async (req, res, next) => {
    const header = req.headers.authorization ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    if (!token || token.length < 32) {
      return res.status(401).json({ success: false, error: 'Missing or invalid agent credential.' })
    }

    try {
      const tokenHash = hashToken(token)
      const [rows] = await pool.query(
        `SELECT id, name, scope, target_id, status, expires_at
         FROM agent_credentials
         WHERE token_hash = ? LIMIT 1`,
        [tokenHash],
      )
      if (rows.length) {
        const cred = rows[0]
        if (cred.status !== 'Active') {
          return res.status(403).json({ success: false, error: 'Agent credential has been revoked.' })
        }
        if (cred.expires_at && new Date(cred.expires_at).getTime() <= Date.now()) {
          return res.status(403).json({ success: false, error: 'Agent credential has expired.' })
        }
        if (cred.scope !== requiredScope && cred.scope !== 'all') {
          return res.status(403).json({ success: false, error: `Credential scope '${cred.scope}' cannot access '${requiredScope}'.` })
        }
        await pool.query('UPDATE agent_credentials SET last_used_at = NOW() WHERE id = ?', [cred.id])
        req.agent = { id: cred.id, name: cred.name, scope: cred.scope, targetId: cred.target_id }
        return next()
      }

      // Env fallback compatibility
      if (requiredScope === 'recovery-worker') {
        const expected = process.env.RECOVERY_WORKER_TOKEN
        if (expected && constantTimeEquals(token, expected)) {
          req.agent = { id: 'env-recovery-worker', name: 'Host Recovery Worker', scope: 'recovery-worker', targetId: null }
          return next()
        }
      }

      if (requiredScope === 'host-monitor') {
        const hostId = req.headers['x-monitor-host']
        const envMap = {
          'ncc-pc-1': process.env.MONITOR_PC1_TOKEN,
          'ncc-pc-2': process.env.MONITOR_PC2_TOKEN,
        }
        if (hostId && envMap[hostId] && constantTimeEquals(token, envMap[hostId])) {
          req.agent = { id: `env-${hostId}`, name: hostId, scope: 'host-monitor', targetId: hostId }
          return next()
        }
      }

      return res.status(403).json({ success: false, error: 'Invalid or unauthorized agent credential.' })
    } catch (err) {
      next(err)
    }
  }
}

module.exports = { hashToken, requireScopedCredential }
