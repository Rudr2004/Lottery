# Starts/stops a native (non-Docker) PostgreSQL 16 for local development on Windows.
# Used on machines where Docker cannot run. Defaults: binaries in ~\pgsql16, data in ~\pgdata16,
# port 5433 (set in postgresql.conf). Override with PG_BIN / PG_DATA.
#
#   pnpm db:local:start | db:local:stop | db:local:status
param([ValidateSet('start', 'stop', 'status')][string]$Action = 'status')

$bin = if ($env:PG_BIN) { $env:PG_BIN } else { Join-Path $HOME 'pgsql16\bin' }
$data = if ($env:PG_DATA) { $env:PG_DATA } else { Join-Path $HOME 'pgdata16' }

if (-not (Test-Path (Join-Path $bin 'pg_ctl.exe'))) { Write-Error "pg_ctl.exe not found in $bin (set PG_BIN)"; exit 1 }
if (-not (Test-Path (Join-Path $data 'PG_VERSION'))) { Write-Error "No PostgreSQL data directory at $data (set PG_DATA)"; exit 1 }

switch ($Action) {
  'start' {
    # Start detached: pg_ctl's child keeps inherited handles open, so never pipe its output.
    Start-Process -FilePath (Join-Path $bin 'pg_ctl.exe') -WindowStyle Hidden `
      -ArgumentList @('-D', "`"$data`"", '-l', "`"$(Join-Path $data 'server.log')`"", 'start')
    & (Join-Path $bin 'pg_isready.exe') -h localhost -p 5433 -t 30
    exit $LASTEXITCODE
  }
  'stop' {
    & (Join-Path $bin 'pg_ctl.exe') -D $data -m fast stop
    exit $LASTEXITCODE
  }
  'status' {
    & (Join-Path $bin 'pg_isready.exe') -h localhost -p 5433
    exit $LASTEXITCODE
  }
}
