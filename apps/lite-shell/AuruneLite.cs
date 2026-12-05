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

namespace AuruneLite
{
    internal static class Program
    {
        private const string BundledVersion = "2.4.1-beta.0";
        private const string PublicWebOrigin = "https://aurune.pages.dev";
        private const string DefaultManifestUrl =
            "https://aurune.pages.dev/lite/aurune-lite-manifest.json";

        private static volatile string _updateStatus = "idle";
        private static volatile string _activeVersion = BundledVersion;
        private static volatile bool _running = true;
        private static long _lastActivityUtcTicks = DateTime.UtcNow.Ticks;
        private static volatile bool _clientConnectedOnce = false;

        private const string HeartbeatSnippet =
            "<script>(function(){var p=function(){fetch('/api/lite/ping',{cache:'no-store'}).catch(function(){});};p();setInterval(p,3000);window.addEventListener('beforeunload',function(){if(navigator.sendBeacon)navigator.sendBeacon('/api/lite/bye');});})();</script>";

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

            // Bind loopback TcpListener SYNCHRONOUSLY before launching browser so port is 100% ready!
            TcpListener server = new TcpListener(IPAddress.Loopback, 0);
            server.Start();
            int port = ((IPEndPoint)server.LocalEndpoint).Port;

            Thread serverThread = new Thread(() => RunLoopbackServer(server, htmlPath))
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

            // Headless smoke-test mode (--smoke-check)
            if (args != null && args.Length > 0 && args[0] == "--smoke-check")
            {
                try
                {
                    using (WebClient wc = new WebClient())
                    {
                        string status = wc.DownloadString(string.Format("http://127.0.0.1:{0}/api/lite/status", port));
                        string page = wc.DownloadString(url);
                        if (!page.Contains("AURUNE")) throw new Exception("HTML missing AURUNE");
                        Console.WriteLine("SMOKE_OK " + status);
                    }
                }
                finally
                {
                    _running = false;
                    try { server.Stop(); } catch { }
                }
                return;
            }

            string browserExe = FindChromiumBrowser();
            Process proc = null;
            if (string.IsNullOrEmpty(browserExe))
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            else
            {
                string browserArgs = string.Format(
                    "--app=\"{0}\" --user-data-dir=\"{1}\" --disable-extensions --no-first-run --no-default-browser-check --new-window --window-size=1280,820 --class=AuruneLite",
                    url,
                    profileDir
                );
                proc = Process.Start(new ProcessStartInfo
                {
                    FileName = browserExe,
                    Arguments = browserArgs,
                    UseShellExecute = false
                });
            }

            // Keep server alive reliably even when Edge hands off the window to an existing background process!
            DateTime launchUtc = DateTime.UtcNow;
            while (_running)
            {
                Thread.Sleep(500);
                DateTime now = DateTime.UtcNow;
                bool procAlive = false;
                try { procAlive = proc != null && !proc.HasExited; } catch { procAlive = false; }

                double secSinceLastPing = (now - new DateTime(Interlocked.Read(ref _lastActivityUtcTicks), DateTimeKind.Utc)).TotalSeconds;
                double secSinceLaunch = (now - launchUtc).TotalSeconds;

                if (_clientConnectedOnce)
                {
                    // Once page loaded, stay alive as long as heartbeat pings arrive (exit ~10s after tab closes)
                    if (secSinceLastPing > 10.0)
                    {
                        _running = false;
                        break;
                    }
                }
                else
                {
                    // Before first page load, stay alive for up to 35s or while spawned browser process is alive
                    if (!procAlive && secSinceLaunch > 35.0)
                    {
                        _running = false;
                        break;
                    }
                }
            }

            try { server.Stop(); } catch { }
        }

        private static void TouchActivity()
        {
            Interlocked.Exchange(ref _lastActivityUtcTicks, DateTime.UtcNow.Ticks);
        }

        private static void EnsureEmbeddedHtmlExtracted(string htmlPath, string verPath)
        {
            string bundleHashPath = Path.Combine(Path.GetDirectoryName(htmlPath) ?? ".", "bundled.sha256");
            Assembly asm = Assembly.GetExecutingAssembly();
            string embeddedGzHash = "";
            using (Stream resCheck = asm.GetManifestResourceStream("aurune.html.gz"))
            {
                if (resCheck == null) throw new InvalidOperationException("Embedded aurune.html.gz resource missing.");
                using (SHA256 sha = SHA256.Create())
                {
                    byte[] h = sha.ComputeHash(resCheck);
                    StringBuilder sb = new StringBuilder(h.Length * 2);
                    foreach (byte b in h) sb.Append(b.ToString("X2"));
                    embeddedGzHash = sb.ToString();
                }
            }

            string existingVer = File.Exists(verPath) ? File.ReadAllText(verPath, Encoding.UTF8).Trim() : "";
            string existingBundleHash = File.Exists(bundleHashPath) ? File.ReadAllText(bundleHashPath, Encoding.UTF8).Trim() : "";
            if (File.Exists(htmlPath) &&
                !string.IsNullOrEmpty(existingVer) &&
                string.Equals(existingBundleHash, embeddedGzHash, StringComparison.OrdinalIgnoreCase))
            {
                // Keep already extracted or newer auto-updated HTML when bundled exe payload hasn't changed
                return;
            }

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
                File.WriteAllText(bundleHashPath, embeddedGzHash, Encoding.UTF8);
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
                    string currentSha = File.Exists(htmlPath) ? ComputeSha256Hex(htmlPath) : "";
                    if (string.Equals(remoteVer, _activeVersion, StringComparison.OrdinalIgnoreCase) &&
                        string.Equals(currentSha, expectedSha, StringComparison.OrdinalIgnoreCase))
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

        private static void RunLoopbackServer(TcpListener server, string htmlPath)
        {
            while (_running)
            {
                try
                {
                    if (!server.Pending())
                    {
                        Thread.Sleep(15);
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

                    if (reqPath == "/api/lite/ping")
                    {
                        _clientConnectedOnce = true;
                        TouchActivity();
                        WriteHttpResponse(ns, 200, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("ok"));
                        return;
                    }

                    if (reqPath == "/api/lite/bye")
                    {
                        WriteHttpResponse(ns, 200, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("bye"));
                        // Give browser 1.5s grace in case it was just a reload (F5)
                        return;
                    }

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
                        _clientConnectedOnce = true;
                        TouchActivity();
                        string htmlText = File.ReadAllText(htmlPath, Encoding.UTF8);
                        int bodyIdx = htmlText.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
                        if (bodyIdx >= 0)
                        {
                            htmlText = htmlText.Insert(bodyIdx, HeartbeatSnippet);
                        }
                        byte[] htmlBytes = Encoding.UTF8.GetBytes(htmlText);
                        WriteHttpResponse(ns, 200, "text/html; charset=utf-8", htmlBytes);
                        return;
                    }

                    // Redirect built-in demo media & icons to public Cloudflare Pages CDN so demo tracks play seamlessly
                    if (reqPath.StartsWith("/demo/", StringComparison.OrdinalIgnoreCase) ||
                        reqPath.StartsWith("/icons/", StringComparison.OrdinalIgnoreCase) ||
                        reqPath.Equals("/favicon.ico", StringComparison.OrdinalIgnoreCase))
                    {
                        string redirectHeader = string.Format(
                            "HTTP/1.1 302 Found\r\nLocation: {0}{1}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                            PublicWebOrigin,
                            reqPath
                        );
                        byte[] rBytes = Encoding.ASCII.GetBytes(redirectHeader);
                        ns.Write(rBytes, 0, rBytes.Length);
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
