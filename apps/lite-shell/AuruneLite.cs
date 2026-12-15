// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 MoYan
// Aurune Lite: Stable-Origin Single-HTML + Ed25519-Signed Atomic Payload Windows Shell

using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Numerics;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace AuruneLite
{
    internal static class Ed25519Verifier
    {
        // Aurune official Ed25519 SPKI public key raw 32 bytes
        // Matches apps/desktop/src/updater-verify.ts:
        // MCowBQYDK2VwAyEADquCerA3o3DQDwtTLmFQUJ+DEiwVic6xSGYk8Cjn/gs=
        public static readonly byte[] OfficialPublicKey = new byte[]
        {
            0x0E, 0xAB, 0x82, 0x7A, 0xB0, 0x37, 0xA3, 0x70,
            0xD0, 0x0F, 0x0B, 0x53, 0x2E, 0x61, 0x50, 0x50,
            0x9F, 0x83, 0x12, 0x2C, 0x15, 0x89, 0xCE, 0xB1,
            0x48, 0x66, 0x24, 0xF0, 0x28, 0xE7, 0xFE, 0x0B
        };

        private static readonly BigInteger P = BigInteger.Pow(2, 255) - 19;
        private static readonly BigInteger L = BigInteger.Pow(2, 252) + BigInteger.Parse("27742317777372353535851937790883648493");
        private static readonly BigInteger D = Mod(new BigInteger(-121665) * ModInv(121666));
        private static readonly BigInteger TwoD = Mod(2 * D);
        private static readonly BigInteger SqrtM1 = BigInteger.ModPow(2, (P - 1) / 4, P);
        private static readonly ExtPoint BasePoint;

        private struct ExtPoint
        {
            public BigInteger X;
            public BigInteger Y;
            public BigInteger Z;
            public BigInteger T;
        }

        static Ed25519Verifier()
        {
            BigInteger by = Mod(4 * ModInv(5));
            BigInteger bx = RecoverX(by, 0);
            BasePoint = new ExtPoint
            {
                X = bx,
                Y = by,
                Z = BigInteger.One,
                T = Mod(bx * by)
            };
        }

        private static BigInteger Mod(BigInteger a)
        {
            BigInteger r = a % P;
            return r.Sign < 0 ? r + P : r;
        }

        private static BigInteger ModInv(BigInteger a)
        {
            return BigInteger.ModPow(Mod(a), P - 2, P);
        }

        private static BigInteger FromLittleEndianUnsigned(byte[] bytes, int offset, int length)
        {
            byte[] padded = new byte[length + 1];
            Buffer.BlockCopy(bytes, offset, padded, 0, length);
            padded[length] = 0; // force non-negative in BigInteger
            return new BigInteger(padded);
        }

        private static BigInteger RecoverX(BigInteger y, int sign)
        {
            if (y >= P) return BigInteger.MinusOne;
            BigInteger y2 = Mod(y * y);
            BigInteger u = Mod(y2 - 1);
            BigInteger v = Mod(D * y2 + 1);
            BigInteger v3 = Mod(Mod(v * v) * v);
            BigInteger v7 = Mod(Mod(v3 * v3) * v);
            BigInteger x = Mod(Mod(u * v3) * BigInteger.ModPow(Mod(u * v7), (P - 5) / 8, P));
            BigInteger vx2 = Mod(v * Mod(x * x));
            if (vx2 != u)
            {
                if (vx2 == Mod(-u))
                {
                    x = Mod(x * SqrtM1);
                }
                else
                {
                    return BigInteger.MinusOne;
                }
            }
            if (x.IsZero && sign == 1) return BigInteger.MinusOne;
            if (((x.IsEven ? 0 : 1) != sign))
            {
                x = P - x;
            }
            return x;
        }

        private static bool TryDecodePoint(byte[] encoded, int offset, out ExtPoint pt)
        {
            pt = default(ExtPoint);
            if (encoded == null || encoded.Length < offset + 32) return false;
            byte[] copy = new byte[32];
            Buffer.BlockCopy(encoded, offset, copy, 0, 32);
            int sign = (copy[31] >> 7) & 1;
            copy[31] &= 0x7F;
            BigInteger y = FromLittleEndianUnsigned(copy, 0, 32);
            if (y >= P) return false;
            BigInteger x = RecoverX(y, sign);
            if (x.Sign < 0) return false;
            pt = new ExtPoint
            {
                X = x,
                Y = y,
                Z = BigInteger.One,
                T = Mod(x * y)
            };
            return true;
        }

        private static ExtPoint Identity()
        {
            return new ExtPoint
            {
                X = BigInteger.Zero,
                Y = BigInteger.One,
                Z = BigInteger.One,
                T = BigInteger.Zero
            };
        }

        private static ExtPoint PointAdd(ExtPoint p1, ExtPoint p2)
        {
            BigInteger a = Mod((p1.Y - p1.X) * (p2.Y - p2.X));
            BigInteger b = Mod((p1.Y + p1.X) * (p2.Y + p2.X));
            BigInteger c = Mod(Mod(p1.T * TwoD) * p2.T);
            BigInteger d = Mod(Mod(p1.Z * 2) * p2.Z);
            BigInteger e = Mod(b - a);
            BigInteger f = Mod(d - c);
            BigInteger g = Mod(d + c);
            BigInteger h = Mod(b + a);
            return new ExtPoint
            {
                X = Mod(e * f),
                Y = Mod(g * h),
                Z = Mod(f * g),
                T = Mod(e * h)
            };
        }

        private static ExtPoint ScalarMul(ExtPoint pt, BigInteger scalar)
        {
            ExtPoint result = Identity();
            ExtPoint addend = pt;
            BigInteger k = scalar;
            while (k.Sign > 0)
            {
                if (!k.IsEven)
                {
                    result = PointAdd(result, addend);
                }
                addend = PointAdd(addend, addend);
                k >>= 1;
            }
            return result;
        }

        private static bool PointsEqual(ExtPoint p1, ExtPoint p2)
        {
            return Mod(p1.X * p2.Z) == Mod(p2.X * p1.Z) &&
                   Mod(p1.Y * p2.Z) == Mod(p2.Y * p1.Z);
        }

        public static bool Verify(byte[] message, byte[] signature, byte[] publicKey)
        {
            if (message == null || signature == null || publicKey == null) return false;
            if (signature.Length != 64 || publicKey.Length != 32) return false;

            ExtPoint aPoint;
            if (!TryDecodePoint(publicKey, 0, out aPoint)) return false;

            ExtPoint rPoint;
            if (!TryDecodePoint(signature, 0, out rPoint)) return false;

            BigInteger s = FromLittleEndianUnsigned(signature, 32, 32);
            if (s.Sign < 0 || s >= L) return false;

            byte[] hDigest;
            using (SHA512 sha512 = SHA512.Create())
            {
                byte[] input = new byte[32 + 32 + message.Length];
                Buffer.BlockCopy(signature, 0, input, 0, 32);
                Buffer.BlockCopy(publicKey, 0, input, 32, 32);
                Buffer.BlockCopy(message, 0, input, 64, message.Length);
                hDigest = sha512.ComputeHash(input);
            }

            BigInteger k = FromLittleEndianUnsigned(hDigest, 0, 64) % L;
            ExtPoint lhs = ScalarMul(BasePoint, s);
            ExtPoint rhs = PointAdd(rPoint, ScalarMul(aPoint, k));
            return PointsEqual(lhs, rhs);
        }

        public static byte[] HexToBytes(string hex)
        {
            string clean = (hex ?? "").Trim();
            if (clean.Length % 2 != 0) return null;
            byte[] result = new byte[clean.Length / 2];
            for (int i = 0; i < result.Length; i++)
            {
                result[i] = Convert.ToByte(clean.Substring(i * 2, 2), 16);
            }
            return result;
        }
    }

    internal struct SemVer : IComparable<SemVer>
    {
        public int Major;
        public int Minor;
        public int Patch;
        public string PreRelease;

        public static bool TryParse(string raw, out SemVer parsed)
        {
            parsed = default(SemVer);
            if (string.IsNullOrWhiteSpace(raw)) return false;
            string s = raw.Trim();
            if (s.StartsWith("v", StringComparison.OrdinalIgnoreCase)) s = s.Substring(1);
            int plusIdx = s.IndexOf('+');
            if (plusIdx >= 0) s = s.Substring(0, plusIdx);
            string pre = "";
            int dashIdx = s.IndexOf('-');
            if (dashIdx >= 0)
            {
                pre = s.Substring(dashIdx + 1).Trim();
                s = s.Substring(0, dashIdx);
            }
            string[] parts = s.Split('.');
            if (parts.Length < 3) return false;
            int maj, min, pat;
            if (!int.TryParse(parts[0], out maj) || !int.TryParse(parts[1], out min) || !int.TryParse(parts[2], out pat))
                return false;
            if (maj < 0 || min < 0 || pat < 0) return false;
            parsed = new SemVer { Major = maj, Minor = min, Patch = pat, PreRelease = pre };
            return true;
        }

        public int CompareTo(SemVer other)
        {
            if (Major != other.Major) return Major.CompareTo(other.Major);
            if (Minor != other.Minor) return Minor.CompareTo(other.Minor);
            if (Patch != other.Patch) return Patch.CompareTo(other.Patch);
            bool aHasPre = !string.IsNullOrEmpty(PreRelease);
            bool bHasPre = !string.IsNullOrEmpty(other.PreRelease);
            if (!aHasPre && !bHasPre) return 0;
            if (!aHasPre && bHasPre) return 1;  // release > prerelease
            if (aHasPre && !bHasPre) return -1; // prerelease < release
            string[] aIds = PreRelease.Split('.');
            string[] bIds = other.PreRelease.Split('.');
            int count = Math.Min(aIds.Length, bIds.Length);
            for (int i = 0; i < count; i++)
            {
                long aNum, bNum;
                bool aIsNum = long.TryParse(aIds[i], out aNum);
                bool bIsNum = long.TryParse(bIds[i], out bNum);
                if (aIsNum && bIsNum)
                {
                    if (aNum != bNum) return aNum.CompareTo(bNum);
                }
                else if (aIsNum != bIsNum)
                {
                    return aIsNum ? -1 : 1;
                }
                else
                {
                    int cmp = string.CompareOrdinal(aIds[i], bIds[i]);
                    if (cmp != 0) return cmp;
                }
            }
            return aIds.Length.CompareTo(bIds.Length);
        }
    }

    internal sealed class ActivePayloadPointer
    {
        public string Version = BuildVersionInfo.BundledVersion;
        public long ReleaseSeq = BuildVersionInfo.BundledReleaseSeq;
        public string ReleaseId = "";
        public string Sha256 = "";
        public string PreviousReleaseId = "";
    }

    internal sealed class TimeoutWebClient : WebClient
    {
        public int TimeoutMs { get; set; }

        public TimeoutWebClient(int timeoutMs, bool bypassProxy)
        {
            TimeoutMs = timeoutMs;
            if (bypassProxy)
            {
                Proxy = null;
            }
        }

        protected override WebRequest GetWebRequest(Uri address)
        {
            WebRequest req = base.GetWebRequest(address);
            if (req != null)
            {
                req.Timeout = TimeoutMs;
                HttpWebRequest httpReq = req as HttpWebRequest;
                if (httpReq != null)
                {
                    httpReq.ReadWriteTimeout = TimeoutMs;
                    httpReq.KeepAlive = false;
                }
            }
            return req;
        }
    }

    internal static class Program
    {
        private const int DefaultOriginPort = 38419;
        private const string PublicWebOrigin = "https://aurune.pages.dev";
        private const string DefaultManifestUrl =
            "https://aurune.pages.dev/lite/aurune-lite-manifest.json";
        private static readonly string[] DefaultFallbackManifestUrls = new string[]
        {
            "https://aurune.pages.dev/dl/latest/aurune-lite-manifest.json",
            "https://gh-proxy.org/https://github.com/MoYan-JY/Aurune/releases/latest/download/aurune-lite-manifest.json",
            "https://dl.moyan-aurune.workers.dev/latest/aurune-lite-manifest.json",
            "https://github.com/MoYan-JY/Aurune/releases/latest/download/aurune-lite-manifest.json"
        };
        private const double HeartbeatTimeoutSec = 45.0;
        private const double ByeGraceSec = 5.0;
        private const double SleepJumpThresholdSec = 10.0;

        private static readonly object StateLock = new object();
        private static volatile string _updateStatus = "idle";
        private static volatile string _activeVersion = BuildVersionInfo.BundledVersion;
        private static long _activeReleaseSeq = BuildVersionInfo.BundledReleaseSeq;
        private static volatile string _activeHtmlPath = "";
        private static volatile bool _running = true;
        private static long _lastActivityUtcTicks = DateTime.UtcNow.Ticks;
        private static long _lastByeUtcTicks = 0;
        private static volatile bool _clientConnectedOnce = false;

        private const string HeartbeatSnippet =
            "<script>(function(){var p=function(){fetch('/api/lite/ping',{cache:'no-store'}).catch(function(){});};p();setInterval(p,4000);document.addEventListener('visibilitychange',function(){if(!document.hidden)p();});window.addEventListener('pageshow',p);window.addEventListener('beforeunload',function(){if(navigator.sendBeacon)navigator.sendBeacon('/api/lite/bye');});})();</script>";

        [STAThread]
        private static int Main(string[] args)
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)3072;

            string customDataDir = GetArgValue(args, "--data-dir");
            string customPortArg = GetArgValue(args, "--port");
            string customManifestUrl = GetArgValue(args, "--manifest-url");
            string testPubKeyHex = GetArgValue(args, "--test-manifest-pubkey-hex");
            bool allowLoopbackTest = HasArg(args, "--allow-loopback-updater-test");

            // Self-test crypto verification CLI mode (for automated regression tests)
            if (HasArg(args, "--verify-crypto"))
            {
                return RunCryptoSelfTest(args);
            }

            string baseDir = !string.IsNullOrWhiteSpace(customDataDir)
                ? Path.GetFullPath(customDataDir)
                : Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "AuruneLite"
                );
            string payloadsDir = Path.Combine(baseDir, "payloads");
            string profileDir = Path.Combine(baseDir, "browser-profile");
            Directory.CreateDirectory(baseDir);
            Directory.CreateDirectory(payloadsDir);
            Directory.CreateDirectory(profileDir);

            // A14: Resolve & verify active immutable payload (or recover / extract embedded)
            string pointerPath = Path.Combine(baseDir, "current.json");
            EnsureValidActivePayload(baseDir, payloadsDir, pointerPath);

            // A12/A13/A14: Direct synchronous update verification CLI mode for automated testing
            if (HasArg(args, "--run-updater-once"))
            {
                string mUrl = !string.IsNullOrWhiteSpace(customManifestUrl)
                    ? customManifestUrl
                    : ResolveManifestUrl(baseDir);
                byte[] pubKey = !string.IsNullOrWhiteSpace(testPubKeyHex)
                    ? Ed25519Verifier.HexToBytes(testPubKeyHex)
                    : Ed25519Verifier.OfficialPublicKey;
                RunSilentUpdater(mUrl, baseDir, payloadsDir, pointerPath, pubKey, allowLoopbackTest, 0);
                Console.WriteLine(string.Format(
                    "UPDATER_RESULT status={0} version={1} releaseSeq={2} htmlPath={3}",
                    _updateStatus,
                    _activeVersion,
                    Interlocked.Read(ref _activeReleaseSeq),
                    _activeHtmlPath
                ));
                return _updateStatus == "updated_ready" || _updateStatus == "up_to_date" ? 0 : 2;
            }

            // A11: Fixed persistent Origin port so browser IndexedDB/settings NEVER vanish across launches
            int originPort = ResolvePersistentOriginPort(baseDir, customPortArg);
            string mutexName = string.Format("Local\\AuruneLiteSingleInstance_{0}", originPort);
            bool createdNewMutex = false;
            Mutex instanceMutex = null;
            try
            {
                instanceMutex = new Mutex(true, mutexName, out createdNewMutex);
            }
            catch
            {
                createdNewMutex = true;
            }

            try
            {
                TcpListener server = null;
                try
                {
                    server = new TcpListener(IPAddress.Loopback, originPort);
                    server.Start();
                }
                catch (SocketException)
                {
                    // Check whether an existing Aurune Lite instance owns this exact Origin
                    if (IsExistingAuruneLiteOnPort(originPort))
                    {
                        string existingUrl = string.Format("http://127.0.0.1:{0}/aurune.html", originPort);
                        if (!HasArg(args, "--smoke-check"))
                        {
                            LaunchBrowser(existingUrl, profileDir);
                        }
                        else
                        {
                            Console.WriteLine("EXISTING_INSTANCE_REUSED " + existingUrl);
                        }
                        return 0;
                    }

                    string msg = string.Format(
                        "Aurune Lite 固定本地端口 127.0.0.1:{0} 已被其他程序占用。\n\n" +
                        "为保护您保存在该 Origin 下的 IndexedDB 曲库与设置不被清空，Aurune Lite 不会自动切换到随机端口。\n" +
                        "请关闭占用端口 {0} 的程序后重试，或在导出数据后修改 {1}。",
                        originPort,
                        Path.Combine(baseDir, "origin-port.txt")
                    );
                    if (HasArg(args, "--smoke-check") || HasArg(args, "--no-gui"))
                    {
                        Console.Error.WriteLine("PORT_CONFLICT " + originPort);
                    }
                    else
                    {
                        MessageBox.Show(msg, "Aurune Lite 端口占用保护", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    }
                    return 3;
                }

                Thread serverThread = new Thread(() => RunLoopbackServer(server))
                {
                    IsBackground = true
                };
                serverThread.Start();

                string url = string.Format("http://127.0.0.1:{0}/aurune.html", originPort);

                // Headless smoke-test mode (--smoke-check)
                if (HasArg(args, "--smoke-check"))
                {
                    try
                    {
                        using (TimeoutWebClient wc = new TimeoutWebClient(5000, true))
                        {
                            wc.Encoding = Encoding.UTF8;
                            string status = wc.DownloadString(string.Format("http://127.0.0.1:{0}/api/lite/status", originPort));
                            string page = wc.DownloadString(url);
                            if (!page.Contains("AURUNE")) throw new Exception("HTML missing AURUNE");
                            if (!status.Contains("\"shell\":\"aurune-lite\"")) throw new Exception("Status missing shell identity");
                            Console.WriteLine("SMOKE_OK " + status);
                        }
                    }
                    finally
                    {
                        _running = false;
                        try { server.Stop(); } catch { }
                    }
                    return 0;
                }

                // Silent background Ed25519-signed + SHA-256 atomic updater
                string manifestUrl = !string.IsNullOrWhiteSpace(customManifestUrl)
                    ? customManifestUrl
                    : ResolveManifestUrl(baseDir);
                Thread updaterThread = new Thread(() =>
                    RunSilentUpdater(
                        manifestUrl,
                        baseDir,
                        payloadsDir,
                        pointerPath,
                        Ed25519Verifier.OfficialPublicKey,
                        allowLoopbackTest,
                        2500
                    ))
                {
                    IsBackground = true
                };
                updaterThread.Start();

                Process proc = LaunchBrowser(url, profileDir);

                // A14: Sleep/hibernate & background-tab-throttling safe lifecycle monitor
                DateTime launchUtc = DateTime.UtcNow;
                DateTime prevTickUtc = launchUtc;
                while (_running)
                {
                    Thread.Sleep(500);
                    DateTime now = DateTime.UtcNow;

                    // Detect OS sleep / hibernate wall-clock jumps and forgive missed pings during suspend
                    if ((now - prevTickUtc).TotalSeconds > SleepJumpThresholdSec)
                    {
                        TouchActivity();
                        Interlocked.Exchange(ref _lastByeUtcTicks, 0);
                    }
                    prevTickUtc = now;

                    bool procAlive = false;
                    try { procAlive = proc != null && !proc.HasExited; } catch { procAlive = false; }

                    long lastPingTicks = Interlocked.Read(ref _lastActivityUtcTicks);
                    long lastByeTicks = Interlocked.Read(ref _lastByeUtcTicks);
                    double secSinceLastPing = (now - new DateTime(lastPingTicks, DateTimeKind.Utc)).TotalSeconds;
                    double secSinceLaunch = (now - launchUtc).TotalSeconds;

                    if (_clientConnectedOnce)
                    {
                        // If page sent explicit beforeunload /bye and did not reload within ByeGraceSec, exit cleanly
                        if (lastByeTicks > lastPingTicks)
                        {
                            double secSinceBye = (now - new DateTime(lastByeTicks, DateTimeKind.Utc)).TotalSeconds;
                            if (secSinceBye > ByeGraceSec && !procAlive)
                            {
                                _running = false;
                                break;
                            }
                        }
                        // Stay alive while browser app process is alive OR within generous 45s throttled-tab window
                        if (!procAlive && secSinceLastPing > HeartbeatTimeoutSec)
                        {
                            _running = false;
                            break;
                        }
                        if (secSinceLastPing > HeartbeatTimeoutSec * 2.0)
                        {
                            _running = false;
                            break;
                        }
                    }
                    else
                    {
                        if (!procAlive && secSinceLaunch > 45.0)
                        {
                            _running = false;
                            break;
                        }
                    }
                }

                try { server.Stop(); } catch { }
                return 0;
            }
            finally
            {
                if (instanceMutex != null)
                {
                    if (createdNewMutex)
                    {
                        try { instanceMutex.ReleaseMutex(); } catch { }
                    }
                    try { instanceMutex.Dispose(); } catch { }
                }
            }
        }

        private static int RunCryptoSelfTest(string[] args)
        {
            // 1. RFC 8032 Test Vector 1 (empty message)
            byte[] rfcPub = Ed25519Verifier.HexToBytes("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
            byte[] rfcSig = Ed25519Verifier.HexToBytes(
                "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155" +
                "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"
            );
            if (!Ed25519Verifier.Verify(new byte[0], rfcSig, rfcPub))
            {
                Console.Error.WriteLine("CRYPTO_FAIL rfc8032_vec1_valid");
                return 10;
            }
            if (Ed25519Verifier.Verify(new byte[] { 0x00 }, rfcSig, rfcPub))
            {
                Console.Error.WriteLine("CRYPTO_FAIL rfc8032_vec1_tampered");
                return 11;
            }

            // 2. Optional external manifest + sig + pubkey check
            string msgPath = GetArgValue(args, "--msg-file");
            string sigPath = GetArgValue(args, "--sig-file");
            string pubHex = GetArgValue(args, "--pubkey-hex");
            if (!string.IsNullOrWhiteSpace(msgPath) && !string.IsNullOrWhiteSpace(sigPath))
            {
                byte[] msgBytes = File.ReadAllBytes(msgPath);
                string sigB64 = File.ReadAllText(sigPath, Encoding.UTF8).Trim();
                byte[] sigBytes = Convert.FromBase64String(sigB64);
                byte[] pubBytes = !string.IsNullOrWhiteSpace(pubHex)
                    ? Ed25519Verifier.HexToBytes(pubHex)
                    : Ed25519Verifier.OfficialPublicKey;
                bool ok = Ed25519Verifier.Verify(msgBytes, sigBytes, pubBytes);
                Console.WriteLine(ok ? "CRYPTO_VERIFY_OK" : "CRYPTO_VERIFY_REJECTED");
                return ok ? 0 : 12;
            }

            Console.WriteLine("CRYPTO_SELF_TEST_OK");
            return 0;
        }

        private static bool HasArg(string[] args, string flag)
        {
            if (args == null) return false;
            foreach (string a in args)
            {
                if (string.Equals(a, flag, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static string GetArgValue(string[] args, string flag)
        {
            if (args == null) return null;
            for (int i = 0; i < args.Length - 1; i++)
            {
                if (string.Equals(args[i], flag, StringComparison.OrdinalIgnoreCase))
                {
                    return args[i + 1];
                }
            }
            return null;
        }

        private static int ResolvePersistentOriginPort(string baseDir, string cliPortOverride)
        {
            int parsedCli;
            if (!string.IsNullOrWhiteSpace(cliPortOverride) &&
                int.TryParse(cliPortOverride, out parsedCli) &&
                parsedCli >= 1024 && parsedCli <= 65535)
            {
                return parsedCli;
            }
            string portFile = Path.Combine(baseDir, "origin-port.txt");
            if (File.Exists(portFile))
            {
                try
                {
                    int saved;
                    if (int.TryParse(File.ReadAllText(portFile, Encoding.UTF8).Trim(), out saved) &&
                        saved >= 1024 && saved <= 65535)
                    {
                        return saved;
                    }
                }
                catch { }
            }
            try
            {
                AtomicWriteText(portFile, DefaultOriginPort.ToString());
            }
            catch { }
            return DefaultOriginPort;
        }

        private static bool IsExistingAuruneLiteOnPort(int port)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(
                    string.Format("http://127.0.0.1:{0}/api/lite/status", port)
                );
                req.Method = "GET";
                req.Timeout = 1500;
                req.ReadWriteTimeout = 1500;
                req.KeepAlive = false;
                req.Proxy = null;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    string body = sr.ReadToEnd();
                    return resp.StatusCode == HttpStatusCode.OK &&
                           body.Contains("\"shell\":\"aurune-lite\"");
                }
            }
            catch
            {
                return false;
            }
        }

        private static Process LaunchBrowser(string url, string profileDir)
        {
            string browserExe = FindChromiumBrowser();
            if (string.IsNullOrEmpty(browserExe))
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                return null;
            }
            string browserArgs = string.Format(
                "--app=\"{0}\" --user-data-dir=\"{1}\" --disable-extensions --no-first-run --no-default-browser-check --new-window --window-size=1280,820 --class=AuruneLite",
                url,
                profileDir
            );
            return Process.Start(new ProcessStartInfo
            {
                FileName = browserExe,
                Arguments = browserArgs,
                UseShellExecute = false
            });
        }

        private static void TouchActivity()
        {
            Interlocked.Exchange(ref _lastActivityUtcTicks, DateTime.UtcNow.Ticks);
        }

        private static void EnsureValidActivePayload(string baseDir, string payloadsDir, string pointerPath)
        {
            ActivePayloadPointer current = ReadPointer(pointerPath);
            if (current != null && !string.IsNullOrEmpty(current.ReleaseId))
            {
                string candidateHtml = Path.Combine(payloadsDir, current.ReleaseId, "aurune.html");
                bool validActive = File.Exists(candidateHtml) &&
                                   string.Equals(ComputeSha256Hex(candidateHtml), current.Sha256, StringComparison.OrdinalIgnoreCase);

                // Ensure bundled exe is not newer than stored pointer
                SemVer activeSv, bundledSv;
                bool activeIsAtLeastBundled =
                    SemVer.TryParse(current.Version, out activeSv) &&
                    SemVer.TryParse(BuildVersionInfo.BundledVersion, out bundledSv) &&
                    (activeSv.CompareTo(bundledSv) > 0 ||
                     (activeSv.CompareTo(bundledSv) == 0 && current.ReleaseSeq >= BuildVersionInfo.BundledReleaseSeq));

                if (validActive && activeIsAtLeastBundled)
                {
                    SetActiveState(current.Version, current.ReleaseSeq, candidateHtml);
                    return;
                }

                // Attempt automatic fallback to previousReleaseId if active payload was corrupted
                if (!validActive && !string.IsNullOrEmpty(current.PreviousReleaseId))
                {
                    string prevHtml = Path.Combine(payloadsDir, current.PreviousReleaseId, "aurune.html");
                    if (File.Exists(prevHtml) && new FileInfo(prevHtml).Length > 0)
                    {
                        string prevSha = ComputeSha256Hex(prevHtml);
                        ActivePayloadPointer recovered = new ActivePayloadPointer
                        {
                            Version = BuildVersionInfo.BundledVersion,
                            ReleaseSeq = BuildVersionInfo.BundledReleaseSeq,
                            ReleaseId = current.PreviousReleaseId,
                            Sha256 = prevSha,
                            PreviousReleaseId = ""
                        };
                        WritePointerAtomic(pointerPath, recovered);
                        SetActiveState(recovered.Version, recovered.ReleaseSeq, prevHtml);
                        return;
                    }
                }
            }

            // Extract embedded aurune.html.gz into an immutable payload directory and commit current.json atomically
            ExtractBundledPayload(payloadsDir, pointerPath, current != null ? current.ReleaseId : "");
        }

        private static void ExtractBundledPayload(string payloadsDir, string pointerPath, string previousReleaseId)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream res = asm.GetManifestResourceStream("aurune.html.gz"))
            {
                if (res == null) throw new InvalidOperationException("Embedded aurune.html.gz resource missing.");
                string stagingDir = Path.Combine(payloadsDir, ".stage-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(stagingDir);
                string stagedHtml = Path.Combine(stagingDir, "aurune.html");
                try
                {
                    using (GZipStream gz = new GZipStream(res, CompressionMode.Decompress))
                    using (FileStream fs = File.Create(stagedHtml))
                    {
                        gz.CopyTo(fs);
                    }
                    string sha = ComputeSha256Hex(stagedHtml);
                    string releaseId = SanitizeReleaseId(
                        string.Format("bundled-{0}-{1}", BuildVersionInfo.BundledVersion, sha.Substring(0, 12))
                    );
                    string finalDir = Path.Combine(payloadsDir, releaseId);
                    string finalHtml = Path.Combine(finalDir, "aurune.html");
                    if (!File.Exists(finalHtml) ||
                        !string.Equals(ComputeSha256Hex(finalHtml), sha, StringComparison.OrdinalIgnoreCase))
                    {
                        if (Directory.Exists(finalDir)) Directory.Delete(finalDir, true);
                        Directory.Move(stagingDir, finalDir);
                    }
                    else
                    {
                        Directory.Delete(stagingDir, true);
                    }

                    ActivePayloadPointer ptr = new ActivePayloadPointer
                    {
                        Version = BuildVersionInfo.BundledVersion,
                        ReleaseSeq = BuildVersionInfo.BundledReleaseSeq,
                        ReleaseId = releaseId,
                        Sha256 = sha,
                        PreviousReleaseId = string.Equals(previousReleaseId, releaseId, StringComparison.OrdinalIgnoreCase)
                            ? ""
                            : previousReleaseId
                    };
                    WritePointerAtomic(pointerPath, ptr);
                    SetActiveState(ptr.Version, ptr.ReleaseSeq, finalHtml);
                }
                catch
                {
                    try { if (Directory.Exists(stagingDir)) Directory.Delete(stagingDir, true); } catch { }
                    throw;
                }
            }
        }

        private static void SetActiveState(string version, long releaseSeq, string htmlPath)
        {
            lock (StateLock)
            {
                _activeVersion = version;
                Interlocked.Exchange(ref _activeReleaseSeq, releaseSeq);
                _activeHtmlPath = htmlPath;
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

        private static bool IsAllowedUpdateUrl(string url, bool allowLoopbackTest)
        {
            if (string.IsNullOrWhiteSpace(url)) return false;
            if (url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return true;
            if (allowLoopbackTest &&
                (url.StartsWith("http://127.0.0.1:", StringComparison.OrdinalIgnoreCase) ||
                 url.StartsWith("http://localhost:", StringComparison.OrdinalIgnoreCase)))
            {
                return true;
            }
            return false;
        }

        private static string DeriveSigUrl(string manifestUrl)
        {
            int qIdx = manifestUrl.IndexOf('?');
            string basePart = qIdx >= 0 ? manifestUrl.Substring(0, qIdx) : manifestUrl;
            string queryPart = qIdx >= 0 ? manifestUrl.Substring(qIdx) : "";
            if (basePart.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
            {
                return basePart.Substring(0, basePart.Length - 5) + ".sig" + queryPart;
            }
            return basePart + ".sig" + queryPart;
        }

        private static void RunSilentUpdater(
            string manifestUrl,
            string baseDir,
            string payloadsDir,
            string pointerPath,
            byte[] publicKey,
            bool allowLoopbackTest,
            int initialDelayMs)
        {
            Mutex updateMutex = null;
            bool acquired = false;
            try
            {
                if (initialDelayMs > 0) Thread.Sleep(initialDelayMs);
                if (!IsAllowedUpdateUrl(manifestUrl, allowLoopbackTest))
                {
                    _updateStatus = "url_rejected";
                    return;
                }
                if (publicKey == null || publicKey.Length != 32)
                {
                    _updateStatus = "sig_invalid";
                    return;
                }

                // Cross-instance updater lock (A14)
                string lockName = "Local\\AuruneLiteUpdater_" + ComputeStringSha256Prefix(baseDir);
                updateMutex = new Mutex(false, lockName);
                try { acquired = updateMutex.WaitOne(TimeSpan.FromSeconds(5)); }
                catch (AbandonedMutexException) { acquired = true; }
                if (!acquired) return;

                _updateStatus = "checking";

                // Build ordered manifest mirror list: explicit custom/test manifestUrl first;
                // when using the default production URL, append verified self-host/domestic fallbacks.
                var candidateManifestUrls = new System.Collections.Generic.List<string>();
                candidateManifestUrls.Add(manifestUrl);
                if (string.Equals(manifestUrl, DefaultManifestUrl, StringComparison.OrdinalIgnoreCase))
                {
                    foreach (string fb in DefaultFallbackManifestUrls)
                    {
                        if (!candidateManifestUrls.Contains(fb)) candidateManifestUrls.Add(fb);
                    }
                }

                bool bypassProxy = allowLoopbackTest &&
                    (manifestUrl.StartsWith("http://127.0.0.1:", StringComparison.OrdinalIgnoreCase) ||
                     manifestUrl.StartsWith("http://localhost:", StringComparison.OrdinalIgnoreCase));
                using (TimeoutWebClient wc = new TimeoutWebClient(15000, bypassProxy))
                {
                    wc.Headers.Add("User-Agent", "AuruneLite/" + BuildVersionInfo.ShellVersion);
                    wc.Headers.Add("Cache-Control", "no-cache");

                    // A12: Fetch exact raw manifest bytes + detached Ed25519 signature and verify Ed25519
                    // INSIDE the mirror loop so a captive portal / torn cache on Mirror #1 fails over cleanly!
                    byte[] manifestBytes = null;
                    string lastFetchStatus = "check_error";
                    foreach (string candidateUrl in candidateManifestUrls)
                    {
                        if (!IsAllowedUpdateUrl(candidateUrl, allowLoopbackTest)) continue;
                        try
                        {
                            byte[] mBytes = wc.DownloadData(candidateUrl);
                            string sUrl = DeriveSigUrl(candidateUrl);
                            byte[] sBytes;
                            try
                            {
                                sBytes = wc.DownloadData(sUrl);
                            }
                            catch
                            {
                                lastFetchStatus = "sig_missing";
                                continue;
                            }
                            byte[] candidateSig;
                            try
                            {
                                string sigText = Encoding.UTF8.GetString(sBytes).Trim();
                                candidateSig = Convert.FromBase64String(sigText);
                            }
                            catch
                            {
                                lastFetchStatus = "sig_invalid";
                                continue;
                            }
                            if (!Ed25519Verifier.Verify(mBytes, candidateSig, publicKey))
                            {
                                lastFetchStatus = "sig_invalid";
                                continue;
                            }
                            manifestBytes = mBytes;
                            break;
                        }
                        catch
                        {
                            if (lastFetchStatus != "sig_invalid" && lastFetchStatus != "sig_missing")
                            {
                                lastFetchStatus = "check_error";
                            }
                        }
                    }

                    if (manifestBytes == null)
                    {
                        _updateStatus = lastFetchStatus;
                        return;
                    }

                    string json = Encoding.UTF8.GetString(manifestBytes);
                    long schemaVersion = ExtractJsonLong(json, "schemaVersion");
                    string product = ExtractJsonString(json, "product");
                    string channel = ExtractJsonString(json, "channel");
                    string remoteVer = ExtractJsonString(json, "version");
                    long remoteReleaseSeq = ExtractJsonLong(json, "releaseSeq");
                    string minShellVer = ExtractJsonString(json, "minShellVersion");
                    string remoteUrl = ExtractJsonString(json, "url");
                    string expectedSha = ExtractJsonString(json, "sha256");
                    long expectedSize = ExtractJsonLong(json, "size");

                    if (schemaVersion < 2 ||
                        !string.Equals(product, "aurune-lite", StringComparison.Ordinal) ||
                        !string.Equals(channel, "stable", StringComparison.Ordinal))
                    {
                        _updateStatus = "manifest_invalid";
                        return;
                    }

                    if (string.IsNullOrEmpty(remoteVer) ||
                        string.IsNullOrEmpty(remoteUrl) ||
                        string.IsNullOrEmpty(expectedSha) ||
                        remoteReleaseSeq <= 0 ||
                        expectedSize <= 0)
                    {
                        _updateStatus = "manifest_invalid";
                        return;
                    }

                    if (!IsAllowedUpdateUrl(remoteUrl, allowLoopbackTest))
                    {
                        _updateStatus = "url_rejected";
                        return;
                    }

                    // A13: Enforce shell compatibility & strict anti-downgrade (SemVer + monotonic releaseSeq)
                    SemVer shellSv, minShellSv, remoteSv, activeSv;
                    if (!SemVer.TryParse(BuildVersionInfo.ShellVersion, out shellSv) ||
                        !SemVer.TryParse(remoteVer, out remoteSv) ||
                        !SemVer.TryParse(_activeVersion, out activeSv))
                    {
                        _updateStatus = "manifest_invalid";
                        return;
                    }

                    if (!string.IsNullOrEmpty(minShellVer))
                    {
                        if (!SemVer.TryParse(minShellVer, out minShellSv) || shellSv.CompareTo(minShellSv) < 0)
                        {
                            _updateStatus = "shell_upgrade_required";
                            return;
                        }
                    }

                    int verCmp = remoteSv.CompareTo(activeSv);
                    long activeSeq = Interlocked.Read(ref _activeReleaseSeq);
                    if (verCmp < 0)
                    {
                        _updateStatus = "downgrade_rejected";
                        return;
                    }
                    if (verCmp == 0)
                    {
                        if (remoteReleaseSeq < activeSeq)
                        {
                            _updateStatus = "downgrade_rejected";
                            return;
                        }
                        string currentSha = File.Exists(_activeHtmlPath) ? ComputeSha256Hex(_activeHtmlPath) : "";
                        if (remoteReleaseSeq == activeSeq &&
                            string.Equals(currentSha, expectedSha, StringComparison.OrdinalIgnoreCase))
                        {
                            _updateStatus = "up_to_date";
                            return;
                        }
                        if (remoteReleaseSeq == activeSeq)
                        {
                            _updateStatus = "downgrade_rejected";
                            return;
                        }
                    }

                    _updateStatus = "downloading";
                    wc.TimeoutMs = 60000;
                    string stageDir = Path.Combine(payloadsDir, ".dl-" + Guid.NewGuid().ToString("N"));
                    Directory.CreateDirectory(stageDir);
                    string stagedHtml = Path.Combine(stageDir, "aurune.html");
                    try
                    {
                        wc.DownloadFile(remoteUrl, stagedHtml);
                        FileInfo fi = new FileInfo(stagedHtml);
                        if (!fi.Exists || fi.Length != expectedSize)
                        {
                            _updateStatus = "size_mismatch";
                            return;
                        }
                        string actualSha = ComputeSha256Hex(stagedHtml);
                        if (!string.Equals(actualSha, expectedSha, StringComparison.OrdinalIgnoreCase))
                        {
                            _updateStatus = "sha256_mismatch";
                            return;
                        }

                        // A14: Commit immutable versioned directory + atomic current.json pointer swap
                        string releaseId = SanitizeReleaseId(
                            string.Format("{0}-{1}-{2}", remoteVer, remoteReleaseSeq, actualSha.Substring(0, 12))
                        );
                        string finalDir = Path.Combine(payloadsDir, releaseId);
                        string finalHtml = Path.Combine(finalDir, "aurune.html");
                        if (!File.Exists(finalHtml) ||
                            !string.Equals(ComputeSha256Hex(finalHtml), actualSha, StringComparison.OrdinalIgnoreCase))
                        {
                            if (Directory.Exists(finalDir)) Directory.Delete(finalDir, true);
                            Directory.Move(stageDir, finalDir);
                        }
                        else
                        {
                            Directory.Delete(stageDir, true);
                        }

                        ActivePayloadPointer prevPtr = ReadPointer(pointerPath);
                        ActivePayloadPointer nextPtr = new ActivePayloadPointer
                        {
                            Version = remoteVer,
                            ReleaseSeq = remoteReleaseSeq,
                            ReleaseId = releaseId,
                            Sha256 = actualSha,
                            PreviousReleaseId = prevPtr != null && !string.Equals(prevPtr.ReleaseId, releaseId, StringComparison.OrdinalIgnoreCase)
                                ? prevPtr.ReleaseId
                                : ""
                        };
                        WritePointerAtomic(pointerPath, nextPtr);
                        SetActiveState(nextPtr.Version, nextPtr.ReleaseSeq, finalHtml);
                        PruneOldPayloads(payloadsDir, nextPtr.ReleaseId, nextPtr.PreviousReleaseId);
                        _updateStatus = "updated_ready";
                    }
                    finally
                    {
                        try { if (Directory.Exists(stageDir)) Directory.Delete(stageDir, true); } catch { }
                    }
                }
            }
            catch
            {
                if (_updateStatus == "checking" || _updateStatus == "downloading")
                {
                    _updateStatus = "error";
                }
            }
            finally
            {
                if (updateMutex != null)
                {
                    if (acquired)
                    {
                        try { updateMutex.ReleaseMutex(); } catch { }
                    }
                    try { updateMutex.Dispose(); } catch { }
                }
            }
        }

        private static void PruneOldPayloads(string payloadsDir, string keepA, string keepB)
        {
            try
            {
                foreach (string dir in Directory.GetDirectories(payloadsDir))
                {
                    string name = Path.GetFileName(dir);
                    if (string.IsNullOrEmpty(name)) continue;
                    if (string.Equals(name, keepA, StringComparison.OrdinalIgnoreCase)) continue;
                    if (!string.IsNullOrEmpty(keepB) && string.Equals(name, keepB, StringComparison.OrdinalIgnoreCase)) continue;
                    try { Directory.Delete(dir, true); } catch { }
                }
            }
            catch { }
        }

        private static ActivePayloadPointer ReadPointer(string pointerPath)
        {
            if (!File.Exists(pointerPath)) return null;
            try
            {
                string txt = File.ReadAllText(pointerPath, Encoding.UTF8);
                string ver = ExtractJsonString(txt, "version");
                long seq = ExtractJsonLong(txt, "releaseSeq");
                string rid = ExtractJsonString(txt, "releaseId");
                string sha = ExtractJsonString(txt, "sha256");
                string prev = ExtractJsonString(txt, "previousReleaseId");
                if (string.IsNullOrEmpty(ver) || string.IsNullOrEmpty(rid) || string.IsNullOrEmpty(sha))
                {
                    return null;
                }
                return new ActivePayloadPointer
                {
                    Version = ver,
                    ReleaseSeq = seq,
                    ReleaseId = rid,
                    Sha256 = sha,
                    PreviousReleaseId = prev
                };
            }
            catch
            {
                return null;
            }
        }

        private static void WritePointerAtomic(string pointerPath, ActivePayloadPointer ptr)
        {
            string json = string.Format(
                "{{\"version\":\"{0}\",\"releaseSeq\":{1},\"releaseId\":\"{2}\",\"sha256\":\"{3}\",\"previousReleaseId\":\"{4}\"}}\n",
                EscapeJson(ptr.Version),
                ptr.ReleaseSeq,
                EscapeJson(ptr.ReleaseId),
                EscapeJson(ptr.Sha256),
                EscapeJson(ptr.PreviousReleaseId ?? "")
            );
            AtomicWriteText(pointerPath, json);
        }

        private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);

        private static void AtomicWriteText(string destPath, string content)
        {
            string tmpPath = string.Format("{0}.tmp.{1}.{2}", destPath, Process.GetCurrentProcess().Id, DateTime.UtcNow.Ticks);
            File.WriteAllText(tmpPath, content, Utf8NoBom);
            try
            {
                if (File.Exists(destPath))
                {
                    File.Replace(tmpPath, destPath, null, true);
                }
                else
                {
                    File.Move(tmpPath, destPath);
                }
            }
            catch
            {
                if (File.Exists(destPath)) File.Delete(destPath);
                File.Move(tmpPath, destPath);
            }
        }

        private static string EscapeJson(string s)
        {
            return (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        private static string SanitizeReleaseId(string raw)
        {
            return Regex.Replace(raw ?? "payload", "[^a-zA-Z0-9._-]", "_");
        }

        private static string ExtractJsonString(string json, string key)
        {
            Match m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"([^\"]*)\"");
            return m.Success ? m.Groups[1].Value : "";
        }

        private static long ExtractJsonLong(string json, string key)
        {
            Match m = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(-?\\d+)");
            long val;
            return m.Success && long.TryParse(m.Groups[1].Value, out val) ? val : 0;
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

        private static string ComputeStringSha256Prefix(string input)
        {
            using (SHA256 sha = SHA256.Create())
            {
                byte[] hash = sha.ComputeHash(Encoding.UTF8.GetBytes((input ?? "").ToLowerInvariant()));
                StringBuilder sb = new StringBuilder(16);
                for (int i = 0; i < 8; i++) sb.Append(hash[i].ToString("x2"));
                return sb.ToString();
            }
        }

        private static void RunLoopbackServer(TcpListener server)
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
                    ThreadPool.QueueUserWorkItem(_ => HandleClient(client));
                }
                catch
                {
                    if (!_running) break;
                }
            }
        }

        private static void HandleClient(TcpClient client)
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
                        Interlocked.Exchange(ref _lastByeUtcTicks, DateTime.UtcNow.Ticks);
                        WriteHttpResponse(ns, 200, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("bye"));
                        return;
                    }

                    if (reqPath == "/api/lite/status")
                    {
                        string json = string.Format(
                            "{{\"ok\":true,\"shell\":\"aurune-lite\",\"shellVersion\":\"{0}\",\"version\":\"{1}\",\"releaseSeq\":{2},\"updateStatus\":\"{3}\"}}",
                            EscapeJson(BuildVersionInfo.ShellVersion),
                            EscapeJson(_activeVersion),
                            Interlocked.Read(ref _activeReleaseSeq),
                            EscapeJson(_updateStatus)
                        );
                        WriteHttpResponse(ns, 200, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
                        return;
                    }

                    if (reqPath == "/" || reqPath == "/index.html" || reqPath == "/aurune.html")
                    {
                        _clientConnectedOnce = true;
                        TouchActivity();
                        string htmlPathSnapshot = _activeHtmlPath;
                        string htmlText = File.ReadAllText(htmlPathSnapshot, Encoding.UTF8);
                        int bodyIdx = htmlText.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
                        if (bodyIdx >= 0)
                        {
                            htmlText = htmlText.Insert(bodyIdx, HeartbeatSnippet);
                        }
                        byte[] htmlBytes = Encoding.UTF8.GetBytes(htmlText);
                        WriteHttpResponse(ns, 200, "text/html; charset=utf-8", htmlBytes);
                        return;
                    }

                    if ((reqPath.StartsWith("/demo/", StringComparison.OrdinalIgnoreCase) ||
                         reqPath.StartsWith("/icons/", StringComparison.OrdinalIgnoreCase) ||
                         reqPath.Equals("/favicon.ico", StringComparison.OrdinalIgnoreCase)) &&
                        !reqPath.Contains("..") &&
                        !reqPath.Contains("//") &&
                        !reqPath.Contains("\r") &&
                        !reqPath.Contains("\n"))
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
