const express = require('express')
const { createHash, timingSafeEqual } = require('node:crypto')
const { isIP } = require('node:net')
const { requireAuth } = require('../middleware/authMiddleware')
const { HOSTS, hasHost, isPercentage } = require('../services/monitorRules')
const monitoring = require('../services/monitoring')

const router = express.Router()
const digest = value => createHash('sha256').update(value).digest()
const isTime = value => Number.isSafeInteger(value) && value > 0 && value <= Date.now() + 60000

function requireAgent(req, res, next) {
  const id = req.get('X-Monitor-Host')
  const secret = hasHost(id) && process.env[HOSTS[id].tokenEnv]
  const auth = req.get('Authorization') || ''
  if (!secret || !timingSafeEqual(digest('Bearer ' + secret), digest(auth))) {
    return res.status(401).json({ error: 'Invalid monitoring credentials.' })
  }
  req.monitorHost = id
  next()
}

const isOptNum = v => v === undefined || v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0)

router.post('/heartbeat', requireAgent, async (req, res) => {
  const {
    cpuUsage, memoryUsage, diskUsage, ipAddress, observedAt,
    ramTotalBytes, ramUsedBytes, ramAvailableBytes,
    diskTotalBytes, diskUsedBytes, diskFreeBytes,
    netRxBps, netTxBps, netRxErrors, netTxErrors,
  } = req.body ?? {}
  if (![cpuUsage, memoryUsage, diskUsage].every(isPercentage) || typeof ipAddress !== 'string' || !isIP(ipAddress)
    || !isTime(observedAt) || observedAt < Date.now() - 120000) {
    return res.status(400).json({ error: 'Expected fresh CPU, RAM and disk percentages, an IP address, and an observation time.' })
  }
  const optionalNums = [
    ramTotalBytes, ramUsedBytes, ramAvailableBytes,
    diskTotalBytes, diskUsedBytes, diskFreeBytes,
    netRxBps, netTxBps, netRxErrors, netTxErrors,
  ]
  if (!optionalNums.every(isOptNum)) {
    return res.status(400).json({ error: 'Optional capacity and network fields must be non-negative finite numbers.' })
  }
  res.json(await monitoring.recordHost(req.monitorHost, {
    cpuUsage, memoryUsage, diskUsage, ipAddress, observedAt,
    ramTotalBytes: ramTotalBytes ?? null,
    ramUsedBytes: ramUsedBytes ?? null,
    ramAvailableBytes: ramAvailableBytes ?? null,
    diskTotalBytes: diskTotalBytes ?? null,
    diskUsedBytes: diskUsedBytes ?? null,
    diskFreeBytes: diskFreeBytes ?? null,
    netRxBps: netRxBps ?? null,
    netTxBps: netTxBps ?? null,
    netRxErrors: netRxErrors ?? null,
    netTxErrors: netTxErrors ?? null,
  }))
})

router.post('/probes', requireAgent, async (req, res) => {
  if (!HOSTS[req.monitorHost].probe) return res.status(403).json({ error: 'Host is not authorized to submit service probes.' })
  const { api, database, observedAt, rechecked } = req.body ?? {}
  if (!['up', 'down'].includes(api) || !['up', 'down', 'unknown'].includes(database)
    || (api === 'down' && database !== 'unknown') || !isTime(observedAt) || typeof rechecked !== 'boolean') {
    return res.status(400).json({ error: 'Invalid API/database probe observation.' })
  }
  await monitoring.recordProbes({ api, database, observedAt, rechecked })
  res.sendStatus(204)
})

router.get('/summary', requireAuth, async (_req, res) => res.json(await monitoring.monitoringSummary()))
router.get('/events', requireAuth, async (_req, res) => res.json(await monitoring.events()))
module.exports = router
