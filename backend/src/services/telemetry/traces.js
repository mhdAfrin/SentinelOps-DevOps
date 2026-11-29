const TIMEOUT_MS = 3000

async function getServiceTraces(serviceName, { limit = 20, minutes = 15 } = {}) {
  const base = (process.env.JAEGER_URL || '').trim().replace(/\/+$/, '')
  const publicUrl = (process.env.JAEGER_PUBLIC_URL || base || '').trim()
  if (!base) {
    return { available: false, reason: 'Jaeger not configured in this profile', items: [], sourceUrl: null }
  }
  const safeLimit = Math.max(1, Math.min(50, Number(limit) || 20))
  const safeMinutes = Math.max(1, Math.min(1440, Number(minutes) || 15))
  const lookbackUs = safeMinutes * 60 * 1_000_000
  const endUs = Date.now() * 1000
  const startUs = endUs - lookbackUs
  try {
    const qs = `service=${encodeURIComponent(serviceName)}&limit=${safeLimit}&start=${startUs}&end=${endUs}`
    const res = await fetch(`${base}/api/traces?${qs}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) {
      return { available: false, reason: `Jaeger HTTP ${res.status}`, items: [], sourceUrl: publicUrl || null }
    }
    const body = await res.json()
    const traces = Array.isArray(body?.data) ? body.data : []
    const items = traces.map(t => {
      const spans = Array.isArray(t.spans) ? t.spans : []
      const root = spans[0] || {}
      const hasError = spans.some(s =>
        Array.isArray(s.tags) && s.tags.some(tag => tag.key === 'error' && tag.value === true),
      )
      return {
        traceId: t.traceID,
        operation: root.operationName || 'unknown',
        spanCount: spans.length,
        durationMs: root.duration ? Math.round((root.duration / 1000) * 100) / 100 : null,
        hasError,
        startTimeMs: root.startTime ? Math.round(root.startTime / 1000) : null,
        traceUrl: publicUrl ? `${publicUrl}/trace/${encodeURIComponent(t.traceID)}` : null,
      }
    })
    return {
      available: true,
      reason: null,
      items,
      sourceUrl: publicUrl ? `${publicUrl}/search?service=${encodeURIComponent(serviceName)}` : null,
    }
  } catch (err) {
    return {
      available: false,
      reason: err?.name === 'TimeoutError' ? 'Jaeger timeout (3s)' : (err?.message || 'Jaeger unreachable'),
      items: [],
      sourceUrl: publicUrl || null,
    }
  }
}

module.exports = { getServiceTraces }
