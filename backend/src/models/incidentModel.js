const { pool } = require('../config/database')

async function findAll() {
  const [rows] = await pool.query(
    `SELECT i.*,
            u.name AS assignee_name,
            t.name AS assigned_team_name,
            svc.display_name AS service_name,
            (SELECT COUNT(*) FROM alerts a WHERE a.incident_id = i.id) AS linked_alert_count
     FROM incidents i
     LEFT JOIN users u ON u.id = i.assigned_user
     LEFT JOIN teams t ON t.id = i.assigned_team_id
     LEFT JOIN services svc ON svc.id = i.service_id
     ORDER BY i.created_at DESC`,
  )
  return rows.map(r => ({
    ...r,
    display_status: r.status === 'Investigating' ? 'In Progress' : r.status,
  }))
}

async function findById(id) {
  const [rows] = await pool.query(
    `SELECT i.*,
            u.name AS assignee_name,
            t.name AS assigned_team_name,
            svc.display_name AS service_name
     FROM incidents i
     LEFT JOIN users u ON u.id = i.assigned_user
     LEFT JOIN teams t ON t.id = i.assigned_team_id
     LEFT JOIN services svc ON svc.id = i.service_id
     WHERE i.id = ? LIMIT 1`,
    [id],
  )
  return rows[0] ?? null
}

async function findOpenByServer(serverId) {
  const [rows] = await pool.query(
    "SELECT * FROM incidents WHERE server_id = ? AND status NOT IN ('Resolved', 'Closed') LIMIT 1",
    [serverId],
  )
  return rows[0] ?? null
}

async function nextId() {
  const [rows] = await pool.query(
    "SELECT id FROM incidents WHERE id LIKE 'INC-%' ORDER BY CAST(SUBSTRING(id, 5) AS UNSIGNED) DESC LIMIT 1",
  )
  const last = rows[0] ? Number(rows[0].id.split('-')[1]) : 1041
  return `INC-${last + 1}`
}

async function create({ id, title, source, severity, priority = 'P2', server_id, service_id, assigned_user, assigned_team_id, environment = 'lab', origin = 'manual' }) {
  await pool.query(
    `INSERT INTO incidents
     (id, title, source, severity, priority, status, server_id, service_id, assigned_user, assigned_team_id, environment, origin)
     VALUES (?, ?, ?, ?, ?, 'Open', ?, ?, ?, ?, ?, ?)`,
    [id, title, source, severity, priority, server_id ?? null, service_id ?? null, assigned_user ?? null, assigned_team_id ?? null, environment, origin],
  )
  return findById(id)
}

async function update(id, patch, expectedVersion = null) {
  const fields = []
  const values = []
  if (patch.status !== undefined) {
    fields.push('status = ?')
    values.push(patch.status)
    if (patch.status === 'Acknowledged') fields.push('acknowledged_at = COALESCE(acknowledged_at, NOW())')
    if (patch.status === 'In Progress') fields.push('in_progress_at = COALESCE(in_progress_at, NOW())')
    if (patch.status === 'Resolved') fields.push('resolved_at = COALESCE(resolved_at, NOW())')
    if (patch.status === 'Closed') fields.push('closed_at = COALESCE(closed_at, NOW())')
    if (patch.status === 'Open') fields.push('resolved_at = NULL, closed_at = NULL')
  }
  if (patch.priority !== undefined) { fields.push('priority = ?'); values.push(patch.priority) }
  if (patch.assigned_user !== undefined) { fields.push('assigned_user = ?'); values.push(patch.assigned_user) }
  if (patch.assigned_team_id !== undefined) { fields.push('assigned_team_id = ?'); values.push(patch.assigned_team_id) }
  if (patch.resolution_notes !== undefined) { fields.push('resolution_notes = ?'); values.push(patch.resolution_notes) }

  if (fields.length === 0) return true
  fields.push('version = version + 1')

  let sql = `UPDATE incidents SET ${fields.join(', ')} WHERE id = ?`
  values.push(id)
  if (expectedVersion !== null && expectedVersion !== undefined) {
    sql += ' AND version = ?'
    values.push(Number(expectedVersion))
  }
  const [result] = await pool.query(sql, values)
  return result.affectedRows > 0
}

module.exports = { findAll, findById, findOpenByServer, nextId, create, update }
