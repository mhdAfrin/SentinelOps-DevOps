import { useState } from 'react'
import { Trash2, UserPlus } from 'lucide-react'
import PageHeader from '../components/ui/PageHeader'
import Card from '../components/ui/Card'
import SearchBox from '../components/ui/SearchBox'
import EmptyState from '../components/ui/EmptyState'
import Modal from '../components/ui/Modal'
import { useData } from '../context/DataContext'
import { useAuth } from '../context/AuthContext'
import { api, apiErrorMessage } from '../services/api'
import { formatDateTime, initials } from '../utils/format'

export default function Users() {
  const { users, addUser, removeUser, refresh } = useData()
  const { user: currentUser } = useAuth()
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState('developer')
  const [generatedNote, setGeneratedNote] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const ROLE_OPTIONS = [
    { value: 'admin', label: 'Platform Admin', powers: 'Full access: manage users, roles, recovery policies, thresholds, incidents, and traffic.' },
    { value: 'devops', label: 'DevOps / SRE Engineer', powers: 'Operations: approve/pause recovery, edit thresholds, manage incidents, and control traffic.' },
    { value: 'developer', label: 'Software Developer', powers: 'Incident response: investigate assigned incidents, post notes, resolve/close, and acknowledge alerts.' },
    { value: 'qa', label: 'QA / Reliability Tester', powers: 'Testing: control simulated traffic phases, export reports, and inspect logs/traces.' },
    { value: 'viewer', label: 'Viewer (Read-Only)', powers: 'Read-only visibility across dashboards, services, incidents, and reports.' },
  ]

  const isAdmin = currentUser?.role === 'admin'
  const rows = users.filter((u) => `${u.name} ${u.email} ${u.role ?? ''}`.toLowerCase().includes(q.toLowerCase()))

  async function submit(e) {
    e.preventDefault()
    const trimmedName = name.trim()
    const trimmedEmail = email.trim().toLowerCase()
    if (!trimmedName || !trimmedEmail) return setError('Name and email are both required.')

    setSubmitting(true)
    try {
      const created = await addUser({
        name: trimmedName,
        email: trimmedEmail,
        role,
        ...(password ? { password } : {}),
      })
      if (created?.generatedPassword) {
        setGeneratedNote(`Account created for ${trimmedEmail}. One-time initial password: ${created.generatedPassword}`)
      } else {
        setGeneratedNote(`Account created for ${trimmedEmail} with the provided password.`)
      }
      setName('')
      setEmail('')
      setPassword('')
      setRole('operator')
      setError('')
      setAdding(false)
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not add that user.'))
    } finally {
      setSubmitting(false)
    }
  }

  async function toggleStatus(u) {
    try {
      const nextStatus = u.status === 'Active' ? 'Inactive' : 'Active'
      await api.patch(`/users/${u.id}`, { status: nextStatus })
      if (refresh) await refresh()
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not update user status.'))
    }
  }

  async function changeRole(u, nextRole) {
    try {
      await api.patch(`/users/${u.id}`, { role: nextRole })
      if (refresh) await refresh()
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not update user role.'))
    }
  }

  return (
    <>
      <PageHeader title="Users" subtitle="Manage admin, operator, and viewer accounts for SentinelOps.">
        {isAdmin && (
          <button className="btn btn--primary" onClick={() => setAdding(true)}>
            <UserPlus size={16} aria-hidden="true" /> Add user
          </button>
        )}
      </PageHeader>

      {generatedNote && (
        <div className="alert alert--info" style={{ marginBottom: '1rem' }}>
          {generatedNote}
        </div>
      )}
      {error && !adding && (
        <div className="alert alert--error" style={{ marginBottom: '1rem' }}>
          {error}
        </div>
      )}

      <Card flush>
        <div className="toolbar">
          <span className="muted">
            {users.length} {users.length === 1 ? 'account' : 'accounts'}
          </span>
          <SearchBox value={q} onChange={setQ} placeholder="Search users" />
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th>Last active</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td>
                    <div className="person">
                      <span className="avatar">{initials(u.name)}</span>
                      <strong>{u.name}</strong>
                    </div>
                  </td>
                  <td>{u.email}</td>
                  <td>
                    {isAdmin ? (
                      <select
                        className="select"
                        value={u.role || 'developer'}
                        onChange={(e) => changeRole(u, e.target.value)}
                        aria-label={`Role for ${u.name}`}
                      >
                        {ROLE_OPTIONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                      </select>
                    ) : (
                      <span>{ROLE_OPTIONS.find(r => r.value === u.role)?.label || u.role || 'Developer'}</span>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className={u.status === 'Active' ? 'pill pill--good' : 'pill pill--muted'}
                      onClick={() => isAdmin && toggleStatus(u)}
                      disabled={!isAdmin}
                      title={isAdmin ? 'Click to toggle Active/Inactive' : undefined}
                    >
                      {u.status}
                    </button>
                  </td>
                  <td>{formatDateTime(u.lastActive)}</td>
                  <td>
                    {isAdmin && (
                      <button className="btn btn--sm" onClick={() => removeUser(u.id)} aria-label={`Remove ${u.name}`}>
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <EmptyState title="No users match" hint="Try a different search term." />}
      </Card>

      {adding && (
        <Modal title="Add user account" onClose={() => setAdding(false)}>
          <form className="field-stack" onSubmit={submit}>
            <label className="field">
              <span>Full name</span>
              <div className="field__control">
                <input value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
              </div>
            </label>
            <label className="field">
              <span>Email</span>
              <div className="field__control">
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </div>
            </label>
            <label className="field">
              <span>Role</span>
              <div className="field__control">
                <select value={role} onChange={(e) => setRole(e.target.value)}>
                  {ROLE_OPTIONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              </div>
            </label>
            <label className="field">
              <span>Initial password (optional, min 8 chars; blank generates one-time password)</span>
              <div className="field__control">
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} />
              </div>
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="btn btn--primary btn--block" disabled={submitting}>
              {submitting ? 'Adding…' : 'Create account'}
            </button>
          </form>
        </Modal>
      )}
      <Card title="Role Permissions" subtitle="Administrative powers enforced on both UI and backend APIs" flush>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Role</th><th>Permissions</th></tr>
            </thead>
            <tbody>
              {ROLE_OPTIONS.map(r => (
                <tr key={r.value}>
                  <td><strong>{r.label}</strong></td>
                  <td className="muted">{r.powers}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  )
}
