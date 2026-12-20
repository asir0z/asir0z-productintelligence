. "$PSScriptRoot\lib\Common.ps1"

$ProjectRoot = Get-N8nProjectRoot
$BackupDir = Join-Path $ProjectRoot "backup\workflows"

if (-not (Test-Path $BackupDir)) {
    New-Item -ItemType Directory -Path $BackupDir | Out-Null
}

if (-not (Test-N8nContainerRunning)) {
    Write-Host ""
    Write-Host "n8n container calismiyor. Once n8n'i baslatin."
    exit 1
}

$Date = Get-Date -Format "yyyy-MM-dd_HH-mm"
$OutputFile = "workflow_$Date.json"

docker exec n8n n8n export:workflow --all --output="/tmp/$OutputFile"

if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "Workflow backup basarisiz."
    exit 1
}

docker cp "n8n:/tmp/$OutputFile" "$BackupDir\$OutputFile"

if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "Backup dosyasi kopyalanamadi."
    exit 1
}

Write-Host ""
Write-Host "Workflow backup tamamlandi: $BackupDir\$OutputFile"
