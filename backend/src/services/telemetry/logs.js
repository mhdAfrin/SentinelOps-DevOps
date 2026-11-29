const TIMEOUT_MS = 3000
const SENSITIVE_KEYS = /password|secret|token|authorization|cookie|api[-_]?key/i

function redactObject(obj) {
  if (!obj || typeof obj !== 'object') return obj
  if (Array.isArray(obj)) return obj.map(redactObject)
  const out = {}
  for (const [k, v] of Object.entries(obj)) {
    out[k] = SENSITIVE_KEYS.test(k) ? '[REDACTED]' : redactObject(v)
  }
  return out
}

async function getServiceLogs(serviceName, { limit = 25, minutes = 15 } = {}) {
  const base = (process.env.OPENSEARCH_URL || '').trim().replace(/\/+$/, '')
  const publicUrl = (process.env.OPENSEARCH_PUBLIC_URL || base || '').trim()
  if (!base) {
    return { available: false, reason: 'OpenSearch not configured in this profile', items: [], sourceUrl: null }
  }
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 25))
  const safeMinutes = Math.max(1, Math.min(1440, Number(minutes) || 15))
  try {
    const res = await fetch(`${base}/otel-*/_search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        size: safeLimit,
        sort: [{ '@timestamp': { order: 'desc' } }],
        query: {
          bool: {
            filter: [
              { term: { 'resource.attributes.service.name.keyword': serviceName } },
              { range: { '@timestamp': { gte: `now-${safeMinutes}m` } } },
            ],
          },
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) {
      return { available: false, reason: `OpenSearch HTTP ${res.status}`, items: [], sourceUrl: publicUrl || null }
    }
    const data = await res.json()
    const hits = Array.isArray(data?.hits?.hits) ? data.hits.hits : []
    const items = hits.map(h => redactObject({
      id: h._id,
      timestamp: h._source?.['@timestamp'] || h._source?.observedTimestamp || null,
      severity: h._source?.severityText || h._source?.level || 'INFO',
      body: h._source?.body || h._source?.message || '',
      traceId: h._source?.traceId || null,
    }))
    return { available: true, reason: null, items, sourceUrl: publicUrl || null }
  } catch (err) {
    return {
      available: false,
      reason: err?.name === 'TimeoutError' ? 'OpenSearch timeout (3s)' : (err?.message || 'OpenSearch unreachable'),
      items: [],
      sourceUrl: publicUrl || null,
    }
  }
}

module.exports = { getServiceLogs, redactObject }
