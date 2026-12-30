param(
  [string]$Version = '',
  [string]$GithubRepo = 'kokilathotamahadeva-tech/mitaaita',
  [string]$ManifestUrl = '',
  [string[]]$Notes = @(
    '首个完整安装版：原生 Windows 图形化安装向导（免管理员权限，自动配置桌面/开始菜单快捷方式与系统卸载项）',
    '多厂商自动探测与本地统一 SQLite 5 表增量索引（支持 Codex / Antigravity / Claude Code / Cursor / Gemini CLI / Cline）',
    '100 分倒扣制降智评估、逐轮提示词比例表、单项目降智赛跑图与总 Token 每日/每周趋势统计',
    '内置应用内更新检查与 SHA-256 校验一键热更新（覆盖升级完整保留本地 data 目录）'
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
$PortableZipSrc = Join-Path $OutDir 'ModelDial降智检测助手_便携版.zip'
$PortableZipDst = Join-Path $ReleaseDir "ModelDial-Detector-Portable-v$Version.zip"
Copy-Item -LiteralPath $PortableZipSrc -Destination $PortableZipDst -Force

# 2. Compile Uninstaller EXE
Write-Host '[installer] Step 2/4: Compiling UninstallModelDial.exe ...'
$UninstExe = Join-Path $InstallerDir 'UninstallModelDial.exe'
$UninstSrc = Join-Path $InstallerDir 'UninstallProgram.cs'
& $CscPath /nologo /target:winexe /optimize+ /utf8output `
  /win32icon:$IconFile `
  /out:$UninstExe `
  /reference:System.dll `
  /reference:System.Drawing.dll `
  /reference:System.Windows.Forms.dll `
  $UninstSrc
if ($LASTEXITCODE -ne 0) { throw '编译卸载程序失败' }

# 3. Compile single-file WinForms Setup Wizard EXE with embedded payload.zip + UninstallModelDial.exe
Write-Host "[installer] Step 3/4: Compiling ModelDial-Detector-Setup-v$Version.exe ..."
$SetupExe = Join-Path $ReleaseDir "ModelDial-Detector-Setup-v$Version.exe"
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
Copy-Item -LiteralPath $SetupExe -Destination (Join-Path $OutDir "ModelDial降智检测助手_安装包_v$Version.exe") -Force

# 4. Generate SHA256SUMS.txt + updated latest.json
Write-Host '[installer] Step 4/4: Computing SHA-256 checksums & release manifest...'
$setupInfo = Get-Item -LiteralPath $SetupExe
$zipInfo = Get-Item -LiteralPath $PortableZipDst
$setupSha = (Get-FileHash -LiteralPath $SetupExe -Algorithm SHA256).Hash.ToLowerInvariant()
$zipSha = (Get-FileHash -LiteralPath $PortableZipDst -Algorithm SHA256).Hash.ToLowerInvariant()

$ShaLines = @(
  "$setupSha  ModelDial-Detector-Setup-v$Version.exe",
  "$zipSha  ModelDial-Detector-Portable-v$Version.zip"
)
$ShaPath = Join-Path $ReleaseDir 'SHA256SUMS.txt'
[System.IO.File]::WriteAllText($ShaPath, ($ShaLines -join "`r`n") + "`r`n", [System.Text.UTF8Encoding]::new($false))

$ManifestObj = [ordered]@{
  version = $Version
  releasedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  minVersion = '1.0.0'
  mandatory = $false
  requiresInstaller = $false
  title = "ModelDial 降智检测助手 v$Version"
  notes = $Notes
  downloadUrl = "$DownloadBaseUrl/ModelDial-Detector-Portable-v$Version.zip"
  installerUrl = "$DownloadBaseUrl/ModelDial-Detector-Setup-v$Version.exe"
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
