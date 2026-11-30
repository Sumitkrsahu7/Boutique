<#
.SYNOPSIS
    Non-destructive SQL Server connectivity, migration safety, and backup readiness check.
.DESCRIPTION
    Checks local SQL Server service status, TCP port reachability, database connectivity
    via the installed 'mssql' driver, dbo.SchemaMigrations checksum alignment vs disk
    migrations, and backup/recovery prerequisites. Never modifies or deletes data.
#>
param(
    [string]$ProjectRoot = "",
    [string]$EnvFile = "",
    [switch]$FailOnPendingMigrations,
    [switch]$RequireBackupConfirmation,
    [switch]$ConfirmBackupReady,
    [string]$JsonOutputPath = ""
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-BoutiqueProjectRoot -ExplicitRoot $ProjectRoot
if ([string]::IsNullOrWhiteSpace($EnvFile)) {
    $EnvFile = Join-Path $root ".env.local"
} elseif (-not [System.IO.Path]::IsPathRooted($EnvFile)) {
    $EnvFile = Join-Path $root $EnvFile
}

Write-StepBanner "Database & Migration Readiness Check"

if (-not (Test-Path -LiteralPath $EnvFile -PathType Leaf)) {
    Write-StepFail ("Environment file not found: {0}" -f $EnvFile)
    exit 1
}

$envMap = Import-DotEnvMap -EnvFilePath $EnvFile
$dbServer = if ($envMap.ContainsKey("DB_SERVER") -and -not [string]::IsNullOrWhiteSpace($envMap["DB_SERVER"])) { $envMap["DB_SERVER"] } else { "localhost" }
$dbPortRaw = if ($envMap.ContainsKey("DB_PORT") -and -not [string]::IsNullOrWhiteSpace($envMap["DB_PORT"])) { $envMap["DB_PORT"] } else { "1433" }
$dbInstance = if ($envMap.ContainsKey("DB_INSTANCE")) { $envMap["DB_INSTANCE"] } else { "" }
$dbName = if ($envMap.ContainsKey("DB_NAME") -and -not [string]::IsNullOrWhiteSpace($envMap["DB_NAME"])) { $envMap["DB_NAME"] } else { "BoutiqueStudioDB" }
$dbUser = if ($envMap.ContainsKey("DB_USER") -and -not [string]::IsNullOrWhiteSpace($envMap["DB_USER"])) { $envMap["DB_USER"] } else { "boutique_app" }
$dbPassStatus = Get-MaskedEnvStatus -EnvMap $envMap -Key "DB_PASSWORD"

Write-StepInfo ("Target SQL Server : {0} (DB: {1}, User: {2})" -f $dbServer, $dbName, $dbUser)

if ($dbPassStatus -ne "SET") {
    Write-StepFail ("DB_PASSWORD is [{0}] in {1}. Configure SQL Server credentials first." -f $dbPassStatus, (Split-Path -Leaf $EnvFile))
    exit 1
}

# 1. Local SQL Server service & TCP probe when targeting local host
$isLocal = Test-IsLocalSqlHost -ServerName $dbServer
if ($isLocal) {
    $sqlServices = @()
    $scmAccessible = $true
    try {
        $sqlServices = @(Get-Service -Name "MSSQL*" -ErrorAction Stop | Where-Object { $_.Name -eq "MSSQLSERVER" -or $_.Name -like "MSSQL$*" })
    } catch {
        $scmAccessible = $false
        Write-StepWarn "Unable to query Windows Service Control Manager for MSSQL*; continuing with TCP and SQL driver check."
    }

    if ($scmAccessible -and $sqlServices.Count -gt 0) {
        $runningServices = @($sqlServices | Where-Object { $_.Status -eq "Running" })
        if ($runningServices.Count -eq 0) {
            $names = ($sqlServices | ForEach-Object { "{0} ({1})" -f $_.Name, $_.Status }) -join ", "
            Write-StepFail ("No local SQL Server database engine service is Running: {0}. Start it via services.msc or 'Start-Service MSSQLSERVER'." -f $names)
            exit 1
        }
        foreach ($svc in $runningServices) {
            Write-StepOk ("SQL Server service running: {0} ({1})" -f $svc.Name, $svc.DisplayName)
        }
    } elseif ($scmAccessible) {
        Write-StepWarn "No local MSSQL* Windows service found via Get-Service; continuing with TCP/driver connectivity check."
    }

    if ([string]::IsNullOrWhiteSpace($dbInstance)) {
        $portNum = 1433
        [void][int]::TryParse($dbPortRaw, [ref]$portNum)
        $tcp = New-Object System.Net.Sockets.TcpClient
        try {
            $iar = $tcp.BeginConnect("127.0.0.1", $portNum, $null, $null)
            $connected = $iar.AsyncWaitHandle.WaitOne(3000, $false)
            if (-not $connected -or -not $tcp.Connected) {
                Write-StepFail ("TCP port {0} on localhost is not reachable. Ensure TCP/IP is enabled in SQL Server Configuration Manager." -f $portNum)
                exit 1
            }
            $tcp.EndConnect($iar)
            Write-StepOk ("SQL Server TCP port {0} reachable" -f $portNum)
        } finally {
            $tcp.Dispose()
        }
    }
}

# 2. Verify backup/restore & rollback SQL scripts exist
$backupScript = Join-Path $root "database\backup_restore\backup_database.sql"
$restoreScript = Join-Path $root "database\backup_restore\restore_database.sql"
$rollbacksDir = Join-Path $root "database\rollbacks"

$backupScriptsPresent = (Test-Path -LiteralPath $backupScript -PathType Leaf) -and (Test-Path -LiteralPath $restoreScript -PathType Leaf)
if ($backupScriptsPresent) {
    Write-StepOk "Backup and restore SQL scripts verified in database/backup_restore/"
} else {
    Write-StepFail "Missing backup or restore SQL script under database/backup_restore/."
    exit 1
}

if (Test-Path -LiteralPath $rollbacksDir -PathType Container) {
    $rbCount = @(Get-ChildItem -LiteralPath $rollbacksDir -Filter "*.sql" -File).Count
    Write-StepInfo ("Rollback scripts present in database/rollbacks/: {0}" -f $rbCount)
}

# 3. Run read-only mssql probe via Node (never puts DB_PASSWORD in argv/stdout)
$probeScript = @'
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const sql = require("mssql");

function parseEnvFile(filePath) {
  const out = {};
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(trimmed);
    if (!match) continue;
    let val = match[2].trim();
    if (val.length >= 2 && ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))) {
      val = val.slice(1, -1);
    }
    out[match[1]] = val;
  }
  return out;
}

(async () => {
  const root = process.env.BOUTIQUE_PROBE_ROOT;
  const envPath = process.env.BOUTIQUE_PROBE_ENV_FILE;
  const env = parseEnvFile(envPath);

  const server = env.DB_SERVER || "localhost";
  const port = Number(env.DB_PORT || "1433");
  const instanceName = (env.DB_INSTANCE || "").trim() || undefined;
  const database = env.DB_NAME || "BoutiqueStudioDB";
  const user = env.DB_USER || "boutique_app";
  const password = env.DB_PASSWORD || "";
  const encrypt = (env.DB_ENCRYPT || "true") === "true";
  const trustServerCertificate = (env.DB_TRUST_SERVER_CERT || "true") === "true";

  const pool = await new sql.ConnectionPool({
    server,
    port: instanceName ? undefined : port,
    database,
    user,
    password,
    connectionTimeout: 8000,
    requestTimeout: 15000,
    options: {
      encrypt,
      trustServerCertificate,
      instanceName,
      enableArithAbort: true,
    },
  }).connect();

  try {
    const infoRes = await pool.request().query(`
      SELECT
        CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(100)) AS ProductVersion,
        CAST(SERVERPROPERTY('Edition') AS NVARCHAR(200)) AS Edition,
        DB_NAME() AS DatabaseName,
        CAST(DATABASEPROPERTYEX(DB_NAME(), 'Recovery') AS NVARCHAR(50)) AS RecoveryModel
    `);
    const info = infoRes.recordset[0] || {};

    const migTableRes = await pool.request().query(
      "SELECT OBJECT_ID(N'dbo.SchemaMigrations', N'U') AS ObjId"
    );
    const hasSchemaMigrations = Boolean(migTableRes.recordset[0]?.ObjId);

    let applied = [];
    if (hasSchemaMigrations) {
      const appRes = await pool.request().query(
        "SELECT MigrationId, Checksum, CONVERT(VARCHAR(33), AppliedAtUtc, 127) AS AppliedAtUtc FROM dbo.SchemaMigrations ORDER BY MigrationId ASC"
      );
      applied = appRes.recordset;
    }

    const appliedMap = new Map(applied.map((r) => [r.MigrationId, r.Checksum]));
    const migrationsDir = path.join(root, "database", "migrations");
    const diskFiles = fs.existsSync(migrationsDir)
      ? fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()
      : [];

    const pending = [];
    const checksumMismatches = [];
    for (const file of diskFiles) {
      const content = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      const hash = crypto.createHash("sha256").update(content, "utf8").digest("hex");
      const recorded = appliedMap.get(file);
      if (!recorded) {
        pending.push(file);
      } else if (recorded !== hash) {
        checksumMismatches.push(file);
      }
    }

    const expectedTables = [
      "Users", "Roles", "Permissions", "Products",
      "Orders", "Payments", "BusinessSettings", "AuditLogs"
    ];
    const tableRes = await pool.request().query(
      "SELECT name FROM sys.tables WHERE schema_id = SCHEMA_ID(N'dbo')"
    );
    const existingSet = new Set(tableRes.recordset.map((r) => r.name));
    const missingTables = expectedTables.filter((t) => !existingSet.has(t));

    let lastFullBackupUtc = null;
    let backupQueryNote = "";
    try {
      const bRes = await pool.request().input("dbName", sql.NVarChar(128), database).query(`
        SELECT TOP 1 CONVERT(VARCHAR(33), backup_finish_date, 127) AS LastFinishUtc
        FROM msdb.dbo.backupset
        WHERE database_name = @dbName AND type = 'D'
        ORDER BY backup_finish_date DESC
      `);
      lastFullBackupUtc = bRes.recordset[0]?.LastFinishUtc || null;
      if (!lastFullBackupUtc) {
        backupQueryNote = "No recent full backup record found in msdb.dbo.backupset.";
      }
    } catch {
      backupQueryNote = "msdb.dbo.backupset unreadable under least-privilege runtime login (expected for boutique_app).";
    }

    process.stdout.write(JSON.stringify({
      ok: true,
      info,
      hasSchemaMigrations,
      diskMigrationCount: diskFiles.length,
      appliedCount: applied.length,
      appliedIds: applied.map((a) => a.MigrationId),
      pendingMigrations: pending,
      checksumMismatches,
      missingTables,
      lastFullBackupUtc,
      backupQueryNote,
    }));
  } finally {
    await pool.close();
  }
})().catch((err) => {
  process.stderr.write((err && err.message) ? err.message : String(err));
  process.exit(1);
});
'@

$prevRoot = $env:BOUTIQUE_PROBE_ROOT
$prevEnvFile = $env:BOUTIQUE_PROBE_ENV_FILE
$prevPref = $ErrorActionPreference
$probeJson = ""
$probeExit = 1

try {
    $env:BOUTIQUE_PROBE_ROOT = $root
    $env:BOUTIQUE_PROBE_ENV_FILE = $EnvFile
    $ErrorActionPreference = "Continue"
    Push-Location -LiteralPath $root
    try {
        $probeOutput = $probeScript | & node - 2>&1
        $probeExit = [int]$LASTEXITCODE
    } finally {
        Pop-Location
    }
} finally {
    $ErrorActionPreference = $prevPref
    if ($null -eq $prevRoot) { Remove-Item Env:BOUTIQUE_PROBE_ROOT -ErrorAction SilentlyContinue } else { $env:BOUTIQUE_PROBE_ROOT = $prevRoot }
    if ($null -eq $prevEnvFile) { Remove-Item Env:BOUTIQUE_PROBE_ENV_FILE -ErrorAction SilentlyContinue } else { $env:BOUTIQUE_PROBE_ENV_FILE = $prevEnvFile }
}

if ($probeExit -ne 0) {
    $errText = ($probeOutput | Out-String).Trim()
    Write-StepFail ("SQL Server connection check failed: {0}" -f $errText)
    Write-StepInfo ("Verify SQL Server is accepting logins for user '{0}' on database '{1}', then run 'npm run db:migrate' if uninitialized." -f $dbUser, $dbName)
    exit 1
}

$probeText = ($probeOutput | Out-String).Trim()
try {
    $result = $probeText | ConvertFrom-Json
} catch {
    Write-StepFail ("Unexpected response from database check: {0}" -f $probeText)
    exit 1
}

Write-StepOk ("Connected to [{0}] | SQL Server {1} | Recovery: {2}" -f $result.info.DatabaseName, $result.info.ProductVersion, $result.info.RecoveryModel)
Write-StepInfo ("Edition: {0}" -f $result.info.Edition)

if (-not $result.hasSchemaMigrations) {
    Write-StepFail "Table dbo.SchemaMigrations does not exist. Run 'npm run db:migrate' (and 'npm run db:seed' if initial setup) first."
    exit 1
}

$missingTables = @($result.missingTables)
if ($missingTables.Count -gt 0) {
    Write-StepFail ("Missing core database tables: {0}. Run 'npm run db:migrate'." -f ($missingTables -join ", "))
    exit 1
}
Write-StepOk "Core schema tables verified"

$checksumBad = @($result.checksumMismatches)
if ($checksumBad.Count -gt 0) {
    Write-StepFail ("Migration checksum mismatch detected for: {0}. Do NOT edit applied migrations; add a new numbered migration instead." -f ($checksumBad -join ", "))
    exit 1
}

$pending = @($result.pendingMigrations)
if ($pending.Count -gt 0) {
    Write-StepWarn ("Pending unapplied migrations ({0}): {1}" -f $pending.Count, ($pending -join ", "))
    Write-StepInfo "Take a verified backup first, then apply migrations cleanly with: npm run db:migrate"
    if ($FailOnPendingMigrations) {
        Write-StepFail "Stopping because pending migrations exist (-FailOnPendingMigrations)."
        exit 1
    }
} else {
    Write-StepOk ("All {0} schema migrations applied and checksum-verified" -f $result.appliedCount)
}

if ($result.lastFullBackupUtc) {
    Write-StepOk ("Latest recorded full SQL backup in msdb: {0}" -f $result.lastFullBackupUtc)
} elseif (-not [string]::IsNullOrWhiteSpace($result.backupQueryNote)) {
    Write-StepInfo ("Backup inspection note: {0}" -f $result.backupQueryNote)
}

$backupConfirmedState = [bool]($ConfirmBackupReady)
if ($RequireBackupConfirmation -and -not $backupConfirmedState) {
    Write-StepFail "Pre-deployment backup confirmation required before live publish."
    Write-StepInfo 'Run a checksummed backup via SSMS / sqlcmd (see database\backup_restore\backup_database.sql) or confirm cloud PITR snapshots, then pass -ConfirmBackupReady.'
    exit 1
}

if (-not [string]::IsNullOrWhiteSpace($JsonOutputPath)) {
    $parentDir = Split-Path -Parent $JsonOutputPath
    if (-not [string]::IsNullOrWhiteSpace($parentDir) -and -not (Test-Path -LiteralPath $parentDir)) {
        New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
    }
    $summaryObj = [PSCustomObject]@{
        databaseName       = $result.info.DatabaseName
        productVersion     = $result.info.ProductVersion
        edition            = $result.info.Edition
        recoveryModel      = $result.info.RecoveryModel
        appliedCount       = $result.appliedCount
        pendingMigrations  = @($pending)
        checksumMismatches = @($checksumBad)
        missingTables      = @($missingTables)
        backupScriptsReady = $backupScriptsPresent
        lastFullBackupUtc  = $result.lastFullBackupUtc
        backupQueryNote    = $result.backupQueryNote
        backupConfirmed    = $backupConfirmedState
    }
    $summaryObj | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $JsonOutputPath -Encoding UTF8
}

Write-StepOk "Database check passed."
exit 0
