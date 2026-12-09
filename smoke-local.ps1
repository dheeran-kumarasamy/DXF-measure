param(
	[switch]$SkipPerf,
	[double]$PerfBudgetMultiplier
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $repoRoot

$pythonExe = if ($env:PYTHON) { $env:PYTHON } else { 'C:/Program Files/Python313/python.exe' }
$env:PYTHON = $pythonExe

if ($PerfBudgetMultiplier -gt 0) {
	$env:PERF_BUDGET_MULTIPLIER = "$PerfBudgetMultiplier"
}

function Invoke-Step {
	param(
		[Parameter(Mandatory = $true)][string]$Name,
		[Parameter(Mandatory = $true)][scriptblock]$Script
	)

	Write-Host $Name -ForegroundColor Cyan
	& $Script
	if ($LASTEXITCODE -ne 0) {
		throw "Step failed with exit code ${LASTEXITCODE}: $Name"
	}
}

if (-not $SkipPerf) {
	Invoke-Step "[1/4] Refreshing performance baseline..." {
		& $pythonExe "backend/tools/benchmark_analyze_perf.py"
	}

	Invoke-Step "[2/4] Running backend hardening tests..." {
		& $pythonExe -m pytest "backend/tests/test_day1_golden_regression.py" "backend/tests/test_error_taxonomy.py" "backend/tests/test_day4_perf_guard.py" -q
	}
}
else {
	Write-Host "[1/4] Skipping perf baseline/guard by request (-SkipPerf)." -ForegroundColor Yellow
	Invoke-Step "[2/4] Running backend hardening tests (no perf guard)..." {
		& $pythonExe -m pytest "backend/tests/test_day1_golden_regression.py" "backend/tests/test_error_taxonomy.py" -q
	}
}

Invoke-Step "[3/4] Running frontend smoke fixture..." {
	npm run --prefix frontend smoke:frontend
}

Invoke-Step "[4/4] Running frontend build..." {
	npm run --prefix frontend build
}

Write-Host "Local smoke completed successfully." -ForegroundColor Green
