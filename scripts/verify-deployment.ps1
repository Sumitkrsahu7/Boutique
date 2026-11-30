<#
.SYNOPSIS
    Verifies Next.js build artifacts, static media assets, Git secret hygiene, and optional HTTP health.
#>
param(
    [string]$ProjectRoot = "",
    [string]$HealthUrl = "",
    [int]$TimeoutSeconds = 15,
    [string]$JsonOutputPath = ""
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-BoutiqueProjectRoot -ExplicitRoot $ProjectRoot
Write-StepBanner "Deployment Artifact & Hygiene Verification"

$failures = 0

# 1. Required Next.js production build outputs
$requiredBuildFiles = @(
    ".next\BUILD_ID",
    ".next\routes-manifest.json",
    ".next\build-manifest.json",
    ".next\required-server-files.json",
    ".next\server\app-paths-manifest.json"
)

$buildId = ""
foreach ($rel in $requiredBuildFiles) {
    $full = Join-Path $root $rel
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
        Write-StepFail ("Missing production build artifact: {0}" -f $rel)
        $failures++
    }
}
if ($failures -eq 0) {
    $buildId = (Get-Content -LiteralPath (Join-Path $root ".next\BUILD_ID") -Raw).Trim()
    Write-StepOk ("Next.js production build verified (BUILD_ID: {0})" -f $buildId)
}

# 2. Required static assets and localization files
$requiredAssets = @(
    "public\favicon.ico",
    "public\images\editorial\hero-atelier.webp",
    "src\app\icon.svg",
    "messages\en.json",
    "messages\hi.json"
)
foreach ($rel in $requiredAssets) {
    $full = Join-Path $root $rel
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
        Write-StepFail ("Missing required runtime asset or locale file: {0}" -f $rel)
        $failures++
    }
}

$catalogWebps = @(Get-ChildItem -LiteralPath (Join-Path $root "public\images\catalog") -Filter "*.webp" -File -ErrorAction SilentlyContinue)
if ($catalogWebps.Count -eq 0) {
    Write-StepFail "No WebP product images found in public/images/catalog/."
    $failures++
} else {
    Write-StepOk ("Verified {0} product WebP assets and core static/i18n files" -f $catalogWebps.Count)
}

# 3. Git secret tracking guard
$trackedSecrets = @()
$gitCmd = Get-Command git -ErrorAction SilentlyContinue
if ($null -ne $gitCmd) {
    Push-Location -LiteralPath $root
    $prevPref = $ErrorActionPreference
    try {
        $ErrorActionPreference = "Continue"
        $trackedOutput = @(& git ls-files .env .env.local .env.production.local 2>$null)
        foreach ($item in $trackedOutput) {
            if (-not [string]::IsNullOrWhiteSpace($item)) {
                $trackedSecrets += $item.Trim()
            }
        }
    } finally {
        $ErrorActionPreference = $prevPref
        Pop-Location
    }

    if ($trackedSecrets.Count -gt 0) {
        Write-StepFail ("Sensitive env file(s) are tracked by Git: {0}. Remove from Git index immediately." -f ($trackedSecrets -join ", "))
        $failures++
    } else {
        Write-StepOk "Git secret hygiene verified (no .env* files tracked)"
    }
}

# 4. Optional live HTTP health endpoint probe
$healthStatus = "NOT_CHECKED"
if (-not [string]::IsNullOrWhiteSpace($HealthUrl)) {
    Write-StepInfo ("Probing live health endpoint: {0}" -f $HealthUrl)
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $probe = $null
    while ((Get-Date) -lt $deadline) {
        $probe = Test-HttpEndpoint -Url $HealthUrl -TimeoutSeconds 5
        if ($probe.Reachable -and $probe.StatusCode -eq 200) {
            break
        }
        Start-Sleep -Milliseconds 500
    }

    if ($null -ne $probe -and $probe.Reachable -and $probe.StatusCode -eq 200 -and $probe.Content -match '"ok"\s*:\s*true') {
        Write-StepOk ("Health endpoint returned HTTP 200 healthy: {0}" -f $HealthUrl)
        $healthStatus = "HEALTHY_200"
    } else {
        $codeLabel = if ($null -ne $probe) { $probe.StatusCode } else { 0 }
        Write-StepFail ("Health endpoint probe failed ({0}, HTTP {1})" -f $HealthUrl, $codeLabel)
        $healthStatus = ("FAILED_HTTP_{0}" -f $codeLabel)
        $failures++
    }
}

if (-not [string]::IsNullOrWhiteSpace($JsonOutputPath)) {
    $parentDir = Split-Path -Parent $JsonOutputPath
    if (-not [string]::IsNullOrWhiteSpace($parentDir) -and -not (Test-Path -LiteralPath $parentDir)) {
        New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
    }
    [PSCustomObject]@{
        buildId            = $buildId
        catalogWebpCount   = $catalogWebps.Count
        trackedSecretFiles = @($trackedSecrets)
        healthCheckStatus  = $healthStatus
        passed             = ($failures -eq 0)
    } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $JsonOutputPath -Encoding UTF8
}

if ($failures -gt 0) {
    Write-StepFail ("Deployment verification failed with {0} issue(s)." -f $failures)
    exit 1
}

Write-StepOk "Deployment artifact verification passed."
exit 0
