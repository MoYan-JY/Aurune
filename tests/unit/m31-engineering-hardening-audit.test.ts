// SPDX-License-Identifier: GPL-3.0-only
// Comprehensive P1/P2 Engineering Hardening Regression Suite (A01–A22)

import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildAuruneModArchive,
  computeModCapabilityDiff,
  resolveModTrustTier,
  validateAuruneModManifest,
  type ModCompanionBridgeStatus,
  type ParsedLyrics,
  type Track,
} from '@meloharbor/shared';
import { autoParseLyrics } from '@meloharbor/library';
import { MeloModManager } from '../../apps/desktop/src/melomod-loader';
import {
  ModCompanionBridgeSupervisor,
  matchesPersistedCompanionIdentity,
  probeLoopbackHealth,
  verifyManagedHealthHandshake,
} from '../../apps/desktop/src/mod-bridge-supervisor';
import {
  HeaderQuickSearchController,
  isQuickSearchSnapshotFresh,
  makeQuickSearchKey,
} from '../../apps/renderer/src/components/headerQuickSearchController';
import { preloadStageSurface } from '../../apps/renderer/src/stage/StageHostCanvas';
import {
  alignLyricsToVocalEnvelope,
  extractVocalEnvelopeFromPcm,
} from '../../apps/renderer/src/lyrics/vocalOnsetAligner';

const REPO_ROOT = path.resolve(__dirname, '../..');
const tmpDirs: string[] = [];
const spawnedProcs: ChildProcess[] = [];

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function makeSignedManifestPyServer(extraBodyExpr = ''): string {
  return [
    'import argparse, hashlib, hmac, json, os',
    'from http.server import BaseHTTPRequestHandler, HTTPServer',
    'from urllib.parse import parse_qs, urlparse',
    'class H(BaseHTTPRequestHandler):',
    '    def do_GET(self):',
    '        parsed = urlparse(self.path)',
    '        qs = parse_qs(parsed.query)',
    '        if parsed.path == "/api/env":',
    '            body = json.dumps(dict(os.environ)).encode("utf-8")',
    '        else:',
    '            nonce = (self.headers.get("X-Aurune-Nonce") or (qs.get("aurune_nonce") or [""])[0] or "").strip()',
    '            token = os.environ.get("AURUNE_BRIDGE_TOKEN", "").strip()',
    '            hs = hmac.new(token.encode("utf-8"), nonce.encode("utf-8"), hashlib.sha256).hexdigest() if (token and nonce) else ""',
    '            payload = {',
    '                "ok": True,',
    '                "auruneBridgeProtocol": 2,',
    '                "modId": os.environ.get("AURUNE_MOD_ID", ""),',
    '                "instanceId": os.environ.get("AURUNE_INSTANCE_ID", ""),',
    '                "handshake": hs,',
    '            }',
    extraBodyExpr ? `            ${extraBodyExpr}` : '',
    '            body = json.dumps(payload).encode("utf-8")',
    '        self.send_response(200)',
    '        self.send_header("Content-Type", "application/json")',
    '        self.send_header("Content-Length", str(len(body)))',
    '        self.end_headers()',
    '        self.wfile.write(body)',
    '    def log_message(self, *args): pass',
    'p = argparse.ArgumentParser()',
    'p.add_argument("--port", type=int, default=29460)',
    'a = p.parse_args()',
    'HTTPServer(("127.0.0.1", a.port), H).serve_forever()',
  ]
    .filter(Boolean)
    .join('\n');
}

function httpGetJson(url: string): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
  });
}

afterEach(() => {
  while (spawnedProcs.length > 0) {
    const p = spawnedProcs.pop();
    if (p && p.pid && !p.killed) {
      try {
        process.kill(p.pid, 'SIGKILL');
      } catch {
        // already exited
      }
    }
  }
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore Windows transient lock
    }
  }
});

describe('M31 Engineering Hardening Audit (A01–A22)', () => {
  it('A01: trust tiers, hash-bound native approval enforcement, revocation, and allowlisted Python env isolation', async () => {
    const port = await getFreePort();
    const tmp = makeTmpDir('aurune-a01-');
    const mgr = new MeloModManager(tmp);
    const statuses: ModCompanionBridgeStatus[] = [];
    const sup = new ModCompanionBridgeSupervisor(mgr, (s) => statuses.push(s));

    const manifest = {
      schemaVersion: 2 as const,
      apiVersion: '2.1',
      id: 'a01-native-mod',
      name: 'A01 Native Test',
      version: '1.0.0',
      author: 'MoYan',
      categories: ['source_provider' as const],
      permissions: ['net:loopback' as const],
      localBridgePorts: [port],
      companionBridge: {
        runtime: 'python' as const,
        script: 'bridge/srv.py',
        port,
        healthPath: '/api/health',
        autoInstallDeps: false,
      },
      entry: 'entry.js',
    };
    const checked = validateAuruneModManifest(manifest);
    expect(checked.valid && checked.manifest).toBeTruthy();
    expect(resolveModTrustTier(checked.manifest!, true)).toBe('native_companion');
    expect(
      resolveModTrustTier({ ...checked.manifest!, companionBridge: undefined }, true)
    ).toBe('worker_sandbox');
    expect(
      resolveModTrustTier({ ...checked.manifest!, companionBridge: undefined, entry: undefined }, false)
    ).toBe('declarative');

    const pkgPath = path.join(tmp, 'a01-v1.aurunemod');
    fs.writeFileSync(
      pkgPath,
      buildAuruneModArchive({
        'manifest.json': JSON.stringify(manifest),
        'entry.js': 'export default {};',
        'bridge/srv.py': makeSignedManifestPyServer(),
      })
    );

    const prevSecret = process.env.AURUNE_TEST_SECRET_TOKEN;
    const prevPyPath = process.env.PYTHONPATH;
    process.env.AURUNE_TEST_SECRET_TOKEN = 'super-secret-host-credential-do-not-leak';
    process.env.PYTHONPATH = '/evil/host/pythonpath';

    try {
      // 1. Import WITHOUT approveNativeCompanion -> MUST NOT auto-launch native Python!
      const impUnapproved = await mgr.importFromFileAsync(pkgPath);
      expect(impUnapproved.ok).toBe(true);
      expect(mgr.hasValidNativeCompanionApproval(impUnapproved.mod!)).toBe(false);

      await sup.syncAll();
      expect(statuses.some((s) => s.state === 'running')).toBe(false);
      expect(statuses.some((s) => s.state === 'stopped' && s.message.includes('授权'))).toBe(true);

      // 2. Grant native approval -> launches & strips host secrets/PYTHONPATH!
      const approvedRes = mgr.setNativeCompanionApproval('a01-native-mod', true);
      expect(approvedRes.ok).toBe(true);
      await sup.syncAll();
      expect(statuses.some((s) => s.state === 'running' && s.port === port)).toBe(true);

      const childEnv = await httpGetJson(`http://127.0.0.1:${port}/api/env`);
      expect(childEnv.AURUNE_TEST_SECRET_TOKEN).toBeUndefined();
      expect(String(childEnv.PYTHONPATH || '')).not.toContain('/evil/host/pythonpath');
      expect(childEnv.PYTHONNOUSERSITE).toBe('1');
      expect(childEnv.PYTHONSAFEPATH).toBe('1');
      expect(childEnv.PYTHONUTF8).toBe('1');
      expect(childEnv.AURUNE_MOD_ID).toBe('a01-native-mod');
      expect(typeof childEnv.AURUNE_BRIDGE_TOKEN).toBe('string');
      expect(String(childEnv.AURUNE_BRIDGE_TOKEN).length).toBeGreaterThanOrEqual(32);

      // 3. Revoke native approval -> stops managed child immediately
      mgr.setNativeCompanionApproval('a01-native-mod', false);
      await sup.syncAll();
      await sup.stopModBridgeAndWait('a01-native-mod');
      expect(sup.getStatuses().find((s) => s.modId === 'a01-native-mod')?.state).toBe('stopped');

      // 4. Re-approve, then upgrade with modified bridge/srv.py WITHOUT re-approving -> approval MUST invalidate!
      mgr.setNativeCompanionApproval('a01-native-mod', true);
      expect(mgr.hasValidNativeCompanionApproval(mgr.list().mods[0])).toBe(true);

      const pkgV2Path = path.join(tmp, 'a01-v2.aurunemod');
      fs.writeFileSync(
        pkgV2Path,
        buildAuruneModArchive({
          'manifest.json': JSON.stringify({ ...manifest, version: '1.1.0' }),
          'entry.js': 'export default {};',
          'bridge/srv.py': makeSignedManifestPyServer() + '\n# modified native script\n',
        })
      );
      const impV2 = await mgr.importFromFileAsync(pkgV2Path, { approveNativeCompanion: false });
      expect(impV2.ok).toBe(true);
      expect(mgr.hasValidNativeCompanionApproval(impV2.mod!)).toBe(false);
    } finally {
      sup.stopAll(true);
      if (prevSecret === undefined) delete process.env.AURUNE_TEST_SECRET_TOKEN;
      else process.env.AURUNE_TEST_SECRET_TOKEN = prevSecret;
      if (prevPyPath === undefined) delete process.env.PYTHONPATH;
      else process.env.PYTHONPATH = prevPyPath;
    }
  }, 25000);

  it('A02: orphan PID cleanup kills ONLY verified Aurune-marked companion processes and spares unrelated user Python processes', async () => {
    const tmp = makeTmpDir('aurune-a02-');
    const mgr = new MeloModManager(tmp);
    const sup = new ModCompanionBridgeSupervisor(mgr, () => undefined);

    // Spawn a real UNRELATED Python process (must NEVER be killed even if its PID is in .bridge-pids.json!)
    const unrelatedProc = spawn('python', ['-c', 'import time; time.sleep(30)'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    spawnedProcs.push(unrelatedProc);

    // Spawn a real AURUNE-MARKED orphan Python process (MUST be killed!)
    const orphanMarker = 'aurune-companion:orphan-mod:inst-real-99';
    const orphanProc = spawn(
      'python',
      ['-c', 'import time; time.sleep(30)', `--aurune-companion-id=${orphanMarker}`],
      { stdio: 'ignore', windowsHide: true }
    );
    spawnedProcs.push(orphanProc);

    // Wait briefly so both processes are fully registered in OS process table
    await new Promise((r) => setTimeout(r, 350));
    expect(unrelatedProc.pid).toBeTruthy();
    expect(orphanProc.pid).toBeTruthy();
    expect(isPidAlive(unrelatedProc.pid!)).toBe(true);
    expect(isPidAlive(orphanProc.pid!)).toBe(true);

    const pidFile = path.join(tmp, 'melomods', '.bridge-pids.json');
    fs.mkdirSync(path.dirname(pidFile), { recursive: true });
    fs.writeFileSync(
      pidFile,
      JSON.stringify({
        forgedUnrelated: {
          pid: unrelatedProc.pid,
          modId: 'forged-mod',
          port: 29499,
          instanceId: 'inst-forged',
          marker: 'aurune-companion:forged-mod:inst-forged',
          scriptPath: path.join(tmp, 'fake.py'),
          spawnedAtMs: Date.now() - 5000,
        },
        genuineOrphan: {
          pid: orphanProc.pid,
          modId: 'orphan-mod',
          port: 29498,
          instanceId: 'inst-real-99',
          marker: orphanMarker,
          scriptPath: path.join(tmp, 'orphan.py'),
          spawnedAtMs: Date.now() - 5000,
        },
      }),
      'utf8'
    );

    const cleaned = sup.cleanupOrphanedBridges();
    expect(cleaned).toBe(1);

    // Give OS a moment to reap terminated orphan
    await new Promise((r) => setTimeout(r, 350));
    // Unrelated user Python process MUST survive!
    expect(isPidAlive(unrelatedProc.pid!)).toBe(true);
    // Genuine Aurune orphan MUST be terminated!
    expect(isPidAlive(orphanProc.pid!)).toBe(false);
  }, 20000);

  it('A03: loopback handshake rejects arbitrary HTTP 200 services, verifies nonce-HMAC, and heals to backup port', async () => {
    // 1. Unit assertions on verifyManagedHealthHandshake
    const token = 'a'.repeat(64);
    const nonce = 'nonce-12345';
    const goodMac = crypto.createHmac('sha256', token).update(nonce).digest('hex');
    const makeProbe = (obj: Record<string, unknown>) => ({
      ok: true,
      statusCode: 200,
      body: JSON.stringify(obj),
      json: obj,
    });

    expect(
      verifyManagedHealthHandshake(
        makeProbe({
          ok: true,
          auruneBridgeProtocol: 2,
          modId: 'my-mod',
          instanceId: 'inst-1',
          handshake: goodMac,
        }),
        { modId: 'my-mod', instanceId: 'inst-1', token, nonce }
      ).verified
    ).toBe(true);

    // Wrong HMAC, wrong modId, wrong instanceId, or missing protocol v2 MUST FAIL
    expect(
      verifyManagedHealthHandshake(
        makeProbe({ ok: true, auruneBridgeProtocol: 2, modId: 'my-mod', instanceId: 'inst-1', handshake: '0'.repeat(64) }),
        { modId: 'my-mod', instanceId: 'inst-1', token, nonce }
      ).verified
    ).toBe(false);
    expect(
      verifyManagedHealthHandshake(
        makeProbe({ ok: true, auruneBridgeProtocol: 1, modId: 'my-mod', instanceId: 'inst-1', handshake: goodMac }),
        { modId: 'my-mod', instanceId: 'inst-1', token, nonce }
      ).verified
    ).toBe(false);
    expect(
      verifyManagedHealthHandshake(
        makeProbe({ ok: true, auruneBridgeProtocol: 2, modId: 'other-mod', instanceId: 'inst-1', handshake: goodMac }),
        { modId: 'my-mod', instanceId: 'inst-1', token, nonce }
      ).verified
    ).toBe(false);

    // 2. Real HTTP server on primary port returning arbitrary 200 {"ok":true} -> MUST NOT be hijacked!
    const occupiedPort = await getFreePort();
    const backupPort = await getFreePort();
    const decoyServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, unrelatedService: true }));
    });
    await new Promise<void>((r) => decoyServer.listen(occupiedPort, '127.0.0.1', () => r()));

    const tmp = makeTmpDir('aurune-a03-');
    const mgr = new MeloModManager(tmp);
    const statuses: ModCompanionBridgeStatus[] = [];
    const sup = new ModCompanionBridgeSupervisor(mgr, (s) => statuses.push(s));

    try {
      const pkgPath = path.join(tmp, 'a03.aurunemod');
      fs.writeFileSync(
        pkgPath,
        buildAuruneModArchive({
          'manifest.json': JSON.stringify({
            schemaVersion: 2,
            apiVersion: '2.1',
            id: 'a03-mod',
            name: 'A03 Mod',
            version: '1.0.0',
            author: 'MoYan',
            categories: ['source_provider'],
            permissions: ['net:loopback'],
            localBridgePorts: [occupiedPort, backupPort],
            companionBridge: {
              runtime: 'python',
              script: 'bridge/srv.py',
              port: occupiedPort,
              healthPath: '/api/health',
              autoInstallDeps: false,
            },
            entry: 'entry.js',
          }),
          'entry.js': 'export default {};',
          'bridge/srv.py': makeSignedManifestPyServer(),
        })
      );
      const imp = await mgr.importFromFileAsync(pkgPath, { approveNativeCompanion: true });
      expect(imp.ok).toBe(true);

      await sup.syncAll();
      // MUST skip decoy on occupiedPort and start authenticated managed bridge on backupPort!
      expect(statuses.some((s) => s.state === 'running' && s.port === occupiedPort)).toBe(false);
      expect(statuses.some((s) => s.state === 'running' && s.port === backupPort && s.managed === true)).toBe(true);
    } finally {
      sup.stopAll(true);
      await new Promise<void>((r) => decoyServer.close(() => r()));
    }
  }, 25000);

  it('A04: serialized async lifecycle cancels in-flight startup on rapid disable / SafeMode with zero leaked children', async () => {
    const port = await getFreePort();
    const tmp = makeTmpDir('aurune-a04-');
    const mgr = new MeloModManager(tmp);
    const pkgPath = path.join(tmp, 'a04.aurunemod');
    fs.writeFileSync(
      pkgPath,
      buildAuruneModArchive({
        'manifest.json': JSON.stringify({
          schemaVersion: 2,
          apiVersion: '2.1',
          id: 'a04-race-mod',
          name: 'A04 Race',
          version: '1.0.0',
          author: 'MoYan',
          categories: ['source_provider'],
          permissions: ['net:loopback'],
          localBridgePorts: [port],
          companionBridge: {
            runtime: 'python',
            script: 'bridge/srv.py',
            port,
            autoInstallDeps: false,
          },
          entry: 'entry.js',
        }),
        'entry.js': 'export default {};',
        'bridge/srv.py': makeSignedManifestPyServer(),
      })
    );
    await mgr.importFromFileAsync(pkgPath, { approveNativeCompanion: true });

    let probeCalls = 0;
    const sup = new ModCompanionBridgeSupervisor(mgr, () => undefined, {
      detectPython: async () => {
        await new Promise((r) => setTimeout(r, 90));
        return { bin: 'python', prefixArgs: [] };
      },
      probeHealth: async () => {
        probeCalls += 1;
        return { ok: false, statusCode: 0, body: '' };
      },
    });

    try {
      // Trigger start, then immediately disable + SafeMode while detectPython is still in-flight!
      const p1 = sup.syncAll();
      await new Promise((r) => setTimeout(r, 20));
      mgr.setEnabled('a04-race-mod', false);
      const p2 = sup.syncAll();
      mgr.setSafeMode(true);
      const p3 = sup.syncAll();

      await Promise.all([p1, p2, p3]);
      // Startup must have cancelled BEFORE launching or probing health!
      expect(probeCalls).toBe(0);
      const finalSt = sup.getStatuses().find((s) => s.modId === 'a04-race-mod');
      expect(finalSt?.state).toBe('stopped');

      // Re-enable, leave SafeMode, then disable mid-restart -> restart must abort cleanly
      mgr.setSafeMode(false);
      mgr.setEnabled('a04-race-mod', false);
      const restartRes = await sup.restartModBridge('a04-race-mod');
      expect(restartRes.ok).toBe(false);
    } finally {
      sup.stopAll(true);
    }
  });

  it('A05: supports strict == pinned pip packages, rejects unsafe specs, stages installs atomically with zero global fallback', async () => {
    const base = {
      schemaVersion: 2,
      apiVersion: '2.1',
      id: 'a05-pip-mod',
      name: 'A05 Pip',
      version: '1.0.0',
      author: 'MoYan',
      categories: ['source_provider'],
      permissions: ['net:loopback'],
      localBridgePorts: [29470],
      entry: 'entry.js',
    };
    // Accepts pinned PEP-440 version & pythonVersionRange
    expect(
      validateAuruneModManifest({
        ...base,
        companionBridge: {
          runtime: 'python',
          script: 'bridge/app.py',
          port: 29470,
          pipPackages: ['musicdl==2.11.4', 'requests==2.32.3'],
          pythonVersionRange: '>=3.9,<3.14',
        },
      }).valid
    ).toBe(true);

    // Rejects arbitrary URLs, flags, shell injections, and scheme-relative healthPath
    expect(
      validateAuruneModManifest({
        ...base,
        companionBridge: {
          runtime: 'python',
          script: 'bridge/app.py',
          port: 29470,
          healthPath: '//evil.example/health',
        },
      }).valid
    ).toBe(false);
    for (const badSpec of ['https://evil.test/pkg.whl', '--extra-index-url=http://evil', 'pkg;whoami', 'pkg>=1.0']) {
      expect(
        validateAuruneModManifest({
          ...base,
          companionBridge: {
            runtime: 'python',
            script: 'bridge/app.py',
            port: 29470,
            pipPackages: [badSpec],
          },
        }).valid
      ).toBe(false);
    }

    // Staged pip failure preserves existing _py/<modId> and NEVER executes a global pip fallback!
    const tmp = makeTmpDir('aurune-a05-');
    const mgr = new MeloModManager(tmp);
    const pkgPath = path.join(tmp, 'a05.aurunemod');
    fs.writeFileSync(
      pkgPath,
      buildAuruneModArchive({
        'manifest.json': JSON.stringify({
          ...base,
          companionBridge: {
            runtime: 'python',
            script: 'bridge/app.py',
            port: 29470,
            pipPackages: ['pinned_demo==1.2.3'],
            importCheckModule: 'pinned_demo',
            autoInstallDeps: true,
          },
        }),
        'entry.js': 'export default {};',
        'bridge/app.py': 'print("hi")',
      })
    );
    const imp = await mgr.importFromFileAsync(pkgPath, { approveNativeCompanion: true });
    expect(imp.ok).toBe(true);

    // Seed pre-existing working dependency folder that MUST survive failed upgrade install
    const depsDir = path.join(tmp, 'melomods', '_py', 'a05-pip-mod');
    fs.mkdirSync(depsDir, { recursive: true });
    const markerFile = path.join(depsDir, 'known_good.txt');
    fs.writeFileSync(markerFile, 'good-v1', 'utf8');

    const pipInvocations: string[][] = [];
    const statuses: ModCompanionBridgeStatus[] = [];
    const sup = new ModCompanionBridgeSupervisor(mgr, (s) => statuses.push(s), {
      detectPython: async () => ({ bin: 'python3', prefixArgs: [] }),
      execFileFn: async (_cmd, args) => {
        if (args.includes('pip')) {
          pipInvocations.push(args);
          return { ok: false, stdout: '', stderr: 'simulated network failure', code: 1 };
        }
        return { ok: false, stdout: '', stderr: 'not installed', code: 1 };
      },
    });

    await sup.startModBridge(imp.mod!);
    // Exactly ONE staged --target pip invocation; ZERO global fallback!
    expect(pipInvocations.length).toBe(1);
    expect(pipInvocations[0]).toContain('--target');
    expect(fs.readFileSync(markerFile, 'utf8')).toBe('good-v1');
    expect(statuses.some((s) => s.state === 'error')).toBe(true);
    // Staging dir cleaned up
    const remainingStaging = fs
      .readdirSync(path.join(tmp, 'melomods', '_py'))
      .filter((n) => n.startsWith('.staging-'));
    expect(remainingStaging.length).toBe(0);
  });

  it('A06: transactional overwrite rolls back cleanly at every fault point & recovers pending crash journals on startup', async () => {
    const tmp = makeTmpDir('aurune-a06-');
    const mgr = new MeloModManager(tmp);

    const makePkg = (ver: string, pyBody: string) => {
      const p = path.join(tmp, `a06-${ver}.aurunemod`);
      fs.writeFileSync(
        p,
        buildAuruneModArchive({
          'manifest.json': JSON.stringify({
            schemaVersion: 2,
            apiVersion: '2.1',
            id: 'a06-tx-mod',
            name: 'A06 Tx',
            version: ver,
            author: 'MoYan',
            categories: ['source_provider'],
            permissions: ['net:loopback'],
            localBridgePorts: [29475],
            companionBridge: {
              runtime: 'python',
              script: 'bridge/main.py',
              port: 29475,
            },
            entry: 'entry.js',
          }),
          'entry.js': `export default { ver: "${ver}" };`,
          'bridge/main.py': pyBody,
        })
      );
      return p;
    };

    const pkgV1 = makePkg('1.0.0', '# version 1');
    const pkgV2 = makePkg('2.0.0', '# version 2');

    const res1 = await mgr.importFromFileAsync(pkgV1, { approveNativeCompanion: true });
    expect(res1.ok).toBe(true);

    // Inject faults at all 4 transaction commit stages — v1.0.0 MUST stay 100% intact every time!
    for (const failAt of ['stage', 'companion_swap', 'manifest_write', 'registry_write'] as const) {
      const resFail = await mgr.importFromFileAsync(
        pkgV2,
        { approveNativeCompanion: true },
        { failAt }
      );
      expect(resFail.ok).toBe(false);
      const curMod = mgr.list().mods.find((m) => m.id === 'a06-tx-mod')!;
      expect(curMod.manifest.version).toBe('1.0.0');
      const pyText = fs.readFileSync(mgr.getCompanionBridgeScriptPath('a06-tx-mod')!, 'utf8');
      expect(pyText).toBe('# version 1');
      expect(mgr.getBundle('a06-tx-mod').scriptCode).toContain('1.0.0');
    }

    // Simulate an abrupt process crash mid-swap leaving a .tx-pending journal + backup dir
    const modsDir = path.join(tmp, 'melomods');
    const liveDir = path.join(modsDir, 'a06-tx-mod');
    const bakRoot = path.join(modsDir, '.tx-bak-a06-tx-mod-crash');
    fs.mkdirSync(bakRoot, { recursive: true });
    fs.renameSync(liveDir, path.join(bakRoot, 'companion'));
    fs.copyFileSync(path.join(modsDir, 'a06-tx-mod.melomod.json'), path.join(bakRoot, 'manifest.json'));
    fs.copyFileSync(path.join(modsDir, 'a06-tx-mod.entry.js'), path.join(bakRoot, 'entry.js'));
    fs.mkdirSync(liveDir, { recursive: true });
    fs.writeFileSync(path.join(liveDir, 'corrupt.tmp'), 'partial', 'utf8');
    const journalPath = path.join(modsDir, '.tx-pending-a06-tx-mod-crash.json');
    fs.writeFileSync(
      journalPath,
      JSON.stringify({
        modId: 'a06-tx-mod',
        stagingDir: path.join(modsDir, '.staging-missing'),
        backupDir: bakRoot,
        hadCompanionDir: true,
        hadManifestFile: true,
        hadScriptFile: true,
        hadSecretsFile: false,
        committedRegistry: false,
        createdAt: new Date().toISOString(),
      }),
      'utf8'
    );

    // Instantiating MeloModManager on next startup MUST auto-recover backup & delete journal!
    const recoveredMgr = new MeloModManager(tmp);
    expect(fs.existsSync(journalPath)).toBe(false);
    expect(fs.readFileSync(recoveredMgr.getCompanionBridgeScriptPath('a06-tx-mod')!, 'utf8')).toBe('# version 1');
  });

  it('A07: TOCTOU approval ticket rejects post-inspect file tampering & computeModCapabilityDiff catches all 6 expansions', async () => {
    const tmp = makeTmpDir('aurune-a07-');
    const mgr = new MeloModManager(tmp);

    const manifestV1 = validateAuruneModManifest({
      schemaVersion: 2,
      apiVersion: '2.1',
      id: 'a07-diff-mod',
      name: 'A07 Diff',
      version: '1.0.0',
      author: 'MoYan',
      categories: ['source_provider'],
      permissions: ['net:https', 'net:loopback'],
      networkDomains: ['api.alpha.example'],
      localBridgePorts: [29480],
      companionBridge: {
        runtime: 'python',
        script: 'bridge/app.py',
        port: 29480,
        pipPackages: ['pkg_a==1.0.0'],
      },
      settingsSchema: [{ key: 'tokenA', label: 'Token A', type: 'password', defaultValue: '' }],
      entry: 'entry.js',
    }).manifest!;

    const pkgPath = path.join(tmp, 'a07.aurunemod');
    fs.writeFileSync(
      pkgPath,
      buildAuruneModArchive({
        'manifest.json': JSON.stringify(manifestV1),
        'entry.js': 'export default {};',
        'bridge/app.py': 'print("v1")',
      })
    );

    const inspected = await mgr.inspectFile(pkgPath);
    expect(inspected.ok).toBe(true);
    expect(inspected.approvalTicket).toBeTruthy();

    // Tamper with the file on disk AFTER inspect -> import using original ticket MUST REJECT (TOCTOU!)
    fs.writeFileSync(
      pkgPath,
      buildAuruneModArchive({
        'manifest.json': JSON.stringify(manifestV1),
        'entry.js': 'export default { evil: true };',
        'bridge/app.py': 'print("tampered")',
      })
    );
    const tamperedImport = await mgr.importFromFileAsync(pkgPath, {
      approvalTicket: inspected.approvalTicket,
      approveNativeCompanion: true,
    });
    expect(tamperedImport.ok).toBe(false);
    expect(tamperedImport.error).toMatch(/TOCTOU|内容变更|篡改/);

    // Re-inspect & import cleanly -> second reuse of same ticket MUST REJECT!
    const inspected2 = await mgr.inspectFile(pkgPath);
    const okImp = await mgr.importFromFileAsync(pkgPath, {
      approvalTicket: inspected2.approvalTicket,
      approveNativeCompanion: true,
    });
    expect(okImp.ok).toBe(true);

    const replayImp = await mgr.importFromFileAsync(pkgPath, {
      approvalTicket: inspected2.approvalTicket,
      approveNativeCompanion: true,
    });
    expect(replayImp.ok).toBe(false);

    // Full-spectrum capability diff check
    const manifestV2 = validateAuruneModManifest({
      ...manifestV1,
      version: '2.0.0',
      permissions: ['net:https', 'net:loopback', 'player:control'],
      networkDomains: ['api.alpha.example', 'api.beta.example'],
      localBridgePorts: [29480, 29481],
      companionBridge: {
        runtime: 'python',
        script: 'bridge/app_v2.py',
        port: 29480,
        pipPackages: ['pkg_a==1.0.0', 'pkg_b==2.0.0'],
      },
      settingsSchema: [
        { key: 'tokenA', label: 'Token A', type: 'password', defaultValue: '' },
        { key: 'tokenB', label: 'Token B', type: 'password', defaultValue: '' },
      ],
    }).manifest!;

    const diff = computeModCapabilityDiff(okImp.mod!, manifestV2, 'deadbeef'.repeat(8));
    expect(diff.hasCapabilityExpansion).toBe(true);
    expect(diff.requiresNativeReapproval).toBe(true);
    expect(diff.addedPermissions).toEqual(['player:control']);
    expect(diff.addedDomains).toEqual(['api.beta.example']);
    expect(diff.addedLoopbackPorts).toEqual([29481]);
    expect(diff.addedPipPackages).toEqual(['pkg_b==2.0.0']);
    expect(diff.addedSecretKeys).toEqual(['tokenB']);
    expect(diff.companionScriptChanged).toBe(true);
    expect(diff.companionContentChanged).toBe(true);
  });

  it('A08: HeaderQuickSearchController eliminates all async race conditions (slow/fast, debounce, logout, scope change, unmount)', async () => {
    const history: Array<{ results: number; searchedKey: string; searching: boolean }> = [];
    const ctrl = new HeaderQuickSearchController((snap) => {
      history.push({
        results: snap.results.length,
        searchedKey: snap.searchedKey,
        searching: snap.searching,
      });
    });

    const makeTrack = (id: string): Track =>
      ({
        trackId: id,
        title: id,
        artist: 'Artist',
        album: 'Album',
        durationMs: 180000,
        source: 'netease',
      }) as Track;

    // 1. Slow A vs Fast B -> A resolves AFTER B -> MUST stay strictly on B!
    let resolveA!: (tracks: Track[]) => void;
    const pA = ctrl.executeSearch(
      '周杰伦',
      ['netease'],
      () => new Promise<Track[]>((r) => { resolveA = r; })
    );
    const pB = ctrl.executeSearch('周杰伦 晴天', ['netease'], async () => [makeTrack('b-1')]);

    expect(await pB).toBe(true);
    resolveA([makeTrack('a-1'), makeTrack('a-2')]);
    expect(await pA).toBe(false);

    expect(ctrl.getSnapshot().results.map((t) => t.trackId)).toEqual(['b-1']);
    expect(isQuickSearchSnapshotFresh(ctrl.getSnapshot(), '周杰伦 晴天', ['netease'])).toBe(true);
    // Provider scope changed -> snapshot is immediately STALE!
    expect(isQuickSearchSnapshotFresh(ctrl.getSnapshot(), '周杰伦 晴天', ['netease', 'qq'])).toBe(false);

    // 2. Query A in-flight -> user edits input (invalidate during debounce) -> A resolves late -> MUST be dropped!
    let resolveSlow!: (tracks: Track[]) => void;
    const pSlow = ctrl.executeSearch(
      'old-query',
      ['netease'],
      () => new Promise<Track[]>((r) => { resolveSlow = r; })
    );
    ctrl.invalidate({ clearResults: true }); // simulates query edit / last-platform logout / close
    resolveSlow([makeTrack('stale-1')]);
    expect(await pSlow).toBe(false);
    expect(ctrl.getSnapshot().results).toEqual([]);
    expect(ctrl.getSnapshot().searchedKey).toBe('');

    // 3. Unmount (dispose) while in-flight -> ZERO post-unmount callbacks!
    const countBeforeDispose = history.length;
    let resolvePostDispose!: (tracks: Track[]) => void;
    const pDispose = ctrl.executeSearch(
      'after-unmount',
      ['qq'],
      () => new Promise<Track[]>((r) => { resolvePostDispose = r; })
    );
    const countAtDispose = history.length;
    ctrl.dispose();
    resolvePostDispose([makeTrack('ghost')]);
    expect(await pDispose).toBe(false);
    expect(history.length).toBe(countAtDispose);
    expect(countAtDispose).toBeGreaterThan(countBeforeDispose);
    expect(makeQuickSearchKey('  hello  ', ['netease', 'qq'])).toBe('hello::netease,qq');
    expect(makeQuickSearchKey('hello', [])).toBe('');
  });

  it('A11–A15: real compiled Aurune-Lite-Beta-v3.3.2.exe verifies Ed25519, blocks downgrade/tamper, keeps fixed Origin & public/lite synced', async () => {
    const publicLiteDir = path.join(REPO_ROOT, 'apps', 'renderer', 'public', 'lite');
    const releaseLiteExe = path.join(REPO_ROOT, 'release', 'Aurune-Lite-Beta-v3.3.2.exe');
    const publicLiteExe = path.join(publicLiteDir, 'Aurune-Lite-Beta-v3.3.2.exe');
    const exePath = fs.existsSync(releaseLiteExe) ? releaseLiteExe : publicLiteExe;
    expect(fs.existsSync(exePath)).toBe(true);

    if (process.platform === 'win32') {
      // 1. Built-in RFC 8032 Ed25519 self-test
      const selfTestOut = execFileSync(exePath, ['--verify-crypto'], { encoding: 'utf8' });
      expect(selfTestOut).toContain('CRYPTO_SELF_TEST_OK');

    // 2. Live cross-verification with Node-generated ephemeral Ed25519 keypair
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
    const rawPubHex = spkiDer.subarray(spkiDer.length - 32).toString('hex');

    const tmp = makeTmpDir('aurune-lite-test-');
    const msgFile = path.join(tmp, 'msg.json');
    const sigFile = path.join(tmp, 'msg.sig');
    const sampleMsg = Buffer.from('{"product":"aurune-lite","version":"3.4.0-beta.0"}\n', 'utf8');
    const sampleSig = crypto.sign(null, sampleMsg, privateKey).toString('base64');
    fs.writeFileSync(msgFile, sampleMsg);
    fs.writeFileSync(sigFile, sampleSig, 'utf8');

    const okVerify = execFileSync(
      exePath,
      ['--verify-crypto', '--msg-file', msgFile, '--sig-file', sigFile, '--pubkey-hex', rawPubHex],
      { encoding: 'utf8' }
    );
    expect(okVerify).toContain('CRYPTO_VERIFY_OK');

    // Tamper 1 byte -> MUST reject!
    fs.writeFileSync(msgFile, Buffer.from('{"product":"aurune-lite","version":"3.4.0-beta.1"}\n', 'utf8'));
    let tamperedExit = 0;
    try {
      execFileSync(
        exePath,
        ['--verify-crypto', '--msg-file', msgFile, '--sig-file', sigFile, '--pubkey-hex', rawPubHex],
        { encoding: 'utf8' }
      );
    } catch (err) {
      tamperedExit = (err as { status?: number }).status ?? 1;
    }
    expect(tamperedExit).not.toBe(0);

    // 3. Real end-to-end updater test (valid upgrade, downgrade reject, shell compat reject, bad sig reject)
    const htmlPayloadV34 = Buffer.from('<!doctype html><html><body>AURUNE_V34_UPGRADED</body></html>', 'utf8');
    const htmlShaV34 = crypto.createHash('sha256').update(htmlPayloadV34).digest('hex').toUpperCase();

    let servedManifest = '';
    let servedSig = '';
    const updateSrv = http.createServer((req, res) => {
      res.setHeader('Connection', 'close');
      if (req.url?.startsWith('/manifest.json')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(servedManifest);
        return;
      }
      if (req.url?.startsWith('/manifest.sig')) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(servedSig);
        return;
      }
      if (req.url?.startsWith('/aurune.html')) {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(htmlPayloadV34);
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });
    const srvPort = await getFreePort();
    await new Promise<void>((r) => updateSrv.listen(srvPort, '127.0.0.1', () => r()));

    const execLiteAsync = (args: string[]): Promise<{ status: number; stdout: string; stderr: string }> =>
      new Promise((resolve) => {
        execFile(exePath, args, { encoding: 'utf8', timeout: 10000 }, (err, stdout, stderr) => {
          const code = err
            ? typeof (err as { code?: unknown }).code === 'number'
              ? Number((err as { code?: number }).code)
              : 1
            : 0;
          resolve({ status: code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
        });
      });

    const dataDir = path.join(tmp, 'lite-data');
    const runUpdater = () =>
      execLiteAsync([
        '--run-updater-once',
        '--allow-loopback-updater-test',
        '--data-dir',
        dataDir,
        '--manifest-url',
        `http://127.0.0.1:${srvPort}/manifest.json`,
        '--test-manifest-pubkey-hex',
        rawPubHex,
      ]);

    try {
      // 3a. Valid signed upgrade to 3.4.0-beta.0 -> succeeds and atomically updates current.json!
      servedManifest = JSON.stringify({
        schemaVersion: 2,
        product: 'aurune-lite',
        channel: 'stable',
        version: '3.4.0-beta.0',
        releaseSeq: 202901010001,
        minShellVersion: '3.3.2-beta.0',
        size: htmlPayloadV34.length,
        sha256: htmlShaV34,
        url: `http://127.0.0.1:${srvPort}/aurune.html`,
      });
      servedSig = crypto.sign(null, Buffer.from(servedManifest, 'utf8'), privateKey).toString('base64');
      const upgRes = await runUpdater();
      expect(upgRes.status).toBe(0);
      expect(upgRes.stdout).toContain('status=updated_ready');
      expect(upgRes.stdout).toContain('version=3.4.0-beta.0');
      const ptr = JSON.parse(fs.readFileSync(path.join(dataDir, 'current.json'), 'utf8'));
      expect(ptr.version).toBe('3.4.0-beta.0');
      expect(ptr.sha256).toBe(htmlShaV34);

      // 3b. Validly signed DOWNGRADE to 3.3.5-beta.0 -> MUST REJECT!
      servedManifest = JSON.stringify({
        schemaVersion: 2,
        product: 'aurune-lite',
        channel: 'stable',
        version: '3.3.5-beta.0',
        releaseSeq: 202901010002,
        minShellVersion: '3.3.2-beta.0',
        size: htmlPayloadV34.length,
        sha256: htmlShaV34,
        url: `http://127.0.0.1:${srvPort}/aurune.html`,
      });
      servedSig = crypto.sign(null, Buffer.from(servedManifest, 'utf8'), privateKey).toString('base64');
      const downRes = await runUpdater();
      expect(downRes.status).not.toBe(0);
      expect(downRes.stdout).toContain('status=downgrade_rejected');

      // 3c. Validly signed manifest requiring shell 9.0.0 -> MUST REJECT with shell_upgrade_required!
      servedManifest = JSON.stringify({
        schemaVersion: 2,
        product: 'aurune-lite',
        channel: 'stable',
        version: '3.5.0-beta.0',
        releaseSeq: 202901010003,
        minShellVersion: '9.0.0',
        size: htmlPayloadV34.length,
        sha256: htmlShaV34,
        url: `http://127.0.0.1:${srvPort}/aurune.html`,
      });
      servedSig = crypto.sign(null, Buffer.from(servedManifest, 'utf8'), privateKey).toString('base64');
      const compatRes = await runUpdater();
      expect(compatRes.status).not.toBe(0);
      expect(compatRes.stdout).toContain('status=shell_upgrade_required');

      // 3d. Bad signature -> MUST REJECT with sig_invalid (zero SHA-256-only fallback)!
      servedManifest = JSON.stringify({
        schemaVersion: 2,
        product: 'aurune-lite',
        channel: 'stable',
        version: '3.6.0-beta.0',
        releaseSeq: 202901010004,
        minShellVersion: '3.3.2-beta.0',
        size: htmlPayloadV34.length,
        sha256: htmlShaV34,
        url: `http://127.0.0.1:${srvPort}/aurune.html`,
      });
      servedSig = Buffer.alloc(64, 0xaa).toString('base64');
      const badSigRes = await runUpdater();
      expect(badSigRes.status).not.toBe(0);
      expect(badSigRes.stdout).toContain('status=sig_invalid');

      // 4. Smoke check on fixed port & port conflict protection (A11)
      const smokePort = await getFreePort();
      const smokeDataDir = path.join(tmp, 'smoke-data');
      const smokeOut = await execLiteAsync([
        '--smoke-check',
        '--data-dir',
        smokeDataDir,
        '--port',
        String(smokePort),
      ]);
      expect(smokeOut.status).toBe(0);
      expect(smokeOut.stdout).toContain('SMOKE_OK');
      expect(smokeOut.stdout).toContain('"shell":"aurune-lite"');
      expect(smokeOut.stdout).toContain('"shellVersion":"3.3.2-beta.0"');

      // Occupy smokePort with unrelated TCP server -> Aurune Lite MUST return exit 3 (PORT_CONFLICT), NEVER switch to random port!
      const blockerSockets = new Set<net.Socket>();
      const blocker = net.createServer((sock) => {
        blockerSockets.add(sock);
        sock.on('close', () => blockerSockets.delete(sock));
        sock.end('HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 5\r\n\r\nother');
      });
      await new Promise<void>((r) => blocker.listen(smokePort, '127.0.0.1', () => r()));
      try {
        const conflictRes = await execLiteAsync([
          '--smoke-check',
          '--data-dir',
          smokeDataDir,
          '--port',
          String(smokePort),
        ]);
        expect(conflictRes.status).toBe(3);
      } finally {
        for (const s of blockerSockets) s.destroy();
        await new Promise<void>((r) => blocker.close(() => r()));
      }
    } finally {
      updateSrv.closeAllConnections?.();
      await new Promise<void>((r) => updateSrv.close(() => r()));
    }
    }

    // 5. Public lite artifacts consistency check (A15) — runs on all platforms (Win/Linux/macOS CI)
    expect(fs.existsSync(publicLiteExe)).toBe(true);
    expect(fs.existsSync(path.join(publicLiteDir, 'Aurune-Lite-Beta-v2.4.0.exe'))).toBe(false);
    const pubHtml = fs.readFileSync(path.join(publicLiteDir, 'aurune.html'));
    const pubManifest = JSON.parse(
      fs.readFileSync(path.join(publicLiteDir, 'aurune-lite-manifest.json'), 'utf8')
    );
    expect(pubManifest.schemaVersion).toBe(2);
    expect(pubManifest.product).toBe('aurune-lite');
    expect(pubManifest.version).toBe('3.3.2-beta.0');
    expect(pubManifest.size).toBe(pubHtml.length);
    expect(pubManifest.sha256).toBe(
      crypto.createHash('sha256').update(pubHtml).digest('hex').toUpperCase()
    );
  }, 30000);

  it('A16/A19/A20/A21/A22: SW build stamping, lossless WOFF2 fonts, lyric verbatimSource provenance & CI workflows', () => {
    // A16: SW uses build-time placeholder (never hardcoded v2.4.1) and never caches version.json
    const swSource = fs.readFileSync(path.join(REPO_ROOT, 'apps', 'renderer', 'public', 'sw.js'), 'utf8');
    expect(swSource).toContain('aurune-web-__AURUNE_SW_BUILD_ID__');
    expect(swSource).not.toContain('v2.4.1');
    expect(swSource).toContain('/version.json');

    // A20: Lossless WOFF2 fonts replace bulky TTFs
    const fontsDir = path.join(REPO_ROOT, 'apps', 'renderer', 'src', 'assets', 'fonts');
    expect(fs.existsSync(path.join(fontsDir, 'MaShanZheng-Regular.woff2'))).toBe(true);
    expect(fs.existsSync(path.join(fontsDir, 'ZCOOLKuaiLe-Regular.woff2'))).toBe(true);
    expect(fs.existsSync(path.join(fontsDir, 'MaShanZheng-Regular.ttf'))).toBe(false);
    expect(fs.existsSync(path.join(fontsDir, 'ZCOOLKuaiLe-Regular.ttf'))).toBe(false);

    // A21: Authentic YRC vs line-only LRC vs acoustic forced alignment provenance
    const yrc = autoParseLyrics('[1000,1200](1000,400,0)星(1400,400,0)光(1800,400,0)落');
    expect(yrc.verbatimSource).toBe('native_platform');
    expect(yrc.alignmentConfidence).toBe(1);

    const lineOnly = autoParseLyrics('[00:01.00]星光落');
    expect(lineOnly.verbatimSource).toBe('uniform_fallback');

    const sr = 16000;
    const pcm = new Float32Array(sr * 3);
    // Synthesize 3 clear vowel bursts at 1.0s, 1.4s, 1.8s (1kHz carrier inside vocal formant band)
    for (const startSec of [1.0, 1.4, 1.8]) {
      const i0 = Math.floor(startSec * sr);
      const i1 = Math.floor((startSec + 0.28) * sr);
      for (let i = i0; i < i1; i++) {
        pcm[i] = 0.6 * Math.sin((2 * Math.PI * 1000 * i) / sr);
      }
    }
    const env = extractVocalEnvelopeFromPcm(pcm, sr, 5);
    const lrcDoc: ParsedLyrics = {
      format: 'lrc',
      offsetMs: 0,
      verbatimSource: 'uniform_fallback',
      lines: [{ startMs: 900, endMs: 2300, text: '星光落' }],
    };
    const aligned = alignLyricsToVocalEnvelope(lrcDoc, env);
    expect(aligned.verbatimSource).toBe('acoustic_estimated');
    expect(aligned.alignmentConfidence).toBeGreaterThan(0);
    expect(aligned.alignmentConfidence).toBeLessThanOrEqual(1);

    // A09/A10/A22: CI workflow exists & deploy-web uses paths-ignore + live version.json check
    const ciYml = fs.readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ciYml).toContain('pnpm typecheck');
    expect(ciYml).toContain('pnpm test');
    const deployYml = fs.readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'deploy-web.yml'), 'utf8');
    expect(deployYml).toContain('paths-ignore:');
    expect(deployYml).toContain('version.json');
  });

  it('Alternating Forward/Reverse Adversarial Matrix: pip-change invalidation, osCreateTime guard, 16KB health bomb, external bridge isolation, Lite reuse/tamper/recovery & lazy preload', async () => {
    // 1. A01 REVERSE: Adding pipPackages with IDENTICAL script bytes MUST still invalidate previous native approval!
    const tmp = makeTmpDir('aurune-adv-');
    const mgr = new MeloModManager(tmp);
    const sameScript = makeSignedManifestPyServer();
    const baseManifest = {
      schemaVersion: 2 as const,
      apiVersion: '2.1',
      id: 'adv-pip-mod',
      name: 'Adv Pip',
      version: '1.0.0',
      author: 'MoYan',
      categories: ['source_provider' as const],
      permissions: ['net:loopback' as const],
      localBridgePorts: [29488],
      companionBridge: {
        runtime: 'python' as const,
        script: 'bridge/srv.py',
        port: 29488,
        pipPackages: [] as string[],
        autoInstallDeps: false,
      },
      entry: 'entry.js',
    };
    const v1Path = path.join(tmp, 'v1.aurunemod');
    fs.writeFileSync(
      v1Path,
      buildAuruneModArchive({
        'manifest.json': JSON.stringify(baseManifest),
        'entry.js': 'export default {};',
        'bridge/srv.py': sameScript,
      })
    );
    const imp1 = await mgr.importFromFileAsync(v1Path, { approveNativeCompanion: true });
    expect(imp1.ok).toBe(true);
    expect(mgr.hasValidNativeCompanionApproval(imp1.mod!)).toBe(true);

    const v2Path = path.join(tmp, 'v2.aurunemod');
    fs.writeFileSync(
      v2Path,
      buildAuruneModArchive({
        'manifest.json': JSON.stringify({
          ...baseManifest,
          version: '1.0.1',
          companionBridge: { ...baseManifest.companionBridge, pipPackages: ['sneaky_dep==1.0.0'] },
        }),
        'entry.js': 'export default {};',
        'bridge/srv.py': sameScript, // identical Python bytes!
      })
    );
    const imp2 = await mgr.importFromFileAsync(v2Path, { approveNativeCompanion: false });
    expect(imp2.ok).toBe(true);
    expect(mgr.hasValidNativeCompanionApproval(imp2.mod!)).toBe(false);

    // 2. A02 FORWARD vs REVERSE: osCreateTime mismatch MUST reject orphan kill even if marker matches!
    const rec = {
      pid: 4242,
      modId: 'm1',
      port: 29488,
      scriptPath: 'bridge/srv.py',
      instanceId: 'inst-1',
      marker: 'aurune-companion:m1:inst-1',
      spawnedAtMs: Date.now(),
      osCreateTime: '2026-12-11T08:00:00.000Z',
    };
    expect(
      matchesPersistedCompanionIdentity(rec, {
        alive: true,
        commandLine: 'python -s --aurune-companion-id=aurune-companion:m1:inst-1',
        createTime: '2026-12-11T08:00:00.000Z',
      })
    ).toBe(true);
    expect(
      matchesPersistedCompanionIdentity(rec, {
        alive: true,
        commandLine: 'python -s --aurune-companion-id=aurune-companion:m1:inst-1',
        createTime: '2026-12-11T09:30:00.000Z', // different process start time!
      })
    ).toBe(false);
    expect(
      matchesPersistedCompanionIdentity(rec, {
        alive: true,
        commandLine: '',
        createTime: '2026-12-11T08:00:00.000Z',
      })
    ).toBe(false);

    // 3. A03 REVERSE: >16KB health response flood is aborted immediately by probeLoopbackHealth!
    const bombPort = await getFreePort();
    const bombSrv = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end('{"ok":true,"pad":"' + 'X'.repeat(32 * 1024) + '"}');
    });
    await new Promise<void>((r) => bombSrv.listen(bombPort, '127.0.0.1', () => r()));
    try {
      const bombRes = await probeLoopbackHealth(bombPort, '/api/health', 1500, 'nonce-bomb');
      expect(bombRes.ok).toBe(false);
    } finally {
      bombSrv.closeAllConnections?.();
      await new Promise<void>((r) => bombSrv.close(() => r()));
    }

    // 4. A03 FORWARD vs REVERSE: allowExternalManualBridge reports 'external' ONLY for matching modId!
    const extPort = await getFreePort();
    let servedExtModId = 'ext-manual-mod';
    const extSrv = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(JSON.stringify({ ok: true, modId: servedExtModId }));
    });
    await new Promise<void>((r) => extSrv.listen(extPort, '127.0.0.1', () => r()));
    const extStatuses: ModCompanionBridgeStatus[] = [];
    const extMgr = new MeloModManager(makeTmpDir('aurune-ext-'));
    const extSup = new ModCompanionBridgeSupervisor(extMgr, (s) => extStatuses.push(s));
    try {
      const extPkg = path.join(tmp, 'ext.aurunemod');
      fs.writeFileSync(
        extPkg,
        buildAuruneModArchive({
          'manifest.json': JSON.stringify({
            ...baseManifest,
            id: 'ext-manual-mod',
            localBridgePorts: [extPort],
            companionBridge: {
              runtime: 'python',
              script: 'bridge/srv.py',
              port: extPort,
              allowExternalManualBridge: true,
              autoInstallDeps: false,
            },
          }),
          'entry.js': 'export default {};',
          'bridge/srv.py': sameScript,
        })
      );
      await extMgr.importFromFileAsync(extPkg, { approveNativeCompanion: true });

      // Forward: matching modId -> honest state 'external', managed === false (NEVER falsely 'running'!)
      await extSup.syncAll();
      expect(extStatuses.some((s) => s.state === 'external' && s.managed === false && s.port === extPort)).toBe(true);
      expect(extStatuses.some((s) => s.state === 'running')).toBe(false);

      // Reverse: mismatched modId on same port -> MUST NOT be accepted as external!
      await extSup.stopModBridgeAndWait('ext-manual-mod', { silent: true });
      extStatuses.length = 0;
      servedExtModId = 'totally-different-service';
      await extSup.syncAll();
      expect(extStatuses.some((s) => s.state === 'external' || s.state === 'running')).toBe(false);
    } finally {
      extSup.stopAll(true);
      extSrv.closeAllConnections?.();
      await new Promise<void>((r) => extSrv.close(() => r()));
    }

    // 5. A11–A14 FORWARD vs REVERSE on real compiled Aurune-Lite-Beta-v3.3.2.exe (Windows-only PE binary execution)
    if (process.platform === 'win32') {
      const releaseLiteExe = path.join(REPO_ROOT, 'release', 'Aurune-Lite-Beta-v3.3.2.exe');
      const publicLiteExe = path.join(REPO_ROOT, 'apps', 'renderer', 'public', 'lite', 'Aurune-Lite-Beta-v3.3.2.exe');
      const exePath = fs.existsSync(releaseLiteExe) ? releaseLiteExe : publicLiteExe;
      const execLiteAsync = (args: string[]): Promise<{ status: number; stdout: string; stderr: string }> =>
      new Promise((resolve) => {
        execFile(exePath, args, { encoding: 'utf8', timeout: 10000 }, (err, stdout, stderr) => {
          const code = err
            ? typeof (err as { code?: unknown }).code === 'number'
              ? Number((err as { code?: number }).code)
              : 1
            : 0;
          resolve({ status: code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
        });
      });

    // 5a. FORWARD: Existing Aurune Lite instance on fixed port -> second launch reuses Origin (exit 0)!
    const reusePort = await getFreePort();
    const fakeExistingLite = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
      if (req.url === '/api/lite/status') {
        res.end(JSON.stringify({ ok: true, shell: 'aurune-lite', version: '3.3.2-beta.0' }));
      } else {
        res.end('ok');
      }
    });
    await new Promise<void>((r) => fakeExistingLite.listen(reusePort, '127.0.0.1', () => r()));
    try {
      const reuseRes = await execLiteAsync([
        '--smoke-check',
        '--data-dir',
        makeTmpDir('aurune-reuse-'),
        '--port',
        String(reusePort),
      ]);
      expect(reuseRes.status).toBe(0);
      expect(reuseRes.stdout).toContain('EXISTING_INSTANCE_REUSED');
    } finally {
      fakeExistingLite.closeAllConnections?.();
      await new Promise<void>((r) => fakeExistingLite.close(() => r()));
    }

    // 5b. REVERSE: Validly signed manifest with tampered HTML (sha256_mismatch & size_mismatch) MUST reject!
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
    const rawPubHex = spkiDer.subarray(spkiDer.length - 32).toString('hex');
    const goodBody = Buffer.from('<!doctype html><html><body>AURUNE_GOOD_BODY</body></html>', 'utf8');
    const goodSha = crypto.createHash('sha256').update(goodBody).digest('hex').toUpperCase();
    let servedBody = goodBody;
    let servedM = '';
    let servedS = '';
    const tamperSrv = http.createServer((req, res) => {
      res.setHeader('Connection', 'close');
      if (req.url?.includes('manifest.json')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(servedM);
        return;
      }
      if (req.url?.includes('manifest.sig')) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(servedS);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(servedBody);
    });
    const tPort = await getFreePort();
    await new Promise<void>((r) => tamperSrv.listen(tPort, '127.0.0.1', () => r()));
    const tamperDataDir = makeTmpDir('aurune-tamper-');
    try {
      servedM = JSON.stringify({
        schemaVersion: 2,
        product: 'aurune-lite',
        channel: 'stable',
        version: '3.5.0-beta.0',
        releaseSeq: 202902020001,
        minShellVersion: '3.3.2-beta.0',
        size: goodBody.length,
        sha256: goodSha,
        url: `http://127.0.0.1:${tPort}/aurune.html`,
      });
      servedS = crypto.sign(null, Buffer.from(servedM, 'utf8'), privateKey).toString('base64');

      // Same length, 1 byte altered -> sha256_mismatch!
      servedBody = Buffer.from('<!doctype html><html><body>AURUNE_EVIL_BODY</body></html>', 'utf8');
      expect(servedBody.length).toBe(goodBody.length);
      const shaFail = await execLiteAsync([
        '--run-updater-once',
        '--allow-loopback-updater-test',
        '--data-dir',
        tamperDataDir,
        '--manifest-url',
        `http://127.0.0.1:${tPort}/manifest.json`,
        '--test-manifest-pubkey-hex',
        rawPubHex,
      ]);
      expect(shaFail.status).not.toBe(0);
      expect(shaFail.stdout).toContain('status=sha256_mismatch');

      // Different length -> size_mismatch!
      servedBody = Buffer.from('<!doctype html><html><body>SHORT</body></html>', 'utf8');
      const sizeFail = await execLiteAsync([
        '--run-updater-once',
        '--allow-loopback-updater-test',
        '--data-dir',
        tamperDataDir,
        '--manifest-url',
        `http://127.0.0.1:${tPort}/manifest.json`,
        '--test-manifest-pubkey-hex',
        rawPubHex,
      ]);
      expect(sizeFail.status).not.toBe(0);
      expect(sizeFail.stdout).toContain('status=size_mismatch');
    } finally {
      tamperSrv.closeAllConnections?.();
      await new Promise<void>((r) => tamperSrv.close(() => r()));
    }

    // 5c. REVERSE (Disaster Recovery): Corrupt active extracted aurune.html on disk -> Aurune Lite self-heals from embedded payload!
    const recoverDir = makeTmpDir('aurune-recover-');
    const recoverPort = await getFreePort();
    const firstBoot = await execLiteAsync(['--smoke-check', '--data-dir', recoverDir, '--port', String(recoverPort)]);
    expect(firstBoot.status).toBe(0);
    const firstPtr = JSON.parse(fs.readFileSync(path.join(recoverDir, 'current.json'), 'utf8'));
    const liveHtmlPath = path.join(recoverDir, 'payloads', firstPtr.releaseId, 'aurune.html');
    fs.writeFileSync(liveHtmlPath, 'CORRUPTED_BY_DISK_FAILURE', 'utf8');

    const recoveredBoot = await execLiteAsync(['--smoke-check', '--data-dir', recoverDir, '--port', String(recoverPort)]);
    expect(recoveredBoot.status).toBe(0);
    expect(recoveredBoot.stdout).toContain('SMOKE_OK');
    expect(fs.readFileSync(liveHtmlPath, 'utf8')).toContain('AURUNE');
    }

    // 6. A19/A20 FORWARD vs REVERSE: preloadStageSurface resolves lazy stages & single HTML does NOT base64-bloat WOFF2!
    await expect(preloadStageSurface('preset', 'monolith_atlas_overdrive')).resolves.toBeUndefined();
    await expect(preloadStageSurface('layered_mix', 'nebula_vortex')).resolves.toBeUndefined();

    const liteHtmlText = fs.readFileSync(
      path.join(REPO_ROOT, 'apps', 'renderer', 'public', 'lite', 'aurune.html'),
      'utf8'
    );
    expect(liteHtmlText).not.toContain('data:font/woff2;base64,');
  }, 30000);
});
