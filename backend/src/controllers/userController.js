const bcrypt = require('bcrypt')
const crypto = require('node:crypto')
const userModel = require('../models/userModel')
const { VALID_ROLES, normalizeRole } = require('../middleware/authMiddleware')

async function list(req, res, next) {
  try {
    const users = await userModel.findAll()
    res.json(users.map(u => ({ ...u, role: normalizeRole(u.role) })))
  } catch (err) {
    next(err)
  }
}

async function create(req, res, next) {
  try {
    const { name, email, password, role = 'developer' } = req.body ?? {}
    if (!name?.trim() || !email?.trim()) {
      return res.status(400).json({ success: false, error: 'Name and email are both required.' })
    }
    if (!VALID_ROLES.has(role)) {
      return res.status(400).json({ success: false, error: 'Role must be admin, devops, developer, qa, or viewer.' })
    }
    if (password !== undefined && password !== '' && (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72)) {
      return res.status(400).json({ success: false, error: 'Password must be 8-72 characters.' })
    }

    const normalizedEmail = email.trim().toLowerCase()
    const existing = await userModel.findByEmail(normalizedEmail)
    if (existing) return res.status(409).json({ success: false, error: 'That email is already in use.' })

    const rawPassword = password && password.length >= 8 ? password : crypto.randomBytes(9).toString('base64url')
    const passwordHash = await bcrypt.hash(rawPassword, 10)
    const user = await userModel.create({ name: name.trim(), email: normalizedEmail, passwordHash, role })
    const { password: _pw, ...safeUser } = user
    res.status(201).json({
      ...safeUser,
      ...(password && password.length >= 8 ? {} : { generatedPassword: rawPassword }),
    })
  } catch (err) {
    next(err)
  }
}

async function update(req, res, next) {
  try {
    const { role, status, password } = req.body ?? {}
    if (role !== undefined && !VALID_ROLES.has(role)) {
      return res.status(400).json({ success: false, error: 'Role must be admin, devops, developer, qa, or viewer.' })
    }
    if (status !== undefined && !['Active', 'Inactive'].includes(status)) {
      return res.status(400).json({ success: false, error: 'Status must be Active or Inactive.' })
    }
    if (password !== undefined && (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72)) {
      return res.status(400).json({ success: false, error: 'Password must be 8-72 characters.' })
    }
    const existing = await userModel.findById(req.params.id)
    if (!existing) return res.status(404).json({ success: false, error: 'User not found.' })

    const passwordHash = password ? await bcrypt.hash(password, 10) : undefined
    const updated = await userModel.update(req.params.id, { role, status, passwordHash })
    const { password: _pw, ...safeUser } = updated
    res.json({ ...safeUser, role: normalizeRole(safeUser.role) })
  } catch (err) {
    next(err)
  }
}

async function remove(req, res, next) {
  try {
    if (String(req.user.id) === String(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Cannot delete your own signed-in account.' })
    }
    await userModel.remove(req.params.id)
    res.status(204).end()
  } catch (err) {
    next(err)
  }
}

module.exports = { list, create, update, remove }
