# Starts VINCE Rust core (127.0.0.1:8787) and Vite dashboard (127.0.0.1:5173)
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
$root = 'C:\Projects\AI_Agents\vince'

Write-Host "Starting VINCE Rust Core on http://127.0.0.1:8787 ..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit -Command `"`$env:PATH='$env:USERPROFILE\.cargo\bin;' + `$env:PATH; Set-Location '$root'; cargo run -p vince-core`""

Write-Host "Starting VINCE Dashboard on http://127.0.0.1:5173 ..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit -Command `"Set-Location '$root\frontend'; npm run dev`""
