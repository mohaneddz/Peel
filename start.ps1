# Launch Telegram Sticker Studio (FastAPI Backend + Vite Frontend)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Host "Starting Sticker Studio Backend on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
$backend = Start-Process -FilePath "$root\backend\.venv\Scripts\python.exe" `
    -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000" `
    -WorkingDirectory "$root\backend" `
    -PassThru

Write-Host "Starting Sticker Studio Frontend on http://localhost:5173 ..." -ForegroundColor Magenta
Set-Location "$root\frontend"
try {
    npm run dev
} finally {
    if ($backend -and !$backend.HasExited) {
        Stop-Process -Id $backend.Id -Force
    }
}
