const { describe, it } = require('node:test')
const assert = require('node:assert/strict')

const prometheus = require('../src/services/telemetry/prometheus')
const { redactObject } = require('../src/services/telemetry/logs')
const { createRateLimiter } = require('../src/middleware/rateLimit')
const { hashToken } = require('../src/middleware/agentAuth')
const { parseUtcRange } = require('../src/controllers/reportController')
const { normalizeRole } = require('../src/middleware/authMiddleware')

describe('Prometheus Adapter Safety', () => {
  it('rejects invalid service label characters', () => {
    assert.throws(() => prometheus.sanitizeServiceLabel('payment"; drop'), /Invalid service telemetry identifier/)
    assert.equal(prometheus.sanitizeServiceLabel('frontend-proxy'), 'frontend-proxy')
  })

  it('returns null (not 0) for missing or non-finite scalar values', () => {
    assert.equal(prometheus.extractScalarValue({ result: [] }), null)
    assert.equal(prometheus.extractScalarValue({ result: [{ value: [1700000000, 'NaN'] }] }), null)
    assert.equal(prometheus.extractScalarValue({ result: [{ value: [1700000000, '12.5'] }] }), 12.5)
  })

  it('returns unavailable Unknown snapshot when PROMETHEUS_URL is unset', async () => {
    const prev = process.env.PROMETHEUS_URL
    delete process.env.PROMETHEUS_URL
    const snap = await prometheus.getServiceSnapshot('payment')
    assert.equal(snap.sourceAvailable, false)
    assert.equal(snap.trafficStatus, 'Unknown')
    assert.equal(snap.rps, null)
    if (prev !== undefined) process.env.PROMETHEUS_URL = prev
  })
})

describe('Security, Redaction & RBAC', () => {
  it('redacts sensitive log attributes recursively', () => {
    const clean = redactObject({ message: 'ok', headers: { authorization: 'Bearer secret', cookie: 'abc' } })
    assert.equal(clean.message, 'ok')
    assert.equal(clean.headers.authorization, '[REDACTED]')
    assert.equal(clean.headers.cookie, '[REDACTED]')
  })

  it('normalizes legacy DevOps Engineer role to devops', () => {
    assert.equal(normalizeRole('DevOps Engineer'), 'devops')
    assert.equal(normalizeRole('operator'), 'devops')
    assert.equal(normalizeRole('admin'), 'admin')
    assert.equal(normalizeRole('developer'), 'developer')
    assert.equal(normalizeRole('qa'), 'qa')
    assert.equal(normalizeRole('unknown'), 'viewer')
  })

  it('produces deterministic SHA-256 token hashes', () => {
    const h1 = hashToken('a'.repeat(32))
    const h2 = hashToken('a'.repeat(32))
    assert.equal(h1.length, 64)
    assert.equal(h1, h2)
  })

  it('enforces sliding-window rate limit', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 2, keyFn: () => 'test-key' })
    let nextCalls = 0
    const res = {
      statusCode: 200,
      status(c) { this.statusCode = c; return this },
      json() { return this },
    }
    limiter({ ip: '1.2.3.4' }, res, () => { nextCalls++ })
    limiter({ ip: '1.2.3.4' }, res, () => { nextCalls++ })
    limiter({ ip: '1.2.3.4' }, res, () => { nextCalls++ })
    assert.equal(nextCalls, 2)
    assert.equal(res.statusCode, 429)
  })
})

describe('Reporting UTC Range Validation', () => {
  it('parses valid UTC ranges and rejects inverted ranges', () => {
    const r = parseUtcRange('2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z')
    assert.equal(r.fromIso, '2026-11-01T00:00:00.000Z')
    assert.throws(() => parseUtcRange('2026-11-05T00:00:00Z', '2026-11-01T00:00:00Z'), /Invalid UTC date range/)
  })
})
