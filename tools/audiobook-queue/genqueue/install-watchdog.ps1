# Registers the Windows task "Readalong voicing watchdog": runs watchdog.ps1 at
# logon and every 10 minutes, so voicing keeps going without anyone watching.
#   powershell -ExecutionPolicy Bypass -File genqueue\install-watchdog.ps1
# Remove it with: Unregister-ScheduledTask -TaskName 'Readalong voicing watchdog'
$script = Join-Path $PSScriptRoot 'watchdog.ps1'
$taskArgs = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
# conhost --headless: no console window at all (-WindowStyle Hidden alone still flashes one).
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless powershell.exe $taskArgs"
$logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$every = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 10)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName 'Readalong voicing watchdog' -Force `
    -Description "Keeps the Readalong audiobook queue running (it opens VoiceStudio when a book is waiting). Script: $script" `
    -Action $action -Trigger $logon, $every -Settings $settings -Principal $principal | Out-Null
"Registered 'Readalong voicing watchdog' ($script)"
