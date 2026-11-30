const { pool } = require('../config/database')

function parseUtcRange(fromStr, toStr) {
  const now = new Date()
  const to = toStr ? new Date(toStr) : now
  const from = fromStr ? new Date(fromStr) : new Date(to.getTime() - 7 * 24 * 3600 * 1000)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    throw new Error('Invalid UTC date range.')
  }
  return {
    fromIso: from.toISOString(),
    toIso: to.toISOString(),
    fromSql: from.toISOString().slice(0, 19).replace('T', ' '),
    toSql: to.toISOString().slice(0, 19).replace('T', ' '),
  }
}

async function getIncidentReport(req, res, next) {
  try {
    let range
    try {
      range = parseUtcRange(req.query.from, req.query.to)
    } catch (err) {
      return res.status(400).json({ success: false, error: err.message })
    }

    const [[incStats]] = await pool.query(
      `SELECT
         COUNT(*) AS total_incidents,
         SUM(CASE WHEN severity = 'Critical' THEN 1 ELSE 0 END) AS critical_incidents,
         SUM(CASE WHEN status IN ('Resolved', 'Closed') THEN 1 ELSE 0 END) AS resolved_or_closed_incidents,
         AVG(CASE WHEN resolved_at IS NOT NULL THEN TIMESTAMPDIFF(SECOND, created_at, resolved_at) ELSE NULL END) AS mean_resolution_seconds
       FROM incidents
       WHERE created_at >= ? AND created_at <= ?`,
      [range.fromSql, range.toSql],
    )

    const [[recStats]] = await pool.query(
      `SELECT
         COUNT(*) AS total_recovery_requests,
         SUM(CASE WHEN status IN ('Succeeded', 'Failed', 'Escalated') THEN 1 ELSE 0 END) AS terminal_attempted_recoveries,
         SUM(CASE WHEN status = 'Succeeded' AND business_verified = 1 THEN 1 ELSE 0 END) AS verified_successful_recoveries,
         SUM(CASE WHEN status IN ('PendingApproval', 'Queued', 'Claimed', 'Running', 'Verifying') THEN 1 ELSE 0 END) AS pending_verification_or_active
       FROM recovery_actions
       WHERE created_at >= ? AND created_at <= ?`,
      [range.fromSql, range.toSql],
    )

    const terminalAttempts = Number(recStats.terminal_attempted_recoveries || 0)
    const verifiedSuccess = Number(recStats.verified_successful_recoveries || 0)
    const actionSuccessRate = terminalAttempts > 0
      ? Math.round((verifiedSuccess / terminalAttempts) * 10000) / 100
      : null

    const summary = {
      timezone: 'UTC',
      window: { from: range.fromIso, to: range.toIso },
      population: 'All incidents created within the selected UTC window and recovery actions requested in that window.',
      definitions: {
        mean_resolution_time_seconds: 'Average (resolved_at - created_at) in seconds among resolved incidents in window',
        action_success_rate_percent: 'verified_successful_recoveries / terminal_attempted_recoveries * 100 (null / No attempts if denominator is 0)',
      },
      total_incidents: Number(incStats.total_incidents || 0),
      critical_incidents: Number(incStats.critical_incidents || 0),
      resolved_or_closed_incidents: Number(incStats.resolved_or_closed_incidents || 0),
      mean_resolution_time_seconds: incStats.mean_resolution_seconds !== null ? Math.round(Number(incStats.mean_resolution_seconds)) : null,
      recovery_attempts: Number(recStats.total_recovery_requests || 0),
      terminal_attempted_recoveries: terminalAttempts,
      verified_successful_recoveries: verifiedSuccess,
      pending_verification_or_active: Number(recStats.pending_verification_or_active || 0),
      action_success_rate_percent: actionSuccessRate,
      action_success_rate_label: actionSuccessRate === null ? 'No attempts' : `${actionSuccessRate}%`,
    }

    if (req.query.format === 'csv') {
      const headers = [
        'timezone', 'window_from', 'window_to',
        'total_incidents', 'critical_incidents', 'resolved_or_closed_incidents',
        'mean_resolution_time_seconds', 'recovery_attempts', 'terminal_attempted_recoveries',
        'verified_successful_recoveries', 'pending_verification_or_active', 'action_success_rate_label',
      ]
      const row = [
        summary.timezone, summary.window.from, summary.window.to,
        summary.total_incidents, summary.critical_incidents, summary.resolved_or_closed_incidents,
        summary.mean_resolution_time_seconds ?? 'N/A', summary.recovery_attempts, summary.terminal_attempted_recoveries,
        summary.verified_successful_recoveries, summary.pending_verification_or_active, summary.action_success_rate_label,
      ]
      const csv = `${headers.join(',')}\n${row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')}\n`
      res.setHeader('Content-Type', 'text/csv; charset=utf-8')
      res.setHeader('Content-Disposition', 'attachment; filename="sentinelops-incident-report.csv"')
      return res.send(csv)
    }

    res.json(summary)
  } catch (err) {
    next(err)
  }
}

module.exports = { getIncidentReport, parseUtcRange }
