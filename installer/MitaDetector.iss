; 米塔检测 (Mita Detector) - Standard Inno Setup Installer Script
; User-space install (PrivilegesRequired=lowest), standard non-solid LZMA2 for clean AV compatibility.

#ifndef MyAppVersion
  #define MyAppVersion "1.2.0-beta.1"
#endif

#ifndef SourceBundleDir
  #define SourceBundleDir "..\..\米塔检测_内测便携版"
#endif

#ifndef OutputReleaseDir
  #define OutputReleaseDir "..\..\release"
#endif

#define MyAppName "米塔检测"
#define MyAppPublisher "米塔检测 (compare.mitaaita.com)"
#define MyAppURL "https://compare.mitaaita.com/"
#define MyAppExeName "米塔检测.exe"

[Setup]
AppId={{8D4F6C21-5B90-4A3E-9A1D-2E7B8C41F902}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} v{#MyAppVersion}（内测版）
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL=https://github.com/kokilathotamahadeva-tech/mitaaita
AppUpdatesURL=https://github.com/kokilathotamahadeva-tech/mitaaita/releases/latest
DefaultDirName={localappdata}\Programs\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir={#OutputReleaseDir}
OutputBaseFilename=Mita-Detector-Setup-v{#MyAppVersion}
SetupIconFile=..\launcher\app.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName} (v{#MyAppVersion} 内测版)
Compression=lzma2/normal
SolidCompression=no
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
AppMutex=Local\ModelDialDetectorDesktop_AppMutex_v1
CloseApplications=yes
RestartApplications=no
VersionInfoVersion=1.2.0.0
VersionInfoCompany={#MyAppPublisher}
VersionInfoDescription={#MyAppName} 安装程序
VersionInfoProductName={#MyAppName}
VersionInfoProductVersion=1.2.0.0
VersionInfoProductTextVersion={#MyAppVersion}

[Languages]
Name: "chinesesimplified"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"

[Messages]
SetupAppTitle=米塔检测 安装向导
SetupWindowTitle=米塔检测 v{#MyAppVersion}（内测版）安装向导
WelcomeLabel1=欢迎安装「米塔检测」
WelcomeLabel2=本向导将在您的电脑上安装「米塔检测」v{#MyAppVersion}（内测版）。%n%n• 本地多厂商 AI 降智检测与 90 模型离线指纹实测%n• 所有对话扫描与 SQLite 分析均在本地完成，隐私零上传%n• 官方模型对比站：https://compare.mitaaita.com/%n%n覆盖升级时将完整保留您的本地历史数据（data 目录）。
FinishedHeadingLabel=「米塔检测」安装完成
FinishedLabel=「米塔检测」已成功安装到您的电脑。双击桌面图标即可随时启动。

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式（推荐）"; GroupDescription: "附加任务："

[Files]
; Standard copy — never touches or deletes existing {app}\modeldial-detector\data\
Source: "{#SourceBundleDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; Comment: "米塔检测 · 本地多厂商 AI 降智检测工具"
Name: "{autoprograms}\{#MyAppName}\卸载 {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; Tasks: desktopicon; Comment: "米塔检测 · 本地多厂商 AI 降智检测工具"

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "立即启动「米塔检测」"; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent
