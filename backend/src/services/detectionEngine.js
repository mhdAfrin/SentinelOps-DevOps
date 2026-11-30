const { randomBytes } = require('node:crypto')
const { pool } = require('../config/database')
const prometheus = require('./telemetry/prometheus')

async function transaction(work) {
  const conn = await pool.getConnection()
  try {
    await conn.beginTransaction()
    const result = await work(conn)
    await conn.commit()
    return result
  } catch (err) {
    await conn.rollback()
    throw err
  } finally {
    conn.release()
  }
}

async function addActivity(conn, { incidentId, actorId = null, actorName = 'Detection Engine', actionType, previousValue = null, newValue = null, comment = null }) {
  await conn.execute(
    `INSERT INTO incident_activity (incident_id, actor_id, actor_name, action_type, previous_value, new_value, comment)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [incidentId, actorId, actorName, actionType, previousValue, newValue, comment],
  )
}

function toMysqlUtc(ms) {
  return new Date(ms).toISOString().slice(0, 23).replace('T', ' ')
}

/**
 * Evaluates a single condition fingerprint transactionally with debouncing,
 * hysteresis, cooldowns, stale freeze, and durable alert-to-incident FKs.
 */
async function evaluateCondition({
  environment = 'otel-demo',
  targetId,
  ruleKey,
  ruleId = null,
  serviceId = null,
  serverId = null,
  ownerTeamId = null,
  title,
  source,
  severity, // 'Critical' | 'Warning' | null
  detail,
  observedAt = Date.now(),
  breachSamples = 1,
  recoverySamples = 3,
  notifyCooldownSeconds = 300,
  recoveryCooldownSeconds = 300,
  isStale = false,
}) {
  return transaction(async conn => {
    await conn.execute(
      `INSERT IGNORE INTO condition_states (environment, target_id, rule_key, rule_id, state)
       VALUES (?, ?, ?, ?, 'Healthy')`,
      [environment, targetId, ruleKey, ruleId],
    )

    const [[cond]] = await conn.execute(
      `SELECT * FROM condition_states
       WHERE environment = ? AND target_id = ? AND rule_key = ?
       FOR UPDATE`,
      [environment, targetId, ruleKey],
    )

    const obsStr = toMysqlUtc(observedAt)

    // Freeze counters and automatic recovery when telemetry is stale
    if (isStale) {
      await conn.execute(
        `UPDATE condition_states SET state = 'Unknown', last_seen = ? WHERE id = ?`,
        [obsStr, cond.id],
      )
      return { action: 'frozen_stale', state: 'Unknown', incidentId: cond.incident_id }
    }

    // Healthy sample
    if (!severity) {
      if (!cond.incident_id && !cond.alert_id) {
        if (cond.pending_breach_count > 0 || cond.state !== 'Healthy') {
          await conn.execute(
            `UPDATE condition_states SET pending_breach_count = 0, healthy_count = 0, state = 'Healthy', last_seen = ? WHERE id = ?`,
            [obsStr, cond.id],
          )
        }
        return { action: 'noop', state: 'Healthy', incidentId: null }
      }

      const nextHealthy = cond.healthy_count + 1
      if (nextHealthy < recoverySamples) {
        await conn.execute(
          `UPDATE condition_states SET healthy_count = ?, pending_breach_count = 0, last_seen = ? WHERE id = ?`,
          [nextHealthy, obsStr, cond.id],
        )
        return { action: 'recovering', healthyCount: nextHealthy, incidentId: cond.incident_id }
      }

      // Confirmed recovery
      const recCooldown = toMysqlUtc(observedAt + recoveryCooldownSeconds * 1000)
      if (cond.alert_id) {
        await conn.execute(
          `UPDATE alerts SET status = 'Resolved', resolved_at = ? WHERE id = ?`,
          [obsStr.slice(0, 19), cond.alert_id],
        )
      }
      if (cond.incident_id) {
        await conn.execute(
          `UPDATE incidents
           SET status = 'Resolved', resolved_at = COALESCE(resolved_at, ?), version = version + 1
           WHERE id = ? AND status NOT IN ('Resolved', 'Closed')`,
          [obsStr.slice(0, 19), cond.incident_id],
        )
        await addActivity(conn, {
          incidentId: cond.incident_id,
          actionType: 'auto_resolved',
          newValue: 'Resolved',
          comment: detail || 'Recovered after consecutive healthy checks.',
        })
      }

      const resolvedIncidentId = cond.incident_id
      await conn.execute(
        `UPDATE condition_states
         SET incident_id = NULL, alert_id = NULL, severity = NULL, state = 'Healthy',
             pending_breach_count = 0, healthy_count = 0, last_seen = ?, recovery_cooldown_until = ?
         WHERE id = ?`,
        [obsStr, recCooldown, cond.id],
      )
      return { action: 'resolved', state: 'Healthy', incidentId: resolvedIncidentId }
    }

    // Active breach sample
    if (cond.incident_id || cond.alert_id) {
      // Already active: reset healthy count, escalate Warning -> Critical if needed
      if (severity === 'Critical' && cond.severity === 'Warning') {
        if (cond.alert_id) {
          await conn.execute(
            `UPDATE alerts SET severity = 'Critical', status = 'Active', message = ?, last_seen = ? WHERE id = ?`,
            [detail, obsStr.slice(0, 19), cond.alert_id],
          )
        }
        if (cond.incident_id) {
          await conn.execute(
            `UPDATE incidents SET severity = 'Critical', priority = 'P1', version = version + 1 WHERE id = ?`,
            [cond.incident_id],
          )
          await addActivity(conn, {
            incidentId: cond.incident_id,
            actionType: 'escalated',
            previousValue: 'Warning',
            newValue: 'Critical',
            comment: detail,
          })
        }
        await conn.execute(
          `UPDATE condition_states SET severity = 'Critical', state = 'Critical', healthy_count = 0, last_seen = ? WHERE id = ?`,
          [obsStr, cond.id],
        )
        return { action: 'escalated', state: 'Critical', incidentId: cond.incident_id }
      }

      if (cond.alert_id) {
        await conn.execute(`UPDATE alerts SET last_seen = ? WHERE id = ?`, [obsStr.slice(0, 19), cond.alert_id])
      }
      await conn.execute(
        `UPDATE condition_states SET healthy_count = 0, last_seen = ? WHERE id = ?`,
        [obsStr, cond.id],
      )
      return { action: 'deduplicated', state: cond.state, incidentId: cond.incident_id }
    }

    // Debounce before opening new alert/incident
    const nextBreach = cond.pending_breach_count + 1
    if (nextBreach < breachSamples) {
      await conn.execute(
        `UPDATE condition_states
         SET pending_breach_count = ?, healthy_count = 0, first_seen = COALESCE(first_seen, ?), last_seen = ?
         WHERE id = ?`,
        [nextBreach, obsStr, obsStr, cond.id],
      )
      return { action: 'debouncing', pendingBreachCount: nextBreach, incidentId: null }
    }

    // Check notification cooldown
    const inCooldown = cond.cooldown_until && new Date(cond.cooldown_until).getTime() > observedAt
    const alertId = `ALT-${randomBytes(3).toString('hex').toUpperCase()}`
    let incidentId = null

    if (severity === 'Critical') {
      incidentId = `MON-${randomBytes(3).toString('hex').toUpperCase()}`
      await conn.execute(
        `INSERT INTO incidents
         (id, title, source, severity, status, server_id, service_id, environment, origin, priority, assigned_team_id, created_at)
         VALUES (?, ?, ?, ?, 'Open', ?, ?, ?, 'monitor', 'P1', ?, ?)`,
        [incidentId, title, source, severity, serverId, serviceId, environment, ownerTeamId, obsStr.slice(0, 19)],
      )
      await addActivity(conn, {
        incidentId,
        actionType: 'created',
        newValue: 'Open',
        comment: detail,
      })
    }

    await conn.execute(
      `INSERT INTO alerts
       (id, type, message, source, severity, status, server_id, incident_id, service_id, rule_id, first_seen, last_seen, created_at)
       VALUES (?, ?, ?, ?, ?, 'Active', ?, ?, ?, ?, ?, ?, ?)`,
      [alertId, title, detail, source, severity, serverId, incidentId, serviceId, ruleId, obsStr.slice(0, 19), obsStr.slice(0, 19), obsStr.slice(0, 19)],
    )

    const nextCooldown = inCooldown ? cond.cooldown_until : toMysqlUtc(observedAt + notifyCooldownSeconds * 1000)
    await conn.execute(
      `UPDATE condition_states
       SET incident_id = ?, alert_id = ?, severity = ?, state = ?,
           pending_breach_count = 0, healthy_count = 0,
           first_seen = COALESCE(first_seen, ?), last_seen = ?,
           last_notified = ?, cooldown_until = ?
       WHERE id = ?`,
      [incidentId, alertId, severity, severity, obsStr, obsStr, inCooldown ? cond.last_notified : obsStr, nextCooldown, cond.id],
    )

    return { action: 'opened', state: severity, incidentId, alertId }
  })
}

let runningCycle = false
async function runServiceDetectionCycle() {
  if (runningCycle) return
  runningCycle = true
  try {
    const [services] = await pool.query('SELECT * FROM services WHERE enabled = 1')
    const [rules] = await pool.query("SELECT * FROM detection_rules WHERE enabled = 1 AND scope = 'service'")
    const errRule = rules.find(r => r.rule_key === 'http_5xx')
    const p95Rule = rules.find(r => r.rule_key === 'latency_p95')

    for (const svc of services) {
      const snap = await prometheus.getServiceSnapshot(svc.telemetry_service)
      const now = Date.now()
      const isStale = !snap.sourceAvailable

      let nextHealth = 'Healthy'
      if (isStale) {
        nextHealth = 'Unknown'
      } else if (snap.trafficStatus === 'No traffic') {
        nextHealth = svc.health_state === 'Critical' ? 'Critical' : 'Healthy'
      }

      if (errRule && snap.sourceAvailable && (snap.httpRequestCount1m ?? 0) >= errRule.min_requests && snap.httpErrorRate !== null) {
        let sev = null
        if (snap.httpErrorRate >= errRule.critical_threshold) { sev = 'Critical'; nextHealth = 'Critical' }
        else if (snap.httpErrorRate >= errRule.warning_threshold) { sev = 'Warning'; if (nextHealth !== 'Critical') nextHealth = 'Warning' }

        await evaluateCondition({
          environment: svc.environment,
          targetId: svc.id,
          ruleKey: errRule.rule_key,
          ruleId: errRule.id,
          serviceId: svc.id,
          ownerTeamId: svc.owner_team_id,
          title: `${svc.display_name} High HTTP 5xx Rate`,
          source: svc.display_name,
          severity: sev,
          detail: sev ? `5xx error rate ${(snap.httpErrorRate * 100).toFixed(2)}% over ${snap.httpRequestCount1m} reqs` : '5xx error rate normalized',
          observedAt: snap.observedAt || now,
          breachSamples: errRule.breach_samples,
          recoverySamples: errRule.recovery_samples,
          notifyCooldownSeconds: errRule.notify_cooldown_seconds,
          recoveryCooldownSeconds: errRule.recovery_cooldown_seconds,
          isStale,
        })
      }

      if (p95Rule && snap.sourceAvailable && (snap.httpRequestCount1m ?? 0) >= p95Rule.min_requests && snap.p95LatencyMs !== null) {
        let sev = null
        if (snap.p95LatencyMs >= p95Rule.critical_threshold) { sev = 'Critical'; nextHealth = 'Critical' }
        else if (snap.p95LatencyMs >= p95Rule.warning_threshold) { sev = 'Warning'; if (nextHealth !== 'Critical') nextHealth = 'Warning' }

        await evaluateCondition({
          environment: svc.environment,
          targetId: svc.id,
          ruleKey: p95Rule.rule_key,
          ruleId: p95Rule.id,
          serviceId: svc.id,
          ownerTeamId: svc.owner_team_id,
          title: `${svc.display_name} High p95 Latency`,
          source: svc.display_name,
          severity: sev,
          detail: sev ? `p95 latency ${snap.p95LatencyMs} ms` : 'p95 latency normalized',
          observedAt: snap.observedAt || now,
          breachSamples: p95Rule.breach_samples,
          recoverySamples: p95Rule.recovery_samples,
          notifyCooldownSeconds: p95Rule.notify_cooldown_seconds,
          recoveryCooldownSeconds: p95Rule.recovery_cooldown_seconds,
          isStale,
        })
      }

      await pool.query(
        `UPDATE services SET health_state = ?, last_observed_at = ? WHERE id = ?`,
        [nextHealth, snap.observedAt ? toMysqlUtc(snap.observedAt) : svc.last_observed_at, svc.id],
      )
    }
  } catch (err) {
    console.error('Service detection cycle error:', err.message)
  } finally {
    runningCycle = false
  }
}

function startServiceDetectionLoop(intervalMs = 15000) {
  const timer = setInterval(runServiceDetectionCycle, intervalMs)
  timer.unref?.()
  return timer
}

module.exports = {
  evaluateCondition,
  runServiceDetectionCycle,
  startServiceDetectionLoop,
  addActivity,
}
