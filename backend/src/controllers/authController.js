const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')
const userModel = require('../models/userModel')
const { normalizeRole } = require('../middleware/authMiddleware')

async function login(req, res, next) {
  try {
    const { email, password } = req.body ?? {}
    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
      return res.status(400).json({ success: false, error: 'Email and password are required.' })
    }

    const user = await userModel.findByEmail(email.trim().toLowerCase())
    if (!user) return res.status(401).json({ success: false, error: 'Email or password is incorrect.' })

    const match = await bcrypt.compare(password, user.password)
    if (!match) return res.status(401).json({ success: false, error: 'Email or password is incorrect.' })

    if (user.status !== 'Active') {
      return res.status(403).json({ success: false, error: 'Account is inactive. Contact an administrator.' })
    }

    const role = normalizeRole(user.role)
    const token = jwt.sign(
      { id: user.id, name: user.name, email: user.email, role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN ?? '8h' },
    )
    await userModel.touchLastActive(user.id)

    res.json({
      success: true,
      token,
      user: { id: user.id, name: user.name, email: user.email, role, status: user.status },
    })
  } catch (err) {
    next(err)
  }
}

async function me(req, res) {
  res.json({ success: true, user: req.user })
}

module.exports = { login, me }
