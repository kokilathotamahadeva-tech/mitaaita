param(
  [string]$Version = '',
  [string]$GithubRepo = 'kokilathotamahadeva-tech/mitaaita',
  [string]$ManifestUrl = '',
  [string[]]$Notes = @(
    '正式更名为「米塔检测」并发布 v1.2.0-beta.1 内测版',
    '顶部与欢迎公告新增官方模型对比站 https://compare.mitaaita.com/ 快捷入口，不影响原有检测流程',
    '新增默认启动欢迎公告（功能简介 + 广告位），支持一键「不再弹出」',
    '支持 beta 内测更新通道、多厂商 SQLite 自动建表、Token 每日/每周统计与一键热更新'
  )
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = Split-Path -Parent $ScriptDir
$OutDir = Split-Path -Parent $AppRoot
$ReleaseDir = Join-Path $OutDir 'release'
$InstallerDir = Join-Path $AppRoot 'installer'
$IconFile = Join-Path $AppRoot 'launcher\app.ico'
$CscPath = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (-not (Test-Path -LiteralPath $CscPath)) {
  throw "未找到 C# 编译器: $CscPath"
}

$PkgPath = Join-Path $AppRoot 'package.json'
$PkgJson = Get-Content -LiteralPath $PkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($Version)) {
  $Version = [string]$PkgJson.version
}

$DownloadBaseUrl = "https://github.com/$GithubRepo/releases/download/v$Version"
$ReleasePageUrl = "https://github.com/$GithubRepo/releases/tag/v$Version"

# 1. Build portable EXE + portable ZIP first
Write-Host "[installer] Step 1/4: Building portable bundle v$Version ..."
& (Join-Path $ScriptDir 'build-portable.ps1') `
  -Version $Version `
  -GithubRepo $GithubRepo `
  -ManifestUrl $ManifestUrl `
  -DownloadBaseUrl $DownloadBaseUrl `
  -ReleasePageUrl $ReleasePageUrl `
  -Notes $Notes
if ($LASTEXITCODE -ne 0) { throw 'build-portable.ps1 失败' }

New-Item -ItemType Directory -Path $ReleaseDir -Force | Out-Null
$PortableZipSrc = Join-Path $OutDir '米塔检测_内测便携版.zip'
$PortableZipDst = Join-Path $ReleaseDir "Mita-Detector-Portable-v$Version.zip"
Copy-Item -LiteralPath $PortableZipSrc -Destination $PortableZipDst -Force

# 2. Compile Uninstaller EXE
Write-Host '[installer] Step 2/4: Compiling UninstallMitaDetector.exe ...'
$UninstExe = Join-Path $InstallerDir 'UninstallMitaDetector.exe'
$UninstSrc = Join-Path $InstallerDir 'UninstallProgram.cs'
& $CscPath /nologo /target:winexe /optimize+ /utf8output `
  /win32icon:$IconFile `
  /out:$UninstExe `
  /reference:System.dll `
  /reference:System.Drawing.dll `
  /reference:System.Windows.Forms.dll `
  $UninstSrc
if ($LASTEXITCODE -ne 0) { throw '编译卸载程序失败' }

# 3. Compile single-file WinForms Setup Wizard EXE with embedded payload.zip + UninstallMitaDetector.exe
Write-Host "[installer] Step 3/4: Compiling Mita-Detector-Setup-v$Version.exe ..."
$SetupExe = Join-Path $ReleaseDir "Mita-Detector-Setup-v$Version.exe"
$SetupSrc = Join-Path $InstallerDir 'SetupProgram.cs'
$NetRefDir = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
& $CscPath /nologo /target:winexe /optimize+ /utf8output `
  /win32icon:$IconFile `
  /out:$SetupExe `
  /reference:System.dll `
  /reference:System.Drawing.dll `
  /reference:System.Windows.Forms.dll `
  /reference:"$NetRefDir\System.IO.Compression.dll" `
  /resource:"$PortableZipDst,payload.zip" `
  /resource:"$UninstExe,UninstallModelDial.exe" `
  $SetupSrc
if ($LASTEXITCODE -ne 0) { throw '编译图形化安装包失败' }

# Clean temporary uninstaller artifact from source tree
Remove-Item -LiteralPath $UninstExe -Force -ErrorAction SilentlyContinue

# Also copy a convenient top-level Setup EXE for immediate local use
Copy-Item -LiteralPath $SetupExe -Destination (Join-Path $OutDir "米塔检测_内测安装包_v$Version.exe") -Force

# 4. Generate SHA256SUMS.txt + updated latest.json
Write-Host '[installer] Step 4/4: Computing SHA-256 checksums & release manifest...'
$setupInfo = Get-Item -LiteralPath $SetupExe
$zipInfo = Get-Item -LiteralPath $PortableZipDst
$setupSha = (Get-FileHash -LiteralPath $SetupExe -Algorithm SHA256).Hash.ToLowerInvariant()
$zipSha = (Get-FileHash -LiteralPath $PortableZipDst -Algorithm SHA256).Hash.ToLowerInvariant()

$ShaLines = @(
  "$setupSha  Mita-Detector-Setup-v$Version.exe",
  "$zipSha  Mita-Detector-Portable-v$Version.zip"
)
$ShaPath = Join-Path $ReleaseDir 'SHA256SUMS.txt'
[System.IO.File]::WriteAllText($ShaPath, ($ShaLines -join "`r`n") + "`r`n", [System.Text.UTF8Encoding]::new($false))

$ManifestObj = [ordered]@{
  version = $Version
  releasedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  minVersion = '1.0.0'
  mandatory = $false
  requiresInstaller = $false
  title = "米塔检测 v$Version（内测版）"
  notes = $Notes
  downloadUrl = "$DownloadBaseUrl/Mita-Detector-Portable-v$Version.zip"
  installerUrl = "$DownloadBaseUrl/Mita-Detector-Setup-v$Version.exe"
  releasePageUrl = $ReleasePageUrl
  sha256 = $zipSha
  installerSha256 = $setupSha
  sizeBytes = $zipInfo.Length
  installerSizeBytes = $setupInfo.Length
}
$ManifestPath = Join-Path $ReleaseDir 'latest.json'
[System.IO.File]::WriteAllText($ManifestPath, ($ManifestObj | ConvertTo-Json -Depth 6), [System.Text.UTF8Encoding]::new($false))

Write-Host "[installer] Setup EXE : $($setupInfo.FullName) ($([math]::Round($setupInfo.Length / 1MB, 2)) MB) SHA256=$setupSha"
Write-Host "[installer] Portable  : $($zipInfo.FullName) ($([math]::Round($zipInfo.Length / 1MB, 2)) MB) SHA256=$zipSha"
Write-Host "[installer] Manifest  : $ManifestPath"
Write-Host "[installer] Checksums : $ShaPath"
