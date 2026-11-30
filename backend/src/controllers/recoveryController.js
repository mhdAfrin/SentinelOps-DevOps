const { randomUUID } = require('node:crypto')
const { pool } = require('../config/database')
const { addActivity } = require('../services/detectionEngine')

async function isRecoveryPaused(conn = pool) {
  const [[row]] = await conn.query(
    "SELECT control_value FROM system_controls WHERE control_key = 'recovery_paused' LIMIT 1",
  )
  return row?.control_value === 'true'
}

async function listActions(req, res, next) {
  try {
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 30))
    const offset = Math.max(0, Number(req.query.offset) || 0)
    const [rows] = await pool.query(
      `SELECT ra.*,
              rp.name AS policy_name,
              svc.display_name AS service_name,
              req_u.name AS requested_by_name,
              app_u.name AS approved_by_name
       FROM recovery_actions ra
       JOIN recovery_policies rp ON rp.id = ra.policy_id
       JOIN services svc ON svc.id = ra.service_id
       LEFT JOIN users req_u ON req_u.id = ra.requested_by
       LEFT JOIN users app_u ON app_u.id = ra.approved_by
       ORDER BY ra.created_at DESC
       LIMIT ? OFFSET ?`,
      [limit, offset],
    )
    const paused = await isRecoveryPaused()
    res.json({ items: rows, recoveryPaused: paused, limit, offset })
  } catch (err) {
    next(err)
  }
}

async function listPolicies(req, res, next) {
  try {
    const [rows] = await pool.query(
      `SELECT rp.*, svc.display_name AS service_name
       FROM recovery_policies rp
       JOIN services svc ON svc.id = rp.service_id
       ORDER BY rp.id`,
    )
    res.json({ items: rows, recoveryPaused: await isRecoveryPaused() })
  } catch (err) {
    next(err)
  }
}

async function updatePolicy(req, res, next) {
  try {
    const { approval_mode, enabled } = req.body ?? {}
    if (approval_mode !== undefined && !['manual', 'auto'].includes(approval_mode)) {
      return res.status(400).json({ success: false, error: 'approval_mode must be manual or auto.' })
    }
    const [[existing]] = await pool.query('SELECT * FROM recovery_policies WHERE id = ? LIMIT 1', [req.params.id])
    if (!existing) return res.status(404).json({ success: false, error: 'Policy not found.' })

    await pool.query(
      `UPDATE recovery_policies
       SET approval_mode = COALESCE(?, approval_mode),
           enabled = COALESCE(?, enabled)
       WHERE id = ?`,
      [approval_mode ?? null, enabled !== undefined ? (enabled ? 1 : 0) : null, req.params.id],
    )
    const [[updated]] = await pool.query('SELECT * FROM recovery_policies WHERE id = ? LIMIT 1', [req.params.id])
    res.json(updated)
  } catch (err) {
    next(err)
  }
}

async function togglePause(req, res, next) {
  try {
    const { paused } = req.body ?? {}
    if (typeof paused !== 'boolean') {
      return res.status(400).json({ success: false, error: 'paused boolean is required.' })
    }
    await pool.query(
      `INSERT INTO system_controls (control_key, control_value, updated_by)
       VALUES ('recovery_paused', ?, ?)
       ON DUPLICATE KEY UPDATE control_value = VALUES(control_value), updated_by = VALUES(updated_by)`,
      [paused ? 'true' : 'false', req.user.id],
    )
    res.json({ success: true, recoveryPaused: paused })
  } catch (err) {
    next(err)
  }
}

async function requestRecovery(req, res, next) {
  const incidentId = req.params.id
  const { policyId } = req.body ?? {}
  const idempotencyKey = (req.headers['idempotency-key'] || req.body?.idempotencyKey || '').toString().trim()

  if (!idempotencyKey || idempotencyKey.length > 96) {
    return res.status(400).json({ success: false, error: 'Idempotency-Key header (1-96 chars) is required.' })
  }
  if (!policyId) {
    return res.status(400).json({ success: false, error: 'policyId is required.' })
  }

  const conn = await pool.getConnection()
  try {
    await conn.beginTransaction()

    // Idempotent replay check
    const [[existingKey]] = await conn.query(
      'SELECT * FROM recovery_actions WHERE idempotency_key = ? LIMIT 1',
      [idempotencyKey],
    )
    if (existingKey) {
      await conn.commit()
      return res.status(200).json({ actionId: existingKey.id, correlationId: existingKey.correlation_id, status: existingKey.status, deduplicated: true })
    }

    if (await isRecoveryPaused(conn)) {
      await conn.rollback()
      return res.status(409).json({ success: false, error: 'Global recovery is paused.' })
    }

    const [[incident]] = await conn.query('SELECT * FROM incidents WHERE id = ? LIMIT 1 FOR UPDATE', [incidentId])
    if (!incident) {
      await conn.rollback()
      return res.status(404).json({ success: false, error: 'Incident not found.' })
    }

    const [[policy]] = await conn.query('SELECT * FROM recovery_policies WHERE id = ? LIMIT 1', [policyId])
    if (!policy || !policy.enabled) {
      await conn.rollback()
      return res.status(403).json({ success: false, error: 'Target or policy is not allowlisted for automated recovery.' })
    }

    // Enforce one active action per service
    const [activeForSvc] = await conn.query(
      `SELECT id FROM recovery_actions
       WHERE service_id = ? AND status IN ('PendingApproval', 'Queued', 'Claimed', 'Running', 'Verifying')
       LIMIT 1 FOR UPDATE`,
      [policy.service_id],
    )
    if (activeForSvc.length) {
      await conn.rollback()
      return res.status(409).json({ success: false, error: 'An active recovery action already exists for this service.' })
    }

    // Enforce post-action cooldown
    const [cooling] = await conn.query(
      `SELECT id, cooldown_until FROM recovery_actions
       WHERE service_id = ? AND cooldown_until > NOW(3)
       ORDER BY cooldown_until DESC LIMIT 1`,
      [policy.service_id],
    )
    if (cooling.length) {
      await conn.rollback()
      return res.status(409).json({ success: false, error: `Service is in recovery cooldown until ${cooling[0].cooldown_until}.` })
    }

    // Enforce max attempts per incident+service
    const [[attemptSummary]] = await conn.query(
      `SELECT COALESCE(SUM(attempt_count), 0) AS used_attempts
       FROM recovery_actions
       WHERE incident_id = ? AND service_id = ?`,
      [incidentId, policy.service_id],
    )
    if (Number(attemptSummary.used_attempts) >= policy.max_attempts) {
      await conn.rollback()
      return res.status(409).json({ success: false, error: `Retry limit (${policy.max_attempts}) reached for this incident and service.` })
    }

    const actionId = randomUUID()
    const correlationId = `cor-${randomUUID().slice(0, 12)}`
    const initialStatus = policy.approval_mode === 'auto' ? 'Queued' : 'PendingApproval'
    const approvedBy = policy.approval_mode === 'auto' ? req.user.id : null

    await conn.query(
      `INSERT INTO recovery_actions
       (id, incident_id, service_id, policy_id, idempotency_key, correlation_id, requested_by, approved_by, approval_mode, action_name, status, max_attempts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [actionId, incidentId, policy.service_id, policy.id, idempotencyKey, correlationId, req.user.id, approvedBy, policy.approval_mode, policy.allowed_action, initialStatus, policy.max_attempts],
    )

    await addActivity(conn, {
      incidentId,
      actorId: req.user.id,
      actorName: req.user.name,
      actionType: 'recovery_requested',
      newValue: initialStatus,
      comment: `Requested ${policy.allowed_action} via policy ${policy.id} (${correlationId})`,
    })

    await conn.commit()
    res.status(201).json({ actionId, correlationId, status: initialStatus })
  } catch (err) {
    await conn.rollback()
    next(err)
  } finally {
    conn.release()
  }
}

async function approveRecovery(req, res, next) {
  const conn = await pool.getConnection()
  try {
    await conn.beginTransaction()
    const [[action]] = await conn.query(
      'SELECT * FROM recovery_actions WHERE id = ? LIMIT 1 FOR UPDATE',
      [req.params.id],
    )
    if (!action) {
      await conn.rollback()
      return res.status(404).json({ success: false, error: 'Recovery action not found.' })
    }
    if (action.status !== 'PendingApproval') {
      await conn.rollback()
      return res.status(409).json({ success: false, error: `Cannot approve action in state '${action.status}'.` })
    }
    if (await isRecoveryPaused(conn)) {
      await conn.rollback()
      return res.status(409).json({ success: false, error: 'Global recovery is paused.' })
    }

    await conn.query(
      "UPDATE recovery_actions SET status = 'Queued', approved_by = ? WHERE id = ?",
      [req.user.id, action.id],
    )
    await addActivity(conn, {
      incidentId: action.incident_id,
      actorId: req.user.id,
      actorName: req.user.name,
      actionType: 'recovery_approved',
      previousValue: 'PendingApproval',
      newValue: 'Queued',
      comment: `Approved action ${action.id}`,
    })
    await conn.commit()
    res.json({ success: true, status: 'Queued' })
  } catch (err) {
    await conn.rollback()
    next(err)
  } finally {
    conn.release()
  }
}

async function claimWorkerAction(req, res, next) {
  const workerId = (req.body?.workerId || req.agent?.id || 'worker-1').toString().slice(0, 80)
  const conn = await pool.getConnection()
  try {
    await conn.beginTransaction()
    if (await isRecoveryPaused(conn)) {
      await conn.commit()
      return res.json({ action: null, paused: true })
    }

    const [[candidate]] = await conn.query(
      `SELECT ra.*, rp.compose_project, rp.compose_service, rp.expected_image_digest,
              rp.warmup_seconds, rp.cooldown_seconds, rp.min_retry_interval_seconds,
              svc.telemetry_service
       FROM recovery_actions ra
       JOIN recovery_policies rp ON rp.id = ra.policy_id
       JOIN services svc ON svc.id = ra.service_id
       WHERE rp.enabled = 1
         AND (
           ra.status = 'Queued'
           OR (ra.status IN ('Claimed', 'Running', 'Verifying') AND ra.lease_expires_at < NOW(3))
         )
         AND ra.attempt_count < ra.max_attempts
       ORDER BY ra.created_at ASC
       LIMIT 1 FOR UPDATE`,
    )

    if (!candidate) {
      await conn.commit()
      return res.json({ action: null })
    }

    const nextAttempt = candidate.attempt_count + 1
    await conn.query(
      `UPDATE recovery_actions
       SET status = 'Claimed',
           lease_owner = ?,
           lease_expires_at = DATE_ADD(NOW(3), INTERVAL 90 SECOND),
           attempt_count = ?,
           started_at = COALESCE(started_at, NOW(3))
       WHERE id = ?`,
      [workerId, nextAttempt, candidate.id],
    )

    await addActivity(conn, {
      incidentId: candidate.incident_id,
      actorName: `Recovery Worker (${workerId})`,
      actionType: 'recovery_claimed',
      previousValue: candidate.status,
      newValue: 'Claimed',
      comment: `Attempt ${nextAttempt}/${candidate.max_attempts}`,
    })

    await conn.commit()
    res.json({
      action: {
        id: candidate.id,
        incidentId: candidate.incident_id,
        serviceId: candidate.service_id,
        telemetryService: candidate.telemetry_service,
        actionName: candidate.action_name,
        composeProject: candidate.compose_project,
        composeService: candidate.compose_service,
        expectedImageDigest: candidate.expected_image_digest,
        warmupSeconds: candidate.warmup_seconds,
        cooldownSeconds: candidate.cooldown_seconds,
        attemptCount: nextAttempt,
        maxAttempts: candidate.max_attempts,
        reconcilePrevious: candidate.status !== 'Queued',
      },
    })
  } catch (err) {
    await conn.rollback()
    next(err)
  } finally {
    conn.release()
  }
}

async function reportWorkerResult(req, res, next) {
  const { workerId, processStarted, businessVerified, containerIdentity, summary, evidence, retryable = true } = req.body ?? {}
  const conn = await pool.getConnection()
  try {
    await conn.beginTransaction()
    const [[action]] = await conn.query(
      `SELECT ra.*, rp.cooldown_seconds
       FROM recovery_actions ra
       JOIN recovery_policies rp ON rp.id = ra.policy_id
       WHERE ra.id = ? LIMIT 1 FOR UPDATE`,
      [req.params.id],
    )
    if (!action) {
      await conn.rollback()
      return res.status(404).json({ success: false, error: 'Action not found.' })
    }
    if (['Succeeded', 'Failed', 'Escalated'].includes(action.status)) {
      await conn.commit()
      return res.json({ success: true, status: action.status, idempotent: true })
    }
    if (action.lease_owner && workerId && action.lease_owner !== workerId) {
      await conn.rollback()
      return res.status(409).json({ success: false, error: 'Lease belongs to another worker.' })
    }

    let nextStatus = 'Succeeded'
    if (!businessVerified) {
      if (retryable && action.attempt_count < action.max_attempts) {
        nextStatus = 'Queued'
      } else {
        nextStatus = 'Escalated'
      }
    }

    const isTerminal = ['Succeeded', 'Failed', 'Escalated'].includes(nextStatus)
    await conn.query(
      `UPDATE recovery_actions
       SET status = ?,
           lease_owner = NULL,
           lease_expires_at = NULL,
           container_identity = COALESCE(?, container_identity),
           process_started = ?,
           business_verified = ?,
           result_summary = ?,
           verification_evidence = ?,
           finished_at = IF(?, NOW(3), finished_at),
           cooldown_until = IF(?, DATE_ADD(NOW(3), INTERVAL ? SECOND), cooldown_until)
       WHERE id = ?`,
      [
        nextStatus,
        containerIdentity ? String(containerIdentity).slice(0, 128) : null,
        processStarted ? 1 : 0,
        businessVerified ? 1 : 0,
        summary ? String(summary).slice(0, 500) : null,
        evidence ? JSON.stringify(evidence) : null,
        isTerminal ? 1 : 0,
        isTerminal ? 1 : 0,
        action.cooldown_seconds || 300,
        action.id,
      ],
    )

    await addActivity(conn, {
      incidentId: action.incident_id,
      actorName: `Recovery Worker (${workerId || 'host'})`,
      actionType: nextStatus === 'Succeeded' ? 'recovery_verified' : (nextStatus === 'Escalated' ? 'recovery_escalated' : 'recovery_retry_queued'),
      previousValue: action.status,
      newValue: nextStatus,
      comment: summary || null,
    })

    await conn.commit()
    res.json({ success: true, status: nextStatus })
  } catch (err) {
    await conn.rollback()
    next(err)
  } finally {
    conn.release()
  }
}

module.exports = {
  listActions,
  listPolicies,
  updatePolicy,
  togglePause,
  requestRecovery,
  approveRecovery,
  claimWorkerAction,
  reportWorkerResult,
}
