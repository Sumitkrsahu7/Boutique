<#
.SYNOPSIS
    Runs code formatting, TypeScript type checking, and ESLint verification.
#>
param(
    [string]$ProjectRoot = "",
    [switch]$SkipFormat,
    [switch]$SkipTypecheck,
    [switch]$SkipLint
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-BoutiqueProjectRoot -ExplicitRoot $ProjectRoot
Write-StepBanner "Code Quality Checks (Prettier, TypeScript, ESLint)"

if (-not $SkipFormat) {
    $code = Invoke-NativeStep -Label "Prettier format check" -WorkingDirectory $root -Executable "npm.cmd" -Arguments @("run", "format:check")
    if ($code -ne 0) { exit $code }
} else {
    Write-StepWarn "Skipping Prettier format check (-SkipFormat)"
}

if (-not $SkipTypecheck) {
    $code = Invoke-NativeStep -Label "TypeScript check" -WorkingDirectory $root -Executable "npm.cmd" -Arguments @("run", "typecheck")
    if ($code -ne 0) { exit $code }
} else {
    Write-StepWarn "Skipping TypeScript check (-SkipTypecheck)"
}

if (-not $SkipLint) {
    $code = Invoke-NativeStep -Label "ESLint check" -WorkingDirectory $root -Executable "npm.cmd" -Arguments @("run", "lint")
    if ($code -ne 0) { exit $code }
} else {
    Write-StepWarn "Skipping ESLint check (-SkipLint)"
}

Write-StepOk "All selected quality checks passed."
exit 0
