# Launches the native VINCE Tauri 2 desktop application.
# Windows PowerShell 5.1 compatible.

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$exePath = Join-Path $repoRoot 'target\release\vince-desktop.exe'
$dbPath = if ($env:LOCALAPPDATA) {
    Join-Path (Join-Path $env:LOCALAPPDATA 'VINCE') 'vince.db'
} else {
    Join-Path (Join-Path $repoRoot 'data') 'vince.db'
}

if (-not (Test-Path -LiteralPath $exePath -PathType Leaf)) {
    Write-Host ''
    Write-Host 'ERROR: VINCE desktop executable not found:' -ForegroundColor Red
    Write-Host "  $exePath" -ForegroundColor Yellow
    Write-Host ''
    Write-Host 'Build the release desktop app first:' -ForegroundColor Cyan
    Write-Host "  1. cd `"$repoRoot\frontend`"; npm run build" -ForegroundColor White
    Write-Host "  2. cd `"$repoRoot`"; cargo build --release -p vince-desktop" -ForegroundColor White
    Write-Host ''
    Write-Host 'Or launch development mode (Rust core + Vite dev server):' -ForegroundColor Cyan
    Write-Host "  .\scripts\start-vince.ps1" -ForegroundColor White
    Write-Host ''
    exit 1
}

Write-Host 'Launching VINCE Desktop...' -ForegroundColor Cyan
Write-Host "  Executable : $exePath" -ForegroundColor Gray
Write-Host "  WorkDir    : $repoRoot" -ForegroundColor Gray
Write-Host '  Local API  : http://127.0.0.1:8787' -ForegroundColor Gray
Write-Host "  SQLite DB  : $dbPath (%LOCALAPPDATA%\VINCE\vince.db)" -ForegroundColor Gray

Start-Process -FilePath $exePath -WorkingDirectory $repoRoot
Write-Host 'VINCE Desktop started.' -ForegroundColor Green
