const jwt = require('jsonwebtoken')
const { pool } = require('../config/database')

const VALID_ROLES = new Set(['admin', 'devops', 'developer', 'qa', 'viewer'])

function normalizeRole(role) {
  if (VALID_ROLES.has(role)) return role
  if (role === 'operator' || role === 'DevOps Engineer') return 'devops'
  return 'viewer'
}

// Verifies JWT signature, checks user exists and is Active in DB, and attaches normalized role.
async function requireAuth(req, res, next) {
  const header = req.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : null
  if (!token) return res.status(401).json({ success: false, error: 'Missing or invalid Authorization header.' })

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET)
    const [rows] = await pool.query('SELECT id, name, email, role, status FROM users WHERE id = ? LIMIT 1', [payload.id])
    const user = rows[0]
    if (!user) return res.status(401).json({ success: false, error: 'User account no longer exists.' })
    if (user.status !== 'Active') {
      return res.status(403).json({ success: false, error: 'Account is inactive. Contact an administrator.' })
    }
    req.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: normalizeRole(user.role),
      status: user.status,
    }
    next()
  } catch {
    res.status(401).json({ success: false, error: 'Session expired or invalid. Please sign in again.' })
  }
}

function requireRole(...allowedRoles) {
  const allowed = new Set(allowedRoles)
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ success: false, error: 'Authentication required.' })
    if (!allowed.has(req.user.role)) {
      return res.status(403).json({ success: false, error: `Requires one of roles: ${allowedRoles.join(', ')}` })
    }
    next()
  }
}

module.exports = { requireAuth, requireRole, normalizeRole, VALID_ROLES }
