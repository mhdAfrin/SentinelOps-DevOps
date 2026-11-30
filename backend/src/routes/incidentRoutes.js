const express = require('express')
const { list, create, update, addComment, getActivity } = require('../controllers/incidentController')
const { requestRecovery } = require('../controllers/recoveryController')
const { requireRole } = require('../middleware/authMiddleware')
const { createRateLimiter } = require('../middleware/rateLimit')

const router = express.Router()
const recoveryLimiter = createRateLimiter({ windowMs: 60_000, max: 30 })

router.get('/', list)
router.post('/', requireRole('admin', 'devops', 'developer'), create)
router.patch('/:id', requireRole('admin', 'devops', 'developer'), update)
router.post('/:id/comments', requireRole('admin', 'devops', 'developer'), addComment)
router.get('/:id/activity', getActivity)
router.post('/:id/recoveries', requireRole('admin', 'devops'), recoveryLimiter, requestRecovery)

module.exports = router
