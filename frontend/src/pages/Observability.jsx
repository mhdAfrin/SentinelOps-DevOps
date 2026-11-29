import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { api, apiErrorMessage } from '../services/api'
import PageHeader from '../components/ui/PageHeader'
import Card from '../components/ui/Card'
import EmptyState from '../components/ui/EmptyState'
import { Badge } from '../components/ui/Badge'
import { friendlyServiceName } from '../utils/serviceNames'

export default function Observability() {
  const [services, setServices] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [minutes, setMinutes] = useState(15)
  const [logsData, setLogsData] = useState(null)
  const [tracesData, setTracesData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api.get('/services?telemetry=false')
      .then(({ data }) => {
        setServices(data)
        if (data.length) setSelectedId(data[0].id)
      })
      .catch(err => setError(apiErrorMessage(err)))
  }, [])

  const loadContext = useCallback(async () => {
    if (!selectedId) return
    try {
      const [l, t] = await Promise.all([
        api.get(`/services/${selectedId}/logs?minutes=${minutes}&limit=20`),
        api.get(`/services/${selectedId}/traces?minutes=${minutes}&limit=15`),
      ])
      setLogsData(l.data)
      setTracesData(t.data)
      setError('')
    } catch (err) {
      setError(apiErrorMessage(err))
    }
  }, [selectedId, minutes])

  useEffect(() => {
    if (!selectedId) return
    let active = true
    Promise.all([
      api.get(`/services/${selectedId}/logs?minutes=${minutes}&limit=20`),
      api.get(`/services/${selectedId}/traces?minutes=${minutes}&limit=15`),
    ])
      .then(([l, t]) => {
        if (!active) return
        setLogsData(l.data)
        setTracesData(t.data)
        setError('')
      })
      .catch(err => { if (active) setError(apiErrorMessage(err)) })
    return () => { active = false }
  }, [selectedId, minutes])

  return (
    <>
      <PageHeader
        title="Logs & Traces"
        subtitle="Inspect recent distributed request traces (Jaeger) and application logs (OpenSearch) per service."
      >
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select className="select" value={selectedId} onChange={e => setSelectedId(e.target.value)}>
            {services.map(s => <option key={s.id} value={s.id}>{friendlyServiceName(s.displayName)}</option>)}
          </select>
          <select className="select" value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
            <option value={15}>Last 15 min</option>
            <option value={60}>Last 1 hour</option>
            <option value={360}>Last 6 hours</option>
          </select>
          <button className="btn" onClick={loadContext}><RefreshCw size={15} /> Refresh</button>
        </div>
      </PageHeader>

      {error && <div className="notice notice--critical">{error}</div>}

      <Card
        title="Distributed Traces"
        subtitle="End-to-end request paths across services"
        action={tracesData?.sourceUrl && (
          <a href={tracesData.sourceUrl} target="_blank" rel="noreferrer" className="btn btn--sm">
            Open in Jaeger <ExternalLink size={14} />
          </a>
        )}
        flush
      >
        {!tracesData?.available ? (
          <EmptyState title="Jaeger is not connected" hint="Start the observability stack to view distributed request traces." />
        ) : tracesData.items.length === 0 ? (
          <EmptyState title="No traces found" hint="Generate some simulated traffic and refresh." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Trace ID</th><th>Operation</th><th>Spans</th><th>Duration</th><th>Status</th></tr></thead>
              <tbody>
                {tracesData.items.map(t => (
                  <tr key={t.traceId}>
                    <td><code>{t.traceId.slice(0, 14)}…</code></td>
                    <td>{t.operation}</td>
                    <td>{t.spanCount}</td>
                    <td>{t.durationMs !== null ? `${t.durationMs} ms` : '—'}</td>
                    <td><Badge tone={t.hasError ? 'critical' : 'healthy'}>{t.hasError ? 'Error' : 'OK'}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card
        title="Application Logs"
        subtitle="Recent log entries with sensitive fields automatically redacted"
        action={logsData?.sourceUrl && (
          <a href={logsData.sourceUrl} target="_blank" rel="noreferrer" className="btn btn--sm">
            Open in OpenSearch <ExternalLink size={14} />
          </a>
        )}
        flush
      >
        {!logsData?.available ? (
          <EmptyState title="OpenSearch is not connected" hint="Start the full observability stack to search application logs." />
        ) : logsData.items.length === 0 ? (
          <EmptyState title="No logs found" hint="Try expanding the time window or selecting another service." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Time</th><th>Level</th><th>Message</th><th>Trace</th></tr></thead>
              <tbody>
                {logsData.items.map(l => (
                  <tr key={l.id}>
                    <td className="muted">{l.timestamp}</td>
                    <td><Badge tone={/err|crit|fatal/i.test(l.severity) ? 'critical' : 'muted'}>{l.severity}</Badge></td>
                    <td style={{ maxWidth: 440 }}>{String(l.body)}</td>
                    <td><code>{l.traceId ? l.traceId.slice(0, 12) : '—'}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  )
}
