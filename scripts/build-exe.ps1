$ErrorActionPreference = 'Stop'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppRoot = Split-Path -Parent $ScriptDir
$OutDir = Split-Path -Parent $AppRoot
$LauncherDir = Join-Path $AppRoot 'launcher'
$IconFile = Join-Path $LauncherDir 'app.ico'
$SourceFile = Join-Path $LauncherDir 'Program.cs'
$OutExe = Join-Path $OutDir 'ModelDial降智检测助手.exe'
$CscPath = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (-not (Test-Path $CscPath)) {
  throw "未找到 C# 编译器: $CscPath"
}

Write-Host '[build] Generating app.ico...'
python (Join-Path $LauncherDir 'make-icon.py')
if ($LASTEXITCODE -ne 0) { throw '生成图标失败' }

Write-Host "[build] Compiling $OutExe ..."
& $CscPath /nologo /target:winexe /optimize+ /utf8output `
  /win32icon:$IconFile `
  /out:$OutExe `
  /reference:System.dll `
  /reference:System.Drawing.dll `
  /reference:System.Windows.Forms.dll `
  $SourceFile

if ($LASTEXITCODE -ne 0) { throw '编译 EXE 失败' }
$info = Get-Item $OutExe
Write-Host "[build] Success! $($info.FullName) ($($info.Length) bytes)"
