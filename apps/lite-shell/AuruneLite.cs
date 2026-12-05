// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan
// Aurune Lite: Ultra-Compact Single-HTML + Minimal SHA-256 Atomic Updater Windows Shell

using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace AuruneLite
{
    internal static class Program
    {
        private const string BundledVersion = "2.4.0-beta.0";
        private const string DefaultManifestUrl =
            "https://github.com/MoYan-JY/Aurune/releases/latest/download/aurune-lite-manifest.json";

        private static volatile string _updateStatus = "idle";
        private static volatile string _activeVersion = BundledVersion;
        private static volatile bool _running = true;

        [STAThread]
        private static void Main(string[] args)
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)3072;

            string baseDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "AuruneLite"
            );
            string appDir = Path.Combine(baseDir, "app");
            string profileDir = Path.Combine(baseDir, "browser-profile");
            Directory.CreateDirectory(appDir);
            Directory.CreateDirectory(profileDir);

            string htmlPath = Path.Combine(appDir, "aurune.html");
            string verPath = Path.Combine(appDir, "version.txt");

            EnsureEmbeddedHtmlExtracted(htmlPath, verPath);
            if (File.Exists(verPath))
            {
                string savedVer = File.ReadAllText(verPath, Encoding.UTF8).Trim();
                if (!string.IsNullOrEmpty(savedVer)) _activeVersion = savedVer;
            }

            // Start ephemeral 127.0.0.1 loopback server so WebGL2/WebAudio/IndexedDB/FSA run in a secure context
            int port = FindFreePort();
            Thread serverThread = new Thread(() => RunLoopbackServer(port, htmlPath))
            {
                IsBackground = true
            };
            serverThread.Start();

            // Silent background HTTPS + SHA-256 atomic HTML updater
            string manifestUrl = ResolveManifestUrl(baseDir);
            Thread updaterThread = new Thread(() => RunSilentUpdater(manifestUrl, htmlPath, verPath))
            {
                IsBackground = true
            };
            updaterThread.Start();

            string url = string.Format("http://127.0.0.1:{0}/aurune.html", port);

            // Allow headless smoke-test mode (--smoke-check)
            if (args != null && args.Length > 0 && args[0] == "--smoke-check")
            {
                Thread.Sleep(400);
                try
                {
                    using (WebClient wc = new WebClient())
                    {
                        string status = wc.DownloadString(string.Format("http://127.0.0.1:{0}/api/lite/status", port));
                        Console.WriteLine("SMOKE_OK " + status);
                    }
                }
                finally
                {
                    _running = false;
                }
                return;
            }

            string browserExe = FindChromiumBrowser();
            if (string.IsNullOrEmpty(browserExe))
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                Thread.Sleep(5000);
                return;
            }

            string browserArgs = string.Format(
                "--app=\"{0}\" --user-data-dir=\"{1}\" --window-size=1280,820 --class=AuruneLite",
                url,
                profileDir
            );
            Process proc = Process.Start(new ProcessStartInfo
            {
                FileName = browserExe,
                Arguments = browserArgs,
                UseShellExecute = false
            });

            if (proc != null)
            {
                proc.WaitForExit();
            }
            _running = false;
        }

        private static void EnsureEmbeddedHtmlExtracted(string htmlPath, string verPath)
        {
            string existingVer = File.Exists(verPath) ? File.ReadAllText(verPath, Encoding.UTF8).Trim() : "";
            if (File.Exists(htmlPath) && !string.IsNullOrEmpty(existingVer))
            {
                // Keep newer auto-updated HTML if present; only extract if missing or bundled differs from empty
                return;
            }

            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream res = asm.GetManifestResourceStream("aurune.html.gz"))
            {
                if (res == null)
                {
                    throw new InvalidOperationException("Embedded aurune.html.gz resource missing.");
                }
                string tmp = htmlPath + ".extract";
                using (GZipStream gz = new GZipStream(res, CompressionMode.Decompress))
                using (FileStream fs = File.Create(tmp))
                {
                    gz.CopyTo(fs);
                }
                if (File.Exists(htmlPath)) File.Delete(htmlPath);
                File.Move(tmp, htmlPath);
                File.WriteAllText(verPath, BundledVersion, Encoding.UTF8);
            }
        }

        private static string ResolveManifestUrl(string baseDir)
        {
            string cfgPath = Path.Combine(baseDir, "updater.json");
            if (File.Exists(cfgPath))
            {
                try
                {
                    string txt = File.ReadAllText(cfgPath, Encoding.UTF8);
                    Match m = Regex.Match(txt, "\"manifestUrl\"\\s*:\\s*\"(https://[^\"]+)\"");
                    if (m.Success) return m.Groups[1].Value;
                }
                catch { }
            }
            return DefaultManifestUrl;
        }

        private static void RunSilentUpdater(string manifestUrl, string htmlPath, string verPath)
        {
            try
            {
                Thread.Sleep(2500);
                if (!manifestUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return;
                _updateStatus = "checking";

                using (WebClient wc = new WebClient())
                {
                    wc.Encoding = Encoding.UTF8;
                    wc.Headers.Add("User-Agent", "AuruneLite/" + _activeVersion);
                    string json = wc.DownloadString(manifestUrl);

                    string remoteVer = ExtractJsonString(json, "version");
                    string remoteUrl = ExtractJsonString(json, "url");
                    string expectedSha = ExtractJsonString(json, "sha256");

                    if (string.IsNullOrEmpty(remoteVer) || string.IsNullOrEmpty(remoteUrl) || string.IsNullOrEmpty(expectedSha))
                    {
                        _updateStatus = "up_to_date";
                        return;
                    }
                    if (!remoteUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return;
                    if (string.Equals(remoteVer, _activeVersion, StringComparison.OrdinalIgnoreCase))
                    {
                        _updateStatus = "up_to_date";
                        return;
                    }

                    _updateStatus = "downloading";
                    string partPath = htmlPath + ".part";
                    wc.DownloadFile(remoteUrl, partPath);

                    string actualSha = ComputeSha256Hex(partPath);
                    if (!string.Equals(actualSha, expectedSha, StringComparison.OrdinalIgnoreCase))
                    {
                        try { File.Delete(partPath); } catch { }
                        _updateStatus = "sha256_mismatch";
                        return;
                    }

                    // Atomic swap with .bak rollback safety
                    string bakPath = htmlPath + ".bak";
                    try
                    {
                        if (File.Exists(bakPath)) File.Delete(bakPath);
                        if (File.Exists(htmlPath)) File.Move(htmlPath, bakPath);
                        File.Move(partPath, htmlPath);
                        File.WriteAllText(verPath, remoteVer, Encoding.UTF8);
                        _activeVersion = remoteVer;
                        _updateStatus = "updated_ready";
                    }
                    catch
                    {
                        if (!File.Exists(htmlPath) && File.Exists(bakPath))
                        {
                            try { File.Move(bakPath, htmlPath); } catch { }
                        }
                        _updateStatus = "error";
                    }
                }
            }
            catch
            {
                _updateStatus = "idle";
            }
        }

        private static string ExtractJsonString(string json, string key)
        {
            Match m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"([^\"]+)\"");
            return m.Success ? m.Groups[1].Value : "";
        }

        private static string ComputeSha256Hex(string filePath)
        {
            using (SHA256 sha = SHA256.Create())
            using (FileStream fs = File.OpenRead(filePath))
            {
                byte[] hash = sha.ComputeHash(fs);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                foreach (byte b in hash) sb.Append(b.ToString("X2"));
                return sb.ToString();
            }
        }

        private static int FindFreePort()
        {
            TcpListener listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start();
            int port = ((IPEndPoint)listener.LocalEndpoint).Port;
            listener.Stop();
            return port;
        }

        private static void RunLoopbackServer(int port, string htmlPath)
        {
            TcpListener server = new TcpListener(IPAddress.Loopback, port);
            server.Start();
            while (_running)
            {
                try
                {
                    if (!server.Pending())
                    {
                        Thread.Sleep(25);
                        continue;
                    }
                    TcpClient client = server.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(_ => HandleClient(client, htmlPath));
                }
                catch
                {
                    if (!_running) break;
                }
            }
            try { server.Stop(); } catch { }
        }

        private static void HandleClient(TcpClient client, string htmlPath)
        {
            using (client)
            {
                try
                {
                    NetworkStream ns = client.GetStream();
                    ns.ReadTimeout = 3000;
                    byte[] buf = new byte[4096];
                    int n = ns.Read(buf, 0, buf.Length);
                    if (n <= 0) return;

                    string req = Encoding.ASCII.GetString(buf, 0, n);
                    string firstLine = req.Split('\n')[0].Trim();
                    string[] parts = firstLine.Split(' ');
                    string reqPath = parts.Length >= 2 ? parts[1].Split('?')[0] : "/";

                    if (reqPath == "/api/lite/status")
                    {
                        string json = string.Format(
                            "{{\"ok\":true,\"shell\":\"aurune-lite\",\"version\":\"{0}\",\"updateStatus\":\"{1}\"}}",
                            _activeVersion,
                            _updateStatus
                        );
                        WriteHttpResponse(ns, 200, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
                        return;
                    }

                    if (reqPath == "/" || reqPath == "/index.html" || reqPath == "/aurune.html")
                    {
                        byte[] htmlBytes = File.ReadAllBytes(htmlPath);
                        WriteHttpResponse(ns, 200, "text/html; charset=utf-8", htmlBytes);
                        return;
                    }

                    WriteHttpResponse(ns, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not Found"));
                }
                catch { }
            }
        }

        private static void WriteHttpResponse(NetworkStream ns, int status, string contentType, byte[] body)
        {
            string statusText = status == 200 ? "OK" : "Not Found";
            string header = string.Format(
                "HTTP/1.1 {0} {1}\r\nContent-Type: {2}\r\nContent-Length: {3}\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
                status,
                statusText,
                contentType,
                body.Length
            );
            byte[] hBytes = Encoding.ASCII.GetBytes(header);
            ns.Write(hBytes, 0, hBytes.Length);
            ns.Write(body, 0, body.Length);
        }

        private static string FindChromiumBrowser()
        {
            string[] candidates = new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe")
            };
            foreach (string c in candidates)
            {
                if (!string.IsNullOrEmpty(c) && File.Exists(c)) return c;
            }
            return null;
        }
    }
}
