import { useEffect, useState } from 'react'
import { Download, RefreshCw } from 'lucide-react'
import { api, apiErrorMessage } from '../services/api'
import PageHeader from '../components/ui/PageHeader'
import Card from '../components/ui/Card'
import StatCard from '../components/dashboard/StatCard'
import { formatMinutes } from '../utils/format'

export default function Reports() {
  const [from, setFrom] = useState(() => new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 16))
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 16))
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')

  async function loadReport() {
    try {
      const { data } = await api.get(`/reports/incidents?from=${encodeURIComponent(new Date(from).toISOString())}&to=${encodeURIComponent(new Date(to).toISOString())}`)
      setReport(data)
      setError('')
    } catch (err) {
      setError(apiErrorMessage(err))
    }
  }

  useEffect(() => {
    let active = true
    const initFrom = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()
    const initTo = new Date().toISOString()
    api.get(`/reports/incidents?from=${encodeURIComponent(initFrom)}&to=${encodeURIComponent(initTo)}`)
      .then(({ data }) => { if (active) { setReport(data); setError('') } })
      .catch(err => { if (active) setError(apiErrorMessage(err)) })
    return () => { active = false }
  }, [])

  async function downloadCsv() {
    try {
      const res = await api.get(
        `/reports/incidents?from=${encodeURIComponent(new Date(from).toISOString())}&to=${encodeURIComponent(new Date(to).toISOString())}&format=csv`,
        { responseType: 'blob' },
      )
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = 'sentinelops-incident-report.csv'
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      setError(apiErrorMessage(err))
    }
  }

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="Incident resolution speed and automated recovery success rates over a selected time window."
      >
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn" onClick={loadReport}><RefreshCw size={15} /> Refresh</button>
          <button className="btn btn--primary" onClick={downloadCsv}><Download size={15} /> Export CSV</button>
        </div>
      </PageHeader>

      {error && <div className="notice notice--critical">{error}</div>}

      <Card title="Date Range">
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
          <label className="field">
            <span>From</span>
            <div className="field__control">
              <input type="datetime-local" value={from} onChange={e => setFrom(e.target.value)} />
            </div>
          </label>
          <label className="field">
            <span>To</span>
            <div className="field__control">
              <input type="datetime-local" value={to} onChange={e => setTo(e.target.value)} />
            </div>
          </label>
        </div>
      </Card>

      {report && (
        <>
          <div className="grid">
            <div className="col-3"><StatCard label="Total Incidents" value={report.total_incidents} /></div>
            <div className="col-3"><StatCard label="Critical Incidents" value={report.critical_incidents} tone="red" /></div>
            <div className="col-3"><StatCard label="Resolved / Closed" value={report.resolved_or_closed_incidents} /></div>
            <div className="col-3">
              <StatCard
                label="Avg. Resolution Time"
                value={report.mean_resolution_time_seconds !== null ? formatMinutes(Math.round(report.mean_resolution_time_seconds / 60)) : '—'}
              />
            </div>
          </div>

          <Card title="Recovery Breakdown" subtitle={`Reporting window: ${new Date(report.window.from).toLocaleString()} – ${new Date(report.window.to).toLocaleString()} (UTC)`}>
            <dl className="details">
              <dt>Total recovery requests</dt>
              <dd>{report.recovery_attempts}</dd>
              <dt>Verified successes</dt>
              <dd>{report.verified_successful_recoveries}</dd>
              <dt>Pending / in progress</dt>
              <dd>{report.pending_verification_or_active}</dd>
              <dt>Recovery success rate</dt>
              <dd><strong>{report.action_success_rate_label}</strong></dd>
            </dl>
          </Card>
        </>
      )}
    </>
  )
}
