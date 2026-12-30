$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$LauncherDir = Join-Path $Root 'launcher'
$IconFile = Join-Path $LauncherDir 'app.ico'
$ManifestFile = Join-Path $LauncherDir 'app.manifest'
$SrcFile = Join-Path $LauncherDir 'Program.cs'
$OutDir = Split-Path -Parent $Root
$OutExe = Join-Path $OutDir '米塔检测.exe'
$CscPath = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (-not (Test-Path $CscPath)) {
  throw "未找到 .NET C# 编译器：$CscPath"
}

Write-Host '[build] Generating app.ico / app-icon.png / AppIcon.icns...'
python (Join-Path $LauncherDir 'make-icon.py')

Write-Host "[build] Compiling $OutExe (with standard asInvoker manifest)..."
& $CscPath `
  /nologo `
  /target:winexe `
  /optimize+ `
  /utf8output `
  /win32icon:$IconFile `
  /win32manifest:$ManifestFile `
  /out:$OutExe `
  /reference:System.dll `
  /reference:System.Drawing.dll `
  /reference:System.Windows.Forms.dll `
  $SrcFile

if ($LASTEXITCODE -ne 0) {
  throw "编译失败，退出码：$LASTEXITCODE"
}

Write-Host "[build] Success! $OutExe ($((Get-Item $OutExe).Length) bytes)"
