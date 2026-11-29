import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

const execFileAsync = promisify(execFile)

// Authoritative local allowlist — never accepts arbitrary container IDs, images, or shell commands from the server/browser.
const LOCAL_ALLOWLIST = {
  'otel-payment': {
    composeProject: process.env.OTEL_COMPOSE_PROJECT || 'otel-demo',
    composeService: 'payment',
    allowedActions: new Set(['start_or_restart']),
  },
}

const SENTINELOPS_URL = (process.env.SENTINELOPS_URL || 'http://127.0.0.1:8081').replace(/\/+$/, '')
const WORKER_TOKEN = process.env.RECOVERY_WORKER_TOKEN || ''
const WORKER_ID = process.env.RECOVERY_WORKER_ID || 'pc1-rootless-worker'
const POLL_MS = Number(process.env.RECOVERY_POLL_MS || 5000)
const CHECKOUT_PROBE_URL = process.env.DEMO_CHECKOUT_PROBE_URL || 'http://127.0.0.1:18080/api/checkout'

if (WORKER_TOKEN.length < 32) {
  console.error('RECOVERY_WORKER_TOKEN (32+ chars) is required.')
  process.exit(1)
}

async function apiPost(path, body) {
  const res = await fetch(`${SENTINELOPS_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${WORKER_TOKEN}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}: ${text}`)
  return JSON.parse(text)
}

async function findAllowlistedContainer({ composeProject, composeService }) {
  const { stdout } = await execFileAsync('docker', [
    'ps', '-a',
    '--filter', `label=com.docker.compose.project=${composeProject}`,
    '--filter', `label=com.docker.compose.service=${composeService}`,
    '--format', '{{.ID}}|{{.Names}}|{{.State}}|{{.Image}}',
  ], { timeout: 5000 })

  const line = stdout.trim().split('\n').filter(Boolean)[0]
  if (!line) return null
  const [id, name, state, image] = line.split('|')
  return { id, name, state, image }
}

async function runBusinessProbes() {
  const results = []
  for (let i = 0; i < 3; i++) {
    try {
      // Lightweight checkout-path probe: verifies the shop proxy/checkout endpoint responds without 5xx
      const res = await fetch(CHECKOUT_PROBE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: 'sentinelops-probe',
          userCurrency: 'USD',
          address: { streetAddress: '1 Probe Way', city: 'Lab', state: 'NA', country: 'US', zipCode: '00000' },
          email: 'probe@sentinelops.local',
          creditCard: { creditCardNumber: '4000000000000000', creditCardCvv: 123, creditCardExpirationYear: 2030, creditCardExpirationMonth: 1 },
        }),
        signal: AbortSignal.timeout(4000),
      })
      results.push({ attempt: i + 1, status: res.status, ok: res.status < 500 })
    } catch (err) {
      results.push({ attempt: i + 1, status: null, ok: false, error: err.message })
    }
    if (i < 2) await delay(2000)
  }
  const passed = results.filter(r => r.ok).length === 3
  return { passed, results }
}

async function processAction(action) {
  const policy = LOCAL_ALLOWLIST[action.serviceId]
  if (!policy || !policy.allowedActions.has(action.actionName)) {
    await apiPost(`/api/worker/actions/${action.id}/result`, {
      workerId: WORKER_ID,
      processStarted: false,
      businessVerified: false,
      retryable: false,
      summary: `Rejected by worker local allowlist for service ${action.serviceId}.`,
    })
    return
  }

  let container = await findAllowlistedContainer(policy)
  if (!container) {
    await apiPost(`/api/worker/actions/${action.id}/result`, {
      workerId: WORKER_ID,
      processStarted: false,
      businessVerified: false,
      retryable: true,
      summary: `No container found for ${policy.composeProject}/${policy.composeService}.`,
    })
    return
  }

  const identity = `${container.name} (${container.id})`
  let processStarted = false

  try {
    if (container.state === 'running') {
      await execFileAsync('docker', ['restart', container.id], { timeout: 20000 })
    } else {
      await execFileAsync('docker', ['start', container.id], { timeout: 20000 })
    }
    processStarted = true
  } catch (err) {
    await apiPost(`/api/worker/actions/${action.id}/result`, {
      workerId: WORKER_ID,
      containerIdentity: identity,
      processStarted: false,
      businessVerified: false,
      retryable: true,
      summary: `Docker operation failed: ${err.message}`,
    })
    return
  }

  const warmupMs = Math.max(5, Math.min(60, Number(action.warmupSeconds || 15))) * 1000
  await delay(warmupMs)

  container = await findAllowlistedContainer(policy)
  const runningAfter = container?.state === 'running'
  const probe = runningAfter ? await runBusinessProbes() : { passed: false, results: [] }

  await apiPost(`/api/worker/actions/${action.id}/result`, {
    workerId: WORKER_ID,
    containerIdentity: identity,
    processStarted,
    businessVerified: runningAfter && probe.passed,
    retryable: true,
    summary: runningAfter && probe.passed
      ? `Container ${identity} running and 3/3 checkout probes passed.`
      : `Container state=${container?.state || 'missing'}, checkout probes passed=${probe.passed}.`,
    evidence: { containerState: container?.state, probes: probe.results, verifiedAt: new Date().toISOString() },
  })
}

async function pollLoop() {
  console.log(`[recovery-worker] Started (${WORKER_ID}) polling ${SENTINELOPS_URL}`)
  while (true) {
    try {
      const { action } = await apiPost('/api/worker/actions/claim', { workerId: WORKER_ID })
      if (action) {
        console.log(`[recovery-worker] Claimed action ${action.id} for ${action.serviceId}`)
        await processAction(action)
      }
    } catch (err) {
      console.error('[recovery-worker] Poll error:', err.message)
    }
    await delay(POLL_MS)
  }
}

pollLoop()
