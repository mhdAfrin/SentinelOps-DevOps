const { pool } = require('../config/database')

async function list(req, res, next) {
  try {
    const [teams] = await pool.query('SELECT * FROM teams ORDER BY name')
    const [members] = await pool.query(`
      SELECT tm.team_id, tm.user_id, tm.is_lead, u.name, u.email, u.role, u.status
      FROM team_members tm
      JOIN users u ON u.id = tm.user_id
      ORDER BY u.name
    `)
    const byTeam = new Map()
    for (const m of members) {
      if (!byTeam.has(m.team_id)) byTeam.set(m.team_id, [])
      byTeam.get(m.team_id).push(m)
    }
    res.json(teams.map(t => ({ ...t, members: byTeam.get(t.id) || [] })))
  } catch (err) {
    next(err)
  }
}

async function upsert(req, res, next) {
  try {
    const { name, description, memberIds } = req.body ?? {}
    if (!name?.trim()) return res.status(400).json({ success: false, error: 'Team name is required.' })

    await pool.query(
      `INSERT INTO teams (name, description) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE description = COALESCE(VALUES(description), description)`,
      [name.trim(), description?.trim() || null],
    )
    const [[team]] = await pool.query('SELECT * FROM teams WHERE name = ? LIMIT 1', [name.trim()])

    if (Array.isArray(memberIds)) {
      await pool.query('DELETE FROM team_members WHERE team_id = ?', [team.id])
      for (const uid of memberIds) {
        if (Number.isInteger(Number(uid))) {
          await pool.query('INSERT IGNORE INTO team_members (team_id, user_id) VALUES (?, ?)', [team.id, Number(uid)])
        }
      }
    }
    res.status(201).json(team)
  } catch (err) {
    next(err)
  }
}

module.exports = { list, upsert }
