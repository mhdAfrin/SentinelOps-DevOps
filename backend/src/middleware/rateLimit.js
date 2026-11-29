// Lightweight in-memory sliding-window rate limiter for login and privileged endpoints.
function createRateLimiter({ windowMs = 60_000, max = 30, keyFn } = {}) {
  const hits = new Map()
  return (req, res, next) => {
    const now = Date.now()
    const key = keyFn ? keyFn(req) : `${req.ip || 'local'}:${req.baseUrl}${req.path}`
    const timestamps = (hits.get(key) || []).filter(ts => now - ts < windowMs)
    if (timestamps.length >= max) {
      return res.status(429).json({ success: false, error: 'Too many requests. Please wait before retrying.' })
    }
    timestamps.push(now)
    hits.set(key, timestamps)
    if (hits.size > 2000) {
      for (const [k, list] of hits.entries()) {
        if (!list.length || now - list[list.length - 1] >= windowMs) hits.delete(k)
      }
    }
    next()
  }
}

module.exports = { createRateLimiter }
