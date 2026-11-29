#!/usr/bin/env bash
set -euo pipefail

OTEL_DIR="${OTEL_DEMO_DIR:-$HOME/opentelemetry-demo}"
OVERLAY="${PWD}/otel-demo-overlay/compose.local.yaml"
COMPOSE_CMD=(docker compose --env-file "${OTEL_DIR}/.env" --env-file "${OTEL_DIR}/.env.override" -f "${OTEL_DIR}/compose.yaml" -f "${OTEL_DIR}/compose.observability.yaml" -f "${OVERLAY}")

cmd="${1:-}"
sub="${2:-}"

case "$cmd" in
  up)
    echo "[demo] Starting OTel Demo 3.1.0 (minimal + observability) and SentinelOps..."
    "${COMPOSE_CMD[@]}" up -d
    docker compose -f compose.yaml -f compose.otel.yaml up -d
    ;;
  status)
    echo "[demo] Checking SentinelOps and OTel Demo containers..."
    docker compose -f compose.yaml -f compose.otel.yaml ps
    "${COMPOSE_CMD[@]}" ps
    ;;
  traffic)
    case "$sub" in
      normal)   users=2; spawn=1 ;;
      moderate) users=8; spawn=1 ;;
      heavy)    users=15; spawn=1 ;;
      spike)    users=10; spawn=5 ;;
      recovery) users=2; spawn=1 ;;
      stop)
        echo "[demo] Stopping Locust swarm..."
        curl -fsS http://127.0.0.1:18080/loadgen/stop || true
        exit 0
        ;;
      *)
        echo "Usage: $0 traffic normal|moderate|heavy|spike|recovery|stop"
        exit 1
        ;;
    esac
    echo "[demo] Starting simulated HTTP-only Locust traffic: profile=$sub users=$users spawn_rate=$spawn"
    curl -fsS -X POST http://127.0.0.1:18080/loadgen/swarm -d "user_count=${users}&spawn_rate=${spawn}"
    ;;
  fault)
    if [[ "$sub" != "payment" ]]; then
      echo "Only allowlisted fault target 'payment' is supported."
      exit 1
    fi
    echo "[demo] Stopping payment service to simulate failure..."
    "${COMPOSE_CMD[@]}" stop payment
    ;;
  recover)
    if [[ "$sub" != "payment" ]]; then
      echo "Only allowlisted recover target 'payment' is supported."
      exit 1
    fi
    echo "[demo] Starting payment service manually..."
    "${COMPOSE_CMD[@]}" start payment
    ;;
  reset)
    echo "[demo] Stopping Locust swarm and ensuring payment is running..."
    curl -fsS http://127.0.0.1:18080/loadgen/stop || true
    "${COMPOSE_CMD[@]}" start payment || true
    ;;
  *)
    echo "Usage: $0 {up|status|traffic <profile>|fault payment|recover payment|reset}"
    exit 1
    ;;
esac
