const express = require('express')
const { list, create, update, remove } = require('../controllers/userController')
const { requireRole } = require('../middleware/authMiddleware')

const router = express.Router()
router.get('/', list)
router.post('/', requireRole('admin'), create)
router.patch('/:id', requireRole('admin'), update)
router.delete('/:id', requireRole('admin'), remove)

module.exports = router
