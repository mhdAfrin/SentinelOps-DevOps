param(
  [Parameter(Mandatory = $true, Position = 0)]
  [ValidateSet('up', 'status', 'traffic', 'fault', 'recover', 'reset')]
  [string]$Command,

  [Parameter(Position = 1)]
  [string]$Target = ''
)

$ErrorActionPreference = 'Stop'
$OtelDir = if ($env:OTEL_DEMO_DIR) { $env:OTEL_DEMO_DIR } else { Join-Path $HOME 'opentelemetry-demo' }
$Overlay = Join-Path (Get-Location) 'otel-demo-overlay\compose.local.yaml'
$OtelArgs = @(
  'compose',
  '--env-file', (Join-Path $OtelDir '.env'),
  '--env-file', (Join-Path $OtelDir '.env.override'),
  '-f', (Join-Path $OtelDir 'compose.yaml'),
  '-f', (Join-Path $OtelDir 'compose.observability.yaml'),
  '-f', $Overlay
)

switch ($Command) {
  'up' {
    Write-Host '[demo] Starting OTel Demo 3.1.0 and SentinelOps...'
    & docker @OtelArgs up -d
    docker compose -f compose.yaml -f compose.otel.yaml up -d
  }
  'status' {
    Write-Host '[demo] Checking SentinelOps and OTel Demo containers...'
    docker compose -f compose.yaml -f compose.otel.yaml ps
    & docker @OtelArgs ps
  }
  'traffic' {
    $profiles = @{
      normal   = @{ users = 2;  spawn = 1 }
      moderate = @{ users = 8;  spawn = 1 }
      heavy    = @{ users = 15; spawn = 1 }
      spike    = @{ users = 10; spawn = 5 }
      recovery = @{ users = 2;  spawn = 1 }
    }
    if ($Target -eq 'stop') {
      Write-Host '[demo] Stopping Locust swarm...'
      Invoke-RestMethod -Uri 'http://127.0.0.1:18080/loadgen/stop' -Method Get | Out-Null
      break
    }
    if (-not $profiles.ContainsKey($Target)) {
      throw 'Specify traffic profile: normal|moderate|heavy|spike|recovery|stop'
    }
    $cfg = $profiles[$Target]
    Write-Host "[demo] Starting simulated Locust traffic ($Target): users=$($cfg.users) spawn=$($cfg.spawn)"
    Invoke-RestMethod -Uri 'http://127.0.0.1:18080/loadgen/swarm' -Method Post -Body "user_count=$($cfg.users)&spawn_rate=$($cfg.spawn)" -ContentType 'application/x-www-form-urlencoded' | Out-Null
  }
  'fault' {
    if ($Target -ne 'payment') { throw "Only allowlisted target 'payment' is supported." }
    Write-Host '[demo] Stopping payment service...'
    & docker @OtelArgs stop payment
  }
  'recover' {
    if ($Target -ne 'payment') { throw "Only allowlisted target 'payment' is supported." }
    Write-Host '[demo] Starting payment service...'
    & docker @OtelArgs start payment
  }
  'reset' {
    Write-Host '[demo] Stopping traffic and restoring payment service...'
    try { Invoke-RestMethod -Uri 'http://127.0.0.1:18080/loadgen/stop' -Method Get | Out-Null } catch {}
    & docker @OtelArgs start payment
  }
}
