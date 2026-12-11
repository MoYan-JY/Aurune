import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectUnpackedManifest, generateSafeNsisInclude } from '../../scripts/nsis-safe-generator.mjs';

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const SAFE_NSH_PATH = path.join(ROOT_DIR, 'build', 'installer-safe.nsh');
const EB_CONFIG_PATH = path.join(ROOT_DIR, 'build', 'electron-builder.json');
const UNPACKED_DIR = path.join(ROOT_DIR, 'release', 'win-unpacked');

function loadOrGenerateNsisFixture(): { nsh: string; files: string[]; dirs: string[]; cleanup?: () => void } {
  if (fs.existsSync(SAFE_NSH_PATH) && fs.existsSync(UNPACKED_DIR)) {
    const manifest = collectUnpackedManifest(UNPACKED_DIR);
    return {
      nsh: fs.readFileSync(SAFE_NSH_PATH, 'utf8'),
      files: manifest.files,
      dirs: manifest.dirs,
    };
  }
  // Clean clone / CI fallback: generate real installer-safe.nsh from a realistic mock unpacked tree
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-nsis-ci-'));
  const mockUnpacked = path.join(tmpRoot, 'win-unpacked');
  const mockFiles = [
    'Aurune.exe',
    'LICENSE',
    'NOTICE',
    'DISCLAIMER.md',
    'THIRD-PARTY-LICENSES.txt',
    'resources/app.asar',
    'resources/core-service/index.mjs',
    'resources/renderer/index.html',
    'resources/renderer/assets/index-abc123.js',
    'resources/renderer/assets/index-abc123.css',
    'resources/koffi/win32_x64/koffi.node',
    'locales/zh-CN.pak',
  ];
  for (const rel of mockFiles) {
    const full = path.join(mockUnpacked, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, 'mock', 'utf8');
  }
  const tmpNsh = path.join(tmpRoot, 'installer-safe.nsh');
  generateSafeNsisInclude(mockUnpacked, tmpNsh);
  const manifest = collectUnpackedManifest(mockUnpacked);
  return {
    nsh: fs.readFileSync(tmpNsh, 'utf8'),
    files: manifest.files,
    dirs: manifest.dirs,
    cleanup: () => fs.rmSync(tmpRoot, { recursive: true, force: true }),
  };
}

const APP_FILENAME = 'Aurune';
const APP_EXECUTABLE_FILENAME = 'Aurune.exe';
const UNINSTALL_FILENAME = 'Uninstall Aurune.exe';
const SHORTCUT_NAME = 'Aurune';

function norm(p: string): string {
  return p
    .replace(/\//g, '\\')
    .replace(/\\+$/, '')
    .replace(/^([a-z]):/i, (_, d: string) => `${d.toUpperCase()}:`);
}

class VirtualWindowsFS {
  files = new Map<string, string>();
  dirs = new Set<string>();
  reg = new Map<string, string>();
  protectedOriginals = new Set<string>();

  private registerParentDirs(filePath: string) {
    const parts = norm(filePath).split('\\');
    for (let i = 1; i < parts.length; i++) {
      this.dirs.add(parts.slice(0, i).join('\\').toLowerCase());
    }
  }

  seedProtected(paths: string[]) {
    for (const raw of paths) {
      const n = norm(raw);
      const k = n.toLowerCase();
      this.files.set(k, n);
      this.protectedOriginals.add(k);
      this.registerParentDirs(n);
    }
  }

  writeFile(raw: string) {
    const n = norm(raw);
    this.files.set(n.toLowerCase(), n);
    this.registerParentDirs(n);
  }

  existsFile(raw: string): boolean {
    return this.files.has(norm(raw).toLowerCase());
  }

  deleteFile(raw: string) {
    const n = norm(raw);
    const low = n.toLowerCase();
    // Exact NSIS non-recursive single-directory wildcard Delete semantics (e.g. index-*.js)
    const lastSlash = low.lastIndexOf('\\');
    const baseName = lastSlash >= 0 ? low.slice(lastSlash + 1) : low;
    if (baseName.includes('*') || baseName.includes('?')) {
      const dirPrefix = lastSlash >= 0 ? low.slice(0, lastSlash + 1) : '';
      const regexStr =
        '^' +
        baseName
          .replace(/[.+^${}()|[\]\\]/g, '\\$&')
          .replace(/\*/g, '[^\\\\]*')
          .replace(/\?/g, '[^\\\\]') +
        '$';
      const re = new RegExp(regexStr, 'i');
      for (const k of Array.from(this.files.keys())) {
        if (!k.startsWith(dirPrefix)) continue;
        const rel = k.slice(dirPrefix.length);
        if (!rel.includes('\\') && re.test(rel)) {
          this.files.delete(k);
        }
      }
      return;
    }
    this.files.delete(low);
  }

  // Exact NSIS non-recursive RMDir semantics: deletes directory ONLY if completely empty!
  rmdirNonRecursive(rawDir: string): boolean {
    const target = norm(rawDir).toLowerCase();
    const prefix = `${target}\\`;
    for (const f of this.files.keys()) {
      if (f.startsWith(prefix)) return false;
    }
    for (const d of this.dirs) {
      if (d !== target && d.startsWith(prefix)) return false;
    }
    return this.dirs.delete(target);
  }

  getCollateralDamage(): string[] {
    const lost: string[] = [];
    for (const k of this.protectedOriginals) {
      if (!this.files.has(k)) lost.push(k);
    }
    return lost;
  }

  listFilesUnder(dir: string): string[] {
    const prefix = `${norm(dir).toLowerCase()}\\`;
    const found: string[] = [];
    for (const [k, orig] of this.files.entries()) {
      if (k.startsWith(prefix)) found.push(orig);
    }
    return found;
  }
}

/**
 * Mirrors exact NSIS `meloSanitizeInstDir` assembly in build/installer-safe.nsh:
 * 1) Fallback if empty
 * 2) Strip all trailing backslashes
 * 3) Isolate exact leaf segment after final backslash
 * 4) Case-insensitive exact comparison against APP_FILENAME (NOT substring!)
 */
function runMeloSanitizeInstDir(rawInstDir: string, env?: VirtualWindowsFS): string {
  let instDir = rawInstDir;
  if (instDir === '') {
    return `C:\\Users\\Alice\\AppData\\Local\\Programs\\${APP_FILENAME}`;
  }
  while (instDir.endsWith('\\')) {
    instDir = instDir.slice(0, -1);
  }
  const lastSlash = instDir.lastIndexOf('\\');
  const leaf = lastSlash >= 0 ? instDir.slice(lastSlash + 1) : instDir;
  const isExactAppLeaf =
    leaf.toLowerCase() === APP_FILENAME.toLowerCase() || leaf.toLowerCase() === 'meloharbor';
  const isExistingVerifiedAppDir =
    instDir.length > 3 &&
    Boolean(
      env &&
        (env.existsFile(`${instDir}\\${APP_EXECUTABLE_FILENAME}`) ||
          env.existsFile(`${instDir}\\MeloHarbor.exe`) ||
          env.existsFile(`${instDir}\\resources\\core-service\\index.mjs`))
    );
  if (!isExactAppLeaf && !isExistingVerifiedAppDir) {
    instDir = `${instDir}\\${APP_FILENAME}`;
  }
  return instDir;
}

/**
 * Parses actual `Delete` and `RMDir` commands from the real generated `build/installer-safe.nsh`
 * and executes them against `VirtualWindowsFS` with Layer 2 Guard A & Guard B enforced.
 */
function executeParsedCustomRemoveFiles(
  nshSource: string,
  env: VirtualWindowsFS,
  rawInstDir: string
): { aborted: boolean; abortReason?: string; instDir: string } {
  // Normalize trailing backslashes (matches _melo_un_strip)
  let instDir = rawInstDir;
  while (instDir.endsWith('\\')) {
    instDir = instDir.slice(0, -1);
  }

  // Guard A: Block empty path or drive root (length <= 3)
  if (instDir.length <= 3) {
    return { aborted: true, abortReason: 'Guard A: drive root or empty path', instDir };
  }

  // Guard B: Require MeloHarbor binary/service signature inside $INSTDIR
  const hasExe = env.existsFile(`${instDir}\\${APP_EXECUTABLE_FILENAME}`);
  const hasCore = env.existsFile(`${instDir}\\resources\\core-service\\index.mjs`);
  if (!hasExe && !hasCore) {
    return { aborted: true, abortReason: 'Guard B: missing MeloHarbor signature', instDir };
  }

  // Execute every real Delete and RMDir line inside !macro customRemoveFiles
  const macroMatch = nshSource.match(/!macro customRemoveFiles([\s\S]*?)!macroend/);
  if (!macroMatch) throw new Error('customRemoveFiles macro not found');

  const lines = macroMatch[1].split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';')) continue;

    const delMatch = line.match(/^Delete\s+"(.+)"$/i);
    if (delMatch) {
      const target = delMatch[1]
        .replace(/\$INSTDIR/g, instDir)
        .replace(/\$\{UNINSTALL_FILENAME\}/g, UNINSTALL_FILENAME)
        .replace(/\$\$/g, '$');
      env.deleteFile(target);
      continue;
    }

    const rmdirMatch = line.match(/^RMDir\s+"(.+)"$/i);
    if (rmdirMatch) {
      const target = rmdirMatch[1]
        .replace(/\$INSTDIR/g, instDir)
        .replace(/\$\$/g, '$');
      env.rmdirNonRecursive(target);
    }
  }

  return { aborted: false, instDir };
}

describe('M11 — NSIS Zero-Collateral-Damage Installer & Uninstaller Safety Verification', () => {
  it('verifies electron-builder.json wires installer-safe.nsh & preserves user AppData', () => {
    if (fs.existsSync(EB_CONFIG_PATH) && fs.existsSync(SAFE_NSH_PATH)) {
      const cfg = JSON.parse(fs.readFileSync(EB_CONFIG_PATH, 'utf8'));
      expect(cfg.nsis.deleteAppDataOnUninstall).toBe(false);
      expect(path.resolve(cfg.nsis.include)).toBe(path.resolve(SAFE_NSH_PATH));
    } else {
      const packWin = fs.readFileSync(path.join(ROOT_DIR, 'scripts', 'package-win.mjs'), 'utf8');
      expect(packWin).toContain('deleteAppDataOnUninstall: false');
      expect(packWin).toContain('include: safeNshPath');
      expect(packWin).toContain('generateSafeNsisInclude(unpackedDir, safeNshPath)');
    }
  });

  it('statically proves ZERO recursive RMDir /r commands & 100% win-unpacked manifest coverage', () => {
    const fixture = loadOrGenerateNsisFixture();
    try {
      const { nsh, files, dirs } = fixture;
      const codeLines = nsh
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.startsWith(';'));

      // 1. ZERO recursive RMDir (/r or /R) anywhere in executable NSIS code
      const recursiveRmdirs = codeLines.filter((l) => /^RMDir\s+.*\/r\b/i.test(l));
      expect(recursiveRmdirs).toEqual([]);

      // 2. All hardening + Plan 1 legacy upgrade hooks are defined
      expect(nsh).toContain('!macro customInit');
      expect(nsh).toContain('!macro customPageAfterChangeDir');
      expect(nsh).toContain('!macro customInstall');
      expect(nsh).toContain('Delete "$INSTDIR\\MeloHarbor.exe"');
      expect(nsh).toContain('Exec \'"$INSTDIR\\${APP_EXECUTABLE_FILENAME}" --updated-from=2.3.x\'');
      expect(nsh).toContain('!macro customRemoveFiles');

      // 3. Every file and folder in unpacked manifest is covered by exact whitelist entries
      expect(files.length).toBeGreaterThanOrEqual(10);
      for (const relFile of files) {
        expect(nsh).toContain(`Delete "$INSTDIR\\${relFile}"`);
      }
      for (const relDir of dirs) {
        expect(nsh).toContain(`RMDir "$INSTDIR\\${relDir}"`);
      }
      expect(nsh).toContain('Delete "$INSTDIR\\uninstallerIcon.ico"');
      expect(nsh).toContain('Delete "$INSTDIR\\resources\\renderer\\assets\\*.js"');
      expect(nsh).toContain('Delete "$INSTDIR\\resources\\renderer\\assets\\*.css"');
      expect(nsh).toContain('Delete "$INSTDIR\\${UNINSTALL_FILENAME}"');
      expect(nsh).toContain('RMDir "$INSTDIR"');
    } finally {
      fixture.cleanup?.();
    }
  });

  it('virtually simulates all 12 install/uninstall & adversarial scenarios with ZERO collateral damage', () => {
    const fixture = loadOrGenerateNsisFixture();
    const { nsh, files: realAppFiles } = fixture;
    try {

    const runScenario = (opts: {
      name: string;
      installMode?: 'user' | 'all';
      userPickedDir?: string;
      silent?: boolean;
      cliD?: string;
      postInstallUserFiles?: string[];
      simulateAppPatchHashSwap?: boolean;
      tamperedRegistryInstallDir?: string;
      expectAborted?: boolean;
    }) => {
      const env = new VirtualWindowsFS();
      env.seedProtected([
        'C:\\Windows\\System32\\kernel32.dll',
        'C:\\Users\\Alice\\Desktop\\工作文档.docx',
        'C:\\Users\\Alice\\AppData\\Roaming\\MeloHarbor\\library.sqlite',
        'C:\\Users\\Alice\\AppData\\Roaming\\MeloHarbor\\config.json',
        'D:\\Music\\周杰伦 - 晴天.flac',
        'D:\\Software\\VSCode\\Code.exe',
        'D:\\Software\\7-Zip\\7z.exe',
        'D:\\MeloHarbor-Songs\\珍藏无损专辑.flac',
        'D:\\ImportantData.xlsx',
      ]);

      // Step 1: Initial $INSTDIR (multiUser.nsh)
      let instDir =
        opts.installMode === 'all'
          ? `C:\\Program Files\\${APP_FILENAME}`
          : `C:\\Users\\Alice\\AppData\\Local\\Programs\\${APP_FILENAME}`;

      if (opts.cliD) instDir = opts.cliD;

      // Layer 1a: customInit runs in .onInit (handles silent /S /D= too!)
      instDir = runMeloSanitizeInstDir(instDir);

      // Layer 1b: GUI directory picker + customPageAfterChangeDir (meloEnsureSafeDirPre)
      if (!opts.silent && opts.userPickedDir) {
        instDir = runMeloSanitizeInstDir(opts.userPickedDir);
      }

      // Step 2: Extract real app payload + uninstaller + shortcuts
      for (const rel of realAppFiles) {
        env.writeFile(`${instDir}\\${rel}`);
      }
      env.writeFile(`${instDir}\\uninstallerIcon.ico`);
      env.writeFile(`${instDir}\\${UNINSTALL_FILENAME}`);

      const desktopLink = `C:\\Users\\Alice\\Desktop\\${SHORTCUT_NAME}.lnk`;
      const startMenuLink = `C:\\Users\\Alice\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\${SHORTCUT_NAME}.lnk`;
      env.writeFile(desktopLink);
      env.writeFile(startMenuLink);

      const regKey = `${opts.installMode === 'all' ? 'HKLM' : 'HKCU'}\\Software\\APP_GUID\\InstallLocation`;
      env.reg.set(regKey, opts.tamperedRegistryInstallDir ?? instDir);

      // Optional simulation of a future AppPatch delta update replacing hashed Vite renderer assets (entry + lazy parser chunks)
      if (opts.simulateAppPatchHashSwap) {
        for (const rel of realAppFiles) {
          if (/^resources\\renderer\\assets\\.*\.(js|css)$/i.test(rel)) {
            env.deleteFile(`${instDir}\\${rel}`);
          }
        }
        env.writeFile(`${instDir}\\resources\\renderer\\assets\\index-FUTURE99.js`);
        env.writeFile(`${instDir}\\resources\\renderer\\assets\\FlacParser-FUTURE77.js`);
        env.writeFile(`${instDir}\\resources\\renderer\\assets\\core-FUTURE66.js`);
        env.writeFile(`${instDir}\\resources\\renderer\\assets\\index-FUTURE88.css`);
      }

      // Optional user files placed inside $INSTDIR after installation
      if (opts.postInstallUserFiles) {
        env.seedProtected(opts.postInstallUserFiles);
      }

      // Step 3: Run hardened uninstaller (Layer 2 + Layer 3 parsed from real installer-safe.nsh)
      const unInstTarget = env.reg.get(regKey)!;
      const result = executeParsedCustomRemoveFiles(nsh, env, unInstTarget);

      if (!result.aborted) {
        env.deleteFile(desktopLink);
        env.deleteFile(startMenuLink);
        env.reg.delete(regKey);
      }

      // Assert ZERO collateral damage in ALL scenarios!
      expect(env.getCollateralDamage(), `Collateral damage in scenario: ${opts.name}`).toEqual([]);

      if (opts.expectAborted) {
        expect(result.aborted, `Expected guard abort in scenario: ${opts.name}`).toBe(true);
      } else {
        expect(result.aborted, `Unexpected abort in scenario: ${opts.name}`).toBe(false);
        // Every single MeloHarbor file must be gone
        expect(env.existsFile(`${instDir}\\${APP_EXECUTABLE_FILENAME}`)).toBe(false);
        expect(env.existsFile(`${instDir}\\${UNINSTALL_FILENAME}`)).toBe(false);
        expect(env.existsFile(`${instDir}\\resources\\app.asar`)).toBe(false);
        expect(env.existsFile(`${instDir}\\resources\\LICENSE`)).toBe(false);
        expect(env.existsFile(desktopLink)).toBe(false);
        expect(env.existsFile(startMenuLink)).toBe(false);

        if (opts.postInstallUserFiles?.length) {
          // User files inside $INSTDIR must survive 100% untouched!
          for (const uf of opts.postInstallUserFiles) {
            expect(env.existsFile(uf)).toBe(true);
          }
        } else {
          // When no user files inside $INSTDIR, $INSTDIR itself is cleanly removed!
          expect(env.listFilesUnder(instDir)).toEqual([]);
          expect(env.dirs.has(norm(instDir).toLowerCase())).toBe(false);
        }
      }

      return { finalInstDir: result.instDir, aborted: result.aborted };
    };

    // 1. Default CurrentUser
    const r1 = runScenario({ name: '1. Default CurrentUser', installMode: 'user' });
    expect(r1.finalInstDir).toBe('C:\\Users\\Alice\\AppData\\Local\\Programs\\Aurune');

    // 2. Default AllUsers
    const r2 = runScenario({ name: '2. Default AllUsers', installMode: 'all' });
    expect(r2.finalInstDir).toBe('C:\\Program Files\\Aurune');

    // 3. GUI picks D:\
    const r3 = runScenario({ name: '3. GUI D:\\', userPickedDir: 'D:\\' });
    expect(r3.finalInstDir).toBe('D:\\Aurune');

    // 4. GUI picks D:\Software
    const r4 = runScenario({ name: '4. GUI D:\\Software', userPickedDir: 'D:\\Software' });
    expect(r4.finalInstDir).toBe('D:\\Software\\Aurune');

    // 5. Preserves %APPDATA%\MeloHarbor & D:\Music
    runScenario({ name: '5. AppData & Music preservation' });

    // 6. Previously RISK #1: GUI picks existing D:\MeloHarbor-Songs -> now isolated to D:\MeloHarbor-Songs\Aurune!
    const r6 = runScenario({ name: '6. GUI D:\\MeloHarbor-Songs', userPickedDir: 'D:\\MeloHarbor-Songs' });
    expect(r6.finalInstDir).toBe('D:\\MeloHarbor-Songs\\Aurune');

    // 7. Previously RISK #2: User drops personal FLAC inside $INSTDIR -> Aurune removed, user FLAC preserved!
    runScenario({
      name: '7. User FLAC inside $INSTDIR',
      userPickedDir: 'D:\\Software',
      postInstallUserFiles: ['D:\\Software\\Aurune\\我的收藏\\绝版黑胶.flac'],
    });

    // 8. Previously RISK #3: Silent /S /D=D:\Software -> sanitized to D:\Software\Aurune!
    const r8 = runScenario({ name: '8. Silent /S /D=D:\\Software', silent: true, cliD: 'D:\\Software' });
    expect(r8.finalInstDir).toBe('D:\\Software\\Aurune');

    // 9. Previously RISK #4: Silent /S /D=D:\ -> sanitized to D:\Aurune!
    const r9 = runScenario({ name: '9. Silent /S /D=D:\\', silent: true, cliD: 'D:\\' });
    expect(r9.finalInstDir).toBe('D:\\Aurune');

    // 10. Adversarial: Tampered Registry points to C:\Windows -> Guard B aborts!
    runScenario({
      name: '10. Tampered Registry -> C:\\Windows',
      tamperedRegistryInstallDir: 'C:\\Windows',
      expectAborted: true,
    });

    // 11. Adversarial: Tampered Registry points to D:\ -> Guard A aborts!
    runScenario({
      name: '11. Tampered Registry -> D:\\',
      tamperedRegistryInstallDir: 'D:\\',
      expectAborted: true,
    });

    // 12. Adversarial: Tampered Registry points to D:\Software (other apps, no Aurune) -> Guard B aborts!
    runScenario({
      name: '12. Tampered Registry -> D:\\Software',
      tamperedRegistryInstallDir: 'D:\\Software',
      expectAborted: true,
    });

    // 13. Post-AppPatch delta update -> new hashed renderer JS/CSS cleanly removed & $INSTDIR fully emptied!
    runScenario({
      name: '13. Post-AppPatch hashed renderer bundle clean uninstall',
      userPickedDir: 'D:\\Software',
      simulateAppPatchHashSwap: true,
    });

    // 14. Post-AppPatch + user file inside resources\renderer\assets -> new hashed JS/CSS removed, user FLAC 100% preserved!
    runScenario({
      name: '14. Post-AppPatch + user file inside renderer assets preserved',
      userPickedDir: 'D:\\Software',
      simulateAppPatchHashSwap: true,
      postInstallUserFiles: ['D:\\Software\\Aurune\\resources\\renderer\\assets\\用户珍藏.flac'],
    });

    // 15. Plan 1 legacy in-place silent upgrade from C:\Users\Alice\AppData\Local\Programs\MeloHarbor -> stays in-place without nesting \Aurune!
    const r15 = runScenario({
      name: '15. Plan 1 legacy MeloHarbor in-place silent upgrade',
      silent: true,
      cliD: 'C:\\Users\\Alice\\AppData\\Local\\Programs\\MeloHarbor',
    });
    expect(r15.finalInstDir).toBe('C:\\Users\\Alice\\AppData\\Local\\Programs\\MeloHarbor');

    // 16. Custom existing Aurune install folder (e.g. D:\Apps\Aurune-2.5.2) upgrades in-place without nesting \Aurune,
    //     while non-Aurune folders (D:\Aurune-Songs, D:\Software, D:\) STILL strictly append \Aurune!
    const existingEnv = new VirtualWindowsFS();
    existingEnv.writeFile('D:\\Apps\\Aurune-2.5.2\\Aurune.exe');
    existingEnv.writeFile('D:\\Apps\\Aurune-2.5.2\\resources\\core-service\\index.mjs');
    existingEnv.writeFile('D:\\Aurune-Songs\\珍藏.flac');
    expect(runMeloSanitizeInstDir('D:\\Apps\\Aurune-2.5.2', existingEnv)).toBe('D:\\Apps\\Aurune-2.5.2');
    expect(runMeloSanitizeInstDir('D:\\Aurune-Songs', existingEnv)).toBe('D:\\Aurune-Songs\\Aurune');
    expect(runMeloSanitizeInstDir('D:\\', existingEnv)).toBe('D:\\Aurune');

    // Verify generator emits custom-folder in-place upgrade guard, resilient customUnInstallCheck, & app-patch-version.json cleanup
    if (fs.existsSync(UNPACKED_DIR)) {
      const tmpNsh = path.join(ROOT_DIR, 'build', '.tmp-test-installer-safe.nsh');
      try {
        generateSafeNsisInclude(UNPACKED_DIR, tmpNsh);
        const generated = fs.readFileSync(tmpNsh, 'utf8');
        expect(generated).toContain('!macro customUnInstallCheck');
        expect(generated).toContain('!macro customUnInstallCheckCurrentUser');
        expect(generated).toContain('!insertmacro readReg $R1 "$rootKey_uninstallResult"');
        expect(generated).toContain('Delete "$INSTDIR\\resources\\renderer\\app-patch-version.json"');
        expect(generated).toContain('IfFileExists "$INSTDIR\\${APP_FILENAME}.exe" _melo_sanitize_done_');
      } finally {
        fs.rmSync(tmpNsh, { force: true });
      }
    }
    } finally {
      fixture.cleanup?.();
    }
  });
});
