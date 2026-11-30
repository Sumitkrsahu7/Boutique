<#
.SYNOPSIS
    Hosting-independent production deployment preparation and verification pipeline.
.DESCRIPTION
    Executes pre-flight environment checks, Git workspace inspection, Prettier/TypeScript/ESLint
    checks, unit/security/integration test suites, non-destructive SQL Server migration and
    backup readiness checks, production build, build artifact verification, and deployment report
    generation. Stops before publishing unless explicit Execute mode, provider adapter, backup
    confirmation, and interactive confirmation are supplied. Never prints secrets.
#>
param(
    [ValidateSet("PreparationOnly", "DryRun", "Execute")]
    [string]$Mode = "PreparationOnly",
    [switch]$DryRun,
    [string]$TargetProvider = "None",
    [string]$EnvFile = "",
    [string]$HealthCheckUrl = "",
    [switch]$StrictProductionEnv,
    [switch]$StrictGit,
    [switch]$AllowPendingMigrations,
    [switch]$ConfirmBackupReady,
    [switch]$ConfirmPublish
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $root "scripts\common.ps1")

if ($DryRun) {
    $Mode = "DryRun"
}

$isExecuteMode = ($Mode -eq "Execute")
$enforceStrictGit = [bool]($StrictGit -or $isExecuteMode)
$enforceStrictEnv = [bool]($StrictProductionEnv -or $isExecuteMode)
$enforceBackupConfirm = [bool]($isExecuteMode)

if ([string]::IsNullOrWhiteSpace($EnvFile)) {
    $resolvedEnvFile = Join-Path $root ".env.local"
} elseif (-not [System.IO.Path]::IsPathRooted($EnvFile)) {
    $resolvedEnvFile = Join-Path $root $EnvFile
} else {
    $resolvedEnvFile = $EnvFile
}

$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$deployRoot = Join-Path $root "storage\deployment"
$prepDir = Join-Path $deployRoot ("prep-{0}" -f $timestamp)
New-Item -ItemType Directory -Path $prepDir -Force | Out-Null

$dbJsonPath = Join-Path $prepDir "db-status.json"
$verifyJsonPath = Join-Path $prepDir "verify-status.json"
$manifestPath = Join-Path $prepDir "deployment-manifest.json"
$reportPath = Join-Path $prepDir "deployment-report.md"
$latestReportPath = Join-Path $deployRoot "deployment-report-latest.md"

$stepResults = New-Object System.Collections.Generic.List[object]

function Add-PipelineStep {
    param(
        [string]$Step,
        [string]$Status,
        [string]$Detail
    )
    $stepResults.Add([PSCustomObject]@{
        Step   = $Step
        Status = $Status
        Detail = $Detail
    })
}

function Write-DeploymentReport {
    param(
        [string]$FinalOutcome,
        [hashtable]$GitMeta,
        [object]$DbMeta,
        [object]$VerifyMeta
    )

    $lines = New-Object System.Collections.Generic.List[string]
    $lines.Add("# Production Deployment Preparation Report")
    $lines.Add("")
    $lines.Add(("- **Timestamp:** {0}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz")))
    $lines.Add(("- **Pipeline Mode:** {0}" -f $Mode))
    $lines.Add(("- **Target Provider:** {0}" -f $TargetProvider))
    $lines.Add(("- **Outcome:** {0}" -f $FinalOutcome))
    $lines.Add(("- **Git Branch:** {0}" -f $GitMeta.branch))
    $lines.Add(("- **Git HEAD Commit:** {0}" -f $GitMeta.headCommit))
    $lines.Add(("- **Git Clean Tree:** {0}" -f $GitMeta.isClean))
    $lines.Add(("- **Uncommitted / Untracked Count:** {0}" -f $GitMeta.dirtyCount))
    $lines.Add("")
    $lines.Add("## Pipeline Step Results")
    $lines.Add("")
    $lines.Add("| Step | Status | Detail |")
    $lines.Add("|---|---|---|")
    foreach ($sr in $stepResults) {
        $cleanDetail = ($sr.Detail -replace '\|', '/')
        $lines.Add(("| {0} | {1} | {2} |" -f $sr.Step, $sr.Status, $cleanDetail))
    }

    $lines.Add("")
    $lines.Add("## Database & Backup Readiness")
    $lines.Add("")
    if ($null -ne $DbMeta) {
        $lines.Add(("- **Database:** {0} ({1}, Recovery: {2})" -f $DbMeta.databaseName, $DbMeta.productVersion, $DbMeta.recoveryModel))
        $lines.Add(("- **Applied Migrations:** {0}" -f $DbMeta.appliedCount))
        $lines.Add(("- **Pending Migrations:** {0}" -f (@($DbMeta.pendingMigrations).Count)))
        $lines.Add(("- **Backup Scripts Verified:** {0}" -f $DbMeta.backupScriptsReady))
        $lines.Add(("- **Explicit Backup Confirmation (`-ConfirmBackupReady`):** {0}" -f $DbMeta.backupConfirmed))
        if ($DbMeta.lastFullBackupUtc) {
            $lines.Add(("- **Latest `msdb` Full Backup:** {0}" -f $DbMeta.lastFullBackupUtc))
        } elseif ($DbMeta.backupQueryNote) {
            $lines.Add(("- **Backup Inspection Note:** {0}" -f $DbMeta.backupQueryNote))
        }
    } else {
        $lines.Add("- Database check did not complete.")
    }

    $lines.Add("")
    $lines.Add("## Build & Hygiene Verification")
    $lines.Add("")
    if ($null -ne $VerifyMeta) {
        $lines.Add(("- **Next.js BUILD_ID:** {0}" -f $VerifyMeta.buildId))
        $lines.Add(("- **Product WebP Assets:** {0}" -f $VerifyMeta.catalogWebpCount))
        $lines.Add(("- **Tracked Env Files:** {0}" -f (@($VerifyMeta.trackedSecretFiles).Count)))
        $lines.Add(("- **Live Health Probe:** {0}" -f $VerifyMeta.healthCheckStatus))
    } else {
        $lines.Add("- Artifact verification did not complete.")
    }

    $lines.Add("")
    $lines.Add("## Pre-Publish Checklist")
    $lines.Add("")
    $lines.Add('- Never commit `.env.local` or secrets; configure secret manager in target host.')
    $lines.Add('- Verify SQL Server backup (`database/backup_restore/backup_database.sql` or managed PITR) before running migrations (`npm run db:migrate`).')
    $lines.Add('- Ensure `NODE_ENV=production`, HTTPS `APP_URL`, `DB_TRUST_SERVER_CERT=false` (non-local DB), `REQUIRE_PRIVILEGED_MFA=true`, and Razorpay/SMS/Email/Media provider secrets are set.')

    $content = $lines -join [Environment]::NewLine
    $content | Set-Content -LiteralPath $reportPath -Encoding UTF8
    $content | Set-Content -LiteralPath $latestReportPath -Encoding UTF8
}

$gitMeta = @{
    hasGit     = $false
    branch     = "unknown"
    headCommit = "none"
    isClean    = $false
    dirtyCount = 0
}
$dbMeta = $null
$verifyMeta = $null

Write-StepBanner ("Production Deployment Preparation ({0} | Provider: {1})" -f $Mode, $TargetProvider)
Write-StepInfo ("Artifact prep dir : {0}" -f $prepDir)

try {
    # ------------------------------------------------------------------
    # Step 1: Environment inspection (masked secrets only)
    # ------------------------------------------------------------------
    $envScript = Join-Path $root "scripts\check-environment.ps1"
    $global:LASTEXITCODE = 0
    & $envScript `
        -ProjectRoot $root `
        -EnvFile $resolvedEnvFile `
        -Mode "production" `
        -StrictProduction:$enforceStrictEnv
    if ($LASTEXITCODE -ne 0) {
        Add-PipelineStep "1. Environment Validation" "FAIL" "Missing or invalid required configuration"
        throw "Environment validation failed."
    }
    Add-PipelineStep "1. Environment Validation" "PASS" ("Validated {0} (masked checks passed; strict={1})" -f (Split-Path -Leaf $resolvedEnvFile), $enforceStrictEnv)

    # ------------------------------------------------------------------
    # Step 2: Project & Git status / branch / uncommitted changes
    # ------------------------------------------------------------------
    Write-StepBanner "Git Repository & Release Hygiene Check"
    $gitCmd = Get-Command git -ErrorAction SilentlyContinue
    if ($null -eq $gitCmd -or -not (Test-Path -LiteralPath (Join-Path $root ".git"))) {
        if ($enforceStrictGit) {
            Add-PipelineStep "2. Git Status & Branch" "FAIL" "Git executable or .git repository missing in strict mode"
            throw "Git repository check failed."
        }
        Write-StepWarn "Git executable or .git directory unavailable; continuing preparation without Git metadata."
        Add-PipelineStep "2. Git Status & Branch" "WARN" "Git unavailable"
    } else {
        $gitMeta.hasGit = $true
        Push-Location -LiteralPath $root
        $prevPref = $ErrorActionPreference
        try {
            $ErrorActionPreference = "Continue"
            $branchOut = (& git branch --show-current 2>$null | Out-String).Trim()
            if (-not [string]::IsNullOrWhiteSpace($branchOut)) {
                $gitMeta.branch = $branchOut
            }

            $headOut = (& git rev-parse --short HEAD 2>$null | Out-String).Trim()
            if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($headOut)) {
                $gitMeta.headCommit = $headOut
            } else {
                $gitMeta.headCommit = "NO_COMMITS_YET"
            }

            $porcelain = @(& git status --porcelain 2>$null | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
            $gitMeta.dirtyCount = $porcelain.Count
            $gitMeta.isClean = ($porcelain.Count -eq 0 -and $gitMeta.headCommit -ne "NO_COMMITS_YET")
        } finally {
            $ErrorActionPreference = $prevPref
            Pop-Location
        }

        Write-StepInfo ("Branch: {0} | HEAD: {1} | Modified/Untracked items: {2}" -f $gitMeta.branch, $gitMeta.headCommit, $gitMeta.dirtyCount)
        if ($gitMeta.isClean) {
            Write-StepOk "Git working tree is clean and committed."
            Add-PipelineStep "2. Git Status & Branch" "PASS" ("Branch {0} @ {1} (clean tree)" -f $gitMeta.branch, $gitMeta.headCommit)
        } else {
            $msg = if ($gitMeta.headCommit -eq "NO_COMMITS_YET") {
                ("Repository has no commits yet ({0} untracked/pending items). Create an initial verified commit before publishing." -f $gitMeta.dirtyCount)
            } else {
                ("Working tree has {0} uncommitted/untracked item(s). Commit changes before live deployment." -f $gitMeta.dirtyCount)
            }
            if ($enforceStrictGit) {
                Write-StepFail $msg
                Add-PipelineStep "2. Git Status & Branch" "FAIL" $msg
                throw $msg
            }
            Write-StepWarn $msg
            Add-PipelineStep "2. Git Status & Branch" "WARN" $msg
        }
    }

    # ------------------------------------------------------------------
    # Step 3: Code quality checks (Prettier, TypeScript, ESLint)
    # ------------------------------------------------------------------
    $qualityScript = Join-Path $root "scripts\run-quality-checks.ps1"
    $global:LASTEXITCODE = 0
    & $qualityScript -ProjectRoot $root
    if ($LASTEXITCODE -ne 0) {
        Add-PipelineStep "3. Quality Checks (Prettier/TSC/ESLint)" "FAIL" ("Exited with code {0}" -f $LASTEXITCODE)
        throw "Code quality checks failed."
    }
    Add-PipelineStep "3. Quality Checks (Prettier/TSC/ESLint)" "PASS" "format:check, typecheck, and lint passed"

    # ------------------------------------------------------------------
    # Step 4: Automated tests (Unit, Security, SQL Integration)
    # ------------------------------------------------------------------
    $testsScript = Join-Path $root "scripts\run-tests.ps1"
    $global:LASTEXITCODE = 0
    & $testsScript -ProjectRoot $root
    if ($LASTEXITCODE -ne 0) {
        Add-PipelineStep "4. Automated Test Suites" "FAIL" ("Exited with code {0}" -f $LASTEXITCODE)
        throw "Automated tests failed."
    }
    Add-PipelineStep "4. Automated Test Suites" "PASS" "Unit, security, and integration tests passed"

    # ------------------------------------------------------------------
    # Step 5: Database connectivity, pending migration safety, backup readiness
    # ------------------------------------------------------------------
    $dbScript = Join-Path $root "scripts\check-database.ps1"
    $failPending = [bool](-not $AllowPendingMigrations)
    $global:LASTEXITCODE = 0
    & $dbScript `
        -ProjectRoot $root `
        -EnvFile $resolvedEnvFile `
        -FailOnPendingMigrations:$failPending `
        -RequireBackupConfirmation:$enforceBackupConfirm `
        -ConfirmBackupReady:$ConfirmBackupReady `
        -JsonOutputPath $dbJsonPath
    if ($LASTEXITCODE -ne 0) {
        Add-PipelineStep "5. Database & Backup Readiness" "FAIL" ("Exited with code {0}" -f $LASTEXITCODE)
        throw "Database or backup readiness check failed."
    }
    if (Test-Path -LiteralPath $dbJsonPath) {
        $dbMeta = Get-Content -LiteralPath $dbJsonPath -Raw | ConvertFrom-Json
    }
    $dbDetail = if ($null -ne $dbMeta) {
        ("DB {0} | Applied migrations: {1} | Pending: {2} | Backup confirmed: {3}" -f $dbMeta.databaseName, $dbMeta.appliedCount, @($dbMeta.pendingMigrations).Count, $dbMeta.backupConfirmed)
    } else {
        "Database check passed"
    }
    if ($null -ne $dbMeta -and -not $dbMeta.backupConfirmed) {
        Add-PipelineStep "5. Database & Backup Readiness" "WARN" ($dbDetail + " (confirm verified backup before live deploy)")
    } else {
        Add-PipelineStep "5. Database & Backup Readiness" "PASS" $dbDetail
    }

    # ------------------------------------------------------------------
    # Step 6: Production build
    # ------------------------------------------------------------------
    Write-StepBanner "Production Build (next build --webpack)"
    $buildCode = Invoke-NativeStep -Label "Next.js production build" -WorkingDirectory $root -Executable "npm.cmd" -Arguments @("run", "build")
    if ($buildCode -ne 0) {
        Add-PipelineStep "6. Production Build" "FAIL" ("npm run build exited with code {0}" -f $buildCode)
        throw "Production build failed."
    }
    Add-PipelineStep "6. Production Build" "PASS" "Clean webpack production build succeeded"

    # ------------------------------------------------------------------
    # Step 7: Post-build deployment verification
    # ------------------------------------------------------------------
    $verifyScript = Join-Path $root "scripts\verify-deployment.ps1"
    $global:LASTEXITCODE = 0
    & $verifyScript `
        -ProjectRoot $root `
        -HealthUrl $HealthCheckUrl `
        -JsonOutputPath $verifyJsonPath
    if ($LASTEXITCODE -ne 0) {
        Add-PipelineStep "7. Deployment Artifact Verification" "FAIL" ("Exited with code {0}" -f $LASTEXITCODE)
        throw "Deployment artifact verification failed."
    }
    if (Test-Path -LiteralPath $verifyJsonPath) {
        $verifyMeta = Get-Content -LiteralPath $verifyJsonPath -Raw | ConvertFrom-Json
    }
    Add-PipelineStep "7. Deployment Artifact Verification" "PASS" ("BUILD_ID {0}, {1} WebP assets, clean Git secrets check" -f $verifyMeta.buildId, $verifyMeta.catalogWebpCount)

    # ------------------------------------------------------------------
    # Step 8: Hosting-independent staging manifest & provider hook
    # ------------------------------------------------------------------
    Write-StepBanner "Deployment Package Manifest & Provider Adapter"
    $envMap = Import-DotEnvMap -EnvFilePath $resolvedEnvFile
    $pkgJsonObj = Get-Content -LiteralPath (Join-Path $root "package.json") -Raw | ConvertFrom-Json

    $manifest = [PSCustomObject]@{
        generatedAtUtc   = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
        appName          = $pkgJsonObj.name
        appVersion       = $pkgJsonObj.version
        mode             = $Mode
        targetProvider   = $TargetProvider
        nodeVersion      = (& node -v).Trim()
        git              = $gitMeta
        database         = $dbMeta
        build            = $verifyMeta
        integrationState = [PSCustomObject]@{
            razorpayConfigured  = ((Get-MaskedEnvStatus -EnvMap $envMap -Key "RAZORPAY_KEY_ID") -eq "SET")
            otpProvider         = if ($envMap.ContainsKey("OTP_PROVIDER") -and -not [string]::IsNullOrWhiteSpace($envMap["OTP_PROVIDER"])) { $envMap["OTP_PROVIDER"] } else { "UNCONFIGURED" }
            emailProvider       = if ($envMap.ContainsKey("EMAIL_PROVIDER") -and -not [string]::IsNullOrWhiteSpace($envMap["EMAIL_PROVIDER"])) { $envMap["EMAIL_PROVIDER"] } else { "UNCONFIGURED" }
            whatsappProvider    = if ($envMap.ContainsKey("WHATSAPP_PROVIDER") -and -not [string]::IsNullOrWhiteSpace($envMap["WHATSAPP_PROVIDER"])) { $envMap["WHATSAPP_PROVIDER"] } else { "UNCONFIGURED" }
            mediaProvider       = if ($envMap.ContainsKey("MEDIA_PROVIDER") -and -not [string]::IsNullOrWhiteSpace($envMap["MEDIA_PROVIDER"])) { $envMap["MEDIA_PROVIDER"] } else { "LOCAL_DISK" }
            videoProvider       = if ($envMap.ContainsKey("VIDEO_PROVIDER") -and -not [string]::IsNullOrWhiteSpace($envMap["VIDEO_PROVIDER"])) { $envMap["VIDEO_PROVIDER"] } else { "MANUAL_LINK" }
        }
    }
    $manifest | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $manifestPath -Encoding UTF8
    Write-StepOk ("Deployment manifest created: {0}" -f $manifestPath)

    $providerAdapterPath = Join-Path $root ("scripts\providers\{0}.ps1" -f $TargetProvider)
    if ($TargetProvider -ne "None") {
        if (Test-Path -LiteralPath $providerAdapterPath -PathType Leaf) {
            Write-StepInfo ("Loading provider adapter: {0}" -f $providerAdapterPath)
            . $providerAdapterPath
            if (Get-Command Invoke-ProviderPreparation -ErrorAction SilentlyContinue) {
                $prepCode = Invoke-ProviderPreparation -ProjectRoot $root -ManifestPath $manifestPath -DryRun:($Mode -ne "Execute")
                if ($prepCode -ne 0) {
                    Add-PipelineStep "8. Provider Preparation" "FAIL" ("Provider preparation returned {0}" -f $prepCode)
                    throw "Provider preparation failed."
                }
            }
            Add-PipelineStep "8. Provider Preparation" "PASS" ("Adapter executed for {0}" -f $TargetProvider)
        } else {
            $adapterMsg = ("No provider adapter found at scripts/providers/{0}.ps1 (see ProviderAdapter.template.ps1)." -f $TargetProvider)
            if ($isExecuteMode) {
                Add-PipelineStep "8. Provider Preparation" "FAIL" $adapterMsg
                throw $adapterMsg
            }
            Write-StepWarn $adapterMsg
            Add-PipelineStep "8. Provider Preparation" "WARN" $adapterMsg
        }
    } else {
        Add-PipelineStep "8. Provider Preparation" "PASS" "Hosting-independent mode (TargetProvider=None)"
    }

    # ------------------------------------------------------------------
    # Step 9: Explicit Confirmation Gate (Never publish unintentionally)
    # ------------------------------------------------------------------
    if (-not $isExecuteMode) {
        Add-PipelineStep "9. Publish Confirmation Gate" "STOPPED_SAFE" ("Stopped before publish in {0} mode; zero external changes made" -f $Mode)
        Write-DeploymentReport -FinalOutcome "PREPARATION_COMPLETE_NO_PUBLISH" -GitMeta $gitMeta -DbMeta $dbMeta -VerifyMeta $verifyMeta
        Write-StepBanner "Preparation Complete (Stopped Before Publish)"
        Write-StepOk ("Report generated : {0}" -f $reportPath)
        Write-StepOk ("Latest report    : {0}" -f $latestReportPath)
        Write-StepInfo "No external hosting publish or destructive database operation was performed."
        exit 0
    }

    if ($TargetProvider -eq "None" -or -not (Test-Path -LiteralPath $providerAdapterPath -PathType Leaf)) {
        Add-PipelineStep "9. Publish Confirmation Gate" "FAIL" "Cannot execute publish without a configured TargetProvider adapter"
        throw ("TargetProvider '{0}' does not have an adapter under scripts/providers/." -f $TargetProvider)
    }

    if (-not $ConfirmPublish) {
        Add-PipelineStep "9. Publish Confirmation Gate" "FAIL" "Missing -ConfirmPublish flag"
        throw "Live execution requires -ConfirmPublish and interactive confirmation."
    }

    $confirmation = Read-Host ("Type DEPLOY to publish build {0} to {1}" -f $verifyMeta.buildId, $TargetProvider)
    if ($confirmation -ne "DEPLOY") {
        Add-PipelineStep "9. Publish Confirmation Gate" "CANCELLED" "Interactive confirmation phrase did not match DEPLOY"
        throw "Publish cancelled by operator."
    }

    $deployCode = Invoke-ProviderDeploy -ProjectRoot $root -ManifestPath $manifestPath
    if ($deployCode -ne 0) {
        Add-PipelineStep "9. Provider Publish" "FAIL" ("Provider deploy returned {0}" -f $deployCode)
        throw "Provider deploy failed."
    }

    Add-PipelineStep "9. Provider Publish" "PASS" ("Published cleanly via {0}" -f $TargetProvider)
    Write-DeploymentReport -FinalOutcome "DEPLOYED" -GitMeta $gitMeta -DbMeta $dbMeta -VerifyMeta $verifyMeta
    Write-StepOk ("Deployment completed and report saved to {0}" -f $reportPath)
    exit 0
} catch {
    $errMessage = $_.Exception.Message
    Write-DeploymentReport -FinalOutcome ("STOPPED_ON_FAILURE: " + $errMessage) -GitMeta $gitMeta -DbMeta $dbMeta -VerifyMeta $verifyMeta
    Write-StepBanner "Deployment Pipeline Stopped"
    Write-StepFail $errMessage
    Write-StepInfo ("Diagnostic report saved: {0}" -f $reportPath)
    exit 1
}
