<#
.SYNOPSIS
    Validates runtime toolchain, Node dependencies, environment config, and port state.
.DESCRIPTION
    Performs masked configuration checks without ever printing secret or password values.
#>
param(
    [string]$ProjectRoot = "",
    [string]$EnvFile = "",
    [ValidateSet("development", "production")]
    [string]$Mode = "development",
    [switch]$StrictProduction,
    [int]$Port = 0,
    [switch]$FailIfPortBusy,
    [switch]$AutoInstallDependencies,
    [switch]$Quiet
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-BoutiqueProjectRoot -ExplicitRoot $ProjectRoot
if ([string]::IsNullOrWhiteSpace($EnvFile)) {
    $EnvFile = Join-Path $root ".env.local"
} elseif (-not [System.IO.Path]::IsPathRooted($EnvFile)) {
    $EnvFile = Join-Path $root $EnvFile
}

if (-not $Quiet) {
    Write-StepBanner ("Environment Verification ({0})" -f $Mode)
    Write-StepInfo ("Project root : {0}" -f $root)
    Write-StepInfo ("Env file     : {0}" -f $EnvFile)
}

$failures = 0

# 1. PowerShell version check
if ($PSVersionTable.PSVersion.Major -lt 5) {
    Write-StepFail ("PowerShell 5.1 or newer is required (detected {0})." -f $PSVersionTable.PSVersion)
    $failures++
} else {
    Write-StepOk ("PowerShell {0} detected" -f $PSVersionTable.PSVersion)
}

# 2. Node.js, npm, and Git checks
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($null -eq $nodeCmd) {
    Write-StepFail "Node.js was not found on PATH. Install Node.js 22.x LTS and reopen PowerShell."
    $failures++
} else {
    $nodeVerRaw = (& node -v).Trim()
    if ($nodeVerRaw -match '^v(\d+)\.') {
        $major = [int]$matches[1]
        if ($major -lt 20) {
            Write-StepFail ("Node.js >= 20 is required (22.x LTS recommended); detected {0}." -f $nodeVerRaw)
            $failures++
        } elseif ($major -lt 22) {
            Write-StepWarn ("Node.js {0} detected; Node.js 22.x LTS is recommended." -f $nodeVerRaw)
        } else {
            Write-StepOk ("Node.js {0} detected" -f $nodeVerRaw)
        }
    } else {
        Write-StepOk ("Node.js {0} detected" -f $nodeVerRaw)
    }
}

$npmCmd = Get-Command npm -ErrorAction SilentlyContinue
if ($null -eq $npmCmd) {
    Write-StepFail "npm was not found on PATH."
    $failures++
} else {
    $npmVerRaw = (& npm -v).Trim()
    Write-StepOk ("npm {0} detected" -f $npmVerRaw)
}

$gitCmd = Get-Command git -ErrorAction SilentlyContinue
if ($null -eq $gitCmd) {
    Write-StepWarn "git was not found on PATH (deployment Git hygiene checks will not run)."
} else {
    $gitVerRaw = (& git --version).Trim()
    Write-StepOk ("{0}" -f $gitVerRaw)
}

# 3. Project manifest and node_modules
$pkgJson = Join-Path $root "package.json"
if (-not (Test-Path -LiteralPath $pkgJson -PathType Leaf)) {
    Write-StepFail ("package.json not found at {0}." -f $pkgJson)
    exit 1
}

$nodeModulesDir = Join-Path $root "node_modules"
$nextBin = Join-Path $nodeModulesDir ".bin\next.cmd"
if (-not (Test-Path -LiteralPath $nodeModulesDir -PathType Container) -or -not (Test-Path -LiteralPath $nextBin -PathType Leaf)) {
    if ($AutoInstallDependencies) {
        Write-StepWarn "node_modules missing or incomplete; running npm ci..."
        $ciExit = Invoke-NativeStep -Label "npm ci" -WorkingDirectory $root -Executable "npm.cmd" -Arguments @("ci")
        if ($ciExit -ne 0) {
            $failures++
        }
    } else {
        Write-StepFail "Dependencies are not installed (node_modules/.bin/next.cmd missing). Run 'npm ci' or re-run with -AutoInstallDependencies."
        $failures++
    }
} else {
    Write-StepOk "node_modules dependencies present"
}

# 4. Environment configuration validation (masked output only — NEVER print secret values)
if (-not (Test-Path -LiteralPath $EnvFile -PathType Leaf)) {
    Write-StepFail ("Missing environment file: {0}" -f $EnvFile)
    Write-Host ""
    Write-Host "  Remediation:" -ForegroundColor Yellow
    Write-Host "    1. Copy .env.example to .env.local:" -ForegroundColor Gray
    Write-Host ("       Copy-Item '{0}' '{1}'" -f (Join-Path $root ".env.example"), $EnvFile) -ForegroundColor Gray
    Write-Host "    2. Configure required database and cryptographic secrets (DB_PASSWORD, SESSION_SIGNING_SECRET, OTP_HMAC_SECRET, MFA_ENCRYPTION_KEY)." -ForegroundColor Gray
    Write-Host "    3. See docs/DEVELOPMENT-AND-DEPLOYMENT.md for full details." -ForegroundColor Gray
    exit 1
}

$envMap = Import-DotEnvMap -EnvFilePath $EnvFile

$requiredKeys = @(
    "APP_URL",
    "DB_SERVER",
    "DB_PORT",
    "DB_NAME",
    "DB_USER",
    "DB_PASSWORD",
    "SESSION_SIGNING_SECRET",
    "OTP_HMAC_SECRET",
    "MFA_ENCRYPTION_KEY"
)

foreach ($key in $requiredKeys) {
    $status = Get-MaskedEnvStatus -EnvMap $envMap -Key $key
    if ($status -eq "SET") {
        Write-StepOk ("{0} : [SET]" -f $key)
    } else {
        Write-StepFail ("{0} : [{1}] (configure a strong non-placeholder value in {2})" -f $key, $status, (Split-Path -Leaf $EnvFile))
        $failures++
    }
}

# Production-specific hardening checks matching src/backend/config/env.ts
if ($Mode -eq "production") {
    $nodeEnvVal = if ($envMap.ContainsKey("NODE_ENV")) { [string]$envMap["NODE_ENV"] } else { "" }
    if ($nodeEnvVal -ne "production") {
        if ($StrictProduction) {
            Write-StepFail ("NODE_ENV in {0} is '{1}' (must be 'production')." -f (Split-Path -Leaf $EnvFile), $nodeEnvVal)
            $failures++
        } else {
            Write-StepWarn ("NODE_ENV in {0} is '{1}' (must be 'production' on live runtime)." -f (Split-Path -Leaf $EnvFile), $nodeEnvVal)
        }
    }

    $appUrlVal = if ($envMap.ContainsKey("APP_URL")) { [string]$envMap["APP_URL"] } else { "" }
    if ($appUrlVal -match '^http://localhost') {
        if ($StrictProduction) {
            Write-StepFail "APP_URL cannot point to localhost when -StrictProduction is enforced."
            $failures++
        } else {
            Write-StepWarn "APP_URL is currently localhost; set your HTTPS production origin in your hosting secret manager."
        }
    }

    $dbServerVal = if ($envMap.ContainsKey("DB_SERVER")) { [string]$envMap["DB_SERVER"] } else { "localhost" }
    $trustCertVal = if ($envMap.ContainsKey("DB_TRUST_SERVER_CERT")) { [string]$envMap["DB_TRUST_SERVER_CERT"] } else { "true" }
    if ($trustCertVal -eq "true" -and -not (Test-IsLocalSqlHost -ServerName $dbServerVal)) {
        Write-StepFail "DB_TRUST_SERVER_CERT=true is rejected in production for non-local SQL Server hosts."
        $failures++
    }

    $allowDevOtp = if ($envMap.ContainsKey("ALLOW_DEV_OTP_CONSOLE")) { [string]$envMap["ALLOW_DEV_OTP_CONSOLE"] } else { "false" }
    if ($allowDevOtp -eq "true") {
        if ($StrictProduction) {
            Write-StepFail "ALLOW_DEV_OTP_CONSOLE must be 'false' in production."
            $failures++
        } else {
            Write-StepWarn "ALLOW_DEV_OTP_CONSOLE is 'true'; set it to 'false' in production."
        }
    }

    $requireMfa = Get-MaskedEnvStatus -EnvMap $envMap -Key "REQUIRE_PRIVILEGED_MFA"
    if ($requireMfa -ne "SET" -or ([string]$envMap["REQUIRE_PRIVILEGED_MFA"]) -ne "true") {
        Write-StepWarn "REQUIRE_PRIVILEGED_MFA is not 'true'; enable it after TOTP MFA enrollment in production."
    }
}

# Optional external integration status (informational warnings only)
$integrationKeys = @("RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "NEXT_PUBLIC_RAZORPAY_KEY_ID")
$unconfiguredGateway = New-Object System.Collections.Generic.List[string]
foreach ($ik in $integrationKeys) {
    $st = Get-MaskedEnvStatus -EnvMap $envMap -Key $ik
    if ($st -ne "SET") {
        $unconfiguredGateway.Add($ik)
    }
}
if ($unconfiguredGateway.Count -gt 0) {
    Write-StepWarn ("Razorpay keys not configured ({0}); payment endpoints will cleanly report GATEWAY_UNCONFIGURED until populated." -f ($unconfiguredGateway -join ", "))
} else {
    Write-StepOk "Razorpay keys configured"
}

foreach ($provKey in @("MEDIA_PROVIDER", "OTP_PROVIDER", "EMAIL_PROVIDER", "WHATSAPP_PROVIDER", "VIDEO_PROVIDER")) {
    if ($envMap.ContainsKey($provKey) -and -not [string]::IsNullOrWhiteSpace($envMap[$provKey])) {
        Write-StepInfo ("{0} = {1}" -f $provKey, $envMap[$provKey])
    } else {
        Write-StepInfo ("{0} = default" -f $provKey)
    }
}

# 5. Port inspection when requested
if ($Port -gt 0) {
    $listeners = @(Get-PortListeners -Port $Port)
    $busy = ($listeners.Count -gt 0) -or (Test-LocalPortBusy -Port $Port)
    if ($busy) {
        if ($listeners.Count -gt 0) {
            foreach ($l in $listeners) {
                Write-StepWarn ("Port {0} is currently in use by PID {1} ({2})" -f $Port, $l.Pid, $l.ProcessName)
            }
        } else {
            Write-StepWarn ("Port {0} has an active TCP listener on localhost" -f $Port)
        }
        if ($FailIfPortBusy) {
            Write-StepFail ("Port {0} is occupied; refusing to terminate unrelated processes automatically." -f $Port)
            $failures++
        }
    } else {
        Write-StepOk ("Port {0} is available" -f $Port)
    }
}

if ($failures -gt 0) {
    Write-StepFail ("Environment check completed with {0} blocking issue(s)." -f $failures)
    exit 1
}

Write-StepOk "Environment check passed."
exit 0
