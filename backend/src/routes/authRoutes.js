const express = require('express')
const { login, me } = require('../controllers/authController')
const { requireAuth } = require('../middleware/authMiddleware')
const { createRateLimiter } = require('../middleware/rateLimit')

const router = express.Router()
const loginLimiter = createRateLimiter({ windowMs: 60_000, max: 20 })

router.post('/login', loginLimiter, login)
router.get('/me', requireAuth, me)

module.exports = router
