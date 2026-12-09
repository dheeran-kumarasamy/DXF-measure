param(
    [switch]$SkipInstall
)

$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $projectRoot

function Require-Command {
    param([string]$Name)
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "Required command '$Name' was not found in PATH."
    }
}

function Import-DotEnv {
    param([string]$Path)
    if (-not (Test-Path $Path)) {
        throw ".env file not found at $Path"
    }

    Get-Content $Path | ForEach-Object {
        $line = $_.Trim()
        if (-not $line -or $line.StartsWith('#')) { return }
        $eqIndex = $line.IndexOf('=')
        if ($eqIndex -lt 1) { return }

        $name = $line.Substring(0, $eqIndex).Trim()
        $value = $line.Substring($eqIndex + 1).Trim()
        [Environment]::SetEnvironmentVariable($name, $value, 'Process')
    }
}

Require-Command python
Require-Command npm

$envPath = Join-Path $projectRoot '.env'
Import-DotEnv -Path $envPath

if ((-not $env:ANTHROPIC_API_KEY) -or ($env:ANTHROPIC_API_KEY -eq 'sk-ant-...')) {
    Write-Warning 'ANTHROPIC_API_KEY is missing or placeholder in .env. Backend will start, but /analyze will return an error until this is set.'
}

$backendPath = Join-Path $projectRoot 'backend'
$frontendPath = Join-Path $projectRoot 'frontend'
$logsPath = Join-Path $projectRoot '.logs'
New-Item -ItemType Directory -Force -Path $logsPath | Out-Null

$stateFile = Join-Path $logsPath 'last-run.json'
$runId = Get-Date -Format 'yyyyMMdd-HHmmss'
$runLogsPath = Join-Path $logsPath $runId
New-Item -ItemType Directory -Force -Path $runLogsPath | Out-Null

$backendOut = Join-Path $runLogsPath 'backend.out.log'
$backendErr = Join-Path $runLogsPath 'backend.err.log'
$frontendOut = Join-Path $runLogsPath 'frontend.out.log'
$frontendErr = Join-Path $runLogsPath 'frontend.err.log'

if (Test-Path $stateFile) {
    try {
        $lastRun = Get-Content $stateFile | ConvertFrom-Json
        $runningPids = @()
        foreach ($procId in @($lastRun.backendPid, $lastRun.frontendPid)) {
            if ($procId) {
                $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
                if ($proc) {
                    $runningPids += $procId
                }
            }
        }

        if ($runningPids.Count -gt 0) {
            throw "Existing local dev processes are still running ($($runningPids -join ', ')). Run .\\stop-local.ps1 first, then start again."
        }
    }
    catch {
        if ($_.Exception.Message -like 'Existing local dev processes*') {
            throw
        }
    }
}

if (-not $SkipInstall) {
    Write-Host 'Installing backend dependencies...'
    Push-Location $backendPath
    try {
        python -m pip install -r requirements.txt
    }
    finally {
        Pop-Location
    }

    Write-Host 'Installing frontend dependencies...'
    Push-Location $frontendPath
    try {
        npm install
    }
    finally {
        Pop-Location
    }
}

Write-Host 'Starting backend on http://localhost:8000 ...'
$backendProc = Start-Process python -ArgumentList '-m', 'uvicorn', 'main:app', '--reload', '--port', '8000' -WorkingDirectory $backendPath -RedirectStandardOutput $backendOut -RedirectStandardError $backendErr -PassThru

Start-Sleep -Seconds 1

Write-Host 'Starting frontend on http://localhost:5173 ...'
$frontendProc = Start-Process cmd.exe -ArgumentList '/c', 'npm run dev' -WorkingDirectory $frontendPath -RedirectStandardOutput $frontendOut -RedirectStandardError $frontendErr -PassThru

@{
    backendPid = $backendProc.Id
    frontendPid = $frontendProc.Id
    runId = $runId
    logsPath = $runLogsPath
} | ConvertTo-Json | Set-Content -Path $stateFile

Write-Host ''
Write-Host 'Local dev started as detached processes.'
Write-Host 'Use Task Manager or Stop-Process to stop python/npm dev processes.'
Write-Host "Backend PID: $($backendProc.Id)"
Write-Host "Frontend PID: $($frontendProc.Id)"
Write-Host "Logs: $runLogsPath"
