<#
.SYNOPSIS
    Template contract for hosting-specific deployment provider adapters.
.DESCRIPTION
    Copy this file to scripts/providers/<ProviderName>.ps1 (for example: Vercel.ps1,
    VPS.ps1, Azure.ps1) and implement Invoke-ProviderPreparation and Invoke-ProviderDeploy.
    Deploy-Production.ps1 automatically discovers scripts/providers/<TargetProvider>.ps1
    and runs all hosting-independent checks before calling these hooks.
    Never store real secrets or credentials inside provider adapter files.
#>

function Invoke-ProviderPreparation {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$ManifestPath,
        [switch]$DryRun
    )

    Write-Host ("[INFO] Provider preparation hook (template) for manifest: {0}" -f $ManifestPath) -ForegroundColor Cyan
    # Validate provider CLI availability (e.g., vercel --version, az --version, ssh)
    # and package or inspect provider-specific configuration without publishing.
    return 0
}

function Invoke-ProviderDeploy {
    param(
        [Parameter(Mandatory = $true)][string]$ProjectRoot,
        [Parameter(Mandatory = $true)][string]$ManifestPath,
        [switch]$DryRun
    )

    if ($DryRun) {
        Write-Host "[INFO] DryRun set: skipping provider publish execution." -ForegroundColor Yellow
        return 0
    }

    throw "Template provider cannot execute live deployment. Copy to scripts/providers/<Provider>.ps1 and implement provider commands."
}
