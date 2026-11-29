require('dotenv').config({ quiet: true })
const express = require('express')
const cors = require('cors')

const { verifyConnection } = require('./src/config/database')
const { runMigrations } = require('./src/services/migrator')
const { seedDefaultRegistry } = require('./src/services/monitoringRegistry')
const { bootstrapUser } = require('./src/services/bootstrapUser')
const { requireAuth } = require('./src/middleware/authMiddleware')
const { notFound, errorHandler } = require('./src/middleware/errorHandler')

const authRoutes = require('./src/routes/authRoutes')
const userRoutes = require('./src/routes/userRoutes')
const teamRoutes = require('./src/routes/teamRoutes')
const serverRoutes = require('./src/routes/serverRoutes')
const applicationRoutes = require('./src/routes/applicationRoutes')
const incidentRoutes = require('./src/routes/incidentRoutes')
const alertRoutes = require('./src/routes/alertRoutes')
const settingsRoutes = require('./src/routes/settingsRoutes')
const dashboardRoutes = require('./src/routes/dashboardRoutes')
const metricRoutes = require('./src/routes/metricRoutes')
const monitorRoutes = require('./src/routes/monitorRoutes')
const observabilityRoutes = require('./src/routes/observabilityRoutes')
const recoveryRoutes = require('./src/routes/recoveryRoutes')
const workerRoutes = require('./src/routes/workerRoutes')
const reportRoutes = require('./src/routes/reportRoutes')
const { initializeMonitoring, startOfflineChecks } = require('./src/services/monitoring')
const { startServiceDetectionLoop } = require('./src/services/detectionEngine')

const app = express()

if (process.env.CORS_ORIGIN) app.use(cors({ origin: process.env.CORS_ORIGIN }))
app.use(express.json({ limit: '1mb' }))

app.get('/api/status', (req, res) => {
  res.json({ status: 'SentinelOps Backend Running' })
})

app.get('/api/ready', async (req, res) => {
  try {
    await verifyConnection()
    res.json({ status: 'ready' })
  } catch {
    res.status(503).json({ status: 'database unavailable' })
  }
})

app.use('/api/auth', authRoutes)
app.use('/api/monitor', monitorRoutes)
app.use('/api/worker', workerRoutes)

// Protected routes for signed-in users (admin/operator/viewer)
app.use('/api/users', requireAuth, userRoutes)
app.use('/api/teams', requireAuth, teamRoutes)
app.use('/api/servers', requireAuth, serverRoutes)
app.use('/api/applications', requireAuth, applicationRoutes)
app.use('/api/incidents', requireAuth, incidentRoutes)
app.use('/api/alerts', requireAuth, alertRoutes)
app.use('/api/settings', requireAuth, settingsRoutes)
app.use('/api/dashboard', requireAuth, dashboardRoutes)
app.use('/api/metrics', requireAuth, metricRoutes)
app.use('/api/recoveries', requireAuth, recoveryRoutes)
app.use('/api/reports', requireAuth, reportRoutes)
app.use('/api', requireAuth, observabilityRoutes)

app.use(notFound)
app.use(errorHandler)

const PORT = process.env.PORT ?? 5000

async function start() {
  try {
    for (const key of ['DB_USER', 'DB_PASSWORD', 'JWT_SECRET']) {
      if (!process.env[key]?.trim()) throw new Error(`Missing required environment variable ${key}`)
    }
    await verifyConnection()
    const offlineTimeout = await initializeMonitoring()
    await runMigrations()
    await seedDefaultRegistry()
    await bootstrapUser()
    startOfflineChecks(offlineTimeout)
    if (process.env.PROMETHEUS_URL?.trim()) {
      startServiceDetectionLoop(Number(process.env.DETECTION_INTERVAL_MS || 15000))
    }
    console.log('Connected to MySQL and applied migrations')
  } catch (err) {
    console.error('Could not start SentinelOps:', err.message)
    process.exit(1)
  }
  app.listen(PORT, () => console.log(`SentinelOps backend listening on http://localhost:${PORT}`))
}

if (require.main === module) {
  start()
}

module.exports = { app, start }
