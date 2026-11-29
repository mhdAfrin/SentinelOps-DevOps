import { useEffect, useState } from 'react'
import { Activity, RotateCcw, Server, Siren, Users as UsersIcon } from 'lucide-react'
import { api } from '../services/api'
import { useAuth } from '../context/AuthContext'
import { useData } from '../context/DataContext'
import useNow from '../hooks/useNow'
import StatCard from '../components/dashboard/StatCard'
import HealthDonut from '../components/dashboard/HealthDonut'
import SystemOverviewChart from '../components/dashboard/SystemOverviewChart'
import RecentIncidents from '../components/dashboard/RecentIncidents'
import MonitoringStatus from '../components/dashboard/MonitoringStatus'
import Card from '../components/ui/Card'
import { formatDateTime } from '../utils/format'

const TRAFFIC_PHASES = [
  { value: 'IDLE', label: 'Idle (No traffic)' },
  { value: 'NORMAL', label: 'Normal' },
  { value: 'RAMP-UP', label: 'Ramp-Up' },
  { value: 'BUSY', label: 'Busy' },
  { value: 'SPIKE', label: 'Spike' },
  { value: 'FAILURE TEST', label: 'Failure Test' },
  { value: 'RECOVERY', label: 'Recovery' },
]

export default function Dashboard() {
  const { user } = useAuth()
  const { servers, apps, incidents, health, activeIncidents, lastUpdated } = useData()
  const now = useNow()
  const [overview, setOverview] = useState(null)
  const [traffic, setTraffic] = useState(null)
  const canOperate = ['admin', 'devops', 'qa'].includes(user?.role)

  useEffect(() => {
    let active = true
    const load = () => {
      api.get('/observability/overview').then(({ data }) => { if (active) setOverview(data) }).catch(() => {})
      api.get('/traffic/status').then(({ data }) => { if (active) setTraffic(data) }).catch(() => {})
    }
    load()
    const id = setInterval(load, 10000)
    return () => { active = false; clearInterval(id) }
  }, [])

  async function changePhase(phase) {
    try {
      await api.post('/traffic/phase', { phase })
      const { data } = await api.get('/traffic/status')
      setTraffic(data)
    } catch {
      // ignore if unauthorized
    }
  }

  const date = now.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })
  const time = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })

  const critical = Math.max(
    health.critical + health.offline + apps.filter(app => ['Down', 'Critical'].includes(app.status)).length,
    activeIncidents.filter(incident => incident.severity === 'Critical').length,
  )
  const warnings = Math.max(health.warning, activeIncidents.filter(incident => incident.severity === 'Warning').length)
  const overall =
    servers.length === 0 && apps.length === 0 && activeIncidents.length === 0
      ? { tone: 'warning', text: 'Waiting for monitoring data' }
      : critical > 0
      ? { tone: 'critical', text: `${critical} critical ${critical === 1 ? 'issue needs' : 'issues need'} attention` }
      : warnings > 0
        ? { tone: 'warning', text: `${warnings} ${warnings === 1 ? 'warning' : 'warnings'} to review` }
        : { tone: 'healthy', text: 'All Systems Operational' }

  const edge = overview?.edgeTelemetry
  const telemetryOnline = Boolean(edge?.sourceAvailable)
  const healthyServices = overview?.serviceCounts?.healthy ?? 0

  return (
    <>
      <div className="welcome">
        <div>
          <h1>Welcome back, {user.name.split(' ')[0]}!</h1>
          <p>Live overview of your servers, store services, simulated traffic, and active incidents.</p>
        </div>
        <div className="welcome__meta">
          <span>{date} {time}</span>
          <span className={`overall overall--${overall.tone}`}>
            <i aria-hidden="true" /> {overall.text}
          </span>
        </div>
      </div>

      <div className="grid">
        <div className="col-3">
          <StatCard to="/infrastructure" icon={Server} label="Monitored Hosts" value={servers.length} />
        </div>
        <div className="col-3">
          <StatCard
            to="/services"
            icon={Activity}
            label="Store Services"
            value={overview ? `${healthyServices} / ${overview.serviceCount}` : apps.length}
          />
        </div>
        <div className="col-3">
          <StatCard to="/incidents" icon={Siren} tone="red" label="Active Incidents" value={activeIncidents.length} />
        </div>
        <div className="col-3">
          <StatCard to="/recovery" icon={RotateCcw} label="Active Recoveries" value={overview ? overview.activeRecoveries : 0} />
        </div>

        <div className="col-12">
          <Card
            title="Store Traffic & Response"
            subtitle={`Simulated user load • Updated ${lastUpdated ? lastUpdated.toLocaleTimeString() : '—'}`}
            action={canOperate && (
              <select
                className="select"
                value={traffic?.trafficPhase || 'IDLE'}
                onChange={(e) => changePhase(e.target.value)}
                aria-label="Traffic phase"
              >
                {TRAFFIC_PHASES.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            )}
          >
            {!telemetryOnline && (
              <div className="notice" style={{ marginBottom: 14 }}>
                <span>Telemetry is not connected yet. Start the demo store on Ubuntu to stream live traffic metrics.</span>
                <span className="pill pill--muted">Offline</span>
              </div>
            )}
            <dl className="details" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
              <div>
                <dt><UsersIcon size={13} style={{ verticalAlign: 'middle' }} /> Simulated Users</dt>
                <dd>{traffic?.simulatedUsers ?? 'Not running'}</dd>
              </div>
              <div>
                <dt>Traffic Phase</dt>
                <dd>{traffic?.trafficPhase || 'Idle'}</dd>
              </div>
              <div>
                <dt>Requests / sec</dt>
                <dd>{edge?.rps !== null && edge?.rps !== undefined ? `${edge.rps} req/s` : 'Not connected'}</dd>
              </div>
              <div>
                <dt>Latency (p50 / p95)</dt>
                <dd>
                  {edge?.p95LatencyMs !== null && edge?.p95LatencyMs !== undefined
                    ? `${edge.p50LatencyMs ?? '—'} / ${edge.p95LatencyMs} ms`
                    : 'Not connected'}
                </dd>
              </div>
              <div>
                <dt>Errors (4xx / 5xx)</dt>
                <dd>
                  {edge?.httpErrorRate !== null && edge?.httpErrorRate !== undefined
                    ? `${((edge.http4xxRate ?? 0) * 100).toFixed(1)}% / ${(edge.httpErrorRate * 100).toFixed(2)}%`
                    : (edge?.trafficStatus === 'No traffic' ? 'Idle' : 'Not connected')}
                </dd>
              </div>
            </dl>
          </Card>
        </div>

        <div className="col-5">
          <HealthDonut health={health} />
        </div>
        <div className="col-7">
          <SystemOverviewChart />
        </div>

        <MonitoringStatus />

        <div className="col-12">
          <Card title="Recent Activity & Traffic Timeline" subtitle="Latest simulated traffic changes and recovery events">
            {!traffic?.timeline?.length ? (
              <p className="muted">No traffic or recovery events recorded yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Event</th>
                      <th>Details</th>
                      <th>Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {traffic.timeline.slice(0, 6).map(ev => (
                      <tr key={ev.id}>
                        <td><strong>{ev.event_type === 'TrafficPhase' ? 'Traffic Phase' : ev.event_type}</strong></td>
                        <td>{ev.detail}</td>
                        <td className="muted">{formatDateTime(new Date(Number(ev.observed_at)).toISOString())}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <div className="col-12">
          <RecentIncidents incidents={incidents} />
        </div>
      </div>
    </>
  )
}
