$ErrorActionPreference = "Stop"
$runKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"

$taskName = "DimoNexusWatcher-" + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$entry = Join-Path (Resolve-Path (Join-Path $PSScriptRoot "..")).Path "backend\watcher_entry.py"
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task) {
    if ($task.Actions.Arguments -ne ('-B "' + $entry + '"')) { throw "任务属于其他目录，取消操作已停止。" }
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Write-Host "已取消随 Dimo 自动打开的计划任务。" -ForegroundColor Yellow
}
if ((Get-ItemProperty -Path $runKey).DimoNexusWatcher) {
    Remove-ItemProperty -Path $runKey -Name "DimoNexusWatcher" -ErrorAction SilentlyContinue
    Write-Host "[龙脉 · DIMO NEXUS] 已移除开机自动启动项。" -ForegroundColor Yellow
} else {
    Write-Host "[龙脉 · DIMO NEXUS] 未检测到开机自启项。" -ForegroundColor DarkGray
}

$runtimeFile = Join-Path $env:LOCALAPPDATA "DimoNexus\data\runtime.json"
if (Test-Path $runtimeFile) {
    try {
        $info = Get-Content $runtimeFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($info.url -and $info.token) {
            try {
                Invoke-RestMethod -Uri "$($info.url)/api/v1/shutdown" -Method Post -Headers @{ "X-Nexus-Token" = "$($info.token)" } -TimeoutSec 3 | Out-Null
                Write-Host "[龙脉 · DIMO NEXUS] 已通过本地受鉴权接口优雅停止后台守护。" -ForegroundColor Green
            } catch {
                Write-Host "[龙脉 · DIMO NEXUS] 后台守护未在运行或已停止。" -ForegroundColor DarkGray
            }
        }
    } catch {
        Write-Host "[龙脉 · DIMO NEXUS] 读取运行时信息失败，跳过停止步骤：$_" -ForegroundColor DarkYellow
    }
}
Write-Host "[龙脉 · DIMO NEXUS] 卸载完成（历史账本保留于 %LOCALAPPDATA%\DimoNexus\data\nexus.sqlite3）。" -ForegroundColor Cyan
