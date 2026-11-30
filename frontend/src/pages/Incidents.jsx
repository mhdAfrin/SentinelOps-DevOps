import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { MessageSquare, RotateCcw } from 'lucide-react'
import PageHeader from '../components/ui/PageHeader'
import Card from '../components/ui/Card'
import Tabs from '../components/ui/Tabs'
import SearchBox from '../components/ui/SearchBox'
import EmptyState from '../components/ui/EmptyState'
import Modal from '../components/ui/Modal'
import { IncidentStatus, SeverityBadge } from '../components/ui/Badge'
import { useAuth } from '../context/AuthContext'
import { useData } from '../context/DataContext'
import { api, apiErrorMessage } from '../services/api'
import useNow from '../hooks/useNow'
import { formatDateTime, formatMinutes, minutesBetween } from '../utils/format'

const FLOW = ['Open', 'Acknowledged', 'In Progress', 'Resolved', 'Closed']

function normalizeStatus(status) {
  return status === 'Investigating' ? 'In Progress' : status
}

function IncidentFlow({ status }) {
  const current = FLOW.indexOf(normalizeStatus(status))
  return (
    <ol className="flow" aria-label={`Progress: ${status}`}>
      {FLOW.map((step, idx) => (
        <li key={step} className={idx <= current ? 'is-done' : ''} title={step} />
      ))}
    </ol>
  )
}

export default function Incidents() {
  const { incidents, users, updateIncident, refresh } = useData()
  const { user } = useAuth()
  const now = useNow()
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const [filter, setFilter] = useState('all')
  const [teams, setTeams] = useState([])
  const [detailIncident, setDetailIncident] = useState(null)
  const [activity, setActivity] = useState([])
  const [comment, setComment] = useState('')
  const [resolutionNotes, setResolutionNotes] = useState('')
  const [actionMsg, setActionMsg] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    api.get('/teams').then(({ data }) => setTeams(data)).catch(() => {})
  }, [])

  const setQuery = (v) => setParams(v ? { q: v } : {}, { replace: true })
  const assignable = users.filter((u) => u.status === 'Active')
  const nameOf = (id) => users.find((u) => u.id === id)?.name
  const canOperate = ['admin', 'devops', 'developer'].includes(user?.role)
  const canRecover = ['admin', 'devops'].includes(user?.role)

  const rows = incidents
    .filter(
      (i) =>
        (filter === 'all' || normalizeStatus(i.status) === filter) &&
        `${i.id} ${i.title} ${i.source} ${nameOf(i.assignee) ?? ''}`.toLowerCase().includes(q.toLowerCase()),
    )
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))

  const count = (s) => incidents.filter((i) => normalizeStatus(i.status) === s).length
  const tabs = [
    { value: 'all', label: 'All', count: incidents.length },
    { value: 'Open', label: 'Open', count: count('Open') },
    { value: 'Acknowledged', label: 'Acknowledged', count: count('Acknowledged') },
    { value: 'In Progress', label: 'In Progress', count: count('In Progress') },
    { value: 'Resolved', label: 'Resolved', count: count('Resolved') },
    { value: 'Closed', label: 'Closed', count: count('Closed') },
  ]

  async function openDetails(inc) {
    setDetailIncident(inc)
    setResolutionNotes(inc.resolution_notes || '')
    setActionMsg('')
    setError('')
    try {
      const { data } = await api.get(`/incidents/${inc.id}/activity`)
      setActivity(data.items || [])
    } catch {
      setActivity([])
    }
  }

  async function submitComment(e) {
    e.preventDefault()
    if (!comment.trim() || !detailIncident) return
    try {
      await api.post(`/incidents/${detailIncident.id}/comments`, { comment: comment.trim() })
      setComment('')
      const { data } = await api.get(`/incidents/${detailIncident.id}/activity`)
      setActivity(data.items || [])
    } catch (err) {
      setError(apiErrorMessage(err))
    }
  }

  async function saveNotes() {
    if (!detailIncident) return
    try {
      await updateIncident(detailIncident.id, { resolution_notes: resolutionNotes })
      const { data } = await api.get(`/incidents/${detailIncident.id}/activity`)
      setActivity(data.items || [])
      setActionMsg('Resolution notes saved.')
    } catch (err) {
      setError(apiErrorMessage(err))
    }
  }

  async function triggerPaymentRecovery(inc) {
    try {
      setError('')
      const { data } = await api.post(
        `/incidents/${inc.id}/recoveries`,
        { policyId: 'policy-payment-restart' },
        { headers: { 'Idempotency-Key': `ui-${inc.id}-${Date.now()}` } },
      )
      setActionMsg(`Recovery requested (${data.status}, ID: ${data.actionId}). Check Recovery page.`)
      const act = await api.get(`/incidents/${inc.id}/activity`)
      setActivity(act.data.items || [])
    } catch (err) {
      setError(apiErrorMessage(err))
    }
  }

  async function changeStatus(inc, nextStatus) {
    try {
      setError('')
      await updateIncident(inc.id, { status: nextStatus })
      if (refresh) await refresh()
      if (detailIncident?.id === inc.id) {
        const act = await api.get(`/incidents/${inc.id}/activity`)
        setActivity(act.data.items || [])
      }
    } catch (err) {
      setError(apiErrorMessage(err))
    }
  }

  return (
    <>
      <PageHeader title="Incidents" subtitle="Assign teams and engineers, track progress from Open to Closed, and trigger approved recovery." />
      {error && !detailIncident && <div className="notice notice--critical">{error}</div>}
      <Card flush>
        <div className="toolbar">
          <Tabs tabs={tabs} value={filter} onChange={setFilter} label="Filter by status" />
          <SearchBox value={q} onChange={setQuery} placeholder="Search incidents" />
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Incident</th>
                <th>Severity / Priority</th>
                <th>Status</th>
                <th>Team / Assignee</th>
                <th>Created</th>
                <th>Resolved</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => {
                const st = normalizeStatus(i.status)
                return (
                  <tr key={i.id}>
                    <td>
                      <div className="cell-stack">
                        <strong>{i.title}</strong>
                        <span>{i.id} • {i.source}</span>
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <SeverityBadge level={i.severity} />
                        <span className="pill pill--muted">{i.priority || 'P2'}</span>
                      </div>
                    </td>
                    <td>
                      <div className="status-cell">
                        <IncidentStatus status={st} />
                        <IncidentFlow status={st} />
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <select
                          className="select"
                          disabled={!canOperate}
                          value={i.assigned_team_id ?? ''}
                          onChange={(e) => updateIncident(i.id, { assigned_team_id: e.target.value ? Number(e.target.value) : null })}
                          aria-label={`Assign team ${i.id}`}
                        >
                          <option value="">No team</option>
                          {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                        </select>
                        <select
                          className="select"
                          disabled={!canOperate}
                          value={i.assignee ?? ''}
                          onChange={(e) => updateIncident(i.id, { assigned_user: e.target.value || null })}
                          aria-label={`Assign user ${i.id}`}
                        >
                          <option value="">Unassigned</option>
                          {assignable.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                        </select>
                      </div>
                    </td>
                    <td>{formatDateTime(i.createdAt)}</td>
                    <td>
                      {i.resolvedAt
                        ? formatDateTime(i.resolvedAt)
                        : `Open ${formatMinutes(minutesBetween(i.createdAt, now.toISOString()))}`}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {canOperate && (
                          <select
                            className="select"
                            value={st}
                            onChange={(e) => changeStatus(i, e.target.value)}
                            aria-label={`Change status ${i.id}`}
                          >
                            {FLOW.map(s => <option key={s} value={s}>{s}</option>)}
                          </select>
                        )}
                        <button className="btn btn--sm" onClick={() => openDetails(i)}>
                          <MessageSquare size={14} /> Details
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <EmptyState title="No incidents match" hint="Try a different status or search term." />}
      </Card>

      {detailIncident && (
        <Modal title={`${detailIncident.id}: ${detailIncident.title}`} onClose={() => setDetailIncident(null)}>
          {error && <div className="notice notice--critical" style={{ marginBottom: 12 }}>{error}</div>}
          {actionMsg && <div className="notice" style={{ marginBottom: 12 }}>{actionMsg}</div>}

          <div className="field-stack">
            {canRecover && (detailIncident.service_id === 'otel-payment' || /payment/i.test(detailIncident.source)) && (
              <button className="btn btn--primary" onClick={() => triggerPaymentRecovery(detailIncident)}>
                <RotateCcw size={15} /> Request Payment Service Restart
              </button>
            )}

            <label className="field">
              <span>Resolution Notes</span>
              <div className="field__control">
                <textarea rows={2} value={resolutionNotes} onChange={e => setResolutionNotes(e.target.value)} disabled={!canOperate} />
              </div>
            </label>
            {canOperate && (
              <button className="btn btn--sm" onClick={saveNotes}>Save Notes</button>
            )}

            <form onSubmit={submitComment} style={{ display: 'flex', gap: 8 }}>
              <div className="field__control" style={{ flex: 1 }}>
                <input
                  placeholder="Add an investigation note…"
                  value={comment}
                  onChange={e => setComment(e.target.value)}
                  disabled={!canOperate}
                />
              </div>
              {canOperate && <button type="submit" className="btn btn--primary btn--sm">Post</button>}
            </form>

            <div>
              <strong>Activity Timeline</strong>
              <ul style={{ marginTop: 8, maxHeight: 220, overflowY: 'auto', paddingLeft: 18, fontSize: '0.85rem' }}>
                {activity.length === 0 && <li style={{ opacity: 0.7 }}>No recorded activity yet.</li>}
                {activity.map(a => (
                  <li key={a.id} style={{ marginBottom: 6 }}>
                    <strong>{a.actor_name || 'System'}</strong> ({a.action_type})
                    {a.previous_value || a.new_value ? `: ${a.previous_value || '-'} -> ${a.new_value || '-'}` : ''}
                    {a.comment ? ` — "${a.comment}"` : ''}
                    <div style={{ fontSize: '0.75rem', opacity: 0.65 }}>{formatDateTime(a.created_at)}</div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
