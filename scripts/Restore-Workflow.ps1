. "$PSScriptRoot\lib\Common.ps1"

$ProjectRoot = Get-N8nProjectRoot
$BackupDir = Join-Path $ProjectRoot "backup\workflows"

if (-not (Test-Path $BackupDir)) {
    Write-Host ""
    Write-Host "Backup klasoru bulunamadi: $BackupDir"
    exit 1
}

$backups = Get-ChildItem -Path $BackupDir -Filter "workflow_*.json" | Sort-Object LastWriteTime -Descending

if ($backups.Count -eq 0) {
    Write-Host ""
    Write-Host "Geri yuklenecek workflow backup dosyasi bulunamadi."
    exit 1
}

if (-not (Test-N8nContainerRunning)) {
    Write-Host ""
    Write-Host "n8n container calismiyor. Once n8n'i baslatin."
    exit 1
}

Write-Host ""
Write-Host "Mevcut workflow backup dosyalari:"
Write-Host ""

for ($i = 0; $i -lt $backups.Count; $i++) {
    $file = $backups[$i]
    Write-Host "$($i + 1)) $($file.Name)  ($($file.LastWriteTime.ToString('yyyy-MM-dd HH:mm')))"
}

Write-Host ""
$selection = Read-Host "Dosya numarasi secin"

if ($selection -notmatch '^\d+$' -or [int]$selection -lt 1 -or [int]$selection -gt $backups.Count) {
    Write-Host ""
    Write-Host "Gecersiz secim."
    exit 1
}

$selectedFile = $backups[[int]$selection - 1].FullName
$containerPath = "/tmp/restore_workflows.json"

docker cp "$selectedFile" "n8n:$containerPath"

if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "Dosya container'a kopyalanamadi."
    exit 1
}

docker exec n8n n8n import:workflow --input="$containerPath"

if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "Workflow geri yukleme basarisiz."
    exit 1
}

Write-Host ""
Write-Host "Workflow geri yukleme tamamlandi: $($backups[[int]$selection - 1].Name)"
