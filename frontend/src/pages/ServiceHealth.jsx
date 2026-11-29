import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts'
import { api, apiErrorMessage } from '../services/api'
import PageHeader from '../components/ui/PageHeader'
import Card from '../components/ui/Card'
import SearchBox from '../components/ui/SearchBox'
import { Badge } from '../components/ui/Badge'
import { friendlyServiceName } from '../utils/serviceNames'

const STATE_TONE = {
  Healthy: 'healthy',
  Warning: 'warning',
  Critical: 'critical',
  Unknown: 'muted',
}

export default function ServiceHealth() {
  const [services, setServices] = useState([])
  const [q, setQ] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [metricKey, setMetricKey] = useState('rps')
  const [rangeKey, setRangeKey] = useState('15m')
  const [series, setSeries] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadServices = useCallback(async () => {
    try {
      setLoading(true)
      const { data } = await api.get('/services?telemetry=true')
      setServices(data)
      setSelectedId(prev => prev || data[0]?.id || '')
      setError('')
    } catch (err) {
      setError(apiErrorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    api.get('/services?telemetry=true')
      .then(({ data }) => {
        if (!active) return
        setServices(data)
        setSelectedId(prev => prev || data[0]?.id || '')
        setError('')
      })
      .catch(err => { if (active) setError(apiErrorMessage(err)) })
      .finally(() => { if (active) setLoading(false) })
    const timer = setInterval(loadServices, 15000)
    return () => { active = false; clearInterval(timer) }
  }, [loadServices])

  useEffect(() => {
    if (!selectedId) return
    api.get(`/services/${selectedId}/metrics?metric=${metricKey}&range=${rangeKey}`)
      .then(({ data }) => setSeries(data))
      .catch(() => setSeries(null))
  }, [selectedId, metricKey, rangeKey])

  const filtered = services.filter(s =>
    `${friendlyServiceName(s.displayName)} ${s.displayName} ${s.ownerTeamName}`.toLowerCase().includes(q.toLowerCase()),
  )
  const selected = services.find(s => s.id === selectedId)

  return (
    <>
      <PageHeader
        title="Service Health"
        subtitle="Real-time status, response speed, and error rates for every microservice in the demo store."
      >
        <button className="btn btn--primary" onClick={loadServices} disabled={loading}>
          <RefreshCw size={15} /> {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </PageHeader>

      {error && <div className="notice notice--critical">{error}</div>}

      <Card flush>
        <div className="toolbar">
          <span className="muted">
            {services.length} store services (traffic from simulated users)
          </span>
          <SearchBox value={q} onChange={setQ} placeholder="Search services or teams" />
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Service</th>
                <th>Team</th>
                <th>Status</th>
                <th>Requests/sec</th>
                <th>Latency (p50 / p95)</th>
                <th>Errors (4xx / 5xx)</th>
                <th>Last Seen</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(svc => {
                const t = svc.telemetry
                const isSelected = svc.id === selectedId
                return (
                  <tr
                    key={svc.id}
                    onClick={() => setSelectedId(svc.id)}
                    style={{ cursor: 'pointer', background: isSelected ? 'var(--primary-soft)' : undefined }}
                  >
                    <td>
                      <div className="cell-stack">
                        <strong>{friendlyServiceName(svc.displayName)}</strong>
                        <span>{svc.protocol}</span>
                      </div>
                    </td>
                    <td>{svc.ownerTeamName}</td>
                    <td>
                      <Badge tone={STATE_TONE[svc.healthState] || 'muted'}>
                        {svc.healthState === 'Unknown' ? 'Not connected' : svc.healthState}
                      </Badge>
                    </td>
                    <td>{t?.rps !== null && t?.rps !== undefined ? `${t.rps} req/s` : '—'}</td>
                    <td>
                      {t?.p95LatencyMs !== null && t?.p95LatencyMs !== undefined
                        ? `${t.p50LatencyMs ?? '—'} / ${t.p95LatencyMs} ms`
                        : '—'}
                    </td>
                    <td>
                      {t?.trafficStatus === 'No traffic'
                        ? 'Idle'
                        : (t?.httpErrorRate !== null && t?.httpErrorRate !== undefined
                            ? `${((t.http4xxRate ?? 0) * 100).toFixed(1)}% / ${(t.httpErrorRate * 100).toFixed(2)}%`
                            : '—')}
                    </td>
                    <td className="muted">
                      {svc.ageSeconds !== null ? `${svc.ageSeconds}s ago` : 'Waiting'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {selected && (
        <Card
          title={`Metrics: ${friendlyServiceName(selected.displayName)}`}
          subtitle={selected.dependencies?.length ? `Depends on: ${selected.dependencies.map(d => friendlyServiceName(d.replace(/^otel-/, ''))).join(', ')}` : 'No downstream dependencies'}
          action={
            <div style={{ display: 'flex', gap: 8 }}>
              <select className="select" value={metricKey} onChange={e => setMetricKey(e.target.value)}>
                <option value="rps">Requests per second</option>
                <option value="p95LatencyMs">p95 Latency (ms)</option>
                <option value="http5xx">Server Errors (5xx/min)</option>
              </select>
              <select className="select" value={rangeKey} onChange={e => setRangeKey(e.target.value)}>
                <option value="5m">Last 5m</option>
                <option value="15m">Last 15m</option>
                <option value="1h">Last 1h</option>
                <option value="6h">Last 6h</option>
              </select>
            </div>
          }
        >
          {series?.available && series.points?.length > 0 ? (
            <div style={{ width: '100%', height: 240 }}>
              <ResponsiveContainer>
                <LineChart data={series.points.map(p => ({ ...p, time: new Date(p.ts).toLocaleTimeString() }))}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                  <XAxis dataKey="time" />
                  <YAxis />
                  <Tooltip />
                  <Line type="monotone" dataKey="value" name={series.unit} stroke="#2563eb" dot={series.points.length < 3} strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="muted">No live chart data yet — start Prometheus and the demo store to view trends.</p>
          )}
        </Card>
      )}
    </>
  )
}
