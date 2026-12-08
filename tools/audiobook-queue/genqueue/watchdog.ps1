# Keeps audiobook voicing running without Claude: run by the Windows task
# "Readalong voicing watchdog" at logon and every 10 minutes.
# Starts the queue service if it doesn't answer. It never stops anything, so it
# can't interrupt work in progress. VoiceStudio is the service's business: it
# opens it when a book is waiting ([voicestudio] exe in config.toml).
#
# Register it (once) with, from the tool folder:
#   powershell -ExecutionPolicy Bypass -File genqueue\install-watchdog.ps1
$ErrorActionPreference = 'Continue'
$poc = Split-Path $PSScriptRoot          # the tool folder (holds genqueue\)
$data = Join-Path $poc 'queue_data'
$python = @((Join-Path $poc '.venv\Scripts\python.exe'), (Join-Path $poc '..\.venv\Scripts\python.exe')) |
    Where-Object { Test-Path $_ } | Select-Object -First 1
New-Item -ItemType Directory -Force $data | Out-Null
$log = Join-Path $data 'watchdog.log'

function Write-Log([string]$msg) {
    "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $msg" | Out-File -FilePath $log -Append -Encoding utf8
}

function Test-Url([string]$url) {
    try {
        $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 20
        return $r.StatusCode -eq 200
    } catch { return $false }
}

# Queue service: /api/health answers without the pairing code.
if (-not (Test-Url 'http://127.0.0.1:3910/api/health')) {
    $running = Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
        Where-Object { $_.CommandLine -match 'genqueue serve' }
    if ($running) {
        # Busy or starting up: give it until the next check.
        Write-Log "queue not answering but its process is alive (pid $($running[0].ProcessId)): leaving it"
    } else {
        Write-Log 'queue service not running: starting it'
        Start-Process -FilePath $python `
            -ArgumentList '-u', '-m', 'genqueue', 'serve', '--host', '127.0.0.1' `
            -WorkingDirectory $poc -WindowStyle Hidden `
            -RedirectStandardOutput (Join-Path $data "service.log") `
            -RedirectStandardError (Join-Path $data "service.err.log")
    }
}

# Tailscale forwarding for the phone (kept by tailscaled across reboots, but
# cheap to check).
$ts = 'C:\Program Files\Tailscale\tailscale.exe'
if (Test-Path $ts) {
    # The plain `serve status` fails with "Tailscale is stopped" whenever
    # Tailscale is switched off, even though the forwarding is still saved;
    # the --json form reads the saved setting either way.
    $serve = (& $ts serve status --json 2>$null) -join "`n"
    if ($serve -notmatch '"3910"') {
        Write-Log 'tailscale serve for 3910 missing: adding it'
        & $ts serve --bg --http 3910 http://127.0.0.1:3910 2>&1 | Out-Null
    }
    # Note (once per change, not every run) when Tailscale is switched off:
    # the phone can't reach the queue then. Turning it on is the user's call.
    $state = try { ((& $ts status --json 2>$null) -join "`n" | ConvertFrom-Json).BackendState } catch { 'unknown' }
    $stateFile = Join-Path $data 'tailscale-state.txt'
    $last = if (Test-Path $stateFile) { (Get-Content $stateFile -Raw).Trim() } else { '' }
    if ($state -ne $last) {
        if ($state -ne 'Running') { Write-Log "tailscale is $state`: the phone can't reach the queue until it's switched on" }
        elseif ($last) { Write-Log 'tailscale is running again' }
        Set-Content -Path $stateFile -Value $state -Encoding ascii
    }
}
