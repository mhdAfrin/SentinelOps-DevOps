const { pool } = require('../config/database')

async function findByEmail(email) {
  const [rows] = await pool.query('SELECT * FROM users WHERE email = ? LIMIT 1', [email])
  return rows[0] ?? null
}

async function findById(id) {
  const [rows] = await pool.query('SELECT * FROM users WHERE id = ? LIMIT 1', [id])
  return rows[0] ?? null
}

async function findAll() {
  const [rows] = await pool.query(
    'SELECT id, name, email, role, status, last_active, created_at FROM users ORDER BY name',
  )
  return rows
}

async function create({ name, email, passwordHash, role = 'operator', status = 'Active' }) {
  const [result] = await pool.query(
    'INSERT INTO users (name, email, password, role, status) VALUES (?, ?, ?, ?, ?)',
    [name, email, passwordHash, role, status],
  )
  return findById(result.insertId)
}

async function update(id, { role, status, passwordHash }) {
  const fields = []
  const values = []
  if (role !== undefined) { fields.push('role = ?'); values.push(role) }
  if (status !== undefined) { fields.push('status = ?'); values.push(status) }
  if (passwordHash !== undefined) { fields.push('password = ?'); values.push(passwordHash) }
  if (!fields.length) return findById(id)
  values.push(id)
  await pool.query(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, values)
  return findById(id)
}

async function remove(id) {
  await pool.query('DELETE FROM users WHERE id = ?', [id])
}

async function touchLastActive(id) {
  await pool.query('UPDATE users SET last_active = NOW() WHERE id = ?', [id])
}

module.exports = { findByEmail, findById, findAll, create, update, remove, touchLastActive }
