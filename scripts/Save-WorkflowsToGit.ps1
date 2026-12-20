<#
.SYNOPSIS
  Export n8n workflows to workflows/ with stable names, then optionally commit and push.
.NOTES
  Never stages .env, credentials, n8n_data, backup/, or database files.
  Never pushes without explicit confirmation.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"

. "$PSScriptRoot\lib\Common.ps1"

$ProjectRoot = Get-N8nProjectRoot
Set-Location -LiteralPath $ProjectRoot

function Write-Step {
    param([string]$Message)
    Write-Host ""
    Write-Host "==> $Message"
}

function Get-WorkflowGitPorcelain {
    git status --porcelain -- "workflows/" 2>$null
}

# --- Preconditions -----------------------------------------------------------

Write-Step "Checking Docker and n8n"

if (-not (Test-DockerDaemon)) {
    Write-Host "ERROR: Docker is not running."
    Write-Host "Start Docker Desktop, then retry. Or use Manager option 1 after Docker is up."
    exit 1
}

if (-not (Test-N8nContainerRunning)) {
    Write-Host "ERROR: n8n container is not running."
    Write-Host "Start the stack first (Manager option 1 / docker compose up -d)."
    exit 1
}

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "ERROR: git is not available on PATH."
    exit 1
}

git rev-parse --is-inside-work-tree *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: $ProjectRoot is not a git repository."
    exit 1
}

# --- Export ------------------------------------------------------------------

Write-Step "Exporting workflows from n8n (stable filenames)"

$result = Export-N8nWorkflowsStable -ProjectRoot $ProjectRoot
if (-not $result.Ok) {
    exit 1
}

$written = @($result.Items)

if ($written.Count -eq 0) {
    Write-Host "No workflows found in n8n. Nothing to save."
    exit 0
}

Write-Host "Exported $($written.Count) workflow(s):"
foreach ($item in $written) {
    $suffixNote = if ($item.CollisionSuffix) { "  [name collision - id suffix]" } else { "" }
    Write-Host ("  {0}{1}" -f $item.Path, $suffixNote)
}

# --- Detect workflow changes -------------------------------------------------

Write-Step "Checking for workflow changes"

$workflowStatus = @(Get-WorkflowGitPorcelain)

if ($workflowStatus.Count -eq 0) {
    Write-Host "No workflow file changes detected under workflows/."
    Write-Host "Nothing to commit. (n8n UI save is already in the Docker volume.)"
    exit 0
}

Write-Host ""
Write-Host "git status (workflows/):"
git status -- "workflows/"
Write-Host ""
Write-Host "git diff --stat (workflows/):"
git diff --stat -- "workflows/"
git diff --cached --stat -- "workflows/"

# --- Commit message ----------------------------------------------------------

Write-Step "Commit"
$commitMessage = Read-Host "Commit message"

if ([string]::IsNullOrWhiteSpace($commitMessage)) {
    Write-Host "ERROR: Commit message cannot be empty. Aborting without staging."
    exit 1
}

# --- Stage workflow files only ----------------------------------------------

Write-Step "Staging workflow files"

git add -- "workflows/"
if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: Failed to stage workflows/."
    exit 1
}

# Refuse if any blocked path somehow got staged
$staged = @(git diff --cached --name-only)
foreach ($path in $staged) {
    if (Test-GitBlockedPath -Path $path) {
        Write-Host "ERROR: Blocked/secret path was staged: $path"
        Write-Host "Unstaging and aborting."
        git reset HEAD -- $path *> $null
        exit 1
    }
    if ($path -notmatch '^workflows/') {
        Write-Host "ERROR: Unexpected non-workflow path staged: $path"
        git reset HEAD -- $path *> $null
        exit 1
    }
}

# Offer to include other safe tracked changes (never blocked paths)
$otherDirty = @(git status --porcelain | Where-Object {
    $_ -notmatch '^\?\? ' -or $_ -match '.'
} | ForEach-Object {
    if ($_ -match '^(..)\s+(.+)$') { $Matches[2].Trim('"') }
} | Where-Object {
    $_ -and ($_ -notmatch '^workflows/') -and -not (Test-GitBlockedPath -Path $_)
})

$otherDirty = @($otherDirty | Select-Object -Unique)

if ($otherDirty.Count -gt 0) {
    Write-Host ""
    Write-Host "Other modified files (not staged):"
    foreach ($p in $otherDirty) {
        Write-Host "  $p"
    }
    $includeOther = Read-Host "Stage these additional files too? (y/N)"
    if ($includeOther -match '^(y|yes)$') {
        foreach ($p in $otherDirty) {
            if (Test-GitBlockedPath -Path $p) {
                Write-Host "Skipping blocked path: $p"
                continue
            }
            git add -- "$p"
            if ($LASTEXITCODE -ne 0) {
                Write-Host "WARNING: Could not stage $p"
            }
        }
    }
}

$stagedAfter = @(git diff --cached --name-only)
if ($stagedAfter.Count -eq 0) {
    Write-Host "Nothing staged. Aborting."
    exit 0
}

Write-Host ""
Write-Host "Staged files:"
foreach ($p in $stagedAfter) {
    Write-Host "  $p"
}

$confirmCommit = Read-Host "Create commit now? (Y/n)"
if ($confirmCommit -match '^(n|no)$') {
    Write-Host "Unstaging and aborting."
    git restore --staged -- $stagedAfter 2>$null
    if ($LASTEXITCODE -ne 0) {
        git reset HEAD -- $stagedAfter *> $null
    }
    exit 1
}

git commit -m "$commitMessage"
if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: git commit failed."
    exit 1
}

Write-Host "Commit created."

# --- Optional push -----------------------------------------------------------

Write-Step "Push"
$branch = (git rev-parse --abbrev-ref HEAD).Trim()
$pushConfirm = Read-Host "Push to origin/$branch now? (y/N)"

if ($pushConfirm -match '^(y|yes)$') {
    git push -u origin HEAD
    if ($LASTEXITCODE -ne 0) {
        Write-Host "ERROR: git push failed. Commit exists locally; push manually when ready."
        exit 1
    }
    Write-Host "Pushed to origin/$branch."
} else {
    Write-Host "Skipped push. Commit is local only."
}

Write-Host ""
Write-Host "Done."
exit 0
