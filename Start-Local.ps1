<#
.SYNOPSIS
    Pre-flight check, database verification, and managed Next.js local dev launcher.
.DESCRIPTION
    Verifies Node.js/npm, dependencies, .env.local configuration (never prints secrets),
    SQL Server connectivity and migration state, safe port availability, starts the
    Next.js dev server, waits for readiness, opens http://localhost:<Port>/<Locale>,
    and streams dev logs in the foreground until Ctrl+C.
#>
param(
    [ValidateRange(1024, 65535)]
    [int]$Port = 3000,
    [ValidateSet("en", "hi")]
    [string]$Locale = "en",
    [string]$EnvFile = "",
    [ValidateRange(10, 600)]
    [int]$ReadyTimeoutSeconds = 90,
    [Alias("SkipBrowser")]
    [switch]$NoBrowser,
    [switch]$AutoInstallDependencies,
    [switch]$SkipDatabaseCheck
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $root "scripts\common.ps1")

if ([string]::IsNullOrWhiteSpace($EnvFile)) {
    $resolvedEnvFile = Join-Path $root ".env.local"
} elseif (-not [System.IO.Path]::IsPathRooted($EnvFile)) {
    $resolvedEnvFile = Join-Path $root $EnvFile
} else {
    $resolvedEnvFile = $EnvFile
}

function Read-NewLogContent {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][ref]$Offset
    )

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        return ""
    }

    $fs = $null
    $sr = $null
    try {
        $fs = New-Object System.IO.FileStream(
            $Path,
            [System.IO.FileMode]::Open,
            [System.IO.FileAccess]::Read,
            [System.IO.FileShare]::ReadWrite
        )
        if ($fs.Length -le $Offset.Value) {
            return ""
        }
        [void]$fs.Seek($Offset.Value, [System.IO.SeekOrigin]::Begin)
        $sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::UTF8, $true)
        $text = $sr.ReadToEnd()
        $Offset.Value = $fs.Position
        return $text
    } catch {
        return ""
    } finally {
        if ($null -ne $sr) { $sr.Dispose() }
        if ($null -ne $fs) { $fs.Dispose() }
    }
}

function Open-BrowserUrlSafely {
    param([Parameter(Mandatory = $true)][string]$Url)

    Write-StepInfo ("Opening default browser: {0}" -f $Url)
    try {
        Start-Process -FilePath $Url | Out-Null
    } catch {
        Write-StepWarn ("Could not open browser automatically ({0}). Open manually: {1}" -f $_.Exception.Message, $Url)
    }
}

Write-StepBanner "Boutique Studio - Local Development Startup"
Write-StepInfo ("Workspace : {0}" -f $root)
Write-StepInfo ("Target URL: http://localhost:{0}/{1}" -f $Port, $Locale)

# Step 1: Environment, Node/npm, node_modules, and masked .env check
$envScript = Join-Path $root "scripts\check-environment.ps1"
$global:LASTEXITCODE = 0
& $envScript `
    -ProjectRoot $root `
    -EnvFile $resolvedEnvFile `
    -Mode "development" `
    -AutoInstallDependencies:$AutoInstallDependencies
if ($LASTEXITCODE -ne 0) {
    Write-StepFail "Local startup stopped: fix environment issues above and re-run .\Start-Local.ps1."
    exit $LASTEXITCODE
}

# Step 2: SQL Server service, connectivity, and migration verification (non-destructive)
if (-not $SkipDatabaseCheck) {
    $dbScript = Join-Path $root "scripts\check-database.ps1"
    $global:LASTEXITCODE = 0
    & $dbScript -ProjectRoot $root -EnvFile $resolvedEnvFile
    if ($LASTEXITCODE -ne 0) {
        Write-StepFail "Local startup stopped: database verification failed."
        exit $LASTEXITCODE
    }
} else {
    Write-StepWarn "Skipping SQL Server connectivity check (-SkipDatabaseCheck)."
}

# Step 3: Safe port and duplicate server detection (NEVER kill unrelated processes)
$listeners = @(Get-PortListeners -Port $Port)
$portTcpOpen = ($listeners.Count -gt 0) -or (Test-LocalPortBusy -Port $Port)
if ($portTcpOpen) {
    $healthProbe = Test-HttpEndpoint -Url ("http://localhost:{0}/api/health" -f $Port) -TimeoutSeconds 3
    $looksLikeThisApp = $false
    foreach ($listener in $listeners) {
        $cmdLine = [string]$listener.CommandLine
        if (($listener.ProcessName -like "node*") -and ($cmdLine -match [regex]::Escape($root) -or $cmdLine -match 'next')) {
            $looksLikeThisApp = $true
        }
    }

    if ($looksLikeThisApp -or ($healthProbe.Reachable -and $healthProbe.StatusCode -eq 200 -and $healthProbe.Content -match '"database"')) {
        $pids = if ($listeners.Count -gt 0) {
            ($listeners | ForEach-Object { "{0} ({1})" -f $_.Pid, $_.ProcessName }) -join ", "
        } else {
            "active Next.js listener"
        }
        Write-StepOk ("Boutique Studio server already running on port {0} [{1}]; reusing running instance." -f $Port, $pids)
        $targetUrl = ("http://localhost:{0}/{1}" -f $Port, $Locale)
        if (-not $NoBrowser) {
            Open-BrowserUrlSafely -Url $targetUrl
        }
        exit 0
    }

    Write-StepFail ("Port {0} is already occupied by another process:" -f $Port)
    if ($listeners.Count -gt 0) {
        foreach ($listener in $listeners) {
            Write-Host ("  - PID {0} | {1} | {2}" -f $listener.Pid, $listener.ProcessName, $listener.LocalAddress) -ForegroundColor Red
        }
    } else {
        Write-Host ("  - Active TCP listener responding on localhost:{0} (process details restricted in current session)" -f $Port) -ForegroundColor Red
    }
    Write-StepInfo ("Refusing to terminate unrelated process(es). Either stop that process manually or run: .\Start-Local.ps1 -Port {0}" -f ($Port + 1))
    exit 1
}

# Step 4: Launch existing Next.js dev script cleanly with live log tailing
# Write redirected dev logs in OS %TEMP% (outside the workspace) so Turbopack's file watcher
# never treats Next.js stdout log writes as source changes and triggers an infinite HMR reload loop.
$logsDir = Join-Path ([System.IO.Path]::GetTempPath()) "boutique-studio-dev-logs"
if (-not (Test-Path -LiteralPath $logsDir -PathType Container)) {
    New-Item -ItemType Directory -Path $logsDir -Force | Out-Null
}
$stdoutLog = Join-Path $logsDir ("dev-server-{0}-out.log" -f $Port)
$stderrLog = Join-Path $logsDir ("dev-server-{0}-err.log" -f $Port)
"" | Set-Content -LiteralPath $stdoutLog -Encoding UTF8
"" | Set-Content -LiteralPath $stderrLog -Encoding UTF8

$nextEntry = Join-Path $root "node_modules\next\dist\bin\next"
if (-not (Test-Path -LiteralPath $nextEntry -PathType Leaf)) {
    Write-StepFail ("Next.js CLI entrypoint missing at {0}. Run 'npm ci' or re-run with -AutoInstallDependencies." -f $nextEntry)
    exit 1
}

$devArgs = ('"{0}" dev --turbopack --hostname localhost --port {1}' -f $nextEntry, $Port)

Write-StepBanner ("Starting Next.js Dev Server on Port {0}" -f $Port)
Write-StepInfo ("Command: node node_modules/next/dist/bin/next dev --turbopack --hostname localhost --port {0}" -f $Port)

$devProc = $null
$outOffset = [long]0
$errOffset = [long]0
$ready = $false
$targetUrl = ("http://localhost:{0}/{1}" -f $Port, $Locale)
$healthUrl = ("http://localhost:{0}/api/health" -f $Port)

try {
    # Invoke node.exe directly instead of cmd.exe to avoid Windows "Terminate batch job (Y/N)?" prompts on Ctrl+C.
    $devProc = Start-Process `
        -FilePath "node.exe" `
        -ArgumentList $devArgs `
        -WorkingDirectory $root `
        -NoNewWindow `
        -PassThru `
        -RedirectStandardOutput $stdoutLog `
        -RedirectStandardError $stderrLog

    $deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
    Write-StepInfo ("Waiting up to {0}s for server & database readiness..." -f $ReadyTimeoutSeconds)

    while ((Get-Date) -lt $deadline) {
        $chunkOut = Read-NewLogContent -Path $stdoutLog -Offset ([ref]$outOffset)
        if (-not [string]::IsNullOrEmpty($chunkOut)) {
            Write-Host -NoNewline $chunkOut
        }
        $chunkErr = Read-NewLogContent -Path $stderrLog -Offset ([ref]$errOffset)
        if (-not [string]::IsNullOrEmpty($chunkErr)) {
            Write-Host -NoNewline $chunkErr -ForegroundColor Yellow
        }

        if ($devProc.HasExited) {
            Write-StepFail ("Next.js dev server exited prematurely with code {0}." -f $devProc.ExitCode)
            Write-StepInfo ("Check error log: {0}" -f $stderrLog)
            exit 1
        }

        $health = Test-HttpEndpoint -Url $healthUrl -TimeoutSeconds 10
        if ($health.Reachable -and $health.StatusCode -eq 200) {
            $page = Test-HttpEndpoint -Url $targetUrl -TimeoutSeconds 15
            if ($page.Reachable -and $page.StatusCode -eq 200) {
                $ready = $true
                break
            }
        } elseif ($health.Reachable -and $health.StatusCode -eq 503) {
            $page = Test-HttpEndpoint -Url $targetUrl -TimeoutSeconds 15
            if ($page.Reachable) {
                Write-StepWarn "/api/health returned HTTP 503 (database degraded), though Next.js responded."
                $ready = $true
                break
            }
        }

        Start-Sleep -Milliseconds 1000
    }

    if (-not $ready) {
        Write-StepFail ("Timed out after {0}s waiting for {1} to become ready." -f $ReadyTimeoutSeconds, $targetUrl)
        Write-StepInfo ("Check error log: {0}" -f $stderrLog)
        exit 1
    }

    Write-Host ""
    Write-StepOk ("Application ready: {0}" -f $targetUrl)
    Write-StepInfo "Press Ctrl+C to stop the development server cleanly."

    if (-not $NoBrowser) {
        Open-BrowserUrlSafely -Url $targetUrl
    }

    # Keep terminal attached so live Next.js logs remain visible
    while (-not $devProc.HasExited) {
        $chunkOut = Read-NewLogContent -Path $stdoutLog -Offset ([ref]$outOffset)
        if (-not [string]::IsNullOrEmpty($chunkOut)) {
            Write-Host -NoNewline $chunkOut
        }
        $chunkErr = Read-NewLogContent -Path $stderrLog -Offset ([ref]$errOffset)
        if (-not [string]::IsNullOrEmpty($chunkErr)) {
            Write-Host -NoNewline $chunkErr -ForegroundColor Yellow
        }
        Start-Sleep -Milliseconds 350
    }

    $exitCode = [int]$devProc.ExitCode
    if ($exitCode -notin @(0, 130, -1073741510, 3221225786)) {
        Write-StepFail ("Dev server exited with code {0}." -f $exitCode)
        exit $exitCode
    }
    Write-StepOk "Local dev server stopped."
} finally {
    if ($null -ne $devProc -and -not $devProc.HasExited) {
        Write-StepInfo ("Stopping dev server process tree (PID {0})..." -f $devProc.Id)
        try {
            & taskkill.exe /PID $devProc.Id /T /F 2>$null | Out-Null
        } catch {
            Stop-Process -Id $devProc.Id -Force -ErrorAction SilentlyContinue
        }
        Write-StepOk "Local dev server stopped."
    }
}

exit 0
