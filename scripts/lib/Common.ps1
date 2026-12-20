function Get-N8nProjectRoot {
    return (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
}

function Get-N8nWebhookUrl {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ProjectRoot
    )

    $webhookUrl = "http://localhost:5678"
    $envFile = Join-Path $ProjectRoot ".env"

    if (Test-Path $envFile) {
        Get-Content $envFile | ForEach-Object {
            if ($_ -match '^\s*WEBHOOK_URL\s*=\s*(.+)\s*$') {
                $webhookUrl = $Matches[1].Trim()
            }
        }
    }

    return $webhookUrl
}

function Test-DockerDaemon {
    docker info *> $null
    return ($LASTEXITCODE -eq 0)
}

function Test-NamedContainerRunning {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Name
    )

    $container = docker ps --filter "name=^${Name}$" --format "{{.Names}}" 2>$null
    return ($LASTEXITCODE -eq 0 -and $container -eq $Name)
}

function Test-N8nContainerRunning {
    return (Test-NamedContainerRunning -Name "n8n")
}

function Test-GotenbergContainerRunning {
    return (Test-NamedContainerRunning -Name "gotenberg")
}

function Get-ContainerStatusLabel {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Name
    )

    if (Test-NamedContainerRunning -Name $Name) {
        return "Running"
    }

    $exists = docker ps -a --filter "name=^${Name}$" --format "{{.Names}}" 2>$null
    if ($LASTEXITCODE -eq 0 -and $exists -eq $Name) {
        return "Stopped"
    }

    return "Not found"
}

function Set-N8nProjectLocation {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ProjectRoot
    )

    Set-Location $ProjectRoot
}

function Invoke-N8nDockerCompose {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ProjectRoot,

        [Parameter(ValueFromRemainingArguments = $true)]
        [string[]]$ComposeArgs
    )

    Set-N8nProjectLocation -ProjectRoot $ProjectRoot
    & docker compose @ComposeArgs
}

function Invoke-N8nScript {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ProjectRoot,

        [Parameter(Mandatory = $true)]
        [string]$ScriptName
    )

    $scriptPath = Join-Path $ProjectRoot "scripts\$ScriptName"

    if (-not (Test-Path $scriptPath)) {
        Write-Host ""
        Write-Host "Script bulunamadi: $scriptPath"
        return $false
    }

    & $scriptPath
    return ($LASTEXITCODE -eq 0)
}

function Get-SafeFileName {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Name
    )

    $invalid = [IO.Path]::GetInvalidFileNameChars() -join ''
    $safe = [regex]::Replace($Name, "[$([regex]::Escape($invalid))]", '_')
    $safe = ($safe -replace '\s+', '_').Trim('_')

    if ([string]::IsNullOrWhiteSpace($safe)) {
        return "workflow"
    }

    return $safe
}

function Get-N8nWorkflowObjectFromFile {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path
    )

    $raw = Get-Content -LiteralPath $Path -Raw -ErrorAction Stop
    $content = $raw | ConvertFrom-Json

    if ($content -is [System.Array]) {
        if ($content.Count -eq 0) {
            return $null
        }
        return $content[0]
    }

    return $content
}

function Find-N8nWorkflowFileById {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ExportDir,

        [Parameter(Mandatory = $true)]
        [string]$WorkflowId
    )

    if (-not (Test-Path -LiteralPath $ExportDir)) {
        return $null
    }

    foreach ($file in Get-ChildItem -LiteralPath $ExportDir -Filter "*.json" -File) {
        try {
            $workflow = Get-N8nWorkflowObjectFromFile -Path $file.FullName
            if ($null -ne $workflow -and [string]$workflow.id -eq [string]$WorkflowId) {
                return $file.FullName
            }
        } catch {
            continue
        }
    }

    return $null
}

function Resolve-N8nWorkflowExportPath {
    param(
        [Parameter(Mandatory = $true)]
        [string]$ExportDir,

        [Parameter(Mandatory = $true)]
        [string]$SafeName,

        [Parameter(Mandatory = $true)]
        [string]$WorkflowId
    )

    $preferredPath = Join-Path $ExportDir "$SafeName.json"
    $collisionPath = Join-Path $ExportDir "${SafeName}_${WorkflowId}.json"
    $existingById = Find-N8nWorkflowFileById -ExportDir $ExportDir -WorkflowId $WorkflowId

    $preferredAvailable = $true
    if (Test-Path -LiteralPath $preferredPath) {
        try {
            $existing = Get-N8nWorkflowObjectFromFile -Path $preferredPath
            if ($null -ne $existing -and [string]$existing.id -ne [string]$WorkflowId) {
                $preferredAvailable = $false
            }
        } catch {
            $preferredAvailable = $false
        }
    }

    if ($preferredAvailable) {
        return [pscustomobject]@{
            TargetPath      = $preferredPath
            PreviousPath    = $existingById
            CollisionSuffix = $false
        }
    }

    # Preferred name is owned by a different workflow — keep/use id suffix.
    $previous = $existingById
    if (-not $previous -and (Test-Path -LiteralPath $collisionPath)) {
        $previous = $collisionPath
    }

    return [pscustomobject]@{
        TargetPath      = $collisionPath
        PreviousPath    = $previous
        CollisionSuffix = $true
    }
}

function Export-N8nWorkflowsStable {
    <#
    .SYNOPSIS
      Export all n8n workflows into workflows/ using stable readable filenames.
    .OUTPUTS
      PSCustomObject with Ok (bool), Items (array), Message (string)
    #>
    param(
        [Parameter(Mandatory = $true)]
        [string]$ProjectRoot
    )

    $fail = {
        param([string]$Message)
        Write-Host "ERROR: $Message"
        return [pscustomobject]@{
            Ok      = $false
            Items   = @()
            Message = $Message
        }
    }

    $ExportDir = Join-Path $ProjectRoot "workflows"
    $ContainerExportDir = "/tmp/n8n_workflows_export"

    if (-not (Test-Path -LiteralPath $ExportDir)) {
        New-Item -ItemType Directory -Path $ExportDir | Out-Null
    }

    if (-not (Test-DockerDaemon)) {
        return (& $fail "Docker is not running. Start Docker Desktop / the Docker daemon first.")
    }

    if (-not (Test-N8nContainerRunning)) {
        return (& $fail "n8n container is not running. Start the stack first (Manager option 1).")
    }

    docker exec n8n sh -c "rm -rf '$ContainerExportDir' && mkdir -p '$ContainerExportDir'" 2>&1 | Out-Host
    if ($LASTEXITCODE -ne 0) {
        return (& $fail "Failed to prepare export directory inside the n8n container.")
    }

    $exportResult = docker exec n8n n8n export:workflow --all --separate --pretty --output="$ContainerExportDir/" 2>&1
    Write-Host $exportResult
    if ($LASTEXITCODE -ne 0) {
        return (& $fail "n8n export:workflow failed.")
    }

    $LocalTempDir = Join-Path $env:TEMP ("n8n_workflows_export_" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Path $LocalTempDir | Out-Null

    $written = New-Object System.Collections.Generic.List[object]

    try {
        docker cp "n8n:${ContainerExportDir}" "$LocalTempDir" 2>&1 | Out-Null
        if ($LASTEXITCODE -ne 0) {
            return (& $fail "Failed to copy exported workflows from the n8n container.")
        }

        $exportFolder = Join-Path $LocalTempDir (Split-Path $ContainerExportDir -Leaf)
        $exportedFiles = @(Get-ChildItem -LiteralPath $exportFolder -Filter "*.json" -File)

        foreach ($file in $exportedFiles) {
            $workflow = Get-N8nWorkflowObjectFromFile -Path $file.FullName
            if ($null -eq $workflow -or [string]::IsNullOrWhiteSpace([string]$workflow.id)) {
                Write-Host "WARNING: Skipping invalid export file: $($file.Name)"
                continue
            }

            $safeName = Get-SafeFileName -Name ([string]$workflow.name)
            $resolved = Resolve-N8nWorkflowExportPath -ExportDir $ExportDir -SafeName $safeName -WorkflowId ([string]$workflow.id)

            Copy-Item -LiteralPath $file.FullName -Destination $resolved.TargetPath -Force

            if (
                $resolved.PreviousPath -and
                ($resolved.PreviousPath -ne $resolved.TargetPath) -and
                (Test-Path -LiteralPath $resolved.PreviousPath)
            ) {
                Remove-Item -LiteralPath $resolved.PreviousPath -Force
            }

            [void]$written.Add([pscustomobject]@{
                Path            = $resolved.TargetPath
                Name            = [string]$workflow.name
                Id              = [string]$workflow.id
                CollisionSuffix = [bool]$resolved.CollisionSuffix
            })
        }

        return [pscustomobject]@{
            Ok      = $true
            Items   = $written.ToArray()
            Message = "Exported $($written.Count) workflow(s)."
        }
    }
    finally {
        if (Test-Path -LiteralPath $LocalTempDir) {
            Remove-Item -LiteralPath $LocalTempDir -Recurse -Force -ErrorAction SilentlyContinue
        }

        docker exec n8n sh -c "rm -rf '$ContainerExportDir'" *> $null
    }
}

function Test-GitBlockedPath {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path
    )

    $normalized = ($Path -replace '\\', '/').TrimStart('./')
    $blocked = @(
        '^\.env$',
        '^\.env\.',
        '^n8n_data(/|$)',
        '^backup(/|$)',
        '(^|/)credentials(/|$)',
        '\.sqlite(-shm|-wal)?$',
        '\.db$'
    )

    foreach ($pattern in $blocked) {
        if ($normalized -match $pattern) {
            return $true
        }
    }

    return $false
}

function Wait-ForContinue {
    Read-Host "Devam etmek icin Enter'a basin"
}
