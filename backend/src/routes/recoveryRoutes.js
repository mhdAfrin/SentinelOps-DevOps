const express = require('express')
const {
  listActions,
  listPolicies,
  updatePolicy,
  togglePause,
  approveRecovery,
} = require('../controllers/recoveryController')
const { requireRole } = require('../middleware/authMiddleware')
const { createRateLimiter } = require('../middleware/rateLimit')

const router = express.Router()
const recoveryLimiter = createRateLimiter({ windowMs: 60_000, max: 30 })

router.get('/', listActions)
router.get('/policies', listPolicies)
router.patch('/policies/:id', requireRole('admin'), recoveryLimiter, updatePolicy)
router.post('/pause', requireRole('admin', 'devops'), recoveryLimiter, togglePause)
router.post('/:id/approve', requireRole('admin', 'devops'), recoveryLimiter, approveRecovery)

module.exports = router
