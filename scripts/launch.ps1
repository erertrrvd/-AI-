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
# 注意：pythonw.exe 本身无黑框，绝不传 -WindowStyle Hidden，避免子进程 Edge 窗口继承 SW_HIDE
Start-Process -FilePath $pyw -ArgumentList @("-B", "-m", "backend.main", "--mode", "app") -WorkingDirectory $ProjectRoot
Write-Host "[龙脉 · DIMO NEXUS] 正在弹出独立桌面观测舱窗口（同时驻留系统托盘）..." -ForegroundColor Cyan
