<#
.SYNOPSIS
    Runs automated unit, security, and SQL Server integration test suites.
#>
param(
    [string]$ProjectRoot = "",
    [switch]$SkipUnit,
    [switch]$SkipSecurity,
    [switch]$SkipIntegration
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-BoutiqueProjectRoot -ExplicitRoot $ProjectRoot
Write-StepBanner "Automated Test Suites"

if (-not $SkipUnit) {
    $code = Invoke-NativeStep -Label "Unit tests" -WorkingDirectory $root -Executable "npm.cmd" -Arguments @("run", "test:unit")
    if ($code -ne 0) { exit $code }
} else {
    Write-StepWarn "Skipping unit tests (-SkipUnit)"
}

if (-not $SkipSecurity) {
    $code = Invoke-NativeStep -Label "Security tests" -WorkingDirectory $root -Executable "npm.cmd" -Arguments @("run", "test:security")
    if ($code -ne 0) { exit $code }
} else {
    Write-StepWarn "Skipping security tests (-SkipSecurity)"
}

if (-not $SkipIntegration) {
    $code = Invoke-NativeStep -Label "SQL Server integration tests" -WorkingDirectory $root -Executable "npm.cmd" -Arguments @("run", "test:integration")
    if ($code -ne 0) { exit $code }
} else {
    Write-StepWarn "Skipping integration tests (-SkipIntegration)"
}

Write-StepOk "All selected test suites passed."
exit 0
