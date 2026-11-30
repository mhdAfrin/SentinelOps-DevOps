const express = require('express')
const { list, acknowledge, acknowledgeAll } = require('../controllers/alertController')
const { requireRole } = require('../middleware/authMiddleware')

const router = express.Router()
router.get('/', list)
router.patch('/acknowledge-all', requireRole('admin', 'devops', 'developer'), acknowledgeAll)
router.patch('/:id/acknowledge', requireRole('admin', 'devops', 'developer'), acknowledge)
module.exports = router
