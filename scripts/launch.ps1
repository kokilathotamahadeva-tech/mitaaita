param(
  [switch]$NoBrowser
)

$ErrorActionPreference = 'SilentlyContinue'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = Split-Path -Parent $ScriptDir
$PortFile = Join-Path $AppRoot 'data\active-port.txt'
$LogFile = Join-Path $AppRoot 'data\server.log'

function Test-ServerAlive([int]$Port) {
  try {
    $res = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/api/history" -TimeoutSec 2
    return ($res.StatusCode -eq 200)
  } catch {
    return $false
  }
}

$port = 18920
if (Test-Path $PortFile) {
  $raw = (Get-Content $PortFile -Raw).Trim()
  if ($raw -match '^\d+$') { $port = [int]$raw }
}

if (-not (Test-ServerAlive $port)) {
  if (Test-Path $PortFile) { Remove-Item $PortFile -Force }
  New-Item -ItemType Directory -Force -Path (Join-Path $AppRoot 'data') | Out-Null

  $nodePath = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $nodePath) {
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show("未检测到 Node.js，请先安装 Node.js 18+ 后再启动。", "ModelDial 降智检测助手")
    exit 1
  }

  $serverScript = Join-Path $AppRoot 'src\server.mjs'
  Start-Process -FilePath $nodePath `
    -ArgumentList "`"$serverScript`"" `
    -WorkingDirectory $AppRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput $LogFile `
    -RedirectStandardError (Join-Path $AppRoot 'data\server-err.log')

  $ready = $false
  for ($i = 0; $i -lt 50; $i++) {
    Start-Sleep -Milliseconds 250
    if (Test-Path $PortFile) {
      $p = (Get-Content $PortFile -Raw).Trim()
      if ($p -match '^\d+$') {
        $port = [int]$p
        if (Test-ServerAlive $port) {
          $ready = $true
          break
        }
      }
    }
  }

  if (-not $ready) {
    Add-Type -AssemblyName PresentationFramework
    [System.Windows.MessageBox]::Show("本地检测服务启动超时，请查看 $AppRoot\data\server-err.log", "ModelDial 降智检测助手")
    exit 1
  }
}

$url = "http://127.0.0.1:$port"
if ($NoBrowser) {
  Write-Output $url
  exit 0
}

$edgeCandidates = @(
  "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
  "C:\Program Files\Microsoft\Edge\Application\msedge.exe",
  "C:\Program Files\Google\Chrome\Application\chrome.exe"
)
$browserExe = $edgeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($browserExe) {
  $profileDir = Join-Path $AppRoot 'data\app-window-profile'
  Start-Process -FilePath $browserExe -ArgumentList "--app=$url", "--window-size=1380,880", "--user-data-dir=`"$profileDir`""
} else {
  Start-Process $url
}
