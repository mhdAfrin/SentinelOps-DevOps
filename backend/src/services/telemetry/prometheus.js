const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const TIMEOUT_MS = 3000

const ALLOWED_RANGES = {
  '5m': { seconds: 300, step: '15s' },
  '15m': { seconds: 900, step: '30s' },
  '30m': { seconds: 1800, step: '60s' },
  '1h': { seconds: 3600, step: '60s' },
  '3h': { seconds: 10800, step: '180s' },
  '6h': { seconds: 21600, step: '300s' },
  '24h': { seconds: 86400, step: '900s' },
}

function getBaseUrl() {
  return (process.env.PROMETHEUS_URL || '').trim().replace(/\/+$/, '')
}

function sanitizeServiceLabel(serviceName) {
  if (typeof serviceName !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(serviceName)) {
    throw new Error('Invalid service telemetry identifier.')
  }
  return serviceName
}

async function fetchPromJson(pathWithQuery) {
  const base = getBaseUrl()
  if (!base) {
    return { available: false, reason: 'PROMETHEUS_URL is not configured', data: null }
  }
  try {
    const res = await fetch(`${base}${pathWithQuery}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) {
      return { available: false, reason: `Prometheus HTTP ${res.status}`, data: null }
    }
    const text = await res.text()
    if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
      return { available: false, reason: 'Prometheus response exceeded size cap', data: null }
    }
    const parsed = JSON.parse(text)
    if (parsed?.status !== 'success' || !parsed?.data) {
      return { available: false, reason: parsed?.error || 'Malformed Prometheus reply', data: null }
    }
    return { available: true, reason: null, data: parsed.data }
  } catch (err) {
    return {
      available: false,
      reason: err?.name === 'TimeoutError' ? 'Prometheus timeout (3s)' : (err?.message || 'Prometheus unreachable'),
      data: null,
    }
  }
}

function extractScalarValue(promData) {
  const result = promData?.result
  if (!Array.isArray(result) || result.length === 0) return null
  const raw = result[0]?.value?.[1]
  if (raw === undefined || raw === null) return null
  const num = Number(raw)
  return Number.isFinite(num) ? num : null
}

async function instantQuery(query) {
  const encoded = encodeURIComponent(query)
  const resp = await fetchPromJson(`/api/v1/query?query=${encoded}`)
  if (!resp.available) return { available: false, value: null, observedAt: null, reason: resp.reason }
  const val = extractScalarValue(resp.data)
  if (val === null) return { available: true, value: null, observedAt: null, reason: 'No series' }
  const ts = resp.data.result[0]?.value?.[0]
  return {
    available: true,
    value: val,
    observedAt: Number.isFinite(Number(ts)) ? Math.round(Number(ts) * 1000) : Date.now(),
    reason: null,
  }
}

async function rangeQuery(query, rangeKey = '15m') {
  const cfg = ALLOWED_RANGES[rangeKey] || ALLOWED_RANGES['15m']
  const end = Math.floor(Date.now() / 1000)
  const start = end - cfg.seconds
  const qs = `query=${encodeURIComponent(query)}&start=${start}&end=${end}&step=${cfg.step}`
  const resp = await fetchPromJson(`/api/v1/query_range?${qs}`)
  if (!resp.available) return { available: false, points: [], reason: resp.reason }
  const series = resp.data?.result?.[0]?.values
  if (!Array.isArray(series) || series.length === 0) {
    return { available: true, points: [], reason: 'No series' }
  }
  const points = series
    .map(([ts, val]) => ({ ts: Math.round(Number(ts) * 1000), value: Number(val) }))
    .filter(p => Number.isFinite(p.ts) && Number.isFinite(p.value))
  return { available: true, points, reason: points.length ? null : 'No finite samples' }
}

// Server-owned metric templates (no arbitrary PromQL from clients).
function buildServiceTemplates(serviceName) {
  const svc = sanitizeServiceLabel(serviceName)
  return {
    rps: `sum(rate(http_server_request_duration_seconds_count{service_name="${svc}"}[1m])) or sum(rate(calls_total{service_name="${svc}"}[1m]))`,
    httpTotal1m: `sum(increase(http_server_request_duration_seconds_count{service_name="${svc}"}[1m]))`,
    http4xx1m: `sum(increase(http_server_request_duration_seconds_count{service_name="${svc}",http_response_status_code=~"4.."}[1m]))`,
    http5xx1m: `sum(increase(http_server_request_duration_seconds_count{service_name="${svc}",http_response_status_code=~"5.."}[1m]))`,
    grpcTotal1m: `sum(increase(rpc_server_duration_milliseconds_count{service_name="${svc}"}[1m]))`,
    grpcErr1m: `sum(increase(rpc_server_duration_milliseconds_count{service_name="${svc}",rpc_grpc_status_code!="0"}[1m]))`,
    p50Ms: `histogram_quantile(0.50, sum(rate(http_server_request_duration_seconds_bucket{service_name="${svc}"}[1m])) by (le)) * 1000`,
    p95Ms: `histogram_quantile(0.95, sum(rate(http_server_request_duration_seconds_bucket{service_name="${svc}"}[1m])) by (le)) * 1000`,
  }
}

async function getServiceSnapshot(serviceName) {
  const t = buildServiceTemplates(serviceName)
  const [rps, httpTotal, http4xx, http5xx, grpcTotal, grpcErr, p50, p95] = await Promise.all([
    instantQuery(t.rps),
    instantQuery(t.httpTotal1m),
    instantQuery(t.http4xx1m),
    instantQuery(t.http5xx1m),
    instantQuery(t.grpcTotal1m),
    instantQuery(t.grpcErr1m),
    instantQuery(t.p50Ms),
    instantQuery(t.p95Ms),
  ])

  const sourceAvailable = rps.available || httpTotal.available || p95.available
  if (!sourceAvailable) {
    return {
      sourceAvailable: false,
      reason: rps.reason || 'Prometheus unavailable',
      observedAt: null,
      rps: null,
      p50LatencyMs: null,
      p95LatencyMs: null,
      http4xxRate: null,
      httpErrorRate: null,
      httpRequestCount1m: null,
      grpcErrorRate: null,
      trafficStatus: 'Unknown',
    }
  }

  const reqCount = httpTotal.value
  let http4xxRate = null
  let httpErrorRate = null
  let trafficStatus = 'No traffic'
  if (reqCount !== null && reqCount > 0) {
    trafficStatus = reqCount >= 20 ? 'Active' : 'Low traffic'
    http4xxRate = Math.max(0, Math.min(1, (http4xx.value ?? 0) / reqCount))
    httpErrorRate = Math.max(0, Math.min(1, (http5xx.value ?? 0) / reqCount))
  }

  let grpcErrorRate = null
  if (grpcTotal.value !== null && grpcTotal.value > 0) {
    grpcErrorRate = Math.max(0, Math.min(1, (grpcErr.value ?? 0) / grpcTotal.value))
  }

  const observedAt = rps.observedAt || httpTotal.observedAt || p95.observedAt || null
  return {
    sourceAvailable: true,
    reason: null,
    observedAt,
    rps: rps.value !== null ? Math.round(rps.value * 100) / 100 : null,
    p50LatencyMs: p50.value !== null ? Math.round(p50.value * 100) / 100 : null,
    p95LatencyMs: p95.value !== null ? Math.round(p95.value * 100) / 100 : null,
    http4xxRate: http4xxRate !== null ? Math.round(http4xxRate * 10000) / 10000 : null,
    httpErrorRate: httpErrorRate !== null ? Math.round(httpErrorRate * 10000) / 10000 : null,
    httpRequestCount1m: reqCount !== null ? Math.round(reqCount) : null,
    grpcErrorRate: grpcErrorRate !== null ? Math.round(grpcErrorRate * 10000) / 10000 : null,
    trafficStatus,
  }
}

async function getServiceSeries(serviceName, metricKey, rangeKey = '15m') {
  const templates = buildServiceTemplates(serviceName)
  const map = {
    rps: { query: templates.rps, unit: 'req/s' },
    p95LatencyMs: { query: templates.p95Ms, unit: 'ms' },
    http5xx: { query: templates.http5xx1m, unit: 'errors/min' },
  }
  const selected = map[metricKey]
  if (!selected) throw new Error('Unsupported metric key')
  const result = await rangeQuery(selected.query, rangeKey)
  return { ...result, metricKey, unit: selected.unit, range: ALLOWED_RANGES[rangeKey] ? rangeKey : '15m' }
}

module.exports = {
  ALLOWED_RANGES,
  sanitizeServiceLabel,
  instantQuery,
  rangeQuery,
  getServiceSnapshot,
  getServiceSeries,
  extractScalarValue,
}
