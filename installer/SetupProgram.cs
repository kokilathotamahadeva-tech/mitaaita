using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("米塔检测 安装向导")]
[assembly: AssemblyDescription("米塔检测（内测版）Windows 安装程序")]
[assembly: AssemblyProduct("米塔检测")]
[assembly: AssemblyVersion("1.2.0.0")]
[assembly: AssemblyFileVersion("1.2.0.0")]

namespace ModelDialSetup
{
    static class SetupProgram
    {
        public const string AppVersion = "1.2.0-beta.1";
        public const string AppDisplayName = "米塔检测";
        public const string UninstallRegSubKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\MitaDetector";
        public const string MainExeName = "米塔检测.exe";
        public const string UninstallerExeName = "UninstallMitaDetector.exe";

        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool silent = false;
            bool createShortcuts = true;
            bool launchAfter = true;
            bool skipRegistry = false;
            string customDir = null;

            foreach (string arg in args)
            {
                if (string.Equals(arg, "/S", StringComparison.OrdinalIgnoreCase))
                {
                    silent = true;
                    launchAfter = false;
                }
                else if (string.Equals(arg, "/NO_SHORTCUTS", StringComparison.OrdinalIgnoreCase))
                {
                    createShortcuts = false;
                }
                else if (string.Equals(arg, "/NO_REGISTRY", StringComparison.OrdinalIgnoreCase))
                {
                    skipRegistry = true;
                }
                else if (arg.StartsWith("/D=", StringComparison.OrdinalIgnoreCase))
                {
                    customDir = arg.Substring(3).Trim('"');
                }
            }

            string defaultDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs",
                "米塔检测"
            );
            string targetDir = string.IsNullOrWhiteSpace(customDir) ? defaultDir : customDir;

            if (silent)
            {
                try
                {
                    InstallEngine.RunInstall(targetDir, createShortcuts, createShortcuts, !skipRegistry, null);
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine(ex.ToString());
                    Environment.ExitCode = 1;
                }
                return;
            }

            using (SetupForm form = new SetupForm(targetDir, launchAfter))
            {
                Application.Run(form);
            }
        }
    }

    static class InstallEngine
    {
        public static void RunInstall(
            string targetDir,
            bool createDesktopShortcut,
            bool createStartMenuShortcut,
            bool writeUninstallRegistry,
            Action<int, string> onProgress)
        {
            Action<int, string> report = (pct, msg) =>
            {
                if (onProgress != null) onProgress(pct, msg);
            };

            report(5, "正在检查并停止旧版本服务...");
            RequestGracefulStop(targetDir);

            report(12, "正在准备安装目录...");
            Directory.CreateDirectory(targetDir);

            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream payloadStream = asm.GetManifestResourceStream("payload.zip"))
            {
                if (payloadStream == null)
                {
                    throw new InvalidOperationException("安装包内缺少嵌入式程序载荷 (payload.zip)。");
                }

                using (ZipArchive archive = new ZipArchive(payloadStream, ZipArchiveMode.Read))
                {
                    int total = Math.Max(1, archive.Entries.Count);
                    int done = 0;

                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        done++;
                        string relPath = StripLeadingBundleFolder(entry.FullName);
                        if (string.IsNullOrEmpty(relPath)) continue;

                        // Never overwrite existing user data directory on upgrade installs
                        string normRel = relPath.Replace('/', '\\');
                        if (normRel.StartsWith(@"modeldial-detector\data\", StringComparison.OrdinalIgnoreCase) ||
                            string.Equals(normRel, @"modeldial-detector\data", StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }

                        string destPath = Path.Combine(targetDir, normRel);
                        string fullTarget = Path.GetFullPath(targetDir).TrimEnd('\\') + "\\";
                        string fullDest = Path.GetFullPath(destPath);
                        if (!fullDest.StartsWith(fullTarget, StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }

                        if (string.IsNullOrEmpty(entry.Name))
                        {
                            Directory.CreateDirectory(fullDest);
                        }
                        else
                        {
                            Directory.CreateDirectory(Path.GetDirectoryName(fullDest));
                            using (Stream inStream = entry.Open())
                            using (FileStream outStream = new FileStream(fullDest, FileMode.Create, FileAccess.Write, FileShare.None))
                            {
                                inStream.CopyTo(outStream);
                            }
                        }

                        if (done % 5 == 0 || done == total)
                        {
                            int pct = 15 + (int)Math.Round((done / (double)total) * 70.0);
                            report(pct, "正在解压程序文件 (" + done + "/" + total + ")...");
                        }
                    }
                }
            }

            report(88, "正在配置卸载程序...");
            string uninstallerPath = Path.Combine(targetDir, SetupProgram.UninstallerExeName);
            using (Stream uninstStream = asm.GetManifestResourceStream("UninstallModelDial.exe"))
            {
                if (uninstStream != null)
                {
                    using (FileStream fs = new FileStream(uninstallerPath, FileMode.Create, FileAccess.Write, FileShare.None))
                    {
                        uninstStream.CopyTo(fs);
                    }
                }
            }

            string mainExePath = Path.Combine(targetDir, SetupProgram.MainExeName);
            if (createDesktopShortcut)
            {
                report(92, "正在创建桌面快捷方式...");
                string desktopLnk = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    SetupProgram.AppDisplayName + ".lnk"
                );
                CreateShortcut(desktopLnk, mainExePath, targetDir, "米塔检测 · 本地 AI 降智检测与多厂商对话分析助手");
            }

            if (createStartMenuShortcut)
            {
                report(95, "正在创建开始菜单快捷方式...");
                string menuDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                    SetupProgram.AppDisplayName
                );
                Directory.CreateDirectory(menuDir);
                CreateShortcut(Path.Combine(menuDir, SetupProgram.AppDisplayName + ".lnk"), mainExePath, targetDir, SetupProgram.AppDisplayName);
                if (File.Exists(uninstallerPath))
                {
                    CreateShortcut(Path.Combine(menuDir, "卸载 " + SetupProgram.AppDisplayName + ".lnk"), uninstallerPath, targetDir, "卸载 " + SetupProgram.AppDisplayName);
                }
            }

            if (writeUninstallRegistry && File.Exists(uninstallerPath))
            {
                report(98, "正在注册 Windows 应用卸载项...");
                RegisterUninstallEntry(targetDir, mainExePath, uninstallerPath);
            }

            report(100, "安装完成！");
        }

        private static string StripLeadingBundleFolder(string entryFullName)
        {
            string s = (entryFullName ?? "").Replace('\\', '/').TrimStart('/');
            int slash = s.IndexOf('/');
            if (slash > 0)
            {
                string first = s.Substring(0, slash);
                if (first.IndexOf("便携版", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    first.StartsWith("ModelDial", StringComparison.OrdinalIgnoreCase) ||
                    first.StartsWith("米塔检测", StringComparison.OrdinalIgnoreCase) ||
                    first.StartsWith("Mita", StringComparison.OrdinalIgnoreCase))
                {
                    return s.Substring(slash + 1);
                }
            }
            return s;
        }

        private static void RequestGracefulStop(string targetDir)
        {
            int port = 18920;
            try
            {
                string portFile = Path.Combine(targetDir, "modeldial-detector", "data", "active-port.txt");
                if (File.Exists(portFile))
                {
                    int p;
                    if (int.TryParse(File.ReadAllText(portFile).Trim(), out p) && p > 0) port = p;
                }
            }
            catch { }

            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/shutdown");
                req.Method = "POST";
                req.ContentLength = 0;
                req.Timeout = 1000;
                using (var resp = req.GetResponse()) { }
            }
            catch { }

            try
            {
                foreach (string procName in new[] { "米塔检测", "ModelDial降智检测助手" })
                {
                    foreach (Process p in Process.GetProcessesByName(procName))
                    {
                        try { p.CloseMainWindow(); if (!p.WaitForExit(1500)) p.Kill(); } catch { }
                    }
                }
            }
            catch { }
            Thread.Sleep(350);
        }

        private static void CreateShortcut(string shortcutPath, string targetExe, string workDir, string description)
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            object shell = null;
            object shortcut = null;
            try
            {
                shell = Activator.CreateInstance(shellType);
                shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { shortcutPath });
                Type scType = shortcut.GetType();
                scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetExe });
                scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workDir });
                scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { targetExe + ",0" });
                scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { description });
                scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
            }
            finally
            {
                if (shortcut != null && Marshal.IsComObject(shortcut)) Marshal.ReleaseComObject(shortcut);
                if (shell != null && Marshal.IsComObject(shell)) Marshal.ReleaseComObject(shell);
            }
        }

        private static void RegisterUninstallEntry(string targetDir, string mainExePath, string uninstallerPath)
        {
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(SetupProgram.UninstallRegSubKey))
            {
                if (key == null) return;
                key.SetValue("DisplayName", SetupProgram.AppDisplayName + " (内测版)");
                key.SetValue("DisplayVersion", SetupProgram.AppVersion);
                key.SetValue("Publisher", "米塔检测 (compare.mitaaita.com)");
                key.SetValue("InstallLocation", targetDir);
                key.SetValue("DisplayIcon", mainExePath + ",0");
                key.SetValue("UninstallString", "\"" + uninstallerPath + "\"");
                key.SetValue("QuietUninstallString", "\"" + uninstallerPath + "\" /S");
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                key.SetValue("EstimatedSize", 130000, RegistryValueKind.DWord);
            }
        }
    }

    class SetupForm : Form
    {
        private readonly TextBox _txtDir;
        private readonly Button _btnBrowse;
        private readonly CheckBox _chkDesktop;
        private readonly CheckBox _chkStartMenu;
        private readonly CheckBox _chkLaunch;
        private readonly ProgressBar _progress;
        private readonly Label _lblStatus;
        private readonly Button _btnInstall;
        private readonly Button _btnClose;
        private bool _installed = false;

        public SetupForm(string initialDir, bool defaultLaunch)
        {
            Text = SetupProgram.AppDisplayName + " v" + SetupProgram.AppVersion + " 内测版 · 安装向导";
            Size = new Size(540, 365);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            Font = new Font("Microsoft YaHei UI", 9.5f);
            BackColor = Color.White;

            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            Panel header = new Panel
            {
                Dock = DockStyle.Top,
                Height = 76,
                BackColor = Color.FromArgb(24, 52, 110)
            };
            header.Controls.Add(new Label
            {
                Text = SetupProgram.AppDisplayName + "  v" + SetupProgram.AppVersion + " 内测版",
                ForeColor = Color.White,
                Font = new Font("Microsoft YaHei UI", 13.5f, FontStyle.Bold),
                Location = new Point(22, 14),
                AutoSize = true
            });
            header.Controls.Add(new Label
            {
                Text = "多厂商本地 AI 降智检测 · 官方模型对比站 compare.mitaaita.com（覆盖安装保留数据）",
                ForeColor = Color.FromArgb(203, 213, 225),
                Font = new Font("Microsoft YaHei UI", 8.5f),
                Location = new Point(23, 46),
                AutoSize = true
            });

            Label lblDirTitle = new Label
            {
                Text = "安装目标路径（推荐使用当前用户目录，免管理员权限且支持应用内热更新）：",
                Location = new Point(24, 94),
                AutoSize = true
            };
            _txtDir = new TextBox
            {
                Text = initialDir,
                Location = new Point(24, 118),
                Size = new Size(402, 26)
            };
            _btnBrowse = new Button
            {
                Text = "浏览...",
                Location = new Point(432, 117),
                Size = new Size(76, 28)
            };
            _btnBrowse.Click += (s, e) =>
            {
                using (FolderBrowserDialog fbd = new FolderBrowserDialog())
                {
                    fbd.SelectedPath = _txtDir.Text;
                    fbd.Description = "选择 米塔检测 的安装文件夹";
                    if (fbd.ShowDialog() == DialogResult.OK)
                    {
                        _txtDir.Text = fbd.SelectedPath;
                    }
                }
            };

            _chkDesktop = new CheckBox
            {
                Text = "创建桌面快捷方式",
                Checked = true,
                Location = new Point(24, 158),
                AutoSize = true
            };
            _chkStartMenu = new CheckBox
            {
                Text = "添加到开始菜单并注册系统「应用和功能」卸载项",
                Checked = true,
                Location = new Point(190, 158),
                AutoSize = true
            };
            _chkLaunch = new CheckBox
            {
                Text = "安装完成后立即启动 " + SetupProgram.AppDisplayName,
                Checked = defaultLaunch,
                Location = new Point(24, 186),
                AutoSize = true
            };

            _lblStatus = new Label
            {
                Text = "准备就绪，点击「立即安装」开始。",
                ForeColor = Color.DimGray,
                Location = new Point(24, 224),
                Size = new Size(484, 22)
            };
            _progress = new ProgressBar
            {
                Location = new Point(24, 248),
                Size = new Size(484, 18),
                Minimum = 0,
                Maximum = 100
            };

            _btnInstall = new Button
            {
                Text = "立即安装",
                BackColor = Color.FromArgb(37, 99, 235),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                Location = new Point(304, 282),
                Size = new Size(102, 34)
            };
            _btnInstall.FlatAppearance.BorderSize = 0;
            _btnInstall.Click += OnInstallClick;

            _btnClose = new Button
            {
                Text = "取消",
                Location = new Point(416, 282),
                Size = new Size(92, 34)
            };
            _btnClose.Click += (s, e) => Close();

            Controls.AddRange(new Control[]
            {
                header, lblDirTitle, _txtDir, _btnBrowse,
                _chkDesktop, _chkStartMenu, _chkLaunch,
                _lblStatus, _progress, _btnInstall, _btnClose
            });
            AcceptButton = _btnInstall;
        }

        private async void OnInstallClick(object sender, EventArgs e)
        {
            if (_installed)
            {
                Close();
                return;
            }

            string targetDir = _txtDir.Text.Trim();
            if (string.IsNullOrWhiteSpace(targetDir))
            {
                MessageBox.Show("请指定有效的安装目录。", "提示", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            _btnInstall.Enabled = false;
            _btnBrowse.Enabled = false;
            _txtDir.Enabled = false;
            _btnClose.Enabled = false;

            bool desktop = _chkDesktop.Checked;
            bool startMenu = _chkStartMenu.Checked;
            bool launch = _chkLaunch.Checked;

            try
            {
                await Task.Run(() =>
                {
                    InstallEngine.RunInstall(targetDir, desktop, startMenu, true, (pct, msg) =>
                    {
                        BeginInvoke((Action)(() =>
                        {
                            _progress.Value = Math.Max(0, Math.Min(100, pct));
                            _lblStatus.Text = msg;
                        }));
                    });
                });

                _installed = true;
                _btnInstall.Text = "完成";
                _btnInstall.Enabled = true;
                _btnClose.Text = "关闭";
                _btnClose.Enabled = true;

                if (launch)
                {
                    string exePath = Path.Combine(targetDir, SetupProgram.MainExeName);
                    if (File.Exists(exePath))
                    {
                        Process.Start(new ProcessStartInfo(exePath) { WorkingDirectory = targetDir, UseShellExecute = true });
                    }
                    Close();
                }
            }
            catch (Exception ex)
            {
                _lblStatus.Text = "安装失败：" + ex.Message;
                MessageBox.Show("安装过程中出现错误：\n" + ex.Message, "安装失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                _btnInstall.Enabled = true;
                _btnBrowse.Enabled = true;
                _txtDir.Enabled = true;
                _btnClose.Enabled = true;
            }
        }
    }
}
