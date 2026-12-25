// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LYRIC_FONT_CATALOG, resolveLyricFontCss } from '@meloharbor/shared';
import { readModularSource } from '../helpers/read-module-tree';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const readRepo = (rel: string) => readModularSource(REPO_ROOT, rel);

describe('M33 Global Lyric Font Wiring Regression Guard', () => {
  it('ensures NO cinema stage mode prepends hardcoded system fonts ahead of lyricState.fontCss', () => {
    const cinemaDir = path.join(REPO_ROOT, 'apps/renderer/src/stage/modes/cinema');
    const files = fs.readdirSync(cinemaDir).filter((f) => f.endsWith('Mode.tsx')).sort();
    expect(files.length).toBeGreaterThanOrEqual(42);

    const shadowedRe =
      /["'](Songti SC|STSong|KaiTi|STKaiti|Noto Sans SC|Noto Serif SC|PingFang SC|Microsoft YaHei|Segoe UI|SimSun|Georgia|Times New Roman)[^`]*\$\{[^}]*fontCss/;

    const violations: string[] = [];
    for (const file of files) {
      const src = fs.readFileSync(path.join(cinemaDir, file), 'utf8');
      // Scenes may draw through the shared glyph painters, which are checked for the lyric font below
      const paintsShared = src.includes('paintGlyph(f, ') || src.includes('createTypeStage(') || (/\bbeginType\(/.test(src) && !/\.font\s*=/.test(src));
      if (!src.includes('fontCss') && !paintsShared) {
        violations.push(`${file}: missing fontCss usage`);
      }
      const lines = src.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (shadowedRe.test(line)) {
          violations.push(`${file}:${idx + 1}: hardcoded font shadows fontCss -> ${line.trim()}`);
        }
      });
    }
    expect(violations).toEqual([]);

    const runtimeSrc = readRepo('apps/renderer/src/stage/modes/cinema/MetamorphStage.tsx');
    expect(runtimeSrc).toMatch(/export function paintGlyph\([\s\S]{0,260}bank\.sprite\(box\.char, f\.fontCss,/);
    expect(runtimeSrc).toMatch(/export function lineAdvances\([\s\S]{0,260}f\.fontCss/);

    // The「百变活字」pen: a face the listener chose always wins over the one a style suggests
    const penSrc = readRepo('apps/renderer/src/stage/modes/cinema/typeStage.tsx');
    expect(penSrc).toContain("pen.font = chosen === 'system_sans' && style.face ? style.face : state.fontCss;");
    expect(penSrc).toContain('getCustomFontRevision()');
    for (const file of files) {
      const src = fs.readFileSync(path.join(cinemaDir, file), 'utf8');
      if (!src.includes('createTypeStage(')) continue;
      for (const m of src.matchAll(/\.font\s*=\s*([^;]+);/g)) expect(m[1], file).toContain('pen.font');
    }

    const typeSrc = readRepo('apps/renderer/src/stage/modes/cinema/kineticTypeStage.ts');
    expect(typeSrc).toMatch(/export function beginType\([^)]*\): void \{\s*f\.ctx\.font = `\$\{META_WEIGHT\} 100px \$\{f\.fontCss\}`;/);
    expect(typeSrc.match(/\.font\s*=/g)).toHaveLength(1);

    // OrigamiPrismTheatreMode hero font must honor lyricState.fontCss (not hardcoded Songti)
    const origamiSrc = readRepo('apps/renderer/src/stage/modes/cinema/OrigamiPrismTheatreMode.tsx');
    expect(origamiSrc).not.toContain('const serifFont = `"Songti SC"');
  });

  it('wires lyricFontFamily & getCustomFontRevision across all 3D spatial branches including lyric_dissolve', () => {
    const canvasesSrc = readRepo('apps/renderer/src/stage/spatial/canvases.ts');
    const universeSrc = readRepo('apps/renderer/src/stage/SpatialParticleUniverse.tsx');

    // sampleLyricTextToParticles accepts and applies fontFamilyCss
    expect(canvasesSrc).toMatch(/export function sampleLyricTextToParticles[\s\S]*fontFamilyCss\?: string/);
    expect(canvasesSrc).not.toContain(
      'ctx.font = `700 ${fontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;'
    );

    // SpatialParticleUniverse tracks lyricFontRev in all 4 texture/particle keys and passes lyricFontCss everywhere
    expect(universeSrc).toContain('const lyricFontRev = getCustomFontRevision();');
    expect(universeSrc).toContain('${lyricFontId}|${lyricFontRev}|${curAccent}');
    expect(universeSrc).toContain('silk|${lineIdx}|${isHovered}|${effectiveLyricSize}|${lyricFontId}|${lyricFontRev}|');
    expect(universeSrc).toContain('${lineIdx}|${isActive}|${isHovered}|${effectiveLyricSize}|${lyricFontId}|${lyricFontRev}|');
    expect(universeSrc).toContain('nextSlot.charIdxArr,\n              lyricFontCss');
  });

  it('invalidates layout & stroke caches on font/custom-font revision across Cinema & Dual-Layer renderers', () => {
    const sonnetSrc = readRepo('apps/renderer/src/stage/modes/cinema/SonnetBlueprintMode.tsx');
    const mistSrc = readRepo('apps/renderer/src/stage/modes/cinema/MistWindowInkMode.tsx');
    const brushSrc = readRepo('apps/renderer/src/stage/modes/cinema/HyperBrushPosterMode.tsx');
    const monolithSrc = readRepo('apps/renderer/src/stage/modes/cinema/MonolithAtlasOverdriveMode.tsx');
    const oscLayerSrc = readRepo('apps/renderer/src/stage/lyrics-layers/experimental/OscilloscopeVectorLayer.tsx');
    const zineLayerSrc = readRepo('apps/renderer/src/stage/lyrics-layers/experimental/ZineCollageLayer.tsx');
    const mobiusSrc = readRepo('apps/renderer/src/stage/lyrics-layers/spatial3d/MobiusRibbonLayer.tsx');
    const clockworkSrc = readRepo('apps/renderer/src/stage/lyrics-layers/ClockworkAstrolabeLayer.tsx');
    const atlasPoolSrc = readRepo('apps/renderer/src/stage/core/glyphAtlasPool.ts');

    expect(sonnetSrc).toContain('${lyricState.fontCss}:${getCustomFontRevision()}');
    expect(mistSrc).toContain('${fontStack}:${getCustomFontRevision()}:${ch}');
    expect(mistSrc).toContain('"AuruneCalligraphy"');
    expect(brushSrc).toContain('${lyric.fontCss}:${getCustomFontRevision()}');
    expect(monolithSrc).toContain('${lyric.fontCss}:${getCustomFontRevision()}');

    expect(oscLayerSrc).toContain('getGlyphStrokePolylines(cell.ch, sampled.fontCss, sampled.fontKey)');
    expect(oscLayerSrc).toContain('glyphStrokeCache.set(cacheKey, result)');
    expect(zineLayerSrc).toContain('fontFamily: sampled.fontCss');
    expect(mobiusSrc).toContain("stNow.settings.visual.lyricFontFamily ?? 'system_sans'}|${getCustomFontRevision()}");
    expect(clockworkSrc).toContain("stNow.settings.visual.lyricFontFamily ?? 'system_sans'}|${getCustomFontRevision()}");
    expect(atlasPoolSrc).toContain('const curFontRev = getCustomFontRevision();');
  });

  it('wires lyric font selection into LyricPosterModal, VideoExport, DesktopLyrics, customFontLoader and global.css', () => {
    const posterSrc = readRepo('apps/renderer/src/lyrics/LyricPosterModal.tsx');
    const videoExportAppSrc = readRepo('apps/renderer/src/overlays/VideoExportApp.tsx');
    const desktopVideoExportSrc = readRepo('apps/desktop/src/video-export.ts');
    const desktopLyricsSrc = readRepo('apps/renderer/src/overlays/DesktopLyricsApp.tsx');
    const storeSrc = readRepo('apps/renderer/src/stores/usePlayerStore.ts');
    const fontLoaderSrc = readRepo('apps/renderer/src/utils/customFontLoader.ts');
    const globalCss = readRepo('apps/renderer/src/styles/global.css');
    const echoSrc = readRepo('apps/renderer/src/stage/modes/EchoScrollMode.tsx');

    expect(posterSrc).toContain('resolveLyricFontCss(');
    expect(posterSrc).toContain('ensureCustomFontLoadedById(settings.visual.lyricFontFamily)');
    expect(posterSrc).not.toContain('mCtx.font = `500 ${mainFontSize}px "Segoe UI Variable Display"');
    expect(posterSrc).toContain("lyricFontFamily: settings.visual.lyricFontFamily || 'system_sans'");
    expect(desktopVideoExportSrc).toContain('lyricFontFamily: request.lyricFontFamily');
    expect(videoExportAppSrc).toContain('ensureCustomFontLoadedById(nextCfg.lyricFontFamily)');
    expect(videoExportAppSrc).toContain("document.documentElement.style.setProperty('--mh-lyric-font', cssFont)");

    expect(desktopLyricsSrc).toContain('setFontLoadedTick');
    expect(storeSrc).toContain('normalizedPatch.lyricFontFamily !== undefined');
    expect(fontLoaderSrc).toContain("weight: '100 900'");
    expect(globalCss).toContain('font-weight: 100 900;');
    expect(echoSrc).not.toContain('ctx.font = `700 ${baseFontPx}px "PingFang SC", "Microsoft YaHei", sans-serif`;');

    const latheSrc = readRepo('apps/renderer/src/stage/lyrics-layers/AcousticLatheLayer.tsx');
    expect(latheSrc).toContain('ctx.font = `500 13px ${sampled.fontCss}`;');
  });

  it('rejects malicious CSS breakout payloads in customFonts cssFamily via resolveLyricFontCss', () => {
    const injected = resolveLyricFontCss('custom_evil', [
      {
        id: 'custom_evil',
        name: 'Evil',
        cssFamily: '"Evil"; background: url(https://evil.example/x)',
        addedAt: '2026-12-12T00:00:00.000Z',
      },
    ]);
    expect(injected).toBe(LYRIC_FONT_CATALOG[0].cssFamily);

    const safe = resolveLyricFontCss('custom_good', [
      {
        id: 'custom_good',
        name: 'GoodFont',
        cssFamily: '"AuruneCustom_1", "PingFang SC", sans-serif',
        addedAt: '2026-12-12T00:00:00.000Z',
      },
    ]);
    expect(safe).toBe('"AuruneCustom_1", "PingFang SC", sans-serif');
  });
});
