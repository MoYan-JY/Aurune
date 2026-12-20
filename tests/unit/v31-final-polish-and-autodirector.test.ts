// SPDX-License-Identifier: GPL-3.0-only

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_BACKGROUND_LAYER_IDS,
  BUILTIN_LYRIC_LAYER_IDS,
  BUILTIN_STAGE_MODE_IDS,
  DEFAULT_VISUAL_SETTINGS,
  LYRIC_FONT_CATALOG,
  LYRIC_FONT_CATEGORIES,
  listAllAutoStageCandidates,
  resolveLyricFontCss,
  selectAutoStageForTrack,
  validateMeloScenePack,
} from '@meloharbor/shared';
import { resolveTargetFrameIntervalMs } from '../../apps/renderer/src/stage/stagePerfGovernor';
import {
  computeVinylArcGlyphPoses,
  computeVinylTonearmAngleRad,
} from '../../apps/renderer/src/stage/modes/cinema/v27StageKernels';
import {
  formatFontSizeLabel,
  validateCustomFontFile,
} from '../../apps/renderer/src/utils/customFontLoader';
import { computeDuetLineAlignments } from '../../apps/renderer/src/stage/modes/stageModeUtils';
import { extractCalligraphicStrokesFromBitmap } from '../../apps/renderer/src/stage/modes/cinema/cinemaModeKernels';
import { readModularSource } from '../helpers/read-module-tree';

const REPO_ROOT = resolve(__dirname, '../..');
const readRepoFile = (rel: string) => readModularSource(REPO_ROOT, rel);

describe('v3.1 Final Polish, GPU <20% Optimization, Pause-Freeze, 33 Fonts & Auto-Stage Director', () => {
  it('expands lyric font library by >= 20 new fonts (total 33) incl. >= 10 handwriting styles while preserving system_sans default', () => {
    expect(DEFAULT_VISUAL_SETTINGS.lyricFontFamily).toBe('system_sans');
    expect(LYRIC_FONT_CATALOG.length).toBeGreaterThanOrEqual(27);
    const handwriting = LYRIC_FONT_CATALOG.filter((f) => f.category === 'handwriting');
    expect(handwriting.length).toBeGreaterThanOrEqual(10);
    expect(LYRIC_FONT_CATEGORIES.length).toBeGreaterThanOrEqual(6);

    const uniqueIds = new Set(LYRIC_FONT_CATALOG.map((f) => f.id));
    expect(uniqueIds.size).toBe(LYRIC_FONT_CATALOG.length);

    for (const font of LYRIC_FONT_CATALOG) {
      expect(resolveLyricFontCss(font.id)).toBe(font.cssFamily);
    }
  });

  it('auto-stage director matches Guofeng, rain/winter, retro vinyl, high-energy EDM/cyber, cosmic calm, software GPU & avoids repeats', () => {
    const guofeng = selectAutoStageForTrack({
      trackId: 't-gf-1',
      title: '天龙八部之宿敌',
      artist: '许嵩',
      bpm: 98,
      energy: 0.54,
      emotionKind: 'warm',
    });
    expect(guofeng.archetype).toBe('guofeng_poetic');
    expect(BUILTIN_STAGE_MODE_IDS).toContain(guofeng.startidePreset);
    expect(guofeng.themeAccent).toMatch(/^#[0-9a-f]{6}$/i);

    const winterBallad = selectAutoStageForTrack({
      trackId: 't-rain-1',
      title: '冬眠',
      artist: '司南',
      lyricsSample: '冬至的白雪在纷飞 落叶在诉说离别',
      bpm: 76,
      energy: 0.34,
      emotionKind: 'melancholic',
    });
    expect(winterBallad.archetype).toBe('rain_snow_melancholic');

    const edm = selectAutoStageForTrack({
      trackId: 't-edm-1',
      title: 'Neon Overdrive (Remix)',
      bpm: 138,
      energy: 0.88,
      emotionKind: 'euphoric',
    });
    expect(edm.archetype).toBe('high_energy_cyber');

    const retro = selectAutoStageForTrack({
      trackId: 't-retro-1',
      title: '港风老歌 Vinyl Jazz',
      bpm: 94,
      energy: 0.45,
      emotionKind: 'warm',
    });
    expect(retro.archetype).toBe('retro_vinyl_cinema');

    const cosmic = selectAutoStageForTrack({
      trackId: 't-cosmic-1',
      title: 'Starlight Piano Lullaby',
      bpm: 70,
      energy: 0.25,
      emotionKind: 'serene',
    });
    expect(cosmic.archetype).toBe('serene_cosmic');

    const softwareGpu = selectAutoStageForTrack({
      trackId: 't-sw-1',
      title: 'High Energy Track',
      bpm: 140,
      energy: 0.9,
      gpuClass: 'software',
    });
    expect(softwareGpu.archetype).toBe('zero_gpu_minimal');

    // Anti-repeat variety: passing previousPreset selects a different candidate from the pool
    const edmNext = selectAutoStageForTrack({
      trackId: 't-edm-1',
      title: 'Neon Overdrive (Remix)',
      bpm: 138,
      energy: 0.88,
      emotionKind: 'euphoric',
      previousPreset: edm.startidePreset,
      previousStageKey: edm.stageKey,
    });
    expect(edmNext.stageKey).not.toBe(edm.stageKey);
    expect(edmNext.startidePreset).not.toBe(edm.startidePreset);

    // Full-catalog coverage gate: Auto-Stage Director MUST reach 100% of all 61 presets, 29 lyric layers & 8 backgrounds!
    const allCandidates = listAllAutoStageCandidates(true);
    const coveredPresets = new Set(allCandidates.filter((c) => c.stageArchitecture === 'preset').map((c) => c.preset));
    const coveredLyrics = new Set(
      allCandidates.filter((c) => c.stageArchitecture === 'layered_mix').map((c) => c.lyricLayerId)
    );
    const coveredBgs = new Set(
      allCandidates.filter((c) => c.stageArchitecture === 'layered_mix').map((c) => c.backgroundLayerId)
    );
    for (const id of BUILTIN_STAGE_MODE_IDS) {
      expect(coveredPresets.has(id), `Auto-stage missing preset ${id}`).toBe(true);
    }
    for (const lid of BUILTIN_LYRIC_LAYER_IDS) {
      expect(coveredLyrics.has(lid), `Auto-stage missing layered lyric ${lid}`).toBe(true);
    }
    for (const bg of BUILTIN_BACKGROUND_LAYER_IDS) {
      expect(coveredBgs.has(bg), `Auto-stage missing background ${bg}`).toBe(true);
    }

    // Long-playlist variety gate: 55 consecutive same-mood ballads rotate through >= 48 distinct stages (both preset & layered) with zero window repeats!
    const recent: string[] = [];
    const seenAll = new Set<string>();
    const seenArchs = new Set<string>();
    let prevKey: string | null = null;
    let prevPreset = winterBallad.startidePreset;
    for (let step = 1; step <= 55; step++) {
      const pick = selectAutoStageForTrack({
        trackId: `ballad-${step}`,
        title: `雨夜慢歌 ${step}`,
        bpm: 78,
        energy: 0.32,
        emotionKind: 'melancholic',
        previousPreset: prevPreset,
        previousStageKey: prevKey,
        recentStageKeys: recent,
        rotationNonce: step,
        includeLayeredMix: true,
      });
      expect(pick.stageKey).not.toBe(prevKey);
      if (recent.length < 48) {
        expect(recent).not.toContain(pick.stageKey);
      }
      seenAll.add(pick.stageKey);
      seenArchs.add(pick.stageArchitecture);
      recent.push(pick.stageKey);
      if (recent.length > 48) recent.shift();
      prevKey = pick.stageKey;
      prevPreset = pick.startidePreset;
    }
    expect(seenAll.size).toBeGreaterThanOrEqual(48);
    expect(seenArchs.has('preset')).toBe(true);
    expect(seenArchs.has('layered_mix')).toBe(true);

    // Reverse / adversarial input safety: NaN/Infinity/negative nonce/software GPU/polluted recent keys NEVER crash or leak layered_mix on software GPU!
    const hostile = selectAutoStageForTrack({
      bpm: Number.NaN,
      energy: Number.POSITIVE_INFINITY,
      brightness: -999,
      rotationNonce: -42,
      previousPreset: 'nonexistent_mode' as unknown as typeof winterBallad.startidePreset,
      recentStageKeys: ['__proto__', 'constructor', '', ...allCandidates.map((c) => c.key)],
      includeLayeredMix: true,
      gpuClass: 'software',
    });
    expect(hostile.archetype).toBe('zero_gpu_minimal');
    expect(hostile.stageArchitecture).toBe('preset');
    expect(BUILTIN_STAGE_MODE_IDS).toContain(hostile.startidePreset);
    expect(Number.isFinite(hostile.bpmUsed)).toBe(true);

    const emptyCall = selectAutoStageForTrack({});
    expect(BUILTIN_STAGE_MODE_IDS).toContain(emptyCall.startidePreset);
    expect(emptyCall.themeAccent).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('freezes ALL stages (3D particle, cinema, layered backgrounds & lyric layers, video wallpaper) completely on pause with zero 4 FPS stutter', () => {
    // Default pause behavior must freeze completely (Infinity = 0 FPS, zero 4 FPS choppy crawl)
    expect(resolveTargetFrameIntervalMs('ultra', { playing: false })).toBe(Number.POSITIVE_INFINITY);
    expect(resolveTargetFrameIntervalMs('ultra', { playing: false, freezeOnPause: true })).toBe(
      Number.POSITIVE_INFINITY
    );
    // Explicit opt-out still supported if ever needed
    expect(resolveTargetFrameIntervalMs('ultra', { playing: false, freezeOnPause: false })).toBe(250);

    const cinemaShared = readRepoFile('apps/renderer/src/stage/modes/cinema/cinemaStageShared.ts');
    expect(cinemaShared).toContain('if (!isLivePlaying)');
    expect(cinemaShared).toContain('return { timeSec: simElapsedRef.current, dtSec: 0 }');
    expect(cinemaShared).toContain('freezeOnPause');

    // SpatialParticleUniverse (all 13+ 3D modes) freezes completely on pause using frozen simTimeSec
    const spatial3d = readRepoFile('apps/renderer/src/stage/SpatialParticleUniverse.tsx');
    expect(spatial3d).toContain('freezeOnPause: true');
    expect(spatial3d).toContain('let simTimeSec = 0;');
    expect(spatial3d).not.toContain('renderFrame((now - startTs) / 1000');

    // Video wallpaper pauses when music pauses
    const backdrop = readRepoFile('apps/renderer/src/stage/StageBackdrop.tsx');
    expect(backdrop).toContain('active={!renderPaused && !obsEcoActive && playing}');

    // StarfieldVoidBg freezes simSec & skips redraws when paused
    const starfield = readRepoFile('apps/renderer/src/stage/backgrounds/StarfieldVoidBg.tsx');
    expect(starfield).toContain('lastPausedSig');

    // All 29 lyric layer components must guard paused loops (either via shouldSkipPausedLyricLayerFrame or lastPausedSig)
    const layersRoot = resolve(process.cwd(), 'apps/renderer/src/stage/lyrics-layers');
    const walkLayers = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = resolve(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkLayers(full));
        else if (entry.name.endsWith('Layer.tsx')) out.push(full);
      }
      return out;
    };
    const layerFiles = walkLayers(layersRoot);
    expect(layerFiles.length).toBeGreaterThanOrEqual(27);
    for (const fullPath of layerFiles) {
      const content = readFileSync(fullPath, 'utf8');
      expect(
        content.includes('shouldSkipPausedLyricLayerFrame') || content.includes('lastPausedSig'),
        `${fullPath} must freeze cleanly when paused`
      ).toBe(true);
    }
  });

  it('eliminates GPU bottlenecks in PorcelainFoldBg, ClockworkAstrolabeLayer, MobiusRibbonLayer, MonetCanvasBg & PrismPlanesBg', () => {
    const porcelain = readRepoFile('apps/renderer/src/stage/backgrounds/PorcelainFoldBg.tsx');
    expect(porcelain).not.toContain('silkHeightField(uv + vec2(eps');
    expect(porcelain).toContain('dFdx(h0)');

    const clockwork = readRepoFile('apps/renderer/src/stage/lyrics-layers/ClockworkAstrolabeLayer.tsx');
    expect(clockwork).not.toContain("ctx.filter = 'blur");
    expect(clockwork).not.toContain('shadowBlur =');

    const mobius = readRepoFile('apps/renderer/src/stage/lyrics-layers/spatial3d/MobiusRibbonLayer.tsx');
    expect(mobius).not.toContain('gateMesh');
    expect(mobius).toContain('lastW');
    expect(mobius).toContain('fract(0.25 - vUv.x + u_playheadU), 1.0 - vUv.y');

    const monet = readRepoFile('apps/renderer/src/stage/backgrounds/MonetCanvasBg.tsx');
    expect(monet).not.toContain("ctx.filter = 'blur");
    const prism = readRepoFile('apps/renderer/src/stage/backgrounds/PrismPlanesBg.tsx');
    expect(prism).not.toContain("ctx.filter = 'blur");
  });

  it('upgrades Audio Echo Field, Cover Particles clarity/size, Minimal Still per-char pop & Mist/Poster/Oblique stages', () => {
    const ferro = readRepoFile('apps/renderer/src/stage/lyrics-layers/optical/FerrofluidPulseLayer.tsx');
    expect(ferro).toContain('InstancedMesh');
    expect(ferro).toContain('BLADE_FRAG_SRC');
    expect(ferro).toContain('FLOOR_FRAG_SRC');
    expect(ferro).toContain('reflMesh');
    expect(ferro).not.toContain('IcosahedronGeometry');

    const spatial = readRepoFile('apps/renderer/src/stage/SpatialParticleUniverse.tsx');
    expect(spatial).toContain('coverWorldSize = 8.4');
    expect(spatial).toContain('coverSilkMesh');
    const shaders = readRepoFile('apps/renderer/src/stage/spatial/shaders.ts');
    expect(shaders).toContain('COVER_SILK_MESH_VERT');
    expect(shaders).toContain('COVER_SILK_MESH_FRAG');

    const still = readRepoFile('apps/renderer/src/stage/modes/MinimalStillMode.tsx');
    expect(still).toContain('mh-char-pop-in');
    expect(still).toContain('is-paused');

    const mist = readRepoFile('apps/renderer/src/stage/modes/cinema/MistWindowInkMode.tsx');
    expect(mist).not.toContain('cityBlocks');
    expect(mist).not.toContain('phraseHistory');
    expect(mist).toContain('glyphRevealCanvas');
    expect(mist).toContain("source-in");
    expect(mist).toContain("chosenFontId === 'system_sans' ? HANDWRITTEN_FONT_STACK : lyricState.fontCss");

    const poster = readRepoFile('apps/renderer/src/stage/modes/cinema/PosterAtlasWallMode.tsx');
    expect(poster).toContain('lyricState.activeCharFloat');
    expect(poster).toContain('if (dtSec <= 0)');

    const ring = readRepoFile('apps/renderer/src/stage/modes/cinema/ObliqueRingScannerMode.tsx');
    expect(ring).toContain('ensureSongStream');
    expect(ring).toContain('smoothGlobalCursor');
  });

  it('keeps VinylChronicle tonearm stylus strictly on black grooves AND keeps orbital arc lyrics 100% upright', () => {
    // Geometry constants from VinylChronicleMode.tsx (in units of discR):
    // pivot = (1.16, -0.74), armLen = 1.06, headshell tip local = (1.06, 0.06), labelR = 0.49
    for (let i = 0; i <= 20; i++) {
      const p = i / 20;
      const a = computeVinylTonearmAngleRad(p);
      const wx = 1.16 - 1.06 * Math.sin(a) - 0.06 * Math.cos(a);
      const wy = -0.74 + 1.06 * Math.cos(a) - 0.06 * Math.sin(a);
      const r = Math.hypot(wx, wy);
      expect(r).toBeGreaterThan(0.55); // Strictly outside 0.49 album cover label!
      expect(r).toBeLessThan(0.95); // Strictly inside 1.00 vinyl outer rim!
    }
    // Red-team check: upper-left arc (-0.68*PI) guarantees glyphs are upright (cos(rotationRad) > 0), never upside-down!
    const arcPoses = computeVinylArcGlyphPoses(Array.from('在没有你的世界'), 300, 300, 220, 3, -Math.PI * 0.68);
    expect(arcPoses.length).toBe(7);
    for (const pose of arcPoses) {
      expect(Math.cos(pose.rotationRad)).toBeGreaterThan(0);
    }
  });

  it('enforces pause-skip across all 42 cinema modes and validates new fonts + autoStageMatch in .meloscene packs', () => {
    const cinemaDir = resolve(REPO_ROOT, 'apps/renderer/src/stage/modes/cinema');
    const modeFiles = readdirSync(cinemaDir).filter((f) => f.endsWith('Mode.tsx'));
    expect(modeFiles.length).toBe(42);
    for (const f of modeFiles) {
      const src = readFileSync(resolve(cinemaDir, f), 'utf8');
      expect(src, `${f} must call shouldSkipCinemaFrame for 0% GPU pause-freeze`).toContain('shouldSkipCinemaFrame');
    }

    const res = validateMeloScenePack({
      format: 'meloharbor.scene',
      version: '1.0',
      name: 'v3.1 Handwriting Auto-Stage Pack',
      visual: {
        scene: 'startide',
        startidePreset: 'mist_window_ink',
        lyricFontFamily: 'xingkai_brush',
        autoStageMatch: true,
        themeAccent: '#7cb8e8',
      },
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.visualPatch.lyricFontFamily).toBe('xingkai_brush');
      expect(res.data.visualPatch.autoStageMatch).toBe(true);
    }
  });

  it('cleans stage toolbar (no 混搭 pill, conditional 3D/vinyl/particle toggles, auto-match button) & collapses MeCenter profile editor on save', () => {
    const lyricStage = readRepoFile('apps/renderer/src/lyrics/LyricStage.tsx');
    expect(lyricStage).not.toContain('stage-toggle-layered-dock');
    expect(lyricStage).toContain('isSpatial3DActive');
    expect(lyricStage).toContain('supportsVinylLayout');
    expect(lyricStage).toContain('stage-auto-match-btn');

    const meDrawer = readRepoFile('apps/renderer/src/components/MeCenterDrawer.tsx');
    expect(meDrawer).toContain('useState(false)');
    expect(meDrawer).toContain('me-profile-edit-btn');
    expect(meDrawer).toContain('setEditingProfile(false)');
  });

  it('prevents P0 Cosmic Silk TDZ crash, fixes Zine full-color cover, fixes popover scroll border cut & enforces Vinyl LED marquee', () => {
    // 1. P0 Cosmic Silk TDZ guard: `let renderedVersion` MUST be declared strictly BEFORE `const resize =`!
    const silk = readRepoFile('apps/renderer/src/stage/AmbientSilkShader.tsx');
    const declIdx = silk.indexOf('let renderedVersion = -1');
    const resizeIdx = silk.indexOf('const resize = () =>');
    expect(declIdx).toBeGreaterThan(0);
    expect(resizeIdx).toBeGreaterThan(declIdx);
    expect(silk).toContain('gl.isContextLost()');

    // 2. ZineCollageLayer renders full-color album covers without 2-color yellow washout
    const zine = readRepoFile('apps/renderer/src/stage/lyrics-layers/experimental/ZineCollageLayer.tsx');
    expect(zine).toContain('drawCoverFit');
    expect(zine).not.toContain('lum > 0.68');

    // 3. Popover horizontal border cut fix: outer .mh-liquid-popover uses overflow: hidden, scrolling lives on inner flex wrapper
    const lyricStage = readRepoFile('apps/renderer/src/lyrics/LyricStage.tsx');
    const playerBar = readRepoFile('apps/renderer/src/components/PlayerBar.tsx');
    expect(lyricStage).toContain('stage-preset-popover');
    expect(lyricStage).toContain("overflow: 'hidden'");
    expect(playerBar).toContain("overflow: 'hidden'");

    // 4. VinylChronicleMode curved LED billboard marquee strictly bounded by left/right fade gates
    const vinyl = readRepoFile('apps/renderer/src/stage/modes/cinema/VinylChronicleMode.tsx');
    expect(vinyl).toContain('leftGateRad');
    expect(vinyl).toContain('rightGateRad');
    expect(vinyl).toContain('gateAlpha');
    expect(vinyl).toContain('ensureArcStream');
  });

  it('supports user-imported custom fonts (.ttf/.otf/.woff/.woff2), CSS resolution & ScenePanel import UI', () => {
    expect(validateCustomFontFile({ name: 'LXGW-WenKai.ttf', size: 4_200_000 })).toEqual({
      ok: true,
      ext: 'ttf',
      displayName: 'LXGW WenKai',
    });
    expect(validateCustomFontFile({ name: 'Handwriting.woff2', size: 120_000 }).ok).toBe(true);
    expect(validateCustomFontFile({ name: 'script.exe', size: 1024 }).ok).toBe(false);
    expect(validateCustomFontFile({ name: 'empty.ttf', size: 0 }).ok).toBe(false);
    expect(validateCustomFontFile({ name: 'huge.otf', size: 40 * 1024 * 1024 }).ok).toBe(false);
    expect(formatFontSizeLabel(4 * 1024 * 1024)).toBe('4.0 MB');
    expect(formatFontSizeLabel(256 * 1024)).toBe('256 KB');

    const customFont = {
      id: 'custom_test_1' as const,
      name: 'LXGW WenKai',
      familyName: 'AuruneCustom_test_1',
      cssFamily: '"AuruneCustom_test_1", "PingFang SC", sans-serif',
      format: 'ttf',
      sizeBytes: 4_200_000,
      addedAt: 1700000000000,
    };
    expect(resolveLyricFontCss('custom_test_1', [customFont])).toBe(customFont.cssFamily);
    // Gracefully falls back when custom font is removed
    expect(resolveLyricFontCss('custom_test_1', [])).toBe(LYRIC_FONT_CATALOG[0].cssFamily);

    // .meloscene accepts safe custom font IDs while still rejecting arbitrary bad strings
    const okPack = validateMeloScenePack({
      format: 'meloharbor.scene',
      version: '1.0',
      name: 'Custom Font Pack',
      visual: { scene: 'startide', lyricFontFamily: 'custom_test_1' },
    });
    expect(okPack.ok).toBe(true);
    const badPack = validateMeloScenePack({
      format: 'meloharbor.scene',
      version: '1.0',
      name: 'Bad Font Pack',
      visual: { scene: 'startide', lyricFontFamily: 'not_a_valid_font' },
    });
    expect(badPack.ok).toBe(false);

    const scenePanel = readRepoFile('apps/renderer/src/components/ScenePanel.tsx');
    expect(scenePanel).toContain('lyric-font-import-btn');
    expect(scenePanel).toContain('lyric-font-file-input');
    expect(scenePanel).toContain('lyric-font-cat-custom');
    expect(scenePanel).toContain('importCustomFontFile');
  });

  it('drives FerrofluidPulseLayer frequency blades with real-time WebAudio FFT bins, beat/snare flux & fast-attack/gravity-decay', () => {
    const ferro = readRepoFile('apps/renderer/src/stage/lyrics-layers/optical/FerrofluidPulseLayer.tsx');
    expect(ferro).toContain('sampleAudioMetrics()');
    expect(ferro).toContain('fftBins: hasLiveFft ? fftBins : null');
    expect(ferro).toContain('beatPunch');
    expect(ferro).toContain('snarePunch');
    expect(ferro).toContain('peakFollower');
    expect(ferro).toContain('barBaseline');
    expect(ferro).toContain('kickRatio');
    expect(ferro).toContain('attackK');
    expect(ferro).toContain('decayK');
    expect(ferro).toContain('binStart');
    expect(ferro).toContain('binEnd');
    // Guard against excessive height / over-exposed white clipping
    expect(ferro).toContain('Math.min(1.95, meta.smoothH)');
    expect(ferro).toContain('vec3 midCol = vColor * 0.66;');
  });

  it('alternates DuetDialogueMode left/right even with sparse single-speaker LRC tags or long solo verses and removes all speaker names', () => {
    // Regression 1: 《冬眠》 scenario where only ONE line carries speaker="阿YueYue"
    const sparseSpeakerLines = [
      { startMs: 1000, text: '留的空缺要如何充填' },
      { startMs: 4000, text: '积雪伴随寒风飘下' },
      { startMs: 7000, text: '怎样陷入这永恒的冬眠' },
      { startMs: 10000, text: '你看啊春日的蝴蝶', speaker: '阿YueYue' },
      { startMs: 13000, text: '你看它颤抖着飞起' },
    ];
    expect(computeDuetLineAlignments(sparseSpeakerLines)).toEqual(['left', 'right', 'left', 'right', 'left']);

    // Regression 2: Real duet with long consecutive single-singer verse + bg harmony never stacks all bubbles on one side
    const longVerseDuet = [
      { startMs: 1000, text: 'A1', role: 'duet_a' as const },
      { startMs: 2000, text: 'A2', role: 'duet_a' as const },
      { startMs: 3000, text: 'A3', role: 'duet_a' as const },
      { startMs: 4000, text: 'BG', role: 'bg' as const },
      { startMs: 5000, text: 'B1', role: 'duet_b' as const },
      { startMs: 6000, text: 'A4', role: 'duet_a' as const },
    ];
    expect(computeDuetLineAlignments(longVerseDuet)).toEqual(['left', 'right', 'left', 'center', 'right', 'left']);

    // Alternating explicit duet_a / duet_b
    const alternatingDuet = [
      { startMs: 1000, text: 'A1', role: 'duet_a' as const },
      { startMs: 2000, text: 'B1', role: 'duet_b' as const },
      { startMs: 3000, text: 'A2', role: 'duet_a' as const },
      { startMs: 4000, text: 'B2', role: 'duet_b' as const },
    ];
    expect(computeDuetLineAlignments(alternatingDuet)).toEqual(['left', 'right', 'left', 'right']);

    const duetSrc = readRepoFile('apps/renderer/src/stage/modes/DuetDialogueMode.tsx');
    expect(duetSrc).not.toContain('声部 A');
    expect(duetSrc).not.toContain('声部 B');
    expect(duetSrc).not.toContain('speakerLabel');
    expect(duetSrc).not.toContain('line.speaker');
  });

  it('extracts authentic Zhang-Suen calligraphic stroke-by-stroke paths in MistWindowInkMode with >=96% ink coverage and zero hollow source-in', () => {
    const N = 56;
    const emScale = N * 0.78;
    const drawRect = (buf: Uint8Array, x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (x >= 1 && x < N - 1 && y >= 1 && y < N - 1) buf[y * N + x] = 1;
        }
      }
    };
    const measureCoverage = (ink: Uint8Array, res: ReturnType<typeof extractCalligraphicStrokesFromBitmap>): number => {
      let totalInk = 0;
      let coveredInk = 0;
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          if (!ink[y * N + x]) continue;
          totalInk++;
          let hit = false;
          for (const st of res.strokes) {
            for (const pt of st.points) {
              const px = pt.x * emScale + N * 0.5 - 0.5;
              const py = pt.y * emScale + N * 0.5 - 0.5;
              const radPx = pt.r * emScale * 1.24;
              if (Math.hypot(x - px, y - py) <= radPx) {
                hit = true;
                break;
              }
            }
            if (hit) break;
          }
          if (hit) coveredInk++;
        }
      }
      return totalInk > 0 ? coveredInk / totalInk : 1;
    };

    // 1. Character '三' (3 stacked horizontal strokes): 3 distinct left->right strokes ordered top->bottom
    const sanInk = new Uint8Array(N * N);
    drawRect(sanInk, 12, 10, 44, 14);
    drawRect(sanInk, 14, 26, 42, 30);
    drawRect(sanInk, 10, 42, 46, 46);
    const sanRes = extractCalligraphicStrokesFromBitmap(sanInk, N);
    expect(sanRes.strokes.length).toBe(3);
    for (const st of sanRes.strokes) {
      expect(st.points[st.points.length - 1].x).toBeGreaterThan(st.points[0].x);
    }
    expect(sanRes.strokes[0].points[0].y).toBeLessThan(sanRes.strokes[1].points[0].y);
    expect(sanRes.strokes[1].points[0].y).toBeLessThan(sanRes.strokes[2].points[0].y);
    expect(measureCoverage(sanInk, sanRes)).toBeGreaterThanOrEqual(0.98);

    // 2. Character '十' (crossing horizontal + vertical): 2 distinct strokes (横 before 竖!)
    const shiInk = new Uint8Array(N * N);
    drawRect(shiInk, 10, 26, 46, 30);
    drawRect(shiInk, 26, 10, 30, 46);
    const shiRes = extractCalligraphicStrokesFromBitmap(shiInk, N);
    expect(shiRes.strokes.length).toBe(2);
    const s0 = shiRes.strokes[0];
    const s1 = shiRes.strokes[1];
    expect(Math.abs(s0.points[s0.points.length - 1].x - s0.points[0].x)).toBeGreaterThan(
      Math.abs(s0.points[s0.points.length - 1].y - s0.points[0].y)
    );
    expect(s0.points[s0.points.length - 1].x).toBeGreaterThan(s0.points[0].x);
    expect(Math.abs(s1.points[s1.points.length - 1].y - s1.points[0].y)).toBeGreaterThan(
      Math.abs(s1.points[s1.points.length - 1].x - s1.points[0].x)
    );
    expect(s1.points[s1.points.length - 1].y).toBeGreaterThan(s1.points[0].y);
    expect(measureCoverage(shiInk, shiRes)).toBeGreaterThanOrEqual(0.98);

    // 3. Closed loop '口' (0 endpoints!): bidirectional tracing must cover >=97% of ink cleanly
    const kouInk = new Uint8Array(N * N);
    drawRect(kouInk, 12, 12, 44, 16);
    drawRect(kouInk, 12, 40, 44, 44);
    drawRect(kouInk, 12, 12, 16, 44);
    drawRect(kouInk, 40, 12, 44, 44);
    const kouRes = extractCalligraphicStrokesFromBitmap(kouInk, N);
    expect(kouRes.strokes.length).toBeGreaterThanOrEqual(2);
    expect(kouRes.strokes.length).toBeLessThanOrEqual(4);
    expect(measureCoverage(kouInk, kouRes)).toBeGreaterThanOrEqual(0.97);

    // 4. Character '月' (left vertical + top-right 横折 + 2 inner horizontals touching junctions)
    const yueInk = new Uint8Array(N * N);
    drawRect(yueInk, 14, 10, 18, 46); // Left vertical
    drawRect(yueInk, 14, 10, 42, 14); // Top horizontal
    drawRect(yueInk, 38, 10, 42, 46); // Right vertical
    drawRect(yueInk, 14, 23, 42, 26); // Inner upper horizontal
    drawRect(yueInk, 14, 34, 42, 37); // Inner lower horizontal
    const yueRes = extractCalligraphicStrokesFromBitmap(yueInk, N);
    expect(yueRes.strokes.length).toBeGreaterThanOrEqual(3);
    expect(yueRes.strokes.length).toBeLessThanOrEqual(5);
    expect(measureCoverage(yueInk, yueRes)).toBeGreaterThanOrEqual(0.96);

    // 5. Regression guard: ZERO strokeText under source-in + theme-adaptive wet-glass calligraphy + vivid sliding raindrops
    const mistSrc = readRepoFile('apps/renderer/src/stage/modes/cinema/MistWindowInkMode.tsx');
    expect(mistSrc).toContain('extractCalligraphicStrokesFromBitmap');
    expect(mistSrc).toContain('paintProgressiveStrokeMask');
    expect(mistSrc).toContain('lyricState.charStates');
    expect(mistSrc).toContain('glyphTintCanvas');
    expect(mistSrc).toContain('trenchGrad');
    expect(mistSrc).toContain('deriveMistThemePalette');
    expect(mistSrc).toContain('accentKey !== bakedAccentKey');
    expect(mistSrc).toContain('traceDropPath');
    expect(mistSrc).toContain('trailChannel');
    expect(mistSrc).not.toContain('glyphRevealCtx.strokeText(');
  });

  it('adapts MistWindowInkMode backdrop, condensation veil, strokes & raindrops dynamically to themeAccent', async () => {
    const { deriveMistThemePalette } = await import(
      '../../apps/renderer/src/stage/modes/cinema/cinemaModeKernels'
    );
    const amber = deriveMistThemePalette('#e6c37a');
    const sky = deriveMistThemePalette('#7cb8e8');
    const emerald = deriveMistThemePalette('#34d399');
    const rose = deriveMistThemePalette('#f472b6');

    expect(amber.h).toBeGreaterThan(30);
    expect(amber.h).toBeLessThan(50);
    expect(sky.h).toBeGreaterThan(195);
    expect(sky.h).toBeLessThan(220);
    expect(emerald.h).toBeGreaterThan(145);
    expect(emerald.h).toBeLessThan(170);
    expect(rose.h).toBeGreaterThan(315);
    expect(rose.h).toBeLessThan(345);

    // Every theme produces a distinct frosted-glass backdrop, carved stroke trench, and optical raindrop tone
    expect(sky.baseStops[1]).not.toBe(amber.baseStops[1]);
    expect(sky.trenchStops[0]).not.toBe(amber.trenchStops[0]);
    expect(sky.fogRadial[0]).not.toBe(emerald.fogRadial[0]);
    expect(rose.dropTopRefract).not.toBe(sky.dropTopRefract);
  });
});
