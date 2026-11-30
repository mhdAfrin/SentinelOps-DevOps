# SentinelOps — Final Handover, Runbook & Viva Guide

## 1. Architecture & Component Boundaries
- **SentinelOps Stack (`compose.yaml`)**: `db` (MySQL 8.4), `backend` (Express 5 + versioned migrations + detection engine), `frontend` (React 19 + Vite 8 + Nginx).
- **OpenTelemetry Demo (`3.1.0`, separate Compose project)**: Monitored distributed e-commerce workload (`frontend-proxy`, `frontend`, `cart`, `checkout`, `payment`, `product-catalog`, `load-generator`, `otel-collector`, `prometheus`, `jaeger`, `opensearch`).
- **One Source of Truth per Signal**:
  - **Prometheus**: High-volume service metrics (RPS, p95 latency, 5xx/gRPC errors).
  - **Jaeger**: Distributed traces.
  - **OpenSearch**: Correlated application logs.
  - **MySQL**: Users, RBAC, teams, service registry, detection rules, debounced condition states, incidents, durable alert links, activity audit, recovery policies, and recovery leases.
- **Restricted Host Recovery Worker (`recovery-worker/worker.mjs`)**: Runs outside React/Nginx/Express under the approved Docker host user. Polls `/api/worker/actions/claim` with `RECOVERY_WORKER_TOKEN`, enforces an authoritative local allowlist (`payment` only), executes `docker start`/`restart` via `execFile` (no shell), waits for warm-up, and verifies 3 simulated checkout probes before marking recovery `Succeeded`.

## 2. Database Backup, Migration & Restore
- **Backup before upgrading**:
  ```bash
  docker compose exec -T db sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysqldump -u "$MYSQL_USER" "$MYSQL_DATABASE"' > ~/sentinelops-backup-$(date -u +%Y%m%dT%H%M%SZ).sql
  ```
- **Migrations**: Run automatically on backend startup via `backend/src/services/migrator.js` (`001_systems_and_services`, `002_rules_incidents_alerts_audit`, `003_recovery_and_credentials`), recorded in `schema_migrations`.
- **Restore rehearsal**: Restore the SQL dump into a separate test volume/project (`docker compose -p sentinelops-restore-test ...`) and verify `users`, `incidents`, and `alerts` counts match.

## 3. Eight Demonstration Scenarios (Runbook)
Use `scripts/demo.sh` (Ubuntu PC 1) or `scripts/demo.ps1` (Windows dev):
1. **Demo 1 — Normal Operation**: `./scripts/demo.sh up` -> `./scripts/demo.sh traffic normal` (1–2 simulated users, 3 min). Verify Service Health shows RPS, p95, and traces/logs.
2. **Demo 2 — High CPU**: `./scripts/demo.sh traffic moderate` -> `heavy`. Observe CPU movement and threshold evaluation.
3. **Demo 3 — Service Failure**: Set `policy-payment-restart` to `manual`, run `./scripts/demo.sh fault payment`, keep checkout traffic running, observe critical alert & deduplicated incident.
4. **Demo 4 — Developer Assignment**: Acknowledge incident, assign Team (`Backend`) + Engineer, move to `In Progress`, post investigation comment, verify Activity Timeline.
5. **Demo 5 — Automated Recovery**: Approve recovery on Recovery page (or enable `auto`), start `recovery-worker/worker.mjs`, verify `payment` starts and passes 3/3 checkout probes.
6. **Demo 6 — Resolution**: Confirm alert & incident transition to `Resolved`, add resolution note, move to `Closed` while retaining full alert & activity history.
7. **Demo 7 — Traffic Spike**: `./scripts/demo.sh traffic spike` (10 users, spawn 5/s for 60s) -> `recovery`. Observe latency/RPS spike and return to baseline.
8. **Demo 8 — Operational Report**: Open Reports page, select UTC window, export CSV, reconcile totals with MySQL.

## 4. 10-Slide Presentation Outline
1. Problem & Objective
2. Existing Sprint 4–5 Baseline & New Scope
3. Single-PC Architecture & Security Boundaries
4. OpenTelemetry Demo Workload & Simulated Locust Traffic
5. Host, Container & Application Metrics (Units & `Unknown` Handling)
6. Detection Rules, Debouncing, Cooldowns & Incident Lifecycle
7. Teams, Assignment & Controlled Allowlisted Recovery
8. Jenkins CI/CD Pipeline & Rollback Strategy
9. Test Matrix, Measured Results & Single-PC Limitations
10. Future Multi-Host / Cloud / Kubernetes Extension Path

## 5. Key Viva Answers
- **Why not just Task Manager?** Task Manager shows local resource percentages; SentinelOps connects distributed service telemetry, debounced alerts, incident ownership, and verified recovery history.
- **Real vs simulated users?** Locust generates scripted synthetic HTTP journeys; dashboards explicitly label them as simulated users.
- **Did `docker restart` fix it?** No—process start is recorded separately from business verification; recovery is `Succeeded` only after 3/3 checkout probes pass.
- **Does one PC prove enterprise HA?** No—it proves service-level monitoring and recovery workflows; independent-host HA requires multiple physical nodes.
