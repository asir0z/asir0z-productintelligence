. "$PSScriptRoot\lib\Common.ps1"

$ProjectRoot = Get-N8nProjectRoot

Write-Host ""
Write-Host "Exporting workflows with stable filenames..."
Write-Host ""

$result = Export-N8nWorkflowsStable -ProjectRoot $ProjectRoot

if (-not $result.Ok) {
    exit 1
}

$written = @($result.Items)

if ($written.Count -eq 0) {
    Write-Host "No workflows exported."
    exit 0
}

Write-Host "Workflow export complete ($($written.Count) file(s)):"
foreach ($item in $written) {
    $suffixNote = if ($item.CollisionSuffix) { "  [name collision - id suffix kept]" } else { "" }
    Write-Host ("  {0}{1}" -f $item.Path, $suffixNote)
}

exit 0
