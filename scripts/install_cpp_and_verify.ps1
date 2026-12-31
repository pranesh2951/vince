# Installs the missing "Desktop development with C++" workload + Windows SDK
# into the EXISTING Visual Studio Community 2022 installation, then compiles
# and runs all VINCE Rust unit tests.
# Run in: Win + X -> Terminal (Admin)

$ErrorActionPreference = 'Continue'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "ERROR: Please open Terminal (Admin) via Win+X first." -ForegroundColor Red
    Read-Host "Press Enter to exit"
    exit 1
}

$setup = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\setup.exe"
$vsPath = 'C:\Program Files\Microsoft Visual Studio\2022\Community'

Write-Host "`n[1/3] Adding Desktop development with C++ + Windows SDK to VS 2022 Community..." -ForegroundColor Cyan
Write-Host "      (This downloads ~2-3 GB and takes 3-10 minutes. Please leave this window open.)" -ForegroundColor Gray
& $setup modify `
    --installPath "$vsPath" `
    --add Microsoft.VisualStudio.Workload.VCTools `
    --includeRecommended `
    --passive `
    --norestart
Write-Host "  VS Installer exit code: $LASTEXITCODE" -ForegroundColor Green

Write-Host "`n[2/3] Verifying MSVC linker & Windows SDK..." -ForegroundColor Cyan
$vcvars = Join-Path $vsPath 'VC\Auxiliary\Build\vcvars64.bat'
$k32 = Get-ChildItem 'C:\Program Files (x86)\Windows Kits' -Recurse -Filter 'kernel32.lib' -ErrorAction SilentlyContinue | Select-Object -First 1
Write-Host "  vcvars64.bat: $(Test-Path $vcvars)"
Write-Host "  kernel32.lib: $(if ($k32) { $k32.FullName } else { 'NOT FOUND' })"

if (-not (Test-Path $vcvars) -or -not $k32) {
    Write-Host "ERROR: C++ workload or Windows SDK still missing. Check Visual Studio Installer GUI." -ForegroundColor Red
    Read-Host "Press Enter to exit"
    exit 1
}

Write-Host "`n[3/3] Running cargo test --workspace for VINCE..." -ForegroundColor Cyan
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
Set-Location 'C:\Projects\AI_Agents\vince'
cargo test --workspace
$rc = $LASTEXITCODE
Write-Host "  cargo test exit code: $rc" -ForegroundColor $(if ($rc -eq 0) { 'Green' } else { 'Red' })

if ($rc -eq 0) {
    Write-Host "`n=== LOCAL RUST + VINCE SETUP VERIFIED ===" -ForegroundColor Green
    Write-Host "Run next: powershell -ExecutionPolicy Bypass -File C:\Projects\AI_Agents\vince\scripts\start-vince.ps1" -ForegroundColor Yellow
}
Read-Host "Press Enter to close"
