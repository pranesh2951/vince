# Creates the Windows Desktop shortcut for the native VINCE Tauri 2 desktop application.
# Windows PowerShell 5.1 compatible.

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$shortcutPath = 'C:\Users\prane\OneDrive\Desktop\VINCE.lnk'
$desktopDir = Split-Path -Parent $shortcutPath
$exePath = Join-Path $repoRoot 'target\release\vince-desktop.exe'
$iconPath = Join-Path $repoRoot 'apps\desktop\src-tauri\icons\icon.ico'
$description = "VINCE $([char]0x2014) Personal Intelligence Operating Environment"

if (-not (Test-Path -LiteralPath $desktopDir -PathType Container)) {
    Write-Host "ERROR: Target Desktop directory does not exist: $desktopDir" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path -LiteralPath $iconPath -PathType Leaf)) {
    Write-Host "ERROR: VINCE icon file not found: $iconPath" -ForegroundColor Red
    exit 1
}

if (-not (Test-Path -LiteralPath $exePath -PathType Leaf)) {
    Write-Host "WARNING: Desktop executable does not exist yet: $exePath" -ForegroundColor Yellow
    Write-Host 'The shortcut will be created, but build the release binary before launching:' -ForegroundColor Yellow
    Write-Host "  cd `"$repoRoot\frontend`"; npm run build" -ForegroundColor White
    Write-Host "  cd `"$repoRoot`"; cargo build --release -p vince-desktop" -ForegroundColor White
}

$shell = New-Object -ComObject WScript.Shell
try {
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = $exePath
    $shortcut.WorkingDirectory = $repoRoot
    $shortcut.IconLocation = $iconPath
    $shortcut.Description = $description
    $shortcut.Save()
}
finally {
    if ($null -ne $shortcut) {
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shortcut)
    }
    if ($null -ne $shell) {
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
    }
}

Write-Host 'Created VINCE Desktop shortcut:' -ForegroundColor Green
Write-Host "  ShortcutPath     : $shortcutPath" -ForegroundColor Gray
Write-Host "  TargetPath       : $exePath" -ForegroundColor Gray
Write-Host "  WorkingDirectory : $repoRoot" -ForegroundColor Gray
Write-Host "  IconLocation     : $iconPath" -ForegroundColor Gray
Write-Host "  Description      : $description" -ForegroundColor Gray
