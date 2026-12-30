param(
  [string]$Version = '',
  [string]$ManifestUrl = '',
  [string]$GithubRepo = '',
  [string]$DownloadBaseUrl = '',
  [string]$ReleasePageUrl = '',
  [string[]]$Notes = @(
    '新增多厂商自动探测与本地统一 SQLite 5 表增量索引',
    '新增总 Token / 每日 / 每周消耗统计与趋势图',
    '新增应用内自动检查更新与一键热更新架构（完整保留本地数据）'
  )
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = Split-Path -Parent $ScriptDir
$OutDir = Split-Path -Parent $AppRoot
$BundleName = 'ModelDial降智检测助手_便携版'
$BundleDir = Join-Path $OutDir $BundleName
$BundleAppDir = Join-Path $BundleDir 'modeldial-detector'
$ReleaseDir = Join-Path $OutDir 'release'
$ZipPath = Join-Path $OutDir ($BundleName + '.zip')
$ExePath = Join-Path $OutDir 'ModelDial降智检测助手.exe'

# Read version from package.json unless overridden
$PkgPath = Join-Path $AppRoot 'package.json'
$PkgJson = Get-Content -LiteralPath $PkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($Version)) {
  $Version = [string]$PkgJson.version
} else {
  $PkgJson.version = $Version
  [System.IO.File]::WriteAllText($PkgPath, ($PkgJson | ConvertTo-Json -Depth 10), [System.Text.UTF8Encoding]::new($false))
}

Write-Host "[portable] Packaging version v$Version ..."

# 1. Build fresh native EXE first
Write-Host '[portable] Building native EXE launcher...'
& (Join-Path $ScriptDir 'build-exe.ps1')
if ($LASTEXITCODE -ne 0) { throw 'build-exe.ps1 失败' }

# 2. Locate node.exe to bundle into runtime\node.exe for zero-dependency deployment
$NodeCmd = Get-Command node -ErrorAction Stop
$NodeExeSrc = $NodeCmd.Source
$NodeVer = (& $NodeExeSrc -v).Trim()
Write-Host "[portable] Bundling portable Node runtime: $NodeExeSrc ($NodeVer)"

# 3. Clean & stage portable bundle directory (STRICTLY excluding local personal data/)
if (Test-Path -LiteralPath $BundleDir) {
  Remove-Item -LiteralPath $BundleDir -Recurse -Force
}
New-Item -ItemType Directory -Path $BundleAppDir -Force | Out-Null

Copy-Item -LiteralPath $ExePath -Destination (Join-Path $BundleDir 'ModelDial降智检测助手.exe')
Copy-Item -LiteralPath $PkgPath -Destination (Join-Path $BundleAppDir 'package.json')

# Copy update-config.json (injecting ManifestUrl/GithubRepo if provided via CLI flags)
$UpdCfgSrc = Join-Path $AppRoot 'update-config.json'
$UpdCfgObj = if (Test-Path -LiteralPath $UpdCfgSrc) {
  Get-Content -LiteralPath $UpdCfgSrc -Raw -Encoding UTF8 | ConvertFrom-Json
} else {
  [pscustomobject]@{ channel = 'stable'; manifestUrl = ''; githubRepo = ''; autoCheckOnStartup = $true; checkIntervalHours = 6 }
}
if (-not [string]::IsNullOrWhiteSpace($ManifestUrl)) { $UpdCfgObj.manifestUrl = $ManifestUrl }
if (-not [string]::IsNullOrWhiteSpace($GithubRepo)) { $UpdCfgObj.githubRepo = $GithubRepo }
[System.IO.File]::WriteAllText(
  (Join-Path $BundleAppDir 'update-config.json'),
  ($UpdCfgObj | ConvertTo-Json -Depth 5),
  [System.Text.UTF8Encoding]::new($false)
)

foreach ($sub in @('src', 'public', 'engine')) {
  Copy-Item -LiteralPath (Join-Path $AppRoot $sub) -Destination (Join-Path $BundleAppDir $sub) -Recurse -Force
}

$ScriptsDst = Join-Path $BundleAppDir 'scripts'
New-Item -ItemType Directory -Path $ScriptsDst -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $AppRoot 'scripts\sync-bank.mjs') -Destination (Join-Path $ScriptsDst 'sync-bank.mjs')

$RuntimeDst = Join-Path $BundleAppDir 'runtime'
New-Item -ItemType Directory -Path $RuntimeDst -Force | Out-Null
Copy-Item -LiteralPath $NodeExeSrc -Destination (Join-Path $RuntimeDst 'node.exe')

$ReadmeText = @"
ModelDial 降智检测助手 v$Version · 新电脑零依赖便携版
========================================================

1. 直接双击本目录下的「ModelDial降智检测助手.exe」即可启动，无需安装 Node.js 或任何依赖。
2. 首次启动自动探测本机全部 AI 客户端（Codex、Antigravity、Claude Code、Cursor、Gemini CLI、Cline / Roo）并建立本地 SQLite 统一索引表。
3. 后续打开采用单趟增量同步，未变动的历史对话直接跳过；左上角可一键切换「🌐 全部厂商」或单厂商。
4. 点击右上角「🗄️ 建表/导出」可导出 Excel 兼容 CSV 报表或备份/合并整库 .sqlite。
5. 点击右上角版本号按钮「v$Version」可检查新版本、配置更新源，有新版本时支持一键校验 SHA-256 并热更新（完整保留本地数据）。
"@
[System.IO.File]::WriteAllText((Join-Path $BundleDir '新电脑使用说明.txt'), $ReadmeText, [System.Text.UTF8Encoding]::new($true))

# 4. Create distributable ZIP + compute exact SHA-256
if (Test-Path -LiteralPath $ZipPath) {
  Remove-Item -LiteralPath $ZipPath -Force
}
Write-Host "[portable] Compressing $ZipPath ..."
[System.IO.Compression.ZipFile]::CreateFromDirectory($BundleDir, $ZipPath, [System.IO.Compression.CompressionLevel]::Optimal, $true)

$zipInfo = Get-Item -LiteralPath $ZipPath
$sha256 = (Get-FileHash -LiteralPath $ZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
$mb = [math]::Round($zipInfo.Length / 1MB, 2)

# 5. Generate ready-to-upload release/latest.json manifest
New-Item -ItemType Directory -Path $ReleaseDir -Force | Out-Null
$ZipFileName = "ModelDial-Detector-Portable-v$Version.zip"
$DownloadUrl = if (-not [string]::IsNullOrWhiteSpace($DownloadBaseUrl)) {
  ($DownloadBaseUrl.TrimEnd('/')) + '/' + $ZipFileName
} else {
  "https://your-host.example.com/modeldial/$ZipFileName"
}
$ManifestObj = [ordered]@{
  version = $Version
  releasedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  minVersion = '1.0.0'
  mandatory = $false
  title = "ModelDial 降智检测助手 v$Version"
  notes = $Notes
  downloadUrl = $DownloadUrl
  releasePageUrl = if (-not [string]::IsNullOrWhiteSpace($ReleasePageUrl)) { $ReleasePageUrl } else { $DownloadUrl }
  sha256 = $sha256
  sizeBytes = $zipInfo.Length
}
$ManifestPath = Join-Path $ReleaseDir 'latest.json'
[System.IO.File]::WriteAllText($ManifestPath, ($ManifestObj | ConvertTo-Json -Depth 6), [System.Text.UTF8Encoding]::new($false))

Write-Host "[portable] Done! Portable dir: $BundleDir"
Write-Host "[portable] Done! Portable ZIP: $($zipInfo.FullName) ($mb MB)"
Write-Host "[portable] Done! SHA-256: $sha256"
Write-Host "[portable] Done! Release manifest: $ManifestPath"
