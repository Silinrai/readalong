# Pause / resume audiobook voicing with one click (desktop shortcut "Voicing").
#   Pause:  turns off the watchdog task and stops the queue service.
#           VoiceStudio closes itself after 10 idle minutes.
#   Resume: turns the watchdog back on and runs it now (it starts the service,
#           which picks up where it left off via worker.recover()).
# The shortcut's icon shows what a click will do (play = resume, pause = pause).
#   -Setup  makes the icons and the desktop shortcut.
param([switch]$Setup)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

$task = 'Readalong voicing watchdog'
$dir = $PSScriptRoot
$playIco = Join-Path $dir 'voicing-play.ico'
$pauseIco = Join-Path $dir 'voicing-pause.ico'
$lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Voicing.lnk'
$log = Join-Path (Split-Path $dir) 'queue_data\watchdog.log'

function New-Icon([string]$path, [string]$kind) {
    $bmp = New-Object System.Drawing.Bitmap 64, 64
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([System.Drawing.Color]::Transparent)
    $bg = if ($kind -eq 'play') { [System.Drawing.Color]::FromArgb(46, 160, 67) } else { [System.Drawing.Color]::FromArgb(214, 120, 30) }
    $g.FillEllipse((New-Object System.Drawing.SolidBrush $bg), 2, 2, 60, 60)
    $w = [System.Drawing.Brushes]::White
    if ($kind -eq 'play') {
        $pts = [System.Drawing.PointF[]]@((New-Object System.Drawing.PointF 24, 16), (New-Object System.Drawing.PointF 24, 48), (New-Object System.Drawing.PointF 50, 32))
        $g.FillPolygon($w, $pts)
    } else {
        $g.FillRectangle($w, 20, 17, 9, 30); $g.FillRectangle($w, 35, 17, 9, 30)
    }
    $g.Dispose()
    $png = New-Object System.IO.MemoryStream
    $bmp.Save($png, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
    $bytes = $png.ToArray()
    $fs = [System.IO.File]::Create($path); $bw = New-Object System.IO.BinaryWriter $fs
    $bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]1)          # ICO header, 1 image
    $bw.Write([byte]64); $bw.Write([byte]64); $bw.Write([byte]0); $bw.Write([byte]0)
    $bw.Write([uint16]1); $bw.Write([uint16]32); $bw.Write([uint32]$bytes.Length); $bw.Write([uint32]22)
    $bw.Write($bytes); $bw.Close()
}

function Set-Shortcut([string]$ico) {
    $sh = New-Object -ComObject WScript.Shell
    $s = $sh.CreateShortcut($lnk)
    $s.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $s.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    $s.WorkingDirectory = $dir
    $s.IconLocation = "$ico,0"
    $s.Description = 'Pause or resume audiobook voicing'
    $s.Save()
}

function Test-Paused { (Get-ScheduledTask -TaskName $task).State -eq 'Disabled' }

if ($Setup) {
    New-Icon $playIco 'play'; New-Icon $pauseIco 'pause'
    Set-Shortcut $(if (Test-Paused) { $playIco } else { $pauseIco })
    "Shortcut: $lnk"
    return
}

if (Test-Paused) {
    Enable-ScheduledTask -TaskName $task | Out-Null
    Start-ScheduledTask -TaskName $task
    "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') resumed from the Voicing shortcut" | Out-File $log -Append -Encoding utf8
    Set-Shortcut $pauseIco
    $msg = 'Voicing resumed. The queue service is starting.'
} else {
    Disable-ScheduledTask -TaskName $task | Out-Null
    Get-CimInstance Win32_Process -Filter "Name='python.exe'" |
        Where-Object { $_.CommandLine -match 'genqueue serve' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
    "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') paused from the Voicing shortcut" | Out-File $log -Append -Encoding utf8
    Set-Shortcut $playIco
    $msg = 'Voicing paused. Click the icon again to resume.'
}
[System.Windows.Forms.MessageBox]::Show($msg, 'Voicing') | Out-Null
