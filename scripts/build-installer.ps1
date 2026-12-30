param(
  [string]$Version = '1.2.0-beta.1'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = Split-Path -Parent $ScriptDir
$OutDir = Split-Path -Parent $AppRoot
$ReleaseDir = Join-Path $OutDir 'release'
$IssFile = Join-Path $AppRoot 'installer\MitaDetector.iss'
$BundleDir = Join-Path $OutDir '米塔检测_内测便携版'

New-Item -ItemType Directory -Path $ReleaseDir -Force | Out-Null

# 1. Build clean portable bundle (with manifest-hardened 米塔检测.exe & official signed node.exe)
Write-Host "[installer] Step 1/3: Building clean portable bundle v$Version ..."
& (Join-Path $ScriptDir 'build-portable.ps1') -Version $Version
if ($LASTEXITCODE -ne 0) { throw 'build-portable.ps1 失败' }

# 2. Locate official Inno Setup compiler (ISCC.exe)
$isccCandidates = @(
  (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup\ISCC.exe'),
  (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 7\ISCC.exe'),
  (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'),
  'C:\Program Files (x86)\Inno Setup 7\ISCC.exe',
  'C:\Program Files\Inno Setup 7\ISCC.exe',
  'C:\Program Files (x86)\Inno Setup 6\ISCC.exe',
  'C:\Program Files\Inno Setup 6\ISCC.exe'
)
$isccCmd = Get-Command iscc -ErrorAction SilentlyContinue
if ($isccCmd) { $isccCandidates = @($isccCmd.Source) + $isccCandidates }

$IsccPath = $isccCandidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if (-not $IsccPath) {
  throw '未找到 Inno Setup 编译器 (ISCC.exe)，请先安装 Inno Setup。'
}

Write-Host "[installer] Step 2/3: Compiling Inno Setup installer via $IsccPath ..."
& $IsccPath "/DMyAppVersion=$Version" "/DSourceBundleDir=$BundleDir" "/DOutputReleaseDir=$ReleaseDir" $IssFile
if ($LASTEXITCODE -ne 0) { throw "ISCC 编译失败，退出码：$LASTEXITCODE" }

$SetupExe = Join-Path $ReleaseDir "Mita-Detector-Setup-v$Version.exe"
if (-not (Test-Path -LiteralPath $SetupExe)) {
  throw "未生成安装包文件：$SetupExe"
}
Copy-Item -LiteralPath $SetupExe -Destination (Join-Path $OutDir "米塔检测_内测安装包_v$Version.exe") -Force

# 3. Compute Windows SHA-256 checksums
Write-Host '[installer] Step 3/3: Computing SHA-256 checksums...'
$PortableZip = Join-Path $ReleaseDir "Mita-Detector-Portable-v$Version.zip"
$setupInfo = Get-Item -LiteralPath $SetupExe
$zipInfo = Get-Item -LiteralPath $PortableZip
$setupSha = (Get-FileHash -LiteralPath $SetupExe -Algorithm SHA256).Hash.ToLowerInvariant()
$zipSha = (Get-FileHash -LiteralPath $PortableZip -Algorithm SHA256).Hash.ToLowerInvariant()

$ShaFile = Join-Path $ReleaseDir 'SHA256SUMS.txt'
$shaLines = @(
  "$setupSha  Mita-Detector-Setup-v$Version.exe",
  "$zipSha  Mita-Detector-Portable-v$Version.zip"
)
[System.IO.File]::WriteAllText($ShaFile, ($shaLines -join "`n") + "`n", [System.Text.UTF8Encoding]::new($false))

Write-Host "[installer] Setup EXE : $SetupExe ($([math]::Round($setupInfo.Length / 1MB, 2)) MB) SHA256=$setupSha"
Write-Host "[installer] Portable  : $PortableZip ($([math]::Round($zipInfo.Length / 1MB, 2)) MB) SHA256=$zipSha"
Write-Host "[installer] Checksums : $ShaFile"
