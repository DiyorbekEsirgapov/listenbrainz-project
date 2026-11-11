$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $projectRoot '.env'
$psql = 'C:\Program Files\PostgreSQL\17\bin\psql.exe'
if (-not (Test-Path -LiteralPath $psql)) { throw 'Install PostgreSQL 17 first.' }
if (Test-Path -LiteralPath $envPath) { throw '.env already exists; inspect the existing setup before changing it.' }

Write-Host 'Enter the local postgres administrator password. It will not be displayed or saved.'
$securePassword = Read-Host 'PostgreSQL administrator password' -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
$oldPassword = $env:PGPASSWORD
$oldClientEncoding = $env:PGCLIENTENCODING
try {
    $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
    $env:PGCLIENTENCODING = 'UTF8'
    $connectionArgs = @('-X', '-w', '-h', '127.0.0.1', '-p', '5432', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1')
    $existing = & $psql @connectionArgs -t -A -c "SELECT EXISTS (SELECT FROM pg_roles WHERE rolname = 'listenbrainz_app') OR EXISTS (SELECT FROM pg_database WHERE datname = 'listenbrainz_project');"
    if ($LASTEXITCODE -ne 0) { throw 'Administrator connection failed. Check the password and running PostgreSQL service.' }
    if (($existing | Out-String).Trim() -ne 'f') { throw 'Project role or database already exists; inspect it before changing it.' }

    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $appPassword = ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
    # Send SQL through standard input, so no password appears in process arguments.
    "CREATE ROLE listenbrainz_app LOGIN PASSWORD '$appPassword';`nCREATE DATABASE listenbrainz_project OWNER listenbrainz_app;" | & $psql @connectionArgs
    if ($LASTEXITCODE -ne 0) { throw 'Database setup failed; inspect any partial role/database creation before retrying.' }

    $envText = "PGHOST=127.0.0.1`nPGPORT=5432`nPGDATABASE=listenbrainz_project`nPGUSER=listenbrainz_app`nPGPASSWORD=$appPassword`n"
    [IO.File]::WriteAllText($envPath, $envText, (New-Object Text.UTF8Encoding $false))
    Write-Host 'Created listenbrainz_project and saved the generated application password in the ignored .env file.'
} finally {
    $env:PGPASSWORD = $oldPassword
    $env:PGCLIENTENCODING = $oldClientEncoding
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
    $securePassword.Dispose()
    $appPassword = $null
    $envText = $null
}
