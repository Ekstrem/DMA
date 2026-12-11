# Негативный контроль (TE-001): сборка с подложенным stale-флагом.
# Делает копию bcc-snapshot.json с stale-флагом, собирает DMA, запускает stale-marker.spec,
# возвращает оригинал и пересобирает. Живые файлы данных не меняются на выходе.
param([switch]$Keep)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$snap = Join-Path $root "src\data\bcc-snapshot.json"
$backup = "$snap.te-backup"
Copy-Item $snap $backup -Force
try {
  $json = Get-Content $snap -Raw -Encoding UTF8 | ConvertFrom-Json
  $stale = @{ reason = "negative-control TE-001"; since = "2026-12-11T00:00:00Z" }
  $obj = $json | ConvertTo-Json -Depth 100 -Compress
  # вставляем stale рядом с fetchedAt (серверный формат: поле stale объекта в корне items-файла)
  $patched = $obj -replace '"fetchedAt"', '"stale":{"reason":"negative-control TE-001","since":"2026-12-11T00:00:00Z"},"fetchedAt"'
  Set-Content $snap $patched -Encoding UTF8 -NoNewline
  Push-Location $root
  npm run build 2>&1 | Select-Object -Last 2
  Pop-Location
  $env:E2E_NEGATIVE = "1"
  Push-Location $PSScriptRoot
  npx playwright test stale-marker.spec.mjs
  Pop-Location
} finally {
  Pop-Location -ErrorAction SilentlyContinue
  if (-not $Keep) {
    Copy-Item $backup $snap -Force
    Remove-Item $backup -Force
    Push-Location $root
    npm run build 2>&1 | Select-Object -Last 1
    Pop-Location
  }
}
