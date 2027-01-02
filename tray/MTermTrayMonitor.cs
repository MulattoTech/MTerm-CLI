// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-02-tray-monitor (Anthropic / Claude; self-reported)
// Brought in from the installed copy on the owner's PC. Build with build.ps1.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using System.Runtime.InteropServices;

internal static class Program {
    private const string MutexName = @"Local\MTechLabs.MTermTrayMonitor";
    private const string EventName = @"Local\MTechLabs.MTermTrayMonitor.Toggle";
    internal static string GetStatus() {
        try {
            bool listening = IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners()
                .Any(p => p.Port == 19740 && IPAddress.IsLoopback(p.Address));
            return listening ? "Local manager port is listening" : "Local manager port is offline";
        } catch { return "Local manager status unavailable"; }
    }
    [STAThread]
    static int Main(string[] args) {
        if (args.Length == 1 && args[0] == "--self-test") return SelfTest();
        if (args.Length > 1 || (args.Length == 1 && args[0] != "--toggle" && args[0] != "--show")) return 3;
        bool toggle = args.Length == 1 && args[0] == "--toggle";
        try {
            using (EventWaitHandle signal = new EventWaitHandle(false, EventResetMode.AutoReset, EventName)) {
                bool first;
                using (Mutex mutex = new Mutex(true, MutexName, out first)) {
                    if (!first) {
                        if (toggle) signal.Set();
                        return 0;
                    }
                    try {
                        Application.EnableVisualStyles();
                        Application.SetCompatibleTextRenderingDefault(false);
                        using (TrayContext context = new TrayContext(signal)) { Application.Run(context); }
                    } finally { mutex.ReleaseMutex(); }
                }
            }
            return 0;
        } catch (Exception e) {
            MessageBox.Show(e.Message, "MTerm-CLI Tray Monitor", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
    private static int SelfTest() {
        string tmp = Path.Combine(Path.GetTempPath(), "MTermTrayTest-" + Guid.NewGuid().ToString("N") + ".lnk");
        try {
            string evt = @"Local\MTechLabs.MTermTrayMonitor.Test." + Guid.NewGuid().ToString("N");
            using (EventWaitHandle a = new EventWaitHandle(false, EventResetMode.AutoReset, evt))
            using (EventWaitHandle b = EventWaitHandle.OpenExisting(evt)) {
                b.Set();
                if (!a.WaitOne(1000) || a.WaitOne(0)) return 4;
            }
            if (GetStatus() == "Local manager status unavailable") return 5;
            StartupLink.Set(tmp, true);
            if (!StartupLink.IsEnabled(tmp)) return 6;
            StartupLink.Set(tmp, false);
            if (File.Exists(tmp)) return 7;
            return 0;
        } catch { return 8; }
        finally { if (File.Exists(tmp)) File.Delete(tmp); }
    }
}
internal static class StartupLink {
    internal static string LinkPath {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "MTerm-CLI Tray Monitor.lnk"); }
    }
    private static string ExePath { get { return Application.ExecutablePath; } }
    internal static bool IsEnabled(string path) {
        if (!File.Exists(path)) return false;
        dynamic shell = null, link = null;
        try {
            shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            link = shell.CreateShortcut(path);
            string target = (string)link.TargetPath;
            string args = (string)link.Arguments;
            if (!String.Equals(target, ExePath, StringComparison.OrdinalIgnoreCase) || args != "--show")
                throw new InvalidOperationException("An unexpected startup shortcut exists. It was left unchanged.");
            return true;
        } finally { Release(link); Release(shell); }
    }
    internal static void Set(string path, bool enabled) {
        bool exists = IsEnabled(path);
        if (!enabled) { if (exists) File.Delete(path); return; }
        if (exists) return;
        dynamic shell = null, link = null;
        try {
            shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            link = shell.CreateShortcut(path);
            link.TargetPath = ExePath;
            link.Arguments = "--show";
            link.WorkingDirectory = Path.GetDirectoryName(ExePath);
            link.Description = "MTerm-CLI tray monitor (normal user sign-in)";
            link.Save();
        } finally { Release(link); Release(shell); }
    }
    private static void Release(object value) {
        if (value != null && Marshal.IsComObject(value)) Marshal.ReleaseComObject(value);
    }
}
internal sealed class TrayContext : ApplicationContext {
    private readonly NotifyIcon icon;
    private readonly ContextMenuStrip menu;
    private readonly ToolStripMenuItem status, autoStart;
    private readonly System.Windows.Forms.Timer timer;
    private readonly EventWaitHandle signal;
    private DateTime lastStatus;
    private const string Manager = "https://m-techlabs.com/admin/mcp";
    internal TrayContext(EventWaitHandle toggleSignal) {
        signal = toggleSignal;
        menu = new ContextMenuStrip();
        status = new ToolStripMenuItem("Checking local manager...") { Enabled = false };
        menu.Items.Add(status);
        menu.Items.Add("Open MTerm-CLI Manager", null, delegate { Open(Manager); });
        menu.Items.Add("Refresh status", null, delegate { RefreshStatus(); });
        menu.Items.Add(new ToolStripSeparator());
        autoStart = new ToolStripMenuItem("Start tray monitor at sign-in");
        autoStart.Click += delegate {
            try { StartupLink.Set(StartupLink.LinkPath, !StartupLink.IsEnabled(StartupLink.LinkPath)); }
            catch (Exception e) { MessageBox.Show(e.Message, "MTerm-CLI Tray Monitor"); }
            RefreshStartup();
        };
        menu.Items.Add(autoStart);
        menu.Items.Add("Open Task Manager", null, delegate { Open("taskmgr.exe"); });
        menu.Items.Add("Windows shutdown / restart dialog...", null, delegate { PowerDialog(); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Exit tray monitor (keep MTerm running)", null, delegate { ExitThread(); });
        menu.Opening += delegate { RefreshStartup(); RefreshStatus(); };
        icon = new NotifyIcon { ContextMenuStrip = menu, Icon = SystemIcons.Information, Text = "MTerm-CLI", Visible = true };
        icon.DoubleClick += delegate { Open(Manager); };
        timer = new System.Windows.Forms.Timer { Interval = 250 };
        timer.Tick += delegate {
            if (signal.WaitOne(0)) { ExitThread(); return; }
            if ((DateTime.UtcNow - lastStatus).TotalSeconds >= 5) RefreshStatus();
        };
        RefreshStartup();
        RefreshStatus();
        timer.Start();
    }
    private void RefreshStartup() {
        try {
            autoStart.Checked = StartupLink.IsEnabled(StartupLink.LinkPath);
            autoStart.Enabled = true;
            autoStart.Text = "Start tray monitor at sign-in";
        } catch {
            autoStart.Enabled = false;
            autoStart.Text = "Startup shortcut conflict";
        }
    }
    private void RefreshStatus() {
        lastStatus = DateTime.UtcNow;
        string current = Program.GetStatus();
        status.Text = current;
        icon.Text = "MTerm-CLI: " + current;
        icon.Icon = current == "Local manager port is listening" ? SystemIcons.Information : SystemIcons.Warning;
    }
    private static void Open(string target) {
        try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); }
        catch (Exception e) { MessageBox.Show(e.Message, "MTerm-CLI Tray Monitor"); }
    }
    private static void PowerDialog() {
        if (MessageBox.Show("Finish active jobs before restarting or shutting down Windows. Open the Windows power dialog?", "MTerm-CLI Tray Monitor", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) return;
        object shell = null;
        try {
            shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
            shell.GetType().InvokeMember("ShutdownWindows", BindingFlags.InvokeMethod, null, shell, null);
        } catch (Exception e) { MessageBox.Show(e.Message, "MTerm-CLI Tray Monitor"); }
        finally { if (shell != null && Marshal.IsComObject(shell)) Marshal.ReleaseComObject(shell); }
    }
    protected override void ExitThreadCore() {
        timer.Stop();
        icon.Visible = false;
        base.ExitThreadCore();
    }
    protected override void Dispose(bool disposing) {
        if (disposing) { timer.Dispose(); icon.Visible = false; icon.Dispose(); menu.Dispose(); }
        base.Dispose(disposing);
    }
}
