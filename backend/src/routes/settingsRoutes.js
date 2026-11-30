const express = require('express')
const { get, update } = require('../controllers/settingsController')
const { requireRole } = require('../middleware/authMiddleware')

const router = express.Router()
router.get('/thresholds', get)
router.put('/thresholds', requireRole('admin', 'devops'), update)
module.exports = router
