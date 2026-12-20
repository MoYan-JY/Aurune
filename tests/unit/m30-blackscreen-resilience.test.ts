// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { LibraryDatabase } from '@meloharbor/library';
import type { Track } from '@meloharbor/shared';
import { retryLazyImport } from '../../apps/renderer/src/stage/lazyImportSafe';
import {
  RootErrorBoundary,
  SectionErrorBoundary,
  reportRendererDiagnosticError,
} from '../../apps/renderer/src/components/AppErrorBoundary';

const REPO_ROOT = path.resolve(__dirname, '../..');
const rendererRequire = createRequire(path.join(REPO_ROOT, 'apps/renderer/package.json'));
const React = rendererRequire('react') as {
  createElement: (type: string, props: Record<string, unknown> | null, ...children: unknown[]) => {
    props: Record<string, unknown>;
  };
};

function readRepoFile(relPath: string): string {
  return readModularSource(REPO_ROOT, relPath);
}

describe('M30 Black-Screen Resilience, Retryable Stage Chunks, & inLibrary Isolation', () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;
  const originalDocument = (globalThis as Record<string, unknown>).document;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
    if (originalDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = originalDocument;
    }
  });

  it('retryLazyImport transparently recovers from transient file:// Portable AV locks and rejects when exhausted', async () => {
    let calls = 0;
    const recovered = await retryLazyImport(
      async () => {
        calls += 1;
        if (calls < 3) {
          throw new TypeError('Failed to fetch dynamically imported module: file:///temp/chunk.js');
        }
        return { default: 'ok-component' };
      },
      3,
      5
    );
    expect(calls).toBe(3);
    expect(recovered).toEqual({ default: 'ok-component' });

    let failCalls = 0;
    await expect(
      retryLazyImport(
        async () => {
          failCalls += 1;
          throw new Error('permanent-chunk-missing');
        },
        3,
        5
      )
    ).rejects.toThrow('permanent-chunk-missing');
    expect(failCalls).toBe(3);
  });

  it('RootErrorBoundary catches top-level errors, dismisses splash, reports diagnostics, and renders recovery UI', () => {
    const reported: Array<Record<string, unknown>> = [];
    let splashDismissed = false;

    (globalThis as Record<string, unknown>).window = {
      location: { hash: '#stage' },
      __mhDismissSplash: () => {
        splashDismissed = true;
      },
      meloharbor: {
        diagnosticsReportRendererError: (payload: Record<string, unknown>) => {
          reported.push(payload);
        },
      },
    };
    (globalThis as Record<string, unknown>).document = {
      body: {
        classList: {
          remove: vi.fn(),
        },
      },
    };

    const boom = new Error('Simulated fatal stage crash');
    const derived = RootErrorBoundary.getDerivedStateFromError(boom);
    expect(derived.error).toBe(boom);

    const instance = new RootErrorBoundary({ children: React.createElement('div', null, 'app-ok') });
    // Mirror React committing getDerivedStateFromError -> componentDidCatch
    instance.state = { error: boom, componentStack: '', copied: false };
    instance.setState = ((partial: unknown) => {
      if (typeof partial === 'object' && partial !== null) {
        instance.state = { ...instance.state, ...(partial as Record<string, unknown>) };
      }
    }) as typeof instance.setState;

    instance.componentDidCatch(boom, { componentStack: '\n    at StageBackdrop\n    at App' });
    expect(splashDismissed).toBe(true);
    expect(reported.length).toBe(1);
    expect(reported[0].source).toBe('RootErrorBoundary');
    expect(String(reported[0].message)).toContain('Simulated fatal stage crash');

    const fallbackEl = instance.render() as { props: { 'data-testid'?: string } };
    expect(fallbackEl.props['data-testid']).toBe('root-error-fallback');

    // Recover resets state back to rendering children cleanly
    (instance as unknown as { handleRecover: () => void }).handleRecover();
    const recoveredEl = instance.render() as { props: { children?: string } };
    expect(recoveredEl.props.children).toBe('app-ok');
  });

  it('SectionErrorBoundary isolates localized crashes, reports source, and resets automatically on resetKey change', () => {
    const reported: Array<Record<string, unknown>> = [];
    (globalThis as Record<string, unknown>).window = {
      location: { hash: '' },
      meloharbor: {
        diagnosticsReportRendererError: (payload: Record<string, unknown>) => {
          reported.push(payload);
        },
      },
    };

    const err = new Error('Quick search widget error');
    const boundary = new SectionErrorBoundary({
      label: '快捷搜索',
      resetKey: 'k1',
      compact: true,
      children: React.createElement('span', null, 'search-ok'),
    });
    boundary.state = SectionErrorBoundary.getDerivedStateFromError(err);
    boundary.setState = ((partial: unknown) => {
      if (typeof partial === 'object' && partial !== null) {
        boundary.state = { ...boundary.state, ...(partial as Record<string, unknown>) };
      }
    }) as typeof boundary.setState;

    boundary.componentDidCatch(err, { componentStack: '\n    at HeaderQuickSearch' });
    expect(reported.length).toBe(1);
    expect(reported[0].source).toBe('SectionErrorBoundary:快捷搜索');

    const compactFallback = boundary.render() as { props: { 'data-testid'?: string } };
    expect(compactFallback.props['data-testid']).toBe('section-error-快捷搜索');

    // Changing resetKey automatically heals the boundary
    (boundary as { props: SectionErrorBoundary['props'] }).props = {
      ...boundary.props,
      resetKey: 'k2',
    };
    boundary.componentDidUpdate({ ...boundary.props, resetKey: 'k1' });
    expect(boundary.state.error).toBeNull();

    // Direct diagnostic helper handles non-Error values without throwing
    expect(() => reportRendererDiagnosticError('test', { detail: 'plain-object' })).not.toThrow();
    expect(reported.length).toBe(2);
  });

  it('StageHostCanvas, StageBackdrop, SpatialParticleUniverse, App, main, and desktop main enforce black-screen guards', () => {
    const hostSrc = readRepoFile('apps/renderer/src/stage/StageHostCanvas.tsx');
    // Must use synchronous SafeInlineStageFallback and NEVER pass a lazy MinimalStillMode as StageLazyBoundary fallback
    expect(hostSrc).toContain('export const SafeInlineStageFallback');
    expect(hostSrc).toContain('data-testid="stage-safe-inline-fallback"');
    expect(hostSrc).toContain('retryLazyImport');
    expect(hostSrc).not.toContain('renderStillFallback');
    // Every Suspense boundary inside StageHostCanvas uses renderSafeInlineFallback (no bare null fallback)
    expect(hostSrc).not.toContain('Suspense fallback={null}');

    const cinemaIndexSrc = readRepoFile('apps/renderer/src/stage/modes/cinema/index.ts');
    expect(cinemaIndexSrc).toContain('retryLazyImport');

    const registrySrc = readRepoFile('apps/renderer/src/stage/registry.ts');
    expect(registrySrc).toContain('retryLazyImport');

    const backdropSrc = readRepoFile('apps/renderer/src/stage/StageBackdrop.tsx');
    expect(backdropSrc).toContain('backdropToken');
    expect(backdropSrc).toContain('key={`silk-${backdropToken}`}');
    expect(backdropSrc).toContain('key={`stage-host-${backdropToken}`}');

    const spuSrc = readRepoFile('apps/renderer/src/stage/SpatialParticleUniverse.tsx');
    expect(spuSrc).toContain('forceContextLoss');

    const mainTsxSrc = readRepoFile('apps/renderer/src/main.tsx');
    expect(mainTsxSrc).toContain('<RootErrorBoundary>');
    expect(mainTsxSrc).toContain("window.addEventListener('error'");
    expect(mainTsxSrc).toContain("window.addEventListener('unhandledrejection'");

    const appTsxSrc = readRepoFile('apps/renderer/src/App.tsx');
    expect(appTsxSrc).toContain('<SectionErrorBoundary');
    expect(appTsxSrc).toContain('label="舞台背景"');
    expect(appTsxSrc).toContain('label="快捷搜索"');
    expect(appTsxSrc).toContain('label="播放栏"');
    expect(appTsxSrc).toContain('label="浮层面板"');

    const desktopMainSrc = readRepoFile('apps/desktop/src/main.ts');
    expect(desktopMainSrc).toContain('appendRendererDiagnosticLog');
    expect(desktopMainSrc).toContain('RENDERER_DIAG_MAX_PER_WINDOW');
    expect(desktopMainSrc).toContain("senderPath.includes('meloharbor-provider-')");
    expect(desktopMainSrc).toContain("ipcMain.on(\n    'diagnostics:reportRendererError'");
    expect(desktopMainSrc).toContain("win.webContents.on('console-message'");
    expect(desktopMainSrc).toContain("win.webContents.on('did-fail-load'");
    expect(desktopMainSrc).toContain('webContents.invalidate()');
  });

  it('core-service forwards upsertTrack options so temporary online search hits never pollute 全部歌曲 (in_library = 0)', () => {
    const coreSrc = readRepoFile('apps/core-service/src/index.ts');
    expect(coreSrc).toContain('upsertTrack: (t, options) => db.upsertTrack(t, options)');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurune-m30-inlib-'));
    const db = new LibraryDatabase(path.join(tmpDir, 'test.db'));
    try {
      const searchHit: Track = {
        trackId: 'netease:27867073',
        source: 'netease',
        nativeId: '27867073',
        filePath: null,
        contentFingerprint: null,
        title: '연애의 조건 (LOVE OPTIONS)',
        artist: 'BESTie',
        album: '연애의 조건',
        discNumber: 1,
        trackNumber: 1,
        durationMs: 187000,
        audioSpec: { codec: 'MP3', lossless: false },
        coverCacheKey: null,
        lyricRef: null,
        playability: 'playable',
        playabilityReason: null,
        localLosslessMatchId: null,
        isFavorite: false,
        playCount: 0,
        lastPlayedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      // Temporary search hit MUST stay out of 全部歌曲 while remaining resolvable by ID for playback
      db.upsertTrack(searchHit, { inLibrary: false });
      expect(db.listTracks().tracks.some((t) => t.trackId === searchHit.trackId)).toBe(false);
      expect(db.getTrackById(searchHit.trackId)?.title).toBe(searchHit.title);

      // Favoriting promotes the temporary online search hit cleanly into 全部歌曲 (in_library = 1)
      const favTrack = db.toggleFavorite(searchHit.trackId);
      expect(favTrack?.isFavorite).toBe(true);
      const inLib = db.listTracks().tracks.find((t) => t.trackId === searchHit.trackId);
      expect(inLib).toBeDefined();
      expect(inLib?.isFavorite).toBe(true);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('guards .audioSpec property reads across renderer and provider modules against malformed/partial tracks', () => {
    const filesToAudit = [
      'apps/renderer/src/pages/LibraryPage.tsx',
      'apps/renderer/src/command-bar/CommandBar.tsx',
      'apps/renderer/src/stores/usePlayerStore.ts',
      'packages/providers/src/gateway.ts',
      'packages/providers/src/counterparts.ts',
    ];
    // Match `.audioSpec.` (unguarded direct member dereference) while ignoring optional `?.audioSpec?.` and `.audioSpec?.`
    const unguardedPattern = /\.audioSpec\.[a-zA-Z_$]/g;
    for (const rel of filesToAudit) {
      const src = readRepoFile(rel);
      const hits = src.match(unguardedPattern) ?? [];
      expect(hits, `${rel} should not have unguarded .audioSpec.<prop> dereferences`).toEqual([]);
    }
  });
});
