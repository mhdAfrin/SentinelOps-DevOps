import { useCallback, useEffect, useState } from 'react'
import { PauseCircle, PlayCircle, RefreshCw, ShieldCheck } from 'lucide-react'
import { api, apiErrorMessage } from '../services/api'
import { useAuth } from '../context/AuthContext'
import PageHeader from '../components/ui/PageHeader'
import Card from '../components/ui/Card'
import EmptyState from '../components/ui/EmptyState'
import { Badge } from '../components/ui/Badge'
import { friendlyRecoveryStatus, friendlyServiceName } from '../utils/serviceNames'

const STATUS_TONE = {
  Succeeded: 'healthy',
  Queued: 'muted',
  PendingApproval: 'warning',
  Claimed: 'muted',
  Running: 'muted',
  Verifying: 'muted',
  Failed: 'critical',
  Escalated: 'critical',
}

export default function Recovery() {
  const { user } = useAuth()
  const [actions, setActions] = useState([])
  const [policies, setPolicies] = useState([])
  const [paused, setPaused] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const canOperate = ['admin', 'devops'].includes(user?.role)
  const isAdmin = user?.role === 'admin'

  const loadAll = useCallback(async () => {
    try {
      const [actRes, polRes] = await Promise.all([
        api.get('/recoveries'),
        api.get('/recoveries/policies'),
      ])
      setActions(actRes.data.items || [])
      setPaused(Boolean(actRes.data.recoveryPaused))
      setPolicies(polRes.data.items || [])
      setError('')
    } catch (err) {
      setError(apiErrorMessage(err))
    }
  }, [])

  useEffect(() => {
    let active = true
    Promise.all([api.get('/recoveries'), api.get('/recoveries/policies')])
      .then(([actRes, polRes]) => {
        if (!active) return
        setActions(actRes.data.items || [])
        setPaused(Boolean(actRes.data.recoveryPaused))
        setPolicies(polRes.data.items || [])
        setError('')
      })
      .catch(err => { if (active) setError(apiErrorMessage(err)) })
    const t = setInterval(loadAll, 8000)
    return () => { active = false; clearInterval(t) }
  }, [loadAll])

  async function handlePauseToggle() {
    try {
      setBusy(true)
      await api.post('/recoveries/pause', { paused: !paused })
      await loadAll()
    } catch (err) {
      setError(apiErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleApprove(id) {
    try {
      setBusy(true)
      await api.post(`/recoveries/${id}/approve`)
      await loadAll()
    } catch (err) {
      setError(apiErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleModeToggle(policy) {
    try {
      setBusy(true)
      const nextMode = policy.approval_mode === 'manual' ? 'auto' : 'manual'
      await api.patch(`/recoveries/policies/${policy.id}`, { approval_mode: nextMode })
      await loadAll()
    } catch (err) {
      setError(apiErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Automated Recovery"
        subtitle="Safe restart rules, approval controls, and health verification for approved services."
      >
        <div style={{ display: 'flex', gap: 8 }}>
          {canOperate && (
            <button className={paused ? 'btn btn--primary' : 'btn btn--danger'} onClick={handlePauseToggle} disabled={busy}>
              {paused ? <PlayCircle size={15} /> : <PauseCircle size={15} />}
              {paused ? 'Resume Recovery' : 'Pause All Recovery'}
            </button>
          )}
          <button className="btn" onClick={loadAll}><RefreshCw size={15} /> Refresh</button>
        </div>
      </PageHeader>

      {error && <div className="notice notice--critical">{error}</div>}
      {paused && (
        <div className="notice notice--critical">
          <span>Automated recovery is currently paused. No container restarts will run until resumed.</span>
        </div>
      )}

      <Card title="Approved Recovery Rules" subtitle="Only services listed here can be restarted by the host worker" flush>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Rule</th>
                <th>Service</th>
                <th>Approval Mode</th>
                <th>Safety Limits</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {policies.map(p => (
                <tr key={p.id}>
                  <td><strong>{p.name}</strong></td>
                  <td>{friendlyServiceName(p.service_name)}</td>
                  <td>
                    <Badge tone={p.approval_mode === 'auto' ? 'healthy' : 'muted'}>
                      {p.approval_mode === 'auto' ? 'Automatic' : 'Manual Approval'}
                    </Badge>
                  </td>
                  <td className="muted">Max {p.max_attempts} retries • {Math.round(p.cooldown_seconds / 60)}m cooldown</td>
                  <td>
                    {isAdmin && (
                      <button className="btn btn--sm" onClick={() => handleModeToggle(p)} disabled={busy}>
                        Switch to {p.approval_mode === 'manual' ? 'Automatic' : 'Manual'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Recovery History" subtitle="Every restart is verified with a real checkout health check" flush>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Incident</th>
                <th>Service</th>
                <th>Status</th>
                <th>Retries</th>
                <th>Health Check</th>
                <th>Result</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {actions.map(a => (
                <tr key={a.id}>
                  <td><strong>{a.incident_id}</strong></td>
                  <td>{friendlyServiceName(a.service_name)}</td>
                  <td><Badge tone={STATUS_TONE[a.status] || 'muted'}>{friendlyRecoveryStatus(a.status)}</Badge></td>
                  <td>{a.attempt_count} / {a.max_attempts}</td>
                  <td>
                    {a.business_verified
                      ? <span style={{ color: 'var(--ok)', display: 'inline-flex', alignItems: 'center', gap: 4 }}><ShieldCheck size={14} /> Verified</span>
                      : (a.process_started ? 'Container started' : 'Waiting')}
                  </td>
                  <td className="muted" style={{ maxWidth: 320 }}>{a.result_summary || 'Waiting for worker'}</td>
                  <td>
                    {canOperate && a.status === 'PendingApproval' && (
                      <button className="btn btn--primary btn--sm" onClick={() => handleApprove(a.id)} disabled={busy || paused}>
                        Approve Restart
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {actions.length === 0 && <EmptyState title="No recovery actions yet" hint="When a recovery is requested for a failing service, it will appear here." />}
      </Card>
    </>
  )
}
