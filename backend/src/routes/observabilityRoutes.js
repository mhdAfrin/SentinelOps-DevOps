const express = require('express')
const {
  getSystems,
  getServices,
  getOverview,
  getServiceMetrics,
  getServiceLogs,
  getServiceTraces,
  getTrafficStatus,
  setTrafficPhase,
} = require('../controllers/observabilityController')
const { requireRole } = require('../middleware/authMiddleware')

const router = express.Router()
router.get('/systems', getSystems)
router.get('/services', getServices)
router.get('/services/:id/metrics', getServiceMetrics)
router.get('/services/:id/logs', getServiceLogs)
router.get('/services/:id/traces', getServiceTraces)
router.get('/observability/overview', getOverview)
router.get('/traffic/status', getTrafficStatus)
router.post('/traffic/phase', requireRole('admin', 'devops', 'qa'), setTrafficPhase)

module.exports = router
