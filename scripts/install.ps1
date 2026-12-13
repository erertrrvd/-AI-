$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

function Find-PythonW {
    $py = Get-Command python -ErrorAction SilentlyContinue
    if ($py) {
        $dir = Split-Path $py.Source -Parent
        $pyw = Join-Path $dir "pythonw.exe"
        if (Test-Path $pyw) { return $pyw }
        return $py.Source
    }
    throw "未找到 Python，请确认已安装 Python 3.10+ 并加入 PATH。"
}

$pyw = Find-PythonW
$entry = Join-Path $ProjectRoot "backend\watcher_entry.py"
$runKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
$cmdVal = "`"$pyw`" -B `"$entry`""

$account = [Security.Principal.WindowsIdentity]::GetCurrent()
$taskName = "DimoNexusWatcher-" + $account.User.Value
$action = New-ScheduledTaskAction -Execute $pyw -Argument ('-B "' + $entry + '"') -WorkingDirectory $ProjectRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $account.Name
$principal = New-ScheduledTaskPrincipal -UserId $account.Name -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$prior = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($prior -and $prior.Actions.Arguments -ne $action.Arguments) {
    throw "同名任务指向其他目录，已保留原任务。"
}
Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Trigger $trigger -Settings $settings -Description "Dimo Nexus watcher for current user" -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
$ready = $false
$runtimeFile = Join-Path $env:LOCALAPPDATA "DimoNexus\data\runtime.json"
for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 500
    try {
        $info = Get-Content $runtimeFile -Raw -Encoding UTF8 | ConvertFrom-Json
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($info.pid)"
        if ($info.mode -eq "watcher" -and $proc.CommandLine.Contains($entry) -and
            (Get-ScheduledTask -TaskName $taskName).State -eq 'Running') {
            $ready = $true
            break
        }
    } catch { continue }
}
if (-not $ready) { throw "未检测到任务计划程序中的监视器，请检查 DimoNexus 日志。" }
$legacy = (Get-ItemProperty -Path $runKey).DimoNexusWatcher
if ($legacy -eq $cmdVal) {
    Remove-ItemProperty -Path $runKey -Name DimoNexusWatcher
}
Write-Host "长城深空观测站已由 Windows 独立启动，登录后自动监听 Dimo。" -ForegroundColor Green
