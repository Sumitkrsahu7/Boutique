# Shared PowerShell 5.1+ / 7+ utilities for local development and deployment automation.
# Pure ASCII syntax intentionally used for rock-solid cross-version compatibility.

function Get-BoutiqueProjectRoot {
    param(
        [string]$ExplicitRoot = ""
    )

    if (-not [string]::IsNullOrWhiteSpace($ExplicitRoot)) {
        return (Resolve-Path -LiteralPath $ExplicitRoot).Path
    }

    # common.ps1 resides in <repo>/scripts/
    return (Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).Path
}

function Write-StepBanner {
    param([Parameter(Mandatory = $true)][string]$Title)
    $line = "=" * 72
    Write-Host ""
    Write-Host $line -ForegroundColor DarkYellow
    Write-Host ("  {0}" -f $Title) -ForegroundColor Yellow
    Write-Host $line -ForegroundColor DarkYellow
}

function Write-StepInfo {
    param([Parameter(Mandatory = $true)][string]$Message)
    Write-Host ("[INFO] {0}" -f $Message) -ForegroundColor Cyan
}

function Write-StepOk {
    param([Parameter(Mandatory = $true)][string]$Message)
    Write-Host ("[OK]   {0}" -f $Message) -ForegroundColor Green
}

function Write-StepWarn {
    param([Parameter(Mandatory = $true)][string]$Message)
    Write-Host ("[WARN] {0}" -f $Message) -ForegroundColor Yellow
}

function Write-StepFail {
    param([Parameter(Mandatory = $true)][string]$Message)
    Write-Host ("[FAIL] {0}" -f $Message) -ForegroundColor Red
}

function Import-DotEnvMap {
    param(
        [Parameter(Mandatory = $true)][string]$EnvFilePath
    )

    $map = @{}
    if (-not (Test-Path -LiteralPath $EnvFilePath -PathType Leaf)) {
        return $map
    }

    $lines = Get-Content -LiteralPath $EnvFilePath -Encoding UTF8
    foreach ($rawLine in $lines) {
        if ($null -eq $rawLine) { continue }
        $trimmed = $rawLine.Trim()
        if ($trimmed.Length -eq 0 -or $trimmed.StartsWith("#")) {
            continue
        }

        if ($trimmed -match '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
            $key = $matches[1]
            $val = $matches[2].Trim()

            if ($val.Length -ge 2) {
                $firstChar = $val.Substring(0, 1)
                $lastChar = $val.Substring($val.Length - 1, 1)
                if (($firstChar -eq '"' -and $lastChar -eq '"') -or ($firstChar -eq "'" -and $lastChar -eq "'")) {
                    $val = $val.Substring(1, $val.Length - 2)
                }
            }

            $map[$key] = $val
        }
    }

    return $map
}

function Test-IsPlaceholderOrWeakValue {
    param([string]$Value)

    if ([string]::IsNullOrWhiteSpace($Value)) {
        return $true
    }

    $v = $Value.Trim()
    if ($v.StartsWith("CHANGE_ME") -or $v.StartsWith("dev-only-")) {
        return $true
    }

    if ($v -match '^<.+>$') {
        return $true
    }

    return $false
}

function Get-MaskedEnvStatus {
    param(
        [Parameter(Mandatory = $true)][hashtable]$EnvMap,
        [Parameter(Mandatory = $true)][string]$Key
    )

    if (-not $EnvMap.ContainsKey($Key)) {
        return "MISSING"
    }

    $raw = [string]$EnvMap[$Key]
    if ([string]::IsNullOrWhiteSpace($raw)) {
        return "EMPTY"
    }

    if (Test-IsPlaceholderOrWeakValue -Value $raw) {
        return "PLACEHOLDER"
    }

    return "SET"
}

function Test-IsLocalSqlHost {
    param([string]$ServerName)

    if ([string]::IsNullOrWhiteSpace($ServerName)) {
        return $true
    }

    $normalized = $ServerName.Trim().ToLowerInvariant()
    # Handle host,port or host\instance formats safely
    $hostPart = ($normalized -split '[,\\]')[0]
    $localNames = @("localhost", "127.0.0.1", "::1", ".", "(local)")
    if ($localNames -contains $hostPart) {
        return $true
    }

    if (-not [string]::IsNullOrWhiteSpace($env:COMPUTERNAME)) {
        if ($hostPart -eq $env:COMPUTERNAME.ToLowerInvariant()) {
            return $true
        }
    }

    return $false
}

function Get-PortListeners {
    param([Parameter(Mandatory = $true)][int]$Port)

    $results = New-Object System.Collections.Generic.List[object]
    $seenPids = @{}

    try {
        $conns = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop)
        foreach ($conn in $conns) {
            $ownerPid = [int]$conn.OwningProcess
            if ($ownerPid -le 0 -or $seenPids.ContainsKey($ownerPid)) {
                continue
            }
            $seenPids[$ownerPid] = $true

            $procName = "unknown"
            $cmdLine = ""
            try {
                $cim = Get-CimInstance Win32_Process -Filter ("ProcessId = {0}" -f $ownerPid) -ErrorAction SilentlyContinue
                if ($null -ne $cim) {
                    $procName = [string]$cim.Name
                    $cmdLine = [string]$cim.CommandLine
                }
            } catch {
                $proc = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
                if ($null -ne $proc) {
                    $procName = $proc.ProcessName
                }
            }

            $results.Add([PSCustomObject]@{
                Pid          = $ownerPid
                ProcessName  = $procName
                LocalAddress = [string]$conn.LocalAddress
                Port         = $Port
                CommandLine  = $cmdLine
            })
        }
    } catch {
        # Fallback to netstat on systems missing NetTCPIP cmdlets
        $netstatLines = @(netstat -ano -p tcp 2>$null | Select-String -Pattern (":$Port\s+.*LISTENING\s+(\d+)\s*$"))
        foreach ($m in $netstatLines) {
            $parts = ($m.Line.Trim() -split '\s+')
            if ($parts.Length -ge 5) {
                $ownerPid = 0
                if ([int]::TryParse($parts[$parts.Length - 1], [ref]$ownerPid) -and $ownerPid -gt 0 -and -not $seenPids.ContainsKey($ownerPid)) {
                    $seenPids[$ownerPid] = $true
                    $proc = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
                    $procName = if ($null -ne $proc) { $proc.ProcessName } else { "unknown" }
                    $results.Add([PSCustomObject]@{
                        Pid          = $ownerPid
                        ProcessName  = $procName
                        LocalAddress = $parts[1]
                        Port         = $Port
                        CommandLine  = ""
                    })
                }
            }
        }
    }

    return @($results.ToArray())
}

function Test-LocalPortBusy {
    param([Parameter(Mandatory = $true)][int]$Port)

    foreach ($addr in @("127.0.0.1", "::1")) {
        $tcp = $null
        try {
            $ip = [System.Net.IPAddress]::Parse($addr)
            $tcp = New-Object System.Net.Sockets.TcpClient($ip.AddressFamily)
            $iar = $tcp.BeginConnect($ip, $Port, $null, $null)
            $connected = $iar.AsyncWaitHandle.WaitOne(350, $false)
            if ($connected -and $tcp.Connected) {
                $tcp.EndConnect($iar)
                return $true
            }
        } catch {
            # Ignore connect failures when probing port occupancy
        } finally {
            if ($null -ne $tcp) { $tcp.Dispose() }
        }
    }
    return $false
}

function Test-HttpEndpoint {
    param(
        [Parameter(Mandatory = $true)][string]$Url,
        [int]$TimeoutSeconds = 5
    )

    try {
        $resp = Invoke-WebRequest -Uri $Url -Method Get -TimeoutSec $TimeoutSeconds -UseBasicParsing -ErrorAction Stop
        return [PSCustomObject]@{
            Reachable  = $true
            StatusCode = [int]$resp.StatusCode
            Content    = [string]$resp.Content
            Error      = ""
        }
    } catch [System.Net.WebException] {
        $webResp = $_.Exception.Response
        if ($null -ne $webResp) {
            $status = [int]([System.Net.HttpWebResponse]$webResp).StatusCode
            $body = ""
            try {
                $reader = New-Object System.IO.StreamReader($webResp.GetResponseStream())
                $body = $reader.ReadToEnd()
                $reader.Dispose()
            } catch {
                $body = ""
            }
            return [PSCustomObject]@{
                Reachable  = $true
                StatusCode = $status
                Content    = $body
                Error      = $_.Exception.Message
            }
        }
        return [PSCustomObject]@{
            Reachable  = $false
            StatusCode = 0
            Content    = ""
            Error      = $_.Exception.Message
        }
    } catch {
        return [PSCustomObject]@{
            Reachable  = $false
            StatusCode = 0
            Content    = ""
            Error      = $_.Exception.Message
        }
    }
}

function Invoke-NativeStep {
    param(
        [Parameter(Mandatory = $true)][string]$Label,
        [Parameter(Mandatory = $true)][string]$WorkingDirectory,
        [Parameter(Mandatory = $true)][string]$Executable,
        [string[]]$Arguments = @()
    )

    Write-StepInfo ("Running {0}: {1} {2}" -f $Label, $Executable, ($Arguments -join " "))
    Push-Location -LiteralPath $WorkingDirectory
    $previousPref = $ErrorActionPreference
    try {
        # Keep native stderr output from causing premature terminating errors in PS 5.1;
        # send native stdout directly to host so only integer exit code is returned.
        $ErrorActionPreference = "Continue"
        $global:LASTEXITCODE = 0
        & $Executable @Arguments | Out-Host
        $code = [int]$LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previousPref
        Pop-Location
    }

    if ($code -eq 0) {
        Write-StepOk ("{0} succeeded (exit code 0)" -f $Label)
    } else {
        Write-StepFail ("{0} failed with exit code {1}" -f $Label, $code)
    }

    return $code
}
