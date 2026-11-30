import { setTimeout as delay } from 'node:timers/promises'

/**
 * Safe, bounded variable simulated-traffic controller for OpenTelemetry Demo Locust.
 * Simulated users are synthetic Locust HTTP clients — NOT real human visitors.
 */
const LOCUST_BASE = (process.env.LOCUST_BASE || 'http://127.0.0.1:18080/loadgen').replace(/\/+$/, '')
const SENTINELOPS_URL = (process.env.SENTINELOPS_URL || 'http://127.0.0.1:8081').replace(/\/+$/, '')
const ADMIN_EMAIL = process.env.SENTINELOPS_EMAIL || ''
const ADMIN_PASSWORD = process.env.SENTINELOPS_PASSWORD || ''

const MAX_USERS = Math.min(20, Number(process.env.MAX_SIMULATED_USERS || 15))
const MAX_DURATION_SEC = Math.min(1800, Number(process.env.MAX_TRAFFIC_DURATION_SEC || 600))

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min
}

async function loginSentinelOps() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) return null
  const res = await fetch(`${SENTINELOPS_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    signal: AbortSignal.timeout(4000),
  })
  if (!res.ok) return null
  const data = await res.json()
  return data.token || null
}

async function reportPhase(token, phase, simulatedUsers, detail) {
  console.log(`[traffic-controller] Phase=${phase} simulatedUsers=${simulatedUsers} (${detail})`)
  if (!token) return
  try {
    await fetch(`${SENTINELOPS_URL}/api/traffic/phase`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ phase, simulatedUsers, detail }),
      signal: AbortSignal.timeout(4000),
    })
  } catch (err) {
    console.warn('[traffic-controller] Could not report phase to SentinelOps:', err.message)
  }
}

async function setLocustSwarm(users, spawnRate) {
  const safeUsers = Math.max(0, Math.min(MAX_USERS, users))
  const safeSpawn = Math.max(1, Math.min(5, spawnRate))
  if (safeUsers === 0) {
    await fetch(`${LOCUST_BASE}/stop`, { method: 'GET', signal: AbortSignal.timeout(4000) })
    return
  }
  await fetch(`${LOCUST_BASE}/swarm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `user_count=${safeUsers}&spawn_rate=${safeSpawn}`,
    signal: AbortSignal.timeout(4000),
  })
}

async function runScenario() {
  const cmd = process.argv[2] || 'auto'
  const token = await loginSentinelOps()

  if (cmd === 'stop') {
    await setLocustSwarm(0, 1).catch(() => {})
    await reportPhase(token, 'IDLE', 0, 'Simulated traffic stopped by operator')
    return
  }

  const phases = [
    { phase: 'NORMAL', users: randInt(1, 2), spawn: 1, sec: randInt(45, 75), detail: 'Low steady simulated browsing and checkout' },
    { phase: 'RAMP-UP', users: randInt(4, 6), spawn: 1, sec: randInt(35, 55), detail: 'Gradual increase in simulated shoppers' },
    { phase: 'BUSY', users: randInt(7, 10), spawn: 2, sec: randInt(45, 75), detail: 'Moderate sustained simulated shopping load' },
    { phase: 'SPIKE', users: Math.min(MAX_USERS, randInt(10, 14)), spawn: 4, sec: randInt(30, 45), detail: 'Bounded synthetic traffic spike' },
    { phase: 'RECOVERY', users: randInt(1, 2), spawn: 1, sec: randInt(45, 75), detail: 'Returning to baseline simulated load' },
  ]

  const startMs = Date.now()
  for (const step of phases) {
    if ((Date.now() - startMs) / 1000 >= MAX_DURATION_SEC) {
      console.log('[traffic-controller] Max duration reached; stopping safely.')
      break
    }
    await setLocustSwarm(step.users, step.spawn)
    await reportPhase(token, step.phase, step.users, step.detail)
    await delay(step.sec * 1000)
  }

  await setLocustSwarm(0, 1).catch(() => {})
  await reportPhase(token, 'IDLE', 0, 'Variable simulated traffic run completed')
}

runScenario().catch(err => {
  console.error('[traffic-controller] Error:', err.message)
  process.exit(1)
})
