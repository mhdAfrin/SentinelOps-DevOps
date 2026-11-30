const { pool } = require('../config/database')
const prometheus = require('./telemetry/prometheus')

const DEFAULT_OTEL_SERVICES = [
  { id: 'otel-frontend-proxy', displayName: 'frontend-proxy', team: 'Frontend', protocol: 'HTTP', probePolicy: 'http-edge', telemetryService: 'frontend-proxy', deps: ['otel-frontend'] },
  { id: 'otel-frontend', displayName: 'frontend', team: 'Frontend', protocol: 'HTTP/gRPC', probePolicy: 'prometheus-only', telemetryService: 'frontend', deps: ['otel-product-catalog', 'otel-cart', 'otel-checkout', 'otel-recommendation', 'otel-currency'] },
  { id: 'otel-product-catalog', displayName: 'product-catalog', team: 'Backend', protocol: 'gRPC', probePolicy: 'prometheus-only', telemetryService: 'product-catalog', deps: [] },
  { id: 'otel-recommendation', displayName: 'recommendation', team: 'Backend', protocol: 'gRPC', probePolicy: 'prometheus-only', telemetryService: 'recommendation', deps: ['otel-product-catalog'] },
  { id: 'otel-cart', displayName: 'cart', team: 'Backend', protocol: 'gRPC', probePolicy: 'prometheus-only', telemetryService: 'cart', deps: ['otel-valkey-cart'] },
  { id: 'otel-valkey-cart', displayName: 'valkey-cart', team: 'Database', protocol: 'Redis/Valkey', probePolicy: 'prometheus-only', telemetryService: 'valkey-cart', deps: [] },
  { id: 'otel-checkout', displayName: 'checkout', team: 'Backend', protocol: 'gRPC', probePolicy: 'checkout-business-probe', telemetryService: 'checkout', deps: ['otel-cart', 'otel-payment', 'otel-currency', 'otel-shipping', 'otel-product-catalog'] },
  { id: 'otel-payment', displayName: 'payment', team: 'Backend', protocol: 'gRPC', probePolicy: 'checkout-business-probe', telemetryService: 'payment', deps: [] },
  { id: 'otel-currency', displayName: 'currency', team: 'Backend', protocol: 'gRPC', probePolicy: 'prometheus-only', telemetryService: 'currency', deps: [] },
  { id: 'otel-shipping', displayName: 'shipping', team: 'Backend', protocol: 'gRPC', probePolicy: 'prometheus-only', telemetryService: 'shipping', deps: [] },
]

async function seedDefaultRegistry() {
  const [teamRows] = await pool.query('SELECT id, name FROM teams')
  const teamByName = new Map(teamRows.map(t => [t.name, t.id]))

  const keepIds = DEFAULT_OTEL_SERVICES.map(s => s.id)
  await pool.query(
    `UPDATE services SET enabled = 0 WHERE environment = 'otel-demo' AND id NOT IN (${keepIds.map(() => '?').join(',')})`,
    keepIds,
  )

  for (const svc of DEFAULT_OTEL_SERVICES) {
    await pool.query(
      `INSERT IGNORE INTO services
       (id, environment, display_name, owner_team_id, protocol, probe_policy, telemetry_service, dependencies_json, health_state, enabled)
       VALUES (?, 'otel-demo', ?, ?, ?, ?, ?, ?, 'Unknown', 1)`,
      [
        svc.id,
        svc.displayName,
        teamByName.get(svc.team) ?? null,
        svc.protocol,
        svc.probePolicy,
        svc.telemetryService,
        JSON.stringify(svc.deps),
      ],
    )
  }

  // Seed default manual-approval recovery policy for payment only
  await pool.query(
    `INSERT IGNORE INTO recovery_policies
     (id, service_id, name, allowed_action, approval_mode, max_attempts, min_retry_interval_seconds, cooldown_seconds, warmup_seconds, compose_project, compose_service, enabled)
     VALUES ('policy-payment-restart', 'otel-payment', 'Payment Service Controlled Start/Restart', 'start_or_restart', 'manual', 2, 60, 300, 15, 'otel-demo', 'payment', 1)`,
  )
}

async function listSystems() {
  const [rows] = await pool.query(`
    SELECT s.*, mh.last_seen, mh.sample_at
    FROM servers s
    LEFT JOIN monitor_hosts mh ON mh.server_id = s.id
    ORDER BY s.id
  `)
  const now = Date.now()
  return rows.map(row => {
    const sampleAt = row.sample_at ? Number(row.sample_at) : null
    const ageSeconds = sampleAt ? Math.max(0, Math.round((now - sampleAt) / 1000)) : null
    return {
      ...row,
      ageSeconds,
      stale: ageSeconds !== null ? ageSeconds > Number(process.env.MONITOR_OFFLINE_SECONDS || 90) : false,
    }
  })
}

async function listServices({ includeTelemetry = false } = {}) {
  const [rows] = await pool.query(`
    SELECT svc.*, t.name AS owner_team_name
    FROM services svc
    LEFT JOIN teams t ON t.id = svc.owner_team_id
    WHERE svc.enabled = 1
    ORDER BY svc.display_name
  `)

  const now = Date.now()
  const staleLimit = Number(process.env.TELEMETRY_STALE_SECONDS || 60)

  const items = await Promise.all(rows.map(async row => {
    const deps = typeof row.dependencies_json === 'string'
      ? JSON.parse(row.dependencies_json)
      : (row.dependencies_json || [])

    let telemetry = null
    if (includeTelemetry) {
      telemetry = await prometheus.getServiceSnapshot(row.telemetry_service)
    }

    const lastObsMs = telemetry?.observedAt || (row.last_observed_at ? new Date(row.last_observed_at).getTime() : null)
    const ageSeconds = lastObsMs ? Math.max(0, Math.round((now - lastObsMs) / 1000)) : null
    const isStale = ageSeconds === null || ageSeconds > staleLimit

    return {
      id: row.id,
      environment: row.environment,
      displayName: row.display_name,
      ownerTeamId: row.owner_team_id,
      ownerTeamName: row.owner_team_name || 'Unassigned',
      protocol: row.protocol,
      probePolicy: row.probe_policy,
      telemetryService: row.telemetry_service,
      dependencies: deps,
      healthState: telemetry && !telemetry.sourceAvailable ? 'Unknown' : row.health_state,
      lastObservedAt: lastObsMs ? new Date(lastObsMs).toISOString() : null,
      ageSeconds,
      stale: isStale,
      telemetry,
    }
  }))

  return items
}

async function getServiceById(id) {
  const [rows] = await pool.query(
    `SELECT svc.*, t.name AS owner_team_name
     FROM services svc
     LEFT JOIN teams t ON t.id = svc.owner_team_id
     WHERE svc.id = ? LIMIT 1`,
    [id],
  )
  return rows[0] || null
}

module.exports = {
  DEFAULT_OTEL_SERVICES,
  seedDefaultRegistry,
  listSystems,
  listServices,
  getServiceById,
}
