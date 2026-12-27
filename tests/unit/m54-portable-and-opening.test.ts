// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { bootSplashPlugin } from '../../apps/renderer/src/boot/bootSplashPlugin';

const read = (p: string) => fs.readFileSync(path.resolve(process.cwd(), p), 'utf8');

describe('便携版 · 重复启动不影响正在运行的那一份', () => {
  it('unpacks every start into its own folder', () => {
    const portable = /\n {2}portable: \{([\s\S]*?)\n {2}\},/.exec(read('scripts/package-win.mjs'))?.[1] ?? '';
    // electron-builder only leaves out the shared folder name when this is exactly `true`
    expect(portable).toMatch(/unpackDirName: true,/);
  });

  it('restarts through the launcher, whose old folder is about to be deleted', () => {
    const src = read('apps/desktop/src/ipc/register-system-library-ipc.ts');
    const relaunch = src.slice(src.indexOf("'system:relaunch'"), src.indexOf("'system:relaunch'") + 600);
    expect(relaunch).toContain('process.env.PORTABLE_EXECUTABLE_FILE');
    expect(relaunch).toMatch(/execPath: portable/);
  });

  it('shows the name of a scene when its picture cannot be loaded', () => {
    const tile = read('apps/renderer/src/components/scene-library/SceneTile.tsx');
    expect(tile).toContain('onError={() => setPosterFailed(true)}');
    expect(tile).toContain('mh-scene-poster-empty');
  });
});

describe('启动动画', () => {
  const html = read('apps/renderer/index.html');
  const inject = async () => {
    const hook = bootSplashPlugin().transformIndexHtml as unknown as { handler: (h: string) => Promise<string> };
    return hook.handler(html);
  };

  it('is part of the page itself and starts before the application is loaded', async () => {
    const out = await inject();
    expect(out).not.toContain('BOOT_SPLASH_INJECTED_BY_VITE');
    expect(out).not.toContain('__BOOT_SPLASH_WORKER__');
    const at = out.indexOf('transferControlToOffscreen');
    expect(at).toBeGreaterThan(out.indexOf('id="mh-boot-splash"'));
    expect(at).toBeLessThan(out.indexOf('src="/src/main.tsx"'));
    const script = out.slice(out.lastIndexOf('<script>', at) + 8, out.indexOf('</script>', at));
    expect(() => new vm.Script(script)).not.toThrow();
    expect(out.length - html.length).toBeLessThan(40_000);
  });

  it('keeps the plain mark for machines that cannot draw it, and for people who prefer less motion', () => {
    expect(html).toContain('mh-splash-wordmark">AURUNE<');
    // It also steps in when the first picture takes too long; the worker has to know the same delay
    const delay = /#mh-boot-splash\.mh-staged \.mh-splash-mark \{\s*animation-delay: (\d+)ms/.exec(html)?.[1];
    expect(delay).toBe(/PLAIN_AFTER_MS = (\d+)/.exec(read('apps/renderer/src/boot/bootSplashWorker.js'))?.[1]);
    const page = read('apps/renderer/src/boot/bootSplash.js');
    expect(page).toContain('prefers-reduced-motion: reduce');
    expect(page).toMatch(/type === 'failed'\) plain\(\)/);
    expect(page).toContain('worker.onerror = plain');
  });

  it('gets on screen before the application blocks the page, and never skips a part of the story', () => {
    const worker = read('apps/renderer/src/boot/bootSplashWorker.js');
    // Handing over an empty picture comes first, the slow preparation follows in a task of its own
    expect(worker).toMatch(/openCanvas\(\);\s*setTimeout\(\(\) => guarded\(\(\) => \{\s*setup\(\);/);
    // Fonts are answered by the main process, which is busy at that moment; only the second worker may ask for one
    const setup = worker.slice(worker.indexOf('function setup()'), worker.indexOf('function draw(t, leave)'));
    expect(setup).not.toMatch(/drawText|\.font/);
    expect(worker).toMatch(/startedAt \+= lost;/);
    expect(read('apps/renderer/src/boot/bootSplash.js')).toMatch(/'held'\) postpone\(/);
  });

  it('plays on the desktop only, long enough to finish', () => {
    expect(read('apps/renderer/vite.config.ts')).toContain('bootSplashPlugin()');
    for (const other of ['web', 'android', 'single']) expect(read(`apps/renderer/vite.${other}.config.ts`)).not.toContain('bootSplashPlugin');
    const hold = Number(/splashRemainingMs = (\d+) - /.exec(read('apps/renderer/src/stores/usePlayerStore.ts'))?.[1]);
    expect(hold).toBeGreaterThanOrEqual(3000);
    expect(hold).toBeLessThanOrEqual(3600);
  });
});
