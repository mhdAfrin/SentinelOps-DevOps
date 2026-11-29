const express = require('express')
const { claimWorkerAction, reportWorkerResult } = require('../controllers/recoveryController')
const { requireScopedCredential } = require('../middleware/agentAuth')

const router = express.Router()
router.use(requireScopedCredential('recovery-worker'))

router.post('/actions/claim', claimWorkerAction)
router.post('/actions/:id/result', reportWorkerResult)

module.exports = router
