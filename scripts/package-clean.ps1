$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$parent = Split-Path $projectRoot -Parent
$archive = Join-Path $parent 'SentinelOps-Sprints-4-5-clean.zip'
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("sentinelops-package-" + [guid]::NewGuid().ToString('N'))
$stageRoot = Join-Path $tempRoot (Split-Path $projectRoot -Leaf)

New-Item -ItemType Directory -Path $stageRoot -Force | Out-Null
try {
    Get-ChildItem -LiteralPath $projectRoot -Recurse -Force -File |
        Where-Object {
            $relative = $_.FullName.Substring($projectRoot.Length).TrimStart('\')
            $relative -notmatch '^(\.git|node_modules)(\\|$)' -and
            $relative -notmatch '(^|\\)node_modules(\\|$)' -and
            $relative -notmatch '(^|\\)\.env$' -and
            $relative -notmatch '(^|\\)monitor-state\.json$' -and
            $relative -notmatch '(^|\\)dist(\\|$)' -and
            $relative -notmatch '(^|\\)build(\\|$)'
        } |
        ForEach-Object {
            $relative = $_.FullName.Substring($projectRoot.Length).TrimStart('\')
            $destination = Join-Path $stageRoot $relative
            New-Item -ItemType Directory -Path (Split-Path $destination -Parent) -Force | Out-Null
            Copy-Item -LiteralPath $_.FullName -Destination $destination
        }

    if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive -Force }
    Compress-Archive -Path $stageRoot -DestinationPath $archive -CompressionLevel Optimal
    Write-Host "Created clean archive: $archive"
    Write-Host 'Secrets, .git, node_modules, build output, and monitoring state were excluded.'
}
finally {
    if (Test-Path -LiteralPath $tempRoot) { Remove-Item -LiteralPath $tempRoot -Recurse -Force }
}
