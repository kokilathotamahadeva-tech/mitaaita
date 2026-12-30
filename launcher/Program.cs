using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("米塔检测")]
[assembly: AssemblyDescription("米塔检测（内测版）— 本地多厂商 AI 降智检测与 90 模型 WASM 指纹实测桌面应用")]
[assembly: AssemblyProduct("米塔检测")]
[assembly: AssemblyVersion("1.2.0.0")]
[assembly: AssemblyFileVersion("1.2.0.0")]

namespace ModelDialDetectorApp
{
    static class Program
    {
        private const string MutexName = "Local\\ModelDialDetectorDesktop_AppMutex_v1";

        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            string appRoot = ResolveAppRoot(exeDir);
            if (appRoot == null)
            {
                MessageBox.Show(
                    "未找到核心程序目录 modeldial-detector\\src\\server.mjs。\n请确保本程序与 modeldial-detector 文件夹位于同一目录下。",
                    "米塔检测（内测版）",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return;
            }

            bool createdNew;
            using (Mutex mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    // Another instance is already running OR mid-startup: wait briefly for it and open window cleanly
                    for (int waitIdx = 0; waitIdx < 32; waitIdx++)
                    {
                        int existingPort = ReadActivePort(appRoot);
                        if (existingPort > 0 && IsServerAlive(existingPort))
                        {
                            OpenAppWindow(appRoot, existingPort, false);
                            return;
                        }
                        Thread.Sleep(250);
                    }
                    return;
                }

                using (DetectorTrayContext ctx = new DetectorTrayContext(appRoot))
                {
                    if (ctx.Start())
                    {
                        Application.Run(ctx);
                    }
                }
            }
        }

        internal static string ResolveAppRoot(string exeDir)
        {
            string candidate1 = Path.Combine(exeDir, "modeldial-detector");
            if (File.Exists(Path.Combine(candidate1, "src", "server.mjs"))) return candidate1;
            if (File.Exists(Path.Combine(exeDir, "src", "server.mjs"))) return exeDir;
            return null;
        }

        internal static int ReadActivePort(string appRoot)
        {
            try
            {
                string portFile = Path.Combine(appRoot, "data", "active-port.txt");
                if (File.Exists(portFile))
                {
                    int p;
                    if (int.TryParse(File.ReadAllText(portFile).Trim(), out p) && p > 0)
                        return p;
                }
            }
            catch { }
            return 18920;
        }

        internal static bool IsServerAlive(int port)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/startup-status");
                req.Method = "GET";
                req.Timeout = 1200;
                req.ReadWriteTimeout = 1200;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    return resp.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        internal static string FindNodeExe(string appRoot)
        {
            // 1. Prefer bundled zero-dependency portable runtime/node.exe (guarantees node:sqlite on any new PC!)
            if (!string.IsNullOrEmpty(appRoot))
            {
                string bundled = Path.Combine(appRoot, "runtime", "node.exe");
                if (File.Exists(bundled)) return bundled;
                string sibling = Path.Combine(Path.GetDirectoryName(appRoot) ?? "", "runtime", "node.exe");
                if (File.Exists(sibling)) return sibling;
            }

            // 2. Fallback to system PATH and standard install locations
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string rawDir in pathEnv.Split(';'))
            {
                string dir = rawDir.Trim().Trim('"');
                if (string.IsNullOrEmpty(dir)) continue;
                try
                {
                    string p = Path.Combine(dir, "node.exe");
                    if (File.Exists(p)) return p;
                }
                catch { }
            }
            string[] fallbacks = new string[]
            {
                @"C:\Program Files\nodejs\node.exe",
                @"C:\Program Files (x86)\nodejs\node.exe"
            };
            foreach (string f in fallbacks)
            {
                if (File.Exists(f)) return f;
            }
            return null;
        }

        internal static void OpenAppWindow(string appRoot, int port, bool useDefaultBrowser)
        {
            string url = "http://127.0.0.1:" + port;
            if (!useDefaultBrowser)
            {
                string[] browsers = new string[]
                {
                    @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                    @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                    @"C:\Program Files\Google\Chrome\Application\chrome.exe"
                };
                foreach (string b in browsers)
                {
                    if (File.Exists(b))
                    {
                        string profileDir = Path.Combine(appRoot, "data", "app-window-profile");
                        try { Directory.CreateDirectory(profileDir); } catch { }
                        ProcessStartInfo psi = new ProcessStartInfo();
                        psi.FileName = b;
                        psi.Arguments = string.Format("--app={0} --window-size=1380,880 --user-data-dir=\"{1}\"", url, profileDir);
                        psi.UseShellExecute = false;
                        Process.Start(psi);
                        return;
                    }
                }
            }
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
        }
    }

    class StartupSplashForm : Form
    {
        private readonly Label _lblStatus;
        private readonly ProgressBar _progress;

        public StartupSplashForm()
        {
            Text = "米塔检测 · 正在启动";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            Size = new Size(450, 224);
            BackColor = Color.White;
            TopMost = true;
            ShowInTaskbar = true;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            Panel border = new Panel { Dock = DockStyle.Fill, Padding = new Padding(1), BackColor = Color.FromArgb(203, 213, 225) };
            Panel inner = new Panel { Dock = DockStyle.Fill, BackColor = Color.White };
            border.Controls.Add(inner);
            Controls.Add(border);

            Panel header = new Panel { Dock = DockStyle.Top, Height = 64, BackColor = Color.FromArgb(37, 99, 235) };
            Label lblTitle = new Label
            {
                Text = "米塔检测 · 内测版",
                ForeColor = Color.White,
                Font = new Font("Microsoft YaHei UI", 13.5f, FontStyle.Bold),
                AutoSize = true,
                Location = new Point(20, 12)
            };
            Label lblSub = new Label
            {
                Text = "本地多厂商 AI 降智检测与 90 模型指纹实测",
                ForeColor = Color.FromArgb(219, 234, 254),
                Font = new Font("Microsoft YaHei UI", 8.8f),
                AutoSize = true,
                Location = new Point(21, 39)
            };
            header.Controls.Add(lblTitle);
            header.Controls.Add(lblSub);
            inner.Controls.Add(header);

            _lblStatus = new Label
            {
                Text = "⏳ [1/3] 正在启动本地检测服务，请稍候...",
                ForeColor = Color.FromArgb(15, 23, 42),
                Font = new Font("Microsoft YaHei UI", 9.8f, FontStyle.Bold),
                AutoSize = false,
                Size = new Size(406, 26),
                Location = new Point(20, 82)
            };
            inner.Controls.Add(_lblStatus);

            _progress = new ProgressBar
            {
                Location = new Point(20, 114),
                Size = new Size(406, 16),
                Style = ProgressBarStyle.Marquee,
                MarqueeAnimationSpeed = 28
            };
            inner.Controls.Add(_progress);

            Label lblTip = new Label
            {
                Text = "💡 软件已正常启动，正在后台读取本机数据，请勿重复点击桌面图标",
                ForeColor = Color.FromArgb(37, 99, 235),
                Font = new Font("Microsoft YaHei UI", 8.8f),
                AutoSize = false,
                Size = new Size(406, 24),
                Location = new Point(20, 144)
            };
            inner.Controls.Add(lblTip);

            Label lblAd = new Label
            {
                Text = "官方 AI 模型对比站：https://compare.mitaaita.com/",
                ForeColor = Color.FromArgb(100, 116, 139),
                Font = new Font("Microsoft YaHei UI", 8.4f),
                AutoSize = false,
                Size = new Size(406, 20),
                Location = new Point(20, 184)
            };
            inner.Controls.Add(lblAd);
        }

        public void UpdateStatus(string text, bool isDone)
        {
            if (IsDisposed) return;
            try
            {
                if (InvokeRequired)
                {
                    BeginInvoke(new Action(() => UpdateStatus(text, isDone)));
                    return;
                }
                _lblStatus.Text = text;
                if (isDone)
                {
                    _progress.Style = ProgressBarStyle.Continuous;
                    _progress.Maximum = 100;
                    _progress.Value = 100;
                    _lblStatus.ForeColor = Color.FromArgb(22, 163, 74);
                }
            }
            catch { }
        }

        public void SafeClose()
        {
            if (IsDisposed) return;
            try
            {
                if (InvokeRequired) { BeginInvoke(new Action(SafeClose)); return; }
                Close();
            }
            catch { }
        }
    }

    class DetectorTrayContext : ApplicationContext
    {
        private readonly string _appRoot;
        private Process _nodeProcess;
        private int _port = 18920;
        private NotifyIcon _trayIcon;
        private bool _exiting = false;

        public DetectorTrayContext(string appRoot)
        {
            _appRoot = appRoot;
        }

        public bool Start()
        {
            bool serverReady = false;
            bool openedBySplash = false;
            int savedPort = Program.ReadActivePort(_appRoot);
            if (Program.IsServerAlive(savedPort))
            {
                _port = savedPort;
                serverReady = true;
            }
            else
            {
                // Show instant native Startup Guide Splash so user immediately knows the app launched!
                using (StartupSplashForm splash = new StartupSplashForm())
                {
                    splash.Shown += (s, e) =>
                    {
                        ThreadPool.QueueUserWorkItem(_ =>
                        {
                            bool ok = EnsureServerRunning(splash);
                            serverReady = ok;
                            if (ok)
                            {
                                splash.UpdateStatus("✅ [3/3] 本地服务已就绪，正在打开米塔检测窗口...", true);
                                try { Program.OpenAppWindow(_appRoot, _port, false); openedBySplash = true; } catch { }
                                Thread.Sleep(700);
                            }
                            splash.SafeClose();
                        });
                    };
                    splash.ShowDialog();
                }
            }

            if (!serverReady)
            {
                return false;
            }

            Icon appIcon = null;
            try { appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            ContextMenuStrip menu = new ContextMenuStrip();
            menu.Items.Add("打开米塔检测窗口", null, (s, e) => OpenWindow(false));
            menu.Items.Add("在默认浏览器中打开", null, (s, e) => OpenWindow(true));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("访问米塔对比站 (compare.mitaaita.com)", null, (s, e) =>
            {
                try { Process.Start(new ProcessStartInfo("https://compare.mitaaita.com/") { UseShellExecute = true }); } catch { }
            });
            menu.Items.Add("打开数据与历史目录", null, (s, e) => OpenDataDir());
            menu.Items.Add("重启本地检测引擎", null, (s, e) => RestartEngine());
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出 米塔检测", null, (s, e) => ExitApp());

            _trayIcon = new NotifyIcon();
            _trayIcon.Icon = appIcon ?? SystemIcons.Application;
            _trayIcon.Text = "米塔检测 · 内测版（运行中）";
            _trayIcon.ContextMenuStrip = menu;
            _trayIcon.Visible = true;
            _trayIcon.DoubleClick += (s, e) => OpenWindow(false);

            if (!openedBySplash)
            {
                OpenWindow(false);
            }
            return true;
        }

        private bool EnsureServerRunning(StartupSplashForm splash = null)
        {
            int savedPort = Program.ReadActivePort(_appRoot);
            if (Program.IsServerAlive(savedPort))
            {
                _port = savedPort;
                return true;
            }

            if (splash != null) splash.UpdateStatus("⏳ [1/3] 正在启动本地检测服务（内置运行环境）...", false);

            string nodeExe = Program.FindNodeExe(_appRoot);
            if (string.IsNullOrEmpty(nodeExe))
            {
                if (splash != null) splash.SafeClose();
                MessageBox.Show(
                    "未检测到运行环境（runtime\\node.exe 或系统 Node.js 22.5+）。\n请使用完整安装包/便携版，或安装 Node.js 22.5+ 后再运行本程序。",
                    "米塔检测",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return false;
            }

            string dataDir = Path.Combine(_appRoot, "data");
            Directory.CreateDirectory(dataDir);
            string portFile = Path.Combine(dataDir, "active-port.txt");
            try { if (File.Exists(portFile)) File.Delete(portFile); } catch { }

            string serverScript = Path.Combine(_appRoot, "src", "server.mjs");
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = nodeExe;
            psi.Arguments = "\"" + serverScript + "\"";
            psi.WorkingDirectory = _appRoot;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;

            _nodeProcess = new Process();
            _nodeProcess.StartInfo = psi;
            _nodeProcess.EnableRaisingEvents = true;
            _nodeProcess.Exited += (s, e) =>
            {
                try
                {
                    Process p = s as Process;
                    if (!_exiting && p != null && p.ExitCode == 42)
                    {
                        // Exit code 42 = hot-update applied! Respawn the updated backend seamlessly.
                        ThreadPool.QueueUserWorkItem(_ =>
                        {
                            Thread.Sleep(350);
                            if (!_exiting && EnsureServerRunning() && _trayIcon != null)
                            {
                                _trayIcon.ShowBalloonTip(3000, "米塔检测", "新版本已完成热更新并自动重启就绪！", ToolTipIcon.Info);
                            }
                        });
                    }
                }
                catch { }
            };

            string logPath = Path.Combine(dataDir, "server.log");
            string errPath = Path.Combine(dataDir, "server-err.log");
            try { File.WriteAllText(logPath, ""); File.WriteAllText(errPath, ""); } catch { }

            _nodeProcess.OutputDataReceived += (s, e) =>
            {
                if (!string.IsNullOrEmpty(e.Data))
                {
                    try { File.AppendAllText(logPath, e.Data + Environment.NewLine); } catch { }
                }
            };
            _nodeProcess.ErrorDataReceived += (s, e) =>
            {
                if (!string.IsNullOrEmpty(e.Data))
                {
                    try { File.AppendAllText(errPath, e.Data + Environment.NewLine); } catch { }
                }
            };

            _nodeProcess.Start();
            _nodeProcess.BeginOutputReadLine();
            _nodeProcess.BeginErrorReadLine();

            if (splash != null) splash.UpdateStatus("⏳ [2/3] 正在等待本地服务端口就绪...", false);

            for (int i = 0; i < 60; i++)
            {
                Thread.Sleep(200);
                if (_nodeProcess.HasExited)
                {
                    string errText = "";
                    try { errText = File.ReadAllText(errPath); } catch { }
                    if (splash != null) splash.SafeClose();
                    MessageBox.Show(
                        "本地指纹检测引擎启动失败：\n" + errText,
                        "米塔检测",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return false;
                }
                if (File.Exists(portFile))
                {
                    int p = Program.ReadActivePort(_appRoot);
                    if (Program.IsServerAlive(p))
                    {
                        _port = p;
                        return true;
                    }
                }
            }

            if (splash != null) splash.SafeClose();
            MessageBox.Show(
                "本地指纹检测引擎启动超时，请查看 modeldial-detector\\data\\server-err.log",
                "米塔检测",
                MessageBoxButtons.OK,
                MessageBoxIcon.Warning
            );
            return false;
        }

        private void OpenWindow(bool useDefaultBrowser)
        {
            if (!Program.IsServerAlive(_port))
            {
                if (!EnsureServerRunning()) return;
            }
            Program.OpenAppWindow(_appRoot, _port, useDefaultBrowser);
        }

        private void OpenDataDir()
        {
            string dataDir = Path.Combine(_appRoot, "data");
            Directory.CreateDirectory(dataDir);
            Process.Start(new ProcessStartInfo("explorer.exe", "\"" + dataDir + "\"") { UseShellExecute = false });
        }

        private void RestartEngine()
        {
            StopServerCleanly();
            if (EnsureServerRunning())
            {
                _trayIcon.ShowBalloonTip(2000, "米塔检测", "本地指纹检测引擎已重启就绪。", ToolTipIcon.Info);
                OpenWindow(false);
            }
        }

        private void StopServerCleanly()
        {
            // Ask any active server on this port (even one inherited from a prior launch) to shut down cleanly
            try
            {
                int p = Program.ReadActivePort(_appRoot);
                if (p > 0)
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + p + "/api/shutdown");
                    req.Method = "POST";
                    req.ContentLength = 0;
                    req.Timeout = 1000;
                    using (var resp = req.GetResponse()) { }
                }
            }
            catch { }
            StopNodeProcess();
            for (int i = 0; i < 15; i++)
            {
                if (!Program.IsServerAlive(_port)) break;
                Thread.Sleep(150);
            }
        }

        private void StopNodeProcess()
        {
            try
            {
                if (_nodeProcess != null && !_nodeProcess.HasExited)
                {
                    _nodeProcess.Kill();
                    _nodeProcess.WaitForExit(2000);
                }
            }
            catch { }
            finally
            {
                if (_nodeProcess != null)
                {
                    try { _nodeProcess.Dispose(); } catch { }
                    _nodeProcess = null;
                }
            }
        }

        private void ExitApp()
        {
            if (_exiting) return;
            _exiting = true;
            if (_trayIcon != null)
            {
                _trayIcon.Visible = false;
                _trayIcon.Dispose();
            }
            StopServerCleanly();
            ExitThread();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                StopNodeProcess();
                if (_trayIcon != null)
                {
                    _trayIcon.Visible = false;
                    _trayIcon.Dispose();
                }
            }
            base.Dispose(disposing);
        }
    }
}
