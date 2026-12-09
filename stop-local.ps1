$ErrorActionPreference = 'Stop'


$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$stateFile = Join-Path $projectRoot '.logs\last-run.json'

if (-not (Test-Path $stateFile)) {
    Write-Host 'No previous local run was recorded.'
    exit 0
}

$state = Get-Content $stateFile | ConvertFrom-Json
$stopped = @()

foreach ($procId in @($state.backendPid, $state.frontendPid)) {
    if (-not $procId) { continue }

    $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($proc) {
        Stop-Process -Id $procId -Force
        $stopped += $procId
    }
}

Remove-Item $stateFile -Force -ErrorAction SilentlyContinue

if ($stopped.Count -eq 0) {
    Write-Host 'No running local dev processes were found.'
}
else {
    Write-Host "Stopped processes: $($stopped -join ', ')"
}