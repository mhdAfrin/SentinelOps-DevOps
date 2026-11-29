const { pool } = require('../config/database')
const registry = require('../services/monitoringRegistry')
const prometheus = require('../services/telemetry/prometheus')
const logsAdapter = require('../services/telemetry/logs')
const tracesAdapter = require('../services/telemetry/traces')

async function getSystems(req, res, next) {
  try {
    res.json(await registry.listSystems())
  } catch (err) {
    next(err)
  }
}

async function getServices(req, res, next) {
  try {
    const includeTelemetry = req.query.telemetry !== 'false'
    res.json(await registry.listServices({ includeTelemetry }))
  } catch (err) {
    next(err)
  }
}

async function getOverview(req, res, next) {
  try {
    const [systems, services] = await Promise.all([
      registry.listSystems(),
      registry.listServices({ includeTelemetry: true }),
    ])

    const [[incRow]] = await pool.query(
      "SELECT COUNT(*) AS active_incidents FROM incidents WHERE status NOT IN ('Resolved', 'Closed')",
    )
    const [[recRow]] = await pool.query(
      "SELECT COUNT(*) AS active_recoveries FROM recovery_actions WHERE status IN ('PendingApproval', 'Queued', 'Claimed', 'Running', 'Verifying')",
    )
    const [[pauseRow]] = await pool.query(
      "SELECT control_value FROM system_controls WHERE control_key = 'recovery_paused' LIMIT 1",
    )

    const counts = { healthy: 0, warning: 0, critical: 0, unknown: 0 }
    for (const s of services) {
      const k = (s.healthState || 'Unknown').toLowerCase()
      if (k === 'healthy') counts.healthy++
      else if (k === 'warning') counts.warning++
      else if (k === 'critical') counts.critical++
      else counts.unknown++
    }

    const edge = services.find(s => s.telemetryService === 'frontend-proxy')?.telemetry || null
    res.json({
      observedAt: new Date().toISOString(),
      hostCount: systems.length,
      serviceCount: services.length,
      serviceCounts: counts,
      activeIncidents: Number(incRow.active_incidents || 0),
      activeRecoveries: Number(recRow.active_recoveries || 0),
      recoveryPaused: pauseRow?.control_value === 'true',
      edgeTelemetry: edge,
      systems,
      services,
    })
  } catch (err) {
    next(err)
  }
}

async function withRegisteredService(req, res, next, handler) {
  try {
    const svc = await registry.getServiceById(req.params.id)
    if (!svc) return res.status(404).json({ success: false, error: 'Service not found in registry.' })
    await handler(svc)
  } catch (err) {
    next(err)
  }
}

function getServiceMetrics(req, res, next) {
  return withRegisteredService(req, res, next, async (svc) => {
    const metricKey = req.query.metric || 'rps'
    const rangeKey = req.query.range || '15m'
    if (!['rps', 'p95LatencyMs', 'http5xx'].includes(metricKey)) {
      return res.status(400).json({ success: false, error: 'Unsupported metric key.' })
    }
    const series = await prometheus.getServiceSeries(svc.telemetry_service, metricKey, rangeKey)
    res.json({
      serviceId: svc.id,
      telemetryService: svc.telemetry_service,
      observedAt: new Date().toISOString(),
      ...series,
    })
  })
}

function getServiceLogs(req, res, next) {
  return withRegisteredService(req, res, next, async (svc) => {
    const result = await logsAdapter.getServiceLogs(svc.telemetry_service, {
      limit: req.query.limit,
      minutes: req.query.minutes,
    })
    res.json({ serviceId: svc.id, telemetryService: svc.telemetry_service, ...result })
  })
}

function getServiceTraces(req, res, next) {
  return withRegisteredService(req, res, next, async (svc) => {
    const result = await tracesAdapter.getServiceTraces(svc.telemetry_service, {
      limit: req.query.limit,
      minutes: req.query.minutes,
    })
    res.json({ serviceId: svc.id, telemetryService: svc.telemetry_service, ...result })
  })
}

const ALLOWED_TRAFFIC_PHASES = new Set(['IDLE', 'NORMAL', 'RAMP-UP', 'BUSY', 'SPIKE', 'FAILURE TEST', 'RECOVERY'])

async function fetchLocustStats() {
  const base = (process.env.LOCUST_URL || '').trim().replace(/\/+$/, '')
  if (!base) return { available: false, simulatedUsers: null, locustRps: null, state: null }
  try {
    const res = await fetch(`${base}/stats/requests`, { signal: AbortSignal.timeout(2000) })
    if (!res.ok) return { available: false, simulatedUsers: null, locustRps: null, state: null }
    const data = await res.json()
    return {
      available: true,
      simulatedUsers: typeof data.user_count === 'number' ? data.user_count : null,
      locustRps: typeof data.total_rps === 'number' ? Math.round(data.total_rps * 100) / 100 : null,
      state: data.state || null,
    }
  } catch {
    return { available: false, simulatedUsers: null, locustRps: null, state: null }
  }
}

async function getTrafficStatus(req, res, next) {
  try {
    const [ctrlRows] = await pool.query(
      "SELECT control_key, control_value, updated_at FROM system_controls WHERE control_key IN ('traffic_phase', 'simulated_users')",
    )
    const ctrl = Object.fromEntries(ctrlRows.map(r => [r.control_key, r]))
    const locust = await fetchLocustStats()
    const [timeline] = await pool.query(
      `SELECT id, target_id, incident_id, event_type, detail, observed_at, recorded_at
       FROM monitor_events
       ORDER BY id DESC LIMIT 20`,
    )
    res.json({
      simulated: true,
      trafficPhase: locust.available ? (ctrl.traffic_phase?.control_value || 'NORMAL') : 'IDLE',
      simulatedUsers: locust.available ? locust.simulatedUsers : null,
      locustAvailable: locust.available,
      locustRps: locust.locustRps,
      locustState: locust.state,
      updatedAt: ctrl.traffic_phase?.updated_at || null,
      timeline,
    })
  } catch (err) {
    next(err)
  }
}

async function setTrafficPhase(req, res, next) {
  try {
    const { phase, simulatedUsers = null, detail = '' } = req.body ?? {}
    if (!ALLOWED_TRAFFIC_PHASES.has(phase)) {
      return res.status(400).json({ success: false, error: `phase must be one of: ${[...ALLOWED_TRAFFIC_PHASES].join(', ')}` })
    }
    if (simulatedUsers !== null && (!Number.isInteger(Number(simulatedUsers)) || Number(simulatedUsers) < 0 || Number(simulatedUsers) > 100)) {
      return res.status(400).json({ success: false, error: 'simulatedUsers must be an integer between 0 and 100.' })
    }
    await pool.query(
      `INSERT INTO system_controls (control_key, control_value, updated_by)
       VALUES ('traffic_phase', ?, ?)
       ON DUPLICATE KEY UPDATE control_value = VALUES(control_value), updated_by = VALUES(updated_by)`,
      [phase, req.user?.id || null],
    )
    if (simulatedUsers !== null) {
      await pool.query(
        `INSERT INTO system_controls (control_key, control_value, updated_by)
         VALUES ('simulated_users', ?, ?)
         ON DUPLICATE KEY UPDATE control_value = VALUES(control_value), updated_by = VALUES(updated_by)`,
        [String(simulatedUsers), req.user?.id || null],
      )
    }
    const summary = detail?.trim() || `Simulated traffic phase set to ${phase}${simulatedUsers !== null ? ` (${simulatedUsers} simulated users)` : ''}`
    await pool.query(
      `INSERT INTO monitor_events (target_id, event_type, detail, observed_at)
       VALUES ('otel-load-generator', 'TrafficPhase', ?, ?)`,
      [summary.slice(0, 255), Date.now()],
    )
    res.json({ success: true, trafficPhase: phase, simulatedUsers })
  } catch (err) {
    next(err)
  }
}

module.exports = {
  getSystems,
  getServices,
  getOverview,
  getServiceMetrics,
  getServiceLogs,
  getServiceTraces,
  getTrafficStatus,
  setTrafficPhase,
}
