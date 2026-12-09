import { describe, expect, it } from 'vitest';
import {
  BUILTIN_BACKGROUND_LAYERS,
  BUILTIN_LYRIC_LAYERS,
  DEFAULT_DESKTOP_SETTINGS,
  OPEN_SOURCE_NOTICES,
  PROJECT_CORRESPONDING_SOURCE_NOTICE,
  PROJECT_DISTRIBUTED_LICENSE_FILES,
  PROJECT_THIRD_PARTY_DISCLAIMER,
  PROJECT_WARRANTY_DISCLAIMER,
  STAGE_LAYER_COMBINATION_COUNT,
  computeArchimedeanGroovePoint,
  computeBinauralStemPositions,
  computeChamberDspParams,
  computeChorusExpansionParams,
  computeStemTerrariumVisuals,
  computeSteppedEditorialTokens,
  cycleBackgroundLayer,
  cycleLyricLayer,
  evaluateDirectorCutScene,
  getCamelotScaleFrequencies,
  isBackgroundLayerId,
  isLyricLayerId,
  stepPhysicsSandboxBodies,
  type PhysicsWordBody,
} from '@meloharbor/shared';
import {
  buildEditorialPaletteFromRgb,
  contrastRatio,
  ensureWcagAaContrast,
} from '../../apps/renderer/src/utils/coverPalette';

describe('M10 v2.1.0 — Dual-Layer Stage Matrix, 5 Visual Originals & 4 Immersive Audio Engines', () => {
  it('registers 8 independent background layers and all builtin lyric choreography layers (8x29=232 combos)', () => {
    expect(BUILTIN_BACKGROUND_LAYERS).toHaveLength(8);
    expect(BUILTIN_LYRIC_LAYERS).toHaveLength(29);
    expect(STAGE_LAYER_COMBINATION_COUNT).toBe(232);

    const bgIds = new Set(BUILTIN_BACKGROUND_LAYERS.map((b) => b.id));
    const lyricIds = new Set(BUILTIN_LYRIC_LAYERS.map((l) => l.id));
    expect(bgIds.size).toBe(8);
    expect(lyricIds.size).toBe(29);

    expect(isBackgroundLayerId('bg_midnight_train')).toBe(true);
    expect(isBackgroundLayerId('bg_unknown')).toBe(false);
    expect(isLyricLayerId('lyric_movable_sundial')).toBe(true);
    expect(isLyricLayerId('lyric_zine_collage')).toBe(true);
    expect(isLyricLayerId('lyric_invalid')).toBe(false);

    // Cyclic wrap-around forward and backward
    const lastLyricId = BUILTIN_LYRIC_LAYERS[BUILTIN_LYRIC_LAYERS.length - 1].id;
    expect(cycleBackgroundLayer('bg_classic_media', 1)).toBe('bg_halftone_paper');
    expect(cycleBackgroundLayer('bg_halftone_paper', -1)).toBe('bg_classic_media');
    expect(cycleLyricLayer(lastLyricId, 1)).toBe('lyric_clockwork_astrolabe');
    expect(cycleLyricLayer('lyric_clockwork_astrolabe', -1)).toBe(lastLyricId);
  });

  it('extracts Morandi Paper, Porcelain Glow & Movable Ink palettes with guaranteed WCAG AA >= 4.5:1', () => {
    const samples: Array<[number, number, number]> = [
      [250, 248, 240], // near-white cover
      [14, 16, 22], // near-black cover
      [232, 92, 68], // bright coral cover
      [62, 168, 210], // bright cyan cover
      [230, 195, 122], // black-gold cover
    ];

    for (const [r, g, b] of samples) {
      const bundle = buildEditorialPaletteFromRgb(r, g, b);
      expect(contrastRatio(bundle.morandiPaper.primaryText, bundle.morandiPaper.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(bundle.porcelainGlow.primaryText, bundle.porcelainGlow.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(bundle.movableInk.primaryText, bundle.movableInk.bg)).toBeGreaterThanOrEqual(4.5);
      expect(bundle.morandiPaper.contrastRatio).toBeGreaterThanOrEqual(4.5);
      expect(bundle.porcelainGlow.contrastRatio).toBeGreaterThanOrEqual(4.5);
      expect(bundle.movableInk.contrastRatio).toBeGreaterThanOrEqual(4.5);
    }

    // Direct low-contrast input is automatically lifted to >= 4.5:1
    const fixed = ensureWcagAaContrast('#cccccc', '#dddddd', 4.5);
    expect(contrastRatio(fixed, '#dddddd')).toBeGreaterThanOrEqual(4.5);
  });

  it('computes stepped editorial serif scales within 1.0x..2.4x with focal emphasis', () => {
    const tokens = computeSteppedEditorialTokens('夜色温柔像潮汐落进心底', 28);
    expect(tokens.length).toBeGreaterThanOrEqual(2);
    const emphasisTokens = tokens.filter((t) => t.emphasis);
    expect(emphasisTokens).toHaveLength(1);
    for (const tk of tokens) {
      expect(tk.scale).toBeGreaterThanOrEqual(1.0);
      expect(tk.scale).toBeLessThanOrEqual(2.4);
      expect(tk.fontPx).toBeGreaterThanOrEqual(28);
    }
    expect(emphasisTokens[0].scale).toBeGreaterThanOrEqual(2.0);
  });

  it('maps 4-track Stem energies & StemMixer faders cleanly into Stem Terrarium visual mediums', () => {
    const full = computeStemTerrariumVisuals(
      { vocals: 0.8, drums: 0.9, bass: 0.75, other: 0.85 },
      { vocals: 1, drums: 1, bass: 1, other: 1 },
      true
    );
    expect(full.inkDensity).toBeGreaterThan(0.8);
    expect(full.rippleIntensity).toBeGreaterThan(0.8);
    expect(full.tideWaveAmplitude).toBeGreaterThan(50);
    expect(full.fireflyCount).toBeGreaterThan(30);

    // Muting drums & bass & other zeroes their visual mediums immediately
    const soloVocals = computeStemTerrariumVisuals(
      { vocals: 0.8, drums: 0.9, bass: 0.75, other: 0.85 },
      { vocals: 1, drums: 0, bass: 0, other: 0 },
      true
    );
    expect(soloVocals.inkDensity).toBeGreaterThan(0.8);
    expect(soloVocals.rippleIntensity).toBe(0);
    expect(soloVocals.sparkBurstCount).toBe(0);
    expect(soloVocals.tideWaveAmplitude).toBe(0);
    expect(soloVocals.fireflyCount).toBe(0);
  });

  it('engraves monotonic Archimedean acoustic lathe spiral with chorus gold highlight', () => {
    const pStart = computeArchimedeanGroovePoint({
      progress01: 0.1,
      minRadius: 40,
      maxRadius: 240,
      turns: 7,
      loudness01: 0.3,
      chorusActive: false,
    });
    const pChorus = computeArchimedeanGroovePoint({
      progress01: 0.75,
      minRadius: 40,
      maxRadius: 240,
      turns: 7,
      loudness01: 0.9,
      chorusActive: true,
    });
    expect(pChorus.radius).toBeGreaterThan(pStart.radius);
    expect(pChorus.angleRad).toBeGreaterThan(pStart.angleRad);
    expect(pChorus.strokeWidth).toBeGreaterThan(pStart.strokeWidth);
    expect(pStart.isChorusGold).toBe(false);
    expect(pChorus.isChorusGold).toBe(true);
  });

  it('integrates micro-gravity physics sandbox rigid bodies: beat scatter, separation & pinned immobility', () => {
    const initial: PhysicsWordBody[] = [
      {
        id: 'a',
        text: '星光',
        x: 620,
        y: 360,
        vx: 0,
        vy: 0,
        homeX: 620,
        homeY: 360,
        radius: 32,
        mass: 1,
        pinned: false,
        rotation: 0,
        vr: 0,
      },
      {
        id: 'b',
        text: '海风',
        x: 642,
        y: 360,
        vx: 0,
        vy: 0,
        homeX: 642,
        homeY: 360,
        radius: 32,
        mass: 1,
        pinned: true,
        rotation: 0,
        vr: 0,
      },
    ];

    const stepped = stepPhysicsSandboxBodies(initial, 0.016, {
      beatImpulse: 0.95,
      centerX: 640,
      centerY: 360,
      bounds: { width: 1280, height: 720 },
    });

    // Unpinned body 'a' receives radial scatter velocity & separates from overlapping body 'b'
    expect(stepped[0].x).toBeLessThan(initial[0].x);
    expect(Math.hypot(stepped[0].vx, stepped[0].vy)).toBeGreaterThan(1);

    // Pinned star body 'b' stays completely immobile
    expect(stepped[1].x).toBe(initial[1].x);
    expect(stepped[1].y).toBe(initial[1].y);
    expect(stepped[1].vx).toBe(0);
    expect(stepped[1].vy).toBe(0);
  });

  it('evaluates Director Cut choreography state machine across acts with 480ms transitions', () => {
    const intro = evaluateDirectorCutScene({
      progress01: 0.05,
      chorusEnergy: 0.2,
      isChorus: false,
      lineIndex: 0,
      phraseGapSec: 0.5,
    });
    expect(intro.act).toBe('act_intro_poetic');
    expect(intro.subLyricMode).toBe('lyric_poetic_drift');
    expect(intro.transitionDurationMs).toBe(480);

    const chorus = evaluateDirectorCutScene({
      progress01: 0.45,
      chorusEnergy: 0.85,
      isChorus: true,
      lineIndex: 10,
      phraseGapSec: 0.4,
    });
    expect(chorus.act).toBe('act_chorus_kinetic');
    expect(chorus.transitionMask).toBe('inverted_v');
    expect(chorus.transitionDurationMs).toBe(480);

    const bridge = evaluateDirectorCutScene({
      progress01: 0.72,
      chorusEnergy: 0.3,
      isChorus: false,
      lineIndex: 14,
      phraseGapSec: 3.2,
    });
    expect(bridge.act).toBe('act_bridge_shadow');
    expect(bridge.subLyricMode).toBe('lyric_shadow_condense');
  });

  it('computes A1 Binaural 3D HRTF coordinates: orbit_360 locks vocals center & stageCoupled rotates sources', () => {
    const orbitA = computeBinauralStemPositions({
      preset: 'orbit_360',
      timeSec: 0,
      chorusEnergy: 0.8,
      stageCoupled: false,
    });
    const orbitB = computeBinauralStemPositions({
      preset: 'orbit_360',
      timeSec: 3.5,
      chorusEnergy: 0.8,
      stageCoupled: false,
    });

    // Vocals strictly locked on center axis (x === 0) while accompaniment orbits smoothly
    expect(orbitA.vocals.x).toBe(0);
    expect(orbitB.vocals.x).toBe(0);
    expect(orbitA.other.x).not.toBeCloseTo(orbitB.other.x, 1);

    // Stage view coupling ("声随景动") rotates coordinates opposite to yaw
    const uncoupled = computeBinauralStemPositions({
      preset: 'livehouse_front',
      timeSec: 0,
      chorusEnergy: 0.3,
      stageYawRad: Math.PI / 2,
      stageCoupled: false,
    });
    const coupled = computeBinauralStemPositions({
      preset: 'livehouse_front',
      timeSec: 0,
      chorusEnergy: 0.3,
      stageYawRad: Math.PI / 2,
      stageCoupled: true,
    });
    expect(coupled.vocals.x).not.toBeCloseTo(uncoupled.vocals.x, 2);
  });

  it('computes A2 physical acoustic chamber filter curves across all 5 chambers + underwater surface jump', () => {
    const nextRoomNear = computeChamberDspParams({ mode: 'next_room', distance01: 0.1 });
    const nextRoomFar = computeChamberDspParams({ mode: 'next_room', distance01: 0.9 });
    expect(nextRoomFar.lowpassHz).toBeLessThan(nextRoomNear.lowpassHz);
    expect(nextRoomFar.reflectionWet).toBeGreaterThan(nextRoomNear.reflectionWet);

    const tape = computeChamberDspParams({ mode: 'warm_tape', distance01: 0.6 });
    expect(tape.tapeDrive).toBeGreaterThan(0.4);
    expect(tape.wowFlutterDepthSec).toBeGreaterThan(0.0005);

    const sub = computeChamberDspParams({ mode: 'underwater', distance01: 0.5, underwaterSurfaced: false });
    const surfaced = computeChamberDspParams({ mode: 'underwater', distance01: 0.5, underwaterSurfaced: true });
    expect(sub.lowpassHz).toBeLessThan(650);
    expect(surfaced.lowpassHz).toBeGreaterThan(15000);

    // Fletcher-Munson equal-loudness boosts low volume more than high volume
    const quietNight = computeChamberDspParams({ mode: 'late_night', distance01: 0.5, volume01: 0.15 });
    const loudNight = computeChamberDspParams({ mode: 'late_night', distance01: 0.5, volume01: 0.9 });
    expect(quietNight.warmthShelfDb).toBeGreaterThan(loudNight.warmthShelfDb);
  });

  it('computes A3 M/S chorus stereo width (0.92 -> 1.28) and +1.5dB air/bass shelf bloom', () => {
    const verse = computeChorusExpansionParams(0, true, 1.0);
    const chorus = computeChorusExpansionParams(1, true, 1.0);
    const bypassed = computeChorusExpansionParams(1, false, 1.0);

    expect(verse.stereoWidth).toBeCloseTo(0.92, 2);
    expect(chorus.stereoWidth).toBeCloseTo(1.28, 2);
    expect(chorus.airShelfGainDb).toBeCloseTo(1.5, 2);
    expect(chorus.warmBassGainDb).toBeCloseTo(1.5, 2);
    expect(bypassed.stereoWidth).toBe(1.0);
    expect(bypassed.airShelfGainDb).toBe(0);
  });

  it('maps A4 Camelot musical keys to consonant pentatonic harmonic foley frequencies', () => {
    const am = getCamelotScaleFrequencies('8A'); // A minor -> tonic A4 = 440Hz
    const cmaj = getCamelotScaleFrequencies('8B'); // C major -> tonic C4 ~ 261.63Hz
    expect(am).toHaveLength(6);
    expect(am[0]).toBeCloseTo(440, 1);
    expect(cmaj[0]).toBeCloseTo(261.63, 1);
    // Ascending consonant pentatonic order
    for (let i = 1; i < am.length; i++) {
      expect(am[i]).toBeGreaterThan(am[i - 1]);
    }
  });

  it('defaults taskbarWidgetEnabled to false and ships complete permissive Open-Source Notices + GPL-3.0 compliance files', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    expect(DEFAULT_DESKTOP_SETTINGS.taskbarWidgetEnabled).toBe(false);
    expect(OPEN_SOURCE_NOTICES.length).toBeGreaterThanOrEqual(20);
    for (const item of OPEN_SOURCE_NOTICES) {
      expect(['MIT', 'Apache-2.0', 'ISC', 'Public Domain']).toContain(item.license);
    }
    expect(PROJECT_CORRESPONDING_SOURCE_NOTICE).toContain('GPL-3.0');
    expect(PROJECT_WARRANTY_DISCLAIMER).toContain('AS IS');
    expect(PROJECT_THIRD_PARTY_DISCLAIMER).toContain('著作权');
    expect(PROJECT_DISTRIBUTED_LICENSE_FILES).toContain('THIRD-PARTY-LICENSES.txt');

    const root = process.cwd();
    const licenseText = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
    const thirdPartyText = fs.readFileSync(path.join(root, 'THIRD-PARTY-LICENSES.txt'), 'utf8');
    const noticeText = fs.readFileSync(path.join(root, 'NOTICE'), 'utf8');
    const disclaimerText = fs.readFileSync(path.join(root, 'DISCLAIMER.md'), 'utf8');

    expect(licenseText).toContain('GNU GENERAL PUBLIC LICENSE');
    expect(thirdPartyText).toContain('Apache License');
    expect(thirdPartyText).toContain('BudouX');
    expect(thirdPartyText).toContain('Koffi');
    expect(noticeText).toContain('GPL-3.0');
    expect(disclaimerText).toContain('THERE IS NO WARRANTY');
  });
});
