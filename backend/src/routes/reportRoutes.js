const express = require('express')
const { getIncidentReport } = require('../controllers/reportController')

const router = express.Router()
router.get('/incidents', getIncidentReport)

module.exports = router
