using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("米塔检测 卸载程序")]
[assembly: AssemblyProduct("米塔检测")]
[assembly: AssemblyVersion("1.2.0.0")]
[assembly: AssemblyFileVersion("1.2.0.0")]

namespace ModelDialUninstaller
{
    static class UninstallProgram
    {
        private const string UninstallRegSubKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\MitaDetector";
        private const string ShortcutName = "米塔检测.lnk";

        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool silent = false;
            bool keepData = true;
            string explicitDir = null;

            foreach (string arg in args)
            {
                if (string.Equals(arg, "/S", StringComparison.OrdinalIgnoreCase)) silent = true;
                else if (string.Equals(arg, "/REMOVE_DATA", StringComparison.OrdinalIgnoreCase)) keepData = false;
                else if (arg.StartsWith("/D=", StringComparison.OrdinalIgnoreCase)) explicitDir = arg.Substring(3).Trim('"');
            }

            string installDir = !string.IsNullOrEmpty(explicitDir)
                ? explicitDir
                : AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/');

            if (!silent)
            {
                using (UninstallForm form = new UninstallForm(installDir))
                {
                    if (form.ShowDialog() != DialogResult.OK) return;
                    keepData = form.KeepUserData;
                }
            }

            try
            {
                PerformUninstall(installDir, keepData);
                if (!silent)
                {
                    string extra = keepData ? "\n\n您的本地历史数据（data 目录）已保留。" : "\n\n所有程序文件与本地数据均已清除。";
                    MessageBox.Show("米塔检测已卸载完成。" + extra, "卸载完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
            }
            catch (Exception ex)
            {
                if (!silent)
                {
                    MessageBox.Show("卸载过程中遇到错误：\n" + ex.Message, "卸载失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                Environment.ExitCode = 1;
            }
        }

        private static void RequestCleanShutdown(string installDir)
        {
            int port = 18920;
            try
            {
                string portFile = Path.Combine(installDir, "modeldial-detector", "data", "active-port.txt");
                if (File.Exists(portFile))
                {
                    int parsed;
                    if (int.TryParse(File.ReadAllText(portFile).Trim(), out parsed) && parsed > 0) port = parsed;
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
            Thread.Sleep(400);
        }

        private static void DeleteSafeFile(string path)
        {
            try { if (File.Exists(path)) File.Delete(path); } catch { }
        }

        private static void DeleteSafeDir(string path)
        {
            try { if (Directory.Exists(path)) Directory.Delete(path, true); } catch { }
        }

        private static void PerformUninstall(string installDir, bool keepData)
        {
            RequestCleanShutdown(installDir);

            // Remove shortcuts from Desktop and Start Menu
            string desktopLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), ShortcutName);
            DeleteSafeFile(desktopLnk);

            string startMenuDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                "米塔检测"
            );
            DeleteSafeDir(startMenuDir);

            // Remove per-user Add/Remove Programs registry key
            try { Registry.CurrentUser.DeleteSubKeyTree(UninstallRegSubKey, false); } catch { }

            // Delete installed app binaries and engine (optionally preserving data/)
            DeleteSafeFile(Path.Combine(installDir, "米塔检测.exe"));
            DeleteSafeFile(Path.Combine(installDir, "ModelDial降智检测助手.exe"));
            DeleteSafeFile(Path.Combine(installDir, "新电脑使用说明.txt"));

            string appDir = Path.Combine(installDir, "modeldial-detector");
            if (Directory.Exists(appDir))
            {
                if (keepData)
                {
                    foreach (string sub in new[] { "src", "public", "engine", "scripts", "runtime" })
                    {
                        DeleteSafeDir(Path.Combine(appDir, sub));
                    }
                    DeleteSafeFile(Path.Combine(appDir, "package.json"));
                    DeleteSafeFile(Path.Combine(appDir, "update-config.json"));
                }
                else
                {
                    DeleteSafeDir(appDir);
                }
            }
        }
    }

    class UninstallForm : Form
    {
        private readonly CheckBox _chkKeepData;
        public bool KeepUserData { get { return _chkKeepData.Checked; } }

        public UninstallForm(string installDir)
        {
            Text = "卸载 米塔检测";
            Size = new Size(460, 230);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            Font = new Font("Microsoft YaHei UI", 9.5f);

            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            Label lblTitle = new Label
            {
                Text = "确定要卸载 米塔检测 吗？",
                Font = new Font("Microsoft YaHei UI", 11.5f, FontStyle.Bold),
                Location = new Point(22, 18),
                AutoSize = true
            };
            Label lblDir = new Label
            {
                Text = "安装目录：" + installDir,
                ForeColor = Color.DimGray,
                Location = new Point(22, 50),
                Size = new Size(405, 36)
            };
            _chkKeepData = new CheckBox
            {
                Text = "保留本地历史检测数据库与个人配置（data 目录）",
                Checked = true,
                Location = new Point(24, 94),
                AutoSize = true
            };

            Button btnUninstall = new Button
            {
                Text = "确认卸载",
                DialogResult = DialogResult.OK,
                Location = new Point(230, 142),
                Size = new Size(92, 32)
            };
            Button btnCancel = new Button
            {
                Text = "取消",
                DialogResult = DialogResult.Cancel,
                Location = new Point(332, 142),
                Size = new Size(88, 32)
            };

            Controls.AddRange(new Control[] { lblTitle, lblDir, _chkKeepData, btnUninstall, btnCancel });
            AcceptButton = btnUninstall;
            CancelButton = btnCancel;
        }
    }
}
