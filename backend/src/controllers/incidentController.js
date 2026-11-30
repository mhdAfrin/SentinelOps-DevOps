const { pool } = require('../config/database')
const incidentModel = require('../models/incidentModel')
const { addActivity } = require('../services/detectionEngine')

const ALLOWED_STATUSES = ['Open', 'Acknowledged', 'In Progress', 'Investigating', 'Resolved', 'Closed']
const ALLOWED_PRIORITIES = ['P1', 'P2', 'P3', 'P4']

async function list(req, res, next) {
  try {
    res.json(await incidentModel.findAll())
  } catch (err) {
    next(err)
  }
}

async function create(req, res, next) {
  try {
    const { title, source, severity, priority = 'P2', server_id, service_id, assigned_user, assigned_team_id, environment = 'lab' } = req.body ?? {}
    if (!title?.trim() || !source?.trim() || !severity?.trim()) {
      return res.status(400).json({ success: false, error: 'title, source and severity are required.' })
    }
    if (!ALLOWED_PRIORITIES.includes(priority)) {
      return res.status(400).json({ success: false, error: 'priority must be P1, P2, P3, or P4.' })
    }

    let resolvedTeamId = assigned_team_id ?? null
    if (!resolvedTeamId && service_id) {
      const [[svc]] = await pool.query('SELECT owner_team_id FROM services WHERE id = ? LIMIT 1', [service_id])
      if (svc?.owner_team_id) resolvedTeamId = svc.owner_team_id
    }

    if (assigned_user !== undefined && assigned_user !== null) {
      const [[u]] = await pool.query("SELECT id, status FROM users WHERE id = ? LIMIT 1", [assigned_user])
      if (!u || u.status !== 'Active') {
        return res.status(400).json({ success: false, error: 'Assigned user must be an active member.' })
      }
    }

    const id = await incidentModel.nextId()
    const incident = await incidentModel.create({
      id,
      title: title.trim(),
      source: source.trim(),
      severity: severity.trim(),
      priority,
      server_id,
      service_id,
      assigned_user,
      assigned_team_id: resolvedTeamId,
      environment,
      origin: 'manual',
    })
    await addActivity(pool, {
      incidentId: id,
      actorId: req.user?.id || null,
      actorName: req.user?.name || 'System',
      actionType: 'created',
      newValue: 'Open',
      comment: `Incident created (${priority}, ${severity})`,
    })
    res.status(201).json(incident)
  } catch (err) {
    next(err)
  }
}

async function update(req, res, next) {
  try {
    let { status, priority, assigned_user, assigned_team_id, resolution_notes, version, reason } = req.body ?? {}
    if (status === 'Investigating') status = 'In Progress'

    if (status !== undefined && !ALLOWED_STATUSES.includes(status)) {
      return res.status(400).json({ success: false, error: `status must be one of ${ALLOWED_STATUSES.join(', ')}` })
    }
    if (priority !== undefined && !ALLOWED_PRIORITIES.includes(priority)) {
      return res.status(400).json({ success: false, error: 'priority must be P1, P2, P3, or P4.' })
    }

    const incident = await incidentModel.findById(req.params.id)
    if (!incident) return res.status(404).json({ success: false, error: `No incident "${req.params.id}".` })

    // Guard active-user assignment
    if (assigned_user !== undefined && assigned_user !== null && assigned_user !== '') {
      const [[u]] = await pool.query('SELECT id, name, status FROM users WHERE id = ? LIMIT 1', [assigned_user])
      if (!u) return res.status(404).json({ success: false, error: 'Assigned user not found.' })
      if (u.status !== 'Active') {
        return res.status(400).json({ success: false, error: 'Cannot assign an inactive user.' })
      }
    }

    // Monitor-origin incidents cannot be manually marked Resolved while active condition is unhealthy
    if (incident.origin === 'monitor' && status === 'Resolved' && incident.status !== 'Resolved') {
      const [activeConds] = await pool.query(
        'SELECT 1 FROM condition_states WHERE incident_id = ? LIMIT 1',
        [incident.id],
      )
      const [legacyConds] = await pool.query(
        'SELECT 1 FROM monitor_conditions WHERE incident_id = ? LIMIT 1',
        [incident.id],
      )
      if (activeConds.length || legacyConds.length) {
        return res.status(409).json({
          success: false,
          error: 'Active monitoring incidents resolve after confirmed recovery checks.',
        })
      }
    }

    const ok = await incidentModel.update(
      req.params.id,
      {
        status,
        priority,
        assigned_user: assigned_user === '' ? null : assigned_user,
        assigned_team_id: assigned_team_id === '' ? null : assigned_team_id,
        resolution_notes,
      },
      version,
    )
    if (!ok) {
      return res.status(409).json({ success: false, error: 'Incident was updated by another user (stale version). Refresh and retry.' })
    }

    const actorId = req.user?.id || null
    const actorName = req.user?.name || 'System'
    if (status !== undefined && status !== incident.status) {
      const isReopen = ['Resolved', 'Closed'].includes(incident.status) && ['Open', 'Acknowledged', 'In Progress'].includes(status)
      await addActivity(pool, {
        incidentId: incident.id,
        actorId,
        actorName,
        actionType: isReopen ? 'reopened' : 'status_changed',
        previousValue: incident.status,
        newValue: status,
        comment: reason || resolution_notes || null,
      })
    }
    if (assigned_team_id !== undefined && String(assigned_team_id) !== String(incident.assigned_team_id)) {
      await addActivity(pool, {
        incidentId: incident.id,
        actorId,
        actorName,
        actionType: 'team_assigned',
        previousValue: incident.assigned_team_id ? String(incident.assigned_team_id) : 'Unassigned',
        newValue: assigned_team_id ? String(assigned_team_id) : 'Unassigned',
        comment: reason || null,
      })
    }
    if (assigned_user !== undefined && String(assigned_user) !== String(incident.assigned_user)) {
      await addActivity(pool, {
        incidentId: incident.id,
        actorId,
        actorName,
        actionType: 'member_assigned',
        previousValue: incident.assigned_user ? String(incident.assigned_user) : 'Unassigned',
        newValue: assigned_user ? String(assigned_user) : 'Unassigned',
        comment: reason || null,
      })
    }
    if (resolution_notes !== undefined && resolution_notes !== incident.resolution_notes) {
      await addActivity(pool, {
        incidentId: incident.id,
        actorId,
        actorName,
        actionType: 'resolution_note',
        newValue: resolution_notes.slice(0, 200),
      })
    }

    res.json({ success: true, incident: await incidentModel.findById(req.params.id) })
  } catch (err) {
    next(err)
  }
}

async function addComment(req, res, next) {
  try {
    const { comment } = req.body ?? {}
    if (typeof comment !== 'string' || !comment.trim() || comment.length > 2000) {
      return res.status(400).json({ success: false, error: 'Comment must be 1-2000 characters of plain text.' })
    }
    const incident = await incidentModel.findById(req.params.id)
    if (!incident) return res.status(404).json({ success: false, error: 'Incident not found.' })

    await addActivity(pool, {
      incidentId: incident.id,
      actorId: req.user.id,
      actorName: req.user.name,
      actionType: 'comment',
      comment: comment.trim(),
    })
    res.status(201).json({ success: true })
  } catch (err) {
    next(err)
  }
}

async function getActivity(req, res, next) {
  try {
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50))
    const offset = Math.max(0, Number(req.query.offset) || 0)
    const [rows] = await pool.query(
      `SELECT * FROM incident_activity
       WHERE incident_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT ? OFFSET ?`,
      [req.params.id, limit, offset],
    )
    res.json({ items: rows, limit, offset })
  } catch (err) {
    next(err)
  }
}

module.exports = { list, create, update, addComment, getActivity }
