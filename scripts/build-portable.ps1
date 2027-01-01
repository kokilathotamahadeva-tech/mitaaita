param(
  [string]$Version = ''
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = Split-Path -Parent $ScriptDir
$OutDir = Split-Path -Parent $AppRoot
$BundleName = '米塔检测_便携版'
$BundleDir = Join-Path $OutDir $BundleName
$BundleAppDir = Join-Path $BundleDir 'modeldial-detector'
$ReleaseDir = Join-Path $OutDir 'release'
$ZipPath = Join-Path $OutDir ($BundleName + '.zip')
$ExePath = Join-Path $OutDir '米塔检测.exe'

# Read version from package.json unless overridden
$PkgPath = Join-Path $AppRoot 'package.json'
$PkgJson = Get-Content -LiteralPath $PkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($Version)) {
  $Version = [string]$PkgJson.version
} elseif ($Version -ne $PkgJson.version) {
  $PkgJson.version = $Version
  [System.IO.File]::WriteAllText($PkgPath, ($PkgJson | ConvertTo-Json -Depth 10), [System.Text.UTF8Encoding]::new($false))
}

Write-Host "[portable] Packaging version v$Version (zero-aggression clean build)..."

# 1. Build fresh native EXE first (with asInvoker manifest & complete PE metadata)
Write-Host '[portable] Building native EXE launcher...'
& (Join-Path $ScriptDir 'build-exe.ps1')
if ($LASTEXITCODE -ne 0) { throw 'build-exe.ps1 失败' }

# 2. Locate official signed node.exe to bundle into runtime\node.exe
$NodeCmd = Get-Command node -ErrorAction Stop
$NodeExeSrc = $NodeCmd.Source
$NodeVer = (& $NodeExeSrc -v).Trim()
Write-Host "[portable] Bundling official Node runtime: $NodeExeSrc ($NodeVer)"

# 3. Clean & stage portable bundle directory (STRICTLY excluding local personal data/)
if (Test-Path -LiteralPath $BundleDir) {
  Remove-Item -LiteralPath $BundleDir -Recurse -Force
}
New-Item -ItemType Directory -Path $BundleAppDir -Force | Out-Null

Copy-Item -LiteralPath $ExePath -Destination (Join-Path $BundleDir '米塔检测.exe')
Copy-Item -LiteralPath $PkgPath -Destination (Join-Path $BundleAppDir 'package.json')
Copy-Item -LiteralPath (Join-Path $AppRoot 'announcement.json') -Destination (Join-Path $BundleAppDir 'announcement.json')
if (Test-Path -LiteralPath (Join-Path $AppRoot 'LICENSE')) {
  Copy-Item -LiteralPath (Join-Path $AppRoot 'LICENSE') -Destination (Join-Path $BundleAppDir 'LICENSE')
}

foreach ($sub in @('src', 'public', 'engine')) {
  Copy-Item -LiteralPath (Join-Path $AppRoot $sub) -Destination (Join-Path $BundleAppDir $sub) -Recurse -Force
}

$RuntimeDst = Join-Path $BundleAppDir 'runtime'
New-Item -ItemType Directory -Path $RuntimeDst -Force | Out-Null
Copy-Item -LiteralPath $NodeExeSrc -Destination (Join-Path $RuntimeDst 'node.exe')

$ReadmeText = @"
米塔检测 v$Version（正式版）· 新电脑零依赖便携版
========================================================
官方模型对比站：https://compare.mitaaita.com/

1. 直接双击本目录下的「米塔检测.exe」即可启动，无需安装 Node.js 或任何依赖。
2. 首次启动会展示实时启动引导界面，自动探测本机 AI 客户端（Codex、Antigravity、Claude Code、Cursor、Gemini CLI、Cline / Roo）并建立本地 SQLite 统一索引表。
3. 所有本地对话记录扫描、降智评分、Token 统计与 90 模型 WASM 指纹推理均在本地离线完成，绝不上传任何聊天记录。
4. 点击右上角「🗄️ 建表/导出」可导出 Excel 兼容 CSV 报表或备份/合并整库 .sqlite。
5. 每次启动都会自动展示最新官方公告，也可随时点击顶部「📢 公告」按钮查看。
"@
[System.IO.File]::WriteAllText((Join-Path $BundleDir '新电脑使用说明.txt'), $ReadmeText, [System.Text.UTF8Encoding]::new($true))

# 4. Create distributable ZIP + compute exact SHA-256
if (Test-Path -LiteralPath $ZipPath) {
  Remove-Item -LiteralPath $ZipPath -Force
}
Write-Host "[portable] Compressing $ZipPath ..."
[System.IO.Compression.ZipFile]::CreateFromDirectory($BundleDir, $ZipPath, [System.IO.Compression.CompressionLevel]::Optimal, $true)

New-Item -ItemType Directory -Path $ReleaseDir -Force | Out-Null
$ReleaseZip = Join-Path $ReleaseDir "Mita-Detector-Portable-v$Version.zip"
Copy-Item -LiteralPath $ZipPath -Destination $ReleaseZip -Force

$zipInfo = Get-Item -LiteralPath $ReleaseZip
$sha256 = (Get-FileHash -LiteralPath $ReleaseZip -Algorithm SHA256).Hash.ToLowerInvariant()
$mb = [math]::Round($zipInfo.Length / 1MB, 2)

Write-Host "[portable] Done! Portable dir: $BundleDir"
Write-Host "[portable] Done! Portable ZIP: $($zipInfo.FullName) ($mb MB)"
Write-Host "[portable] Done! SHA-256: $sha256"
