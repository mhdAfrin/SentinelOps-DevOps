const express = require('express')
const { list, upsert } = require('../controllers/teamController')
const { requireRole } = require('../middleware/authMiddleware')

const router = express.Router()
router.get('/', list)
router.post('/', requireRole('admin'), upsert)

module.exports = router
