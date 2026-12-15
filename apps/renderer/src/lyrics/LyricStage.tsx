// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlignCenter,
  BookOpen,
  ChevronDown,
  Cpu,
  Disc3,
  Download,
  Hand,
  Image as ImageIcon,
  ImagePlus,
  Orbit,
  Palette,
  RefreshCw,
  Repeat,
  RotateCcw,
  Search,
  Sliders,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  LyricLayerCategory,
  ParsedLyrics,
  SpatialInteractionMode,
  StageModeCategory,
  TrueSyncModelStatus,
} from '@meloharbor/shared';
import {
  BUILTIN_BACKGROUND_LAYERS,
  BUILTIN_LYRIC_LAYERS,
  LYRIC_LAYER_CATEGORIES,
  STAGE_LAYER_COMBINATION_COUNT,
  STAGE_MODE_CATEGORIES,
  STAGE_MODE_MANIFEST,
  computeEffectiveLyricMs,
  computeEffectiveLyricOffsetMs,
  getBackgroundLayerMeta,
  getLyricLayerMeta,
  getLyricLayersByCategory,
} from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';
import { playbackClock } from '../audio/playbackClock';
import { KaraokeLineRenderer } from './KaraokeLineRenderer';
import { AudioLatencyCalibrator } from './AudioLatencyCalibrator';
import { isWebGL3DLyricsActive } from '../stage/StageBackdrop';
import { listRegisteredStageModes } from '../stage/registry';
import { MicroGuideCard } from '../components/MicroGuideCard';
import { isInstrumentalLyrics } from './instrumental';

const INTERACTION_CYCLE: SpatialInteractionMode[] = ['split', 'linked', 'particles_only'];
const INTERACTION_LABEL: Record<SpatialInteractionMode, string> = {
  split: '分离交互',
  linked: '空间联动',
  particles_only: '锁定歌词',
};
const INTERACTION_HINT: Record<SpatialInteractionMode, string> = {
  split: '分离交互 · 按住歌词平移 · 拖空白转粒子 · 滚轮缩放 · 双击回正',
  linked: '空间联动 · 按住拖动同轴旋转粒子与歌词 · 滚轮缩放 · 双击回正',
  particles_only: '歌词已锁定 · 按住拖动自由旋转粒子 · 单击触发光波 · 双击回正',
};

function formatTrueSyncPillLabel(lyrics: ParsedLyrics | null, calibrating: boolean): string {
  if (calibrating) return '音节校准中…';
  if (!lyrics || lyrics.lines.length === 0) return '待同步';
  const shiftMs = Math.round(lyrics.masterShiftMs ?? 0);
  const shiftTag = Math.abs(shiftMs) >= 20 ? (shiftMs > 0 ? ` +${shiftMs}ms` : ` ${shiftMs}ms`) : '';
  const srcTag =
    lyrics.format === 'krc'
      ? 'KRC'
      : lyrics.format === 'yrc'
        ? 'YRC'
        : lyrics.format === 'qrc'
          ? 'QRC'
          : lyrics.format === 'ttml'
            ? 'TTML'
            : '跨源';
  const hasWordTimings = lyrics.lines.some((l) => Array.isArray(l.words) && l.words.length >= 2);
  switch (lyrics.syllableAlignedBy) {
    case 'ctc_forced_align':
      return `AI 音素对齐${shiftTag}`;
    case 'amll_ttml':
      return `AMLL 逐音节${shiftTag}`;
    case 'cross_source_calibrated':
      return `${srcTag} 已校偏${shiftTag || ' 0ms'}`;
    case 'native_verbatim':
      return `${srcTag} 逐字${shiftTag}`;
    case 'formant_hpss_dp':
      return `共振峰音节对齐${shiftTag}`;
    default:
      return hasWordTimings ? `逐字同步${shiftTag}` : '行级同步';
  }
}

export const LyricStage: React.FC<{ chromeVisible: boolean }> = ({ chromeVisible }) => {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const storeActiveIdx = usePlayerStore((s) => s.activeLyricIndex);
  const [rafActiveIdx, setRafActiveIdx] = useState<number>(storeActiveIdx);
  const isChorusActive = usePlayerStore((s) => s.isChorusActive);
  const trackLyricOffsetMs = usePlayerStore((s) => s.trackLyricOffsetMs);
  const playing = usePlayerStore((s) => s.playing);
  const visual = usePlayerStore((s) => s.settings.visual);
  const loopA = usePlayerStore((s) => s.loopA);
  const loopB = usePlayerStore((s) => s.loopB);

  const userLyricOffsetMs = (visual.lyricOffsetMs ?? 0) + trackLyricOffsetMs;
  const totalLyricOffsetMs = computeEffectiveLyricOffsetMs(lyrics, userLyricOffsetMs);
  const activeIdx = !isWebGL3DLyricsActive(visual) && lyrics && lyrics.lines.length > 0 ? rafActiveIdx : storeActiveIdx;

  // 120Hz rAF active-line detection for 2D Panoramic & Vinyl views (<8ms response, never stalled by 250ms timeupdate!)
  useEffect(() => {
    setRafActiveIdx(storeActiveIdx);
  }, [storeActiveIdx, currentTrack?.trackId]);

  useEffect(() => {
    if (isWebGL3DLyricsActive(visual) || !lyrics || lyrics.lines.length === 0) return;
    const lines = lyrics.lines;
    const findLine = () => {
      const effectiveMs = computeEffectiveLyricMs({
        audiblePosSec: playbackClock.getAudibleTimeSec(),
        lrcOffsetMs: lyrics.offsetMs,
        audioClipStartMs: lyrics.audioClipStartMs,
        masterShiftMs: lyrics.masterShiftMs,
        userOffsetMs: userLyricOffsetMs,
      });
      let idx = -1;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].startMs <= effectiveMs) idx = i;
        else break;
      }
      setRafActiveIdx((prev) => (prev === idx ? prev : idx));
    };
    findLine();
    if (!playing) return;
    let rafId = 0;
    const tick = () => {
      findLine();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [lyrics, playing, totalLyricOffsetMs, visual]);

  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const adjustTrackLyricOffset = usePlayerStore((s) => s.adjustTrackLyricOffset);
  const pickBackgroundImage = usePlayerStore((s) => s.pickBackgroundImage);
  const pickCurrentTrackCover = usePlayerStore((s) => s.pickCurrentTrackCover);
  const toggleAbLoopPoint = usePlayerStore((s) => s.toggleAbLoopPoint);
  const setLyricPosterOpen = usePlayerStore((s) => s.setLyricPosterOpen);
  const setStageWorkbenchOpen = usePlayerStore((s) => s.setStageWorkbenchOpen);
  const openScenePanel = usePlayerStore((s) => s.openScenePanel);
  const openSongNotesModal = usePlayerStore((s) => s.openSongNotesModal);
  const meloMods = usePlayerStore((s) => s.meloMods);
  const translateCurrentTrackLyrics = usePlayerStore((s) => s.translateCurrentTrackLyrics);
  const pushToast = usePlayerStore((s) => s.pushToast);
  const currentRhythmVerdict = usePlayerStore((s) => s.currentRhythmVerdict);
  const analyzingRhythmTrackId = usePlayerStore((s) => s.analyzingRhythmTrackId);
  const trueSyncCalibrating = usePlayerStore((s) => s.trueSyncCalibrating);
  const recalibrateCurrentTrackLyrics = usePlayerStore((s) => s.recalibrateCurrentTrackLyrics);

  const [searchingLrc, setSearchingLrc] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [presetMenuTab, setPresetMenuTab] = useState<'layered' | 'preset'>('layered');
  const [layeredCatFilter, setLayeredCatFilter] = useState<LyricLayerCategory | 'all'>('all');
  const [presetCatFilter, setPresetCatFilter] = useState<StageModeCategory | 'all'>('all');
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [syncMenuOpen, setSyncMenuOpen] = useState(false);
  const [showInlineCalibrator, setShowInlineCalibrator] = useState(false);
  const [ctcModelStatus, setCtcModelStatus] = useState<TrueSyncModelStatus | null>(null);
  const [ctcModelBusy, setCtcModelBusy] = useState(false);
  const activeDomLineRef = useRef<HTMLDivElement | null>(null);
  const domLyricsScrollRef = useRef<HTMLDivElement | null>(null);
  const toolsActive = Boolean(visual.adaptiveCoverAccent || loopA !== null || trackLyricOffsetMs !== 0);
  const syncPillLabel = formatTrueSyncPillLabel(lyrics, trueSyncCalibrating);

  useEffect(() => {
    if (!syncMenuOpen) return;
    let cancelled = false;
    const fetchStatus = async () => {
      try {
        const st = await window.meloharbor.trueSyncGetModelStatus?.();
        if (!cancelled && st) setCtcModelStatus(st);
      } catch {
        // non-fatal
      }
    };
    void fetchStatus();
    return () => {
      cancelled = true;
    };
  }, [syncMenuOpen]);

  // Desktop Escape & Android Hardware Back hook for portaled Stage toolbar popovers
  useEffect(() => {
    const win = window as unknown as { __auruneCloseStagePopovers?: () => boolean };
    win.__auruneCloseStagePopovers = () => {
      if (presetMenuOpen || importMenuOpen || toolsMenuOpen || syncMenuOpen || showInlineCalibrator) {
        setPresetMenuOpen(false);
        setImportMenuOpen(false);
        setToolsMenuOpen(false);
        setSyncMenuOpen(false);
        setShowInlineCalibrator(false);
        return true;
      }
      return false;
    };
    return () => {
      delete win.__auruneCloseStagePopovers;
    };
  }, [presetMenuOpen, importMenuOpen, toolsMenuOpen, syncMenuOpen, showInlineCalibrator]);

  // Single source of truth with StageBackdrop -> ZERO duplicate lyrics ever!
  const lyricsRenderedInWebGL3D = isWebGL3DLyricsActive(visual);
  const interactionMode: SpatialInteractionMode = visual.interactionMode || 'split';

  useEffect(() => {
    if (domLyricsScrollRef.current) {
      domLyricsScrollRef.current.scrollTop = 0;
    }
  }, [currentTrack?.trackId]);

  useEffect(() => {
    if (!lyricsRenderedInWebGL3D && visual.stageLayout === 'vinyl' && activeDomLineRef.current) {
      activeDomLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeIdx, lyricsRenderedInWebGL3D, visual.stageLayout]);

  const handleFetchOnlineLyrics = async () => {
    if (!currentTrack || searchingLrc) return;
    const targetTrackId = currentTrack.trackId;
    const targetEpoch = usePlayerStore.getState().playbackEpoch;
    setSearchingLrc(true);
    try {
      const res = await window.meloharbor.lyricsSearchOnlineAndSave(targetTrackId);
      const latest = usePlayerStore.getState();
      if (latest.playbackEpoch !== targetEpoch || latest.currentTrack?.trackId !== targetTrackId) {
        return;
      }
      if (res.saved && res.lyrics) {
        usePlayerStore.setState({ lyrics: res.lyrics });
        pushToast(res.message, 'success');
        if (usePlayerStore.getState().settings.visual.showTranslation) {
          void translateCurrentTrackLyrics({ silent: true });
        }
        // Automatically run True-Sync v2.2 syllable alignment on newly fetched online lyrics
        void recalibrateCurrentTrackLyrics();
      } else {
        pushToast(res.message, 'warn');
      }
    } finally {
      setSearchingLrc(false);
    }
  };

  const cycleInteractionMode = () => {
    const idx = INTERACTION_CYCLE.indexOf(interactionMode);
    const next = INTERACTION_CYCLE[(idx + 1) % INTERACTION_CYCLE.length];
    void updateVisualSettings({ interactionMode: next });
    pushToast(`已切换交互模式：${INTERACTION_LABEL[next]}`, 'info');
  };

  const instrumental = isInstrumentalLyrics(lyrics);
  const effectiveLines = instrumental ? [] : (lyrics?.lines ?? []);
  const activeLine = !instrumental && activeIdx >= 0 && lyrics ? lyrics.lines[activeIdx] : null;
  const nextLine =
    !instrumental && activeIdx + 1 >= 0 && lyrics && activeIdx + 1 < lyrics.lines.length
      ? lyrics.lines[activeIdx + 1]
      : null;

  const currentPresetMeta =
    STAGE_MODE_MANIFEST.find((p) => p.id === visual.startidePreset) ?? STAGE_MODE_MANIFEST[0];
  // Only show spatial interaction, vinyl layout, and particle controls on stages that actually support them
  const isSpatial3DActive =
    lyricsRenderedInWebGL3D &&
    visual.stageArchitecture !== 'layered_mix' &&
    currentPresetMeta.engine === 'three_spatial';
  const supportsVinylLayout = !lyricsRenderedInWebGL3D || isSpatial3DActive;

  return (
    <div
      data-testid="lyric-stage"
      data-layout={visual.stageLayout}
      data-lyrics-3d={lyricsRenderedInWebGL3D ? 'true' : 'false'}
      data-active-lyric-index={activeIdx}
      data-chorus-active={isChorusActive ? 'true' : 'false'}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 40px',
        pointerEvents: 'none',
      }}
      onClick={() => {
        if (presetMenuOpen) setPresetMenuOpen(false);
        if (importMenuOpen) setImportMenuOpen(false);
        if (toolsMenuOpen) setToolsMenuOpen(false);
        if (syncMenuOpen) setSyncMenuOpen(false);
      }}
    >
      {/* MODE A: WebGL Native 3D Spatial Lyrics (rendered inside SpatialParticleUniverse!) */}
      {lyricsRenderedInWebGL3D ? (
        <>
          <div className="mh-sr-only" data-testid="stage-active-lyric">
            {activeLine?.text || currentTrack?.title || 'Aurune · 3D 空间声场'}
          </div>
          <div className="mh-sr-only" data-testid="stage-active-translation">
            {activeLine
              ? visual.showTranslation
                ? activeLine.translation || ''
                : ''
              : currentTrack?.artist || ''}
          </div>
          <div className="mh-sr-only" data-testid="stage-next-lyric">
            {nextLine?.text || (instrumental ? currentTrack?.artist || '' : '')}
          </div>

          {/* Background particle toggle now lives in Settings → 3D 空间 → 背景粒子特效, keeping the stage chrome clean. */}

          {/* Crisp Top Hint Pill showing active interaction mode (only on interactive Three.js 3D stages, hidden in layered_mix!) */}
          {visual.stageArchitecture !== 'layered_mix' && currentPresetMeta.engine === 'three_spatial' && (
          <>
          <div
            data-stage-ui="true"
            className={`mh-stage-desktop-hint mh-liquid-surface mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
            style={{
              position: 'absolute',
              top: 8,
              pointerEvents: 'auto',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '5px 14px',
              borderRadius: 999,
              overflow: 'hidden',
              fontSize: 11,
              color: 'var(--mh-accent-soft)',
            }}
          >
            <Orbit size={12} color="var(--mh-accent)" />
            <span>{INTERACTION_HINT[interactionMode]}</span>
            {visual.rhythmEmotionMotionEnabled !== false && (analyzingRhythmTrackId || currentRhythmVerdict) && (
              <span
                data-testid="stage-rhythm-verdict-pill"
                style={{
                  padding: '1px 8px',
                  borderRadius: 999,
                  background: 'rgba(var(--mh-accent-rgb), 0.14)',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
                  color: 'var(--mh-accent-soft)',
                  fontSize: 10.5,
                  letterSpacing: 0.2,
                }}
                title={
                  currentRhythmVerdict
                    ? `节奏情感分析已锁定：${currentRhythmVerdict.emotionLabel} · ${currentRhythmVerdict.rhythmLabel}（动态倍率 ${currentRhythmVerdict.motionScale.toFixed(2)}x）`
                    : '播放前正在分析当前曲目的节奏与情感…'
                }
              >
                {analyzingRhythmTrackId
                  ? '分析节奏情感中…'
                  : `${currentRhythmVerdict!.emotionLabel} · ${currentRhythmVerdict!.bpmUsed} BPM`}
              </span>
            )}
            <button
              className="mh-btn mh-btn-ghost"
              style={{ padding: '1px 6px', fontSize: 10, color: 'var(--mh-accent)' }}
              onClick={() => window.dispatchEvent(new Event('meloharbor:reset3dView'))}
              title="重置 3D 粒子与歌词视角"
            >
              <RotateCcw size={10} /> 回正
            </button>
          </div>
            <div
              data-stage-ui="true"
              className={`mh-stage-desktop-hint mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
              style={{ position: 'absolute', top: 50, left: 26, maxWidth: 340, zIndex: 40 }}
            >
              <MicroGuideCard guideKey="spatial_split" compact />
            </div>
          </>
          )}

          {/* In Right-Side 3D Vinyl mode, offer a subtle hoverable "更换封面" pill below the right 3D cover */}
          {visual.stageArchitecture !== 'layered_mix' &&
            visual.stageLayout === 'vinyl' &&
            currentPresetMeta.engine === 'three_spatial' &&
            visual.startidePreset !== 'astrolabe_clock' &&
            visual.startidePreset !== 'kinetic_editorial' &&
            visual.startidePreset !== 'orbit_ring' && (
            <div
              data-stage-ui="true"
              className={`mh-stage-cover-replace-pill mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
              style={{
                position: 'absolute',
                right: '11%',
                bottom: 84,
                pointerEvents: 'auto',
              }}
            >
              <button
                className="mh-btn"
                style={{ fontSize: 11, padding: '5px 12px', borderRadius: 999 }}
                onClick={() => void pickCurrentTrackCover()}
              >
                <ImagePlus size={12} color="#e5e5ea" /> 替换当前歌曲封面
              </button>
            </div>
          )}
        </>
      ) : visual.stageLayout === 'vinyl' ? (
        /* MODE B1: Non-WebGL (Silk / Darkroom / Clean Photo) — LARGE RIGHT-SIDE ALBUM COVER + VINYL + LEFT SCROLLING LYRICS */
        <div
          data-stage-ui="true"
          className="mh-stage-vinyl-grid"
          style={{
            width: '100%',
            maxWidth: 'min(1560px, 92vw)',
            height: '78%',
            display: 'grid',
            gridTemplateColumns: '1.22fr 0.95fr',
            gap: 44,
            alignItems: 'center',
            pointerEvents: 'auto',
          }}
        >
          {/* Left: Interactive Scrolling Multi-Line Lyrics */}
          <div
            ref={domLyricsScrollRef}
            style={{
              height: '100%',
              overflowY: 'auto',
              padding: '30% 18px',
              maskImage: 'linear-gradient(transparent 0%, #000 18%, #000 82%, transparent 100%)',
              WebkitMaskImage: 'linear-gradient(transparent 0%, #000 18%, #000 82%, transparent 100%)',
            }}
          >
            {effectiveLines.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {effectiveLines.map((line, i) => {
                  const isActive = i === activeIdx;
                  return (
                    <div
                      key={`${line.startMs}_${i}`}
                      ref={isActive ? activeDomLineRef : null}
                      data-testid={isActive ? 'stage-active-lyric' : undefined}
                      style={{
                        textAlign: 'left',
                        cursor: 'default',
                        padding: '4px 0',
                        opacity: isActive ? 1 : 0.48,
                        transform: isActive ? 'scale(1.03)' : 'scale(1)',
                        transformOrigin: 'left center',
                        transition: 'all 260ms cubic-bezier(0.22, 1, 0.36, 1)',
                      }}
                    >
                      {visual.showRomaji && line.romaji && (
                        <div className="mh-lyric-sub" style={{ fontSize: 12, marginBottom: 2 }}>
                          {line.romaji}
                        </div>
                      )}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                        <div
                          className="mh-lyric-core"
                          style={{
                            fontSize: isActive ? Math.min(72, Math.round(visual.lyricSize * 0.78)) : Math.max(18, Math.min(34, Math.round(visual.lyricSize * 0.4))),
                          }}
                        >
                          {isActive ? (
                            <KaraokeLineRenderer
                              line={line}
                              active={true}
                              playing={playing}
                              offsetMs={totalLyricOffsetMs}
                            />
                          ) : (
                            line.text
                          )}
                        </div>
                        {visual.showTranslation && line.translation && (
                          <div
                            data-testid={isActive ? 'stage-active-translation' : undefined}
                            className="mh-lyric-sub"
                            style={{
                              fontSize: isActive ? Math.max(15, Math.round(visual.lyricSize * 0.34)) : 13,
                              color: isActive ? 'rgba(252, 244, 226, 0.90)' : 'rgba(220, 214, 202, 0.62)',
                              lineHeight: 1.32,
                            }}
                          >
                            {line.translation}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div style={{ textAlign: 'left', paddingTop: 40 }}>
                <div data-testid="stage-active-lyric" className="mh-lyric-core" style={{ fontSize: 34 }}>
                  {currentTrack?.title || 'Aurune'}
                </div>
                <div className="mh-lyric-sub" style={{ fontSize: 16, marginTop: 10, opacity: 0.82 }}>
                  {currentTrack?.artist || '暂无同步歌词'}
                </div>
              </div>
            )}
          </div>

          {/* Right: LARGE Luminous Album Cover Sleeve + Half-Peeking Spinning Vinyl Disc (Outer 1/3 Black + Inner 2/3 Cover!) */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18 }}>
            <div style={{ position: 'relative', width: 448, height: 316, display: 'flex', alignItems: 'center' }}>
              {/* Spinning Vinyl Disc: centered on sleeve's right edge (x=306px) so cleanly HALF (50%) peeks out!
                  Diameter 276px -> outer 1/3 black vinyl (46px rim), inner 2/3 cover fill (184px diameter = exact 2/3!), spinning smoothly! */}
              <div
                className={`mh-vinyl-disc ${playing ? '' : 'paused'}`}
                style={{
                  position: 'absolute',
                  left: 168,
                  width: 276,
                  height: 276,
                  borderRadius: '50%',
                  background:
                    'repeating-radial-gradient(circle, #0d0d0f 0px, #0d0d0f 4px, #191817 5px, #0a0a0c 6px)',
                  border: '1.5px solid rgba(var(--mh-accent-rgb), 0.52)',
                  boxShadow: '0 22px 58px rgba(0,0,0,0.74), inset 0 0 18px rgba(255,255,255,0.06)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {/* Rotating specular highlight wedge so outer black 1/3 spin is unmistakably visible */}
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    borderRadius: '50%',
                    background:
                      'conic-gradient(from 18deg, transparent 0deg, rgba(255,255,255,0.09) 28deg, transparent 58deg, transparent 180deg, rgba(255,255,255,0.09) 208deg, transparent 238deg)',
                    pointerEvents: 'none',
                  }}
                />
                {/* Inner 2/3 Full-Bleed Rotating Album Cover Fill (184 / 276 = 66.7%) */}
                <div
                  style={{
                    position: 'relative',
                    width: 184,
                    height: 184,
                    borderRadius: '50%',
                    overflow: 'hidden',
                    border: '1.5px solid rgba(var(--mh-accent-rgb), 0.56)',
                    background: 'linear-gradient(135deg, #252018, #0e0c09)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {currentCoverUrl ? (
                    <img
                      src={currentCoverUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <Disc3 size={56} color="var(--mh-accent)" />
                  )}
                  {/* Tiny center turntable spindle hole */}
                  <div
                    style={{
                      position: 'absolute',
                      width: 14,
                      height: 14,
                      borderRadius: '50%',
                      background: '#09090b',
                      border: '1.5px solid rgba(var(--mh-accent-rgb), 0.65)',
                    }}
                  />
                </div>
              </div>

              {/* Large Front Album Cover Card (306 x 306) */}
              <div
                style={{
                  position: 'relative',
                  zIndex: 2,
                  width: 306,
                  height: 306,
                  borderRadius: 24,
                  overflow: 'hidden',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                  boxShadow: '0 26px 64px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.22)',
                  background: 'linear-gradient(145deg, #1b1712 0%, #100e0b 58%, #050504 100%)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {currentCoverUrl ? (
                  <img
                    src={currentCoverUrl}
                    alt={currentTrack?.title || '专辑封面'}
                    referrerPolicy="no-referrer"
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  <div style={{ textAlign: 'center', padding: 24 }}>
                    <div
                      style={{
                        fontSize: 82,
                        fontWeight: 500,
                        color: '#ffffff',
                        lineHeight: 1.1,
                      }}
                    >
                      {(currentTrack?.title || '音').slice(0, 1)}
                    </div>
                    <div style={{ fontSize: 18, fontWeight: 600, color: '#f5f5f7', marginTop: 12 }}>
                      {currentTrack?.title || 'Aurune'}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginTop: 6 }}>
                      {currentTrack?.artist || '点击下方可导入自定义封面图'}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
              <div style={{ fontSize: 18, fontWeight: 600, color: '#ffffff' }}>
                {currentTrack?.title || '未选择曲目'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                {currentTrack ? `${currentTrack.artist} · ${currentTrack.album}` : ''}
              </div>
              <button
                className="mh-btn"
                style={{ fontSize: 11, padding: '5px 14px', borderRadius: 999 }}
                onClick={() => void pickCurrentTrackCover()}
              >
                <ImagePlus size={12} color="#e5e5ea" /> 替换当前歌曲封面
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* MODE B2: Non-WebGL Panoramic Centered Lyrics */
        <div
          style={{
            maxWidth: 1080,
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
            pointerEvents: 'auto',
          }}
        >
          {activeLine && visual.showRomaji && activeLine.romaji && (
            <div className="mh-lyric-sub" style={{ fontSize: 14 }}>
              {activeLine.romaji}
            </div>
          )}
          <div
            key={`active-lrc-${activeIdx}-${activeLine?.text ?? ''}`}
            className="mh-lyric-enter"
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}
          >
            <div
              data-testid="stage-active-lyric"
              className="mh-lyric-core"
              style={{ fontSize: visual.lyricSize, lineHeight: 1.28, fontWeight: 600, letterSpacing: 1.2 }}
            >
              {activeLine ? (
                <KaraokeLineRenderer
                  line={activeLine}
                  active={true}
                  playing={playing}
                  offsetMs={totalLyricOffsetMs}
                />
              ) : (
                currentTrack?.title || '选择一首歌，进入空间舞台'
              )}
            </div>
            {activeLine && visual.showTranslation && activeLine.translation && (
              <div
                data-testid="stage-active-translation"
                className="mh-lyric-sub"
                style={{
                  fontSize: Math.max(16, Math.round(visual.lyricSize * 0.38)),
                  color: 'rgba(252, 244, 226, 0.92)',
                  textShadow: '0 2px 14px rgba(0, 0, 0, 0.65)',
                  lineHeight: 1.35,
                }}
              >
                {activeLine.translation}
              </div>
            )}
          </div>
          {(visual.showNextLine || instrumental) && (
            <div
              data-testid="stage-next-lyric"
              className="mh-lyric-sub"
              style={{
                cursor: 'default',
                fontSize: Math.max(15, Math.min(22, visual.lyricSize * 0.34)),
                opacity: instrumental ? 0.82 : 0.7,
                marginTop: 6,
                minHeight: 26,
              }}
            >
              {nextLine
                ? nextLine.text
                : instrumental && currentTrack
                  ? currentTrack.artist || ''
                  : !lyrics?.lines.length && currentTrack
                    ? currentTrack.artist || ''
                    : ''}
            </div>
          )}
        </div>
      )}

      {/* Clean, Grouped Stage Floating Micro-Toolbar (Unified Apple iPhone Liquid Glass 4.0 Pill) */}
      {(visual.stageChromeStyle || 'classic_bar') === 'classic_bar' && (
      <div
        data-stage-ui="true"
        className={`mh-stage-toolbar mh-liquid-surface mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          bottom: 16,
          pointerEvents: 'auto',
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'nowrap',
          whiteSpace: 'nowrap',
          maxWidth: '96vw',
          gap: 3,
          padding: '5px 10px',
          borderRadius: 999,
          overflow: 'hidden',
        }}
      >
        {/* 1. Stage Mode & Dynamic Lyric Engine Popover Picker */}
        {lyricsRenderedInWebGL3D && (
          <button
            type="button"
            data-testid="stage-preset-picker-btn"
            className={`mh-btn ${presetMenuOpen ? 'mh-btn-active' : 'mh-btn-ghost'}`}
            style={{ padding: '4px 10px', fontSize: 12, color: 'var(--mh-accent-soft)', flexShrink: 0 }}
            onClick={(e) => {
              e.stopPropagation();
              setPresetMenuOpen((v) => !v);
              setImportMenuOpen(false);
              setToolsMenuOpen(false);
              setSyncMenuOpen(false);
            }}
          >
            <Orbit size={13} color="var(--mh-accent)" />{' '}
            {visual.stageArchitecture === 'layered_mix'
              ? `${getLyricLayerMeta(visual.lyricLayerId).shortName} × ${getBackgroundLayerMeta(visual.backgroundLayerId).shortName}`
              : currentPresetMeta.name}{' '}
            <ChevronDown size={12} />
          </button>
        )}

        {/* 1b. Auto-Stage Director Toggle (auto-picks stage & theme by BPM, rhythm & emotion) */}
        <button
          type="button"
          data-testid="stage-auto-match-btn"
          className={`mh-btn ${visual.autoStageMatch ? 'mh-btn-active' : 'mh-btn-ghost'}`}
          style={{ padding: '4px 10px', fontSize: 12, flexShrink: 0 }}
          onClick={() => {
            const next = !visual.autoStageMatch;
            void updateVisualSettings({ autoStageMatch: next });
            if (!next) {
              pushToast('已关闭自动搭配，保持当前舞台与主题色', 'info');
            }
          }}
          title="开启后将从全部 61 套一体舞台与 29 套双层混搭舞台中，按曲风、节奏与意境智能轮换匹配且不轻易重复"
        >
          <Sparkles size={13} color={visual.autoStageMatch ? 'var(--mh-accent)' : '#e5e5ea'} />
          自动搭配
        </button>

        {/* 2. Separated Interaction Mode Toggle — shown ONLY on interactive 3D Spatial stages */}
        {isSpatial3DActive && (
          <button
            data-testid="stage-interaction-mode-btn"
            className="mh-btn mh-btn-ghost"
            style={{ padding: '4px 10px', fontSize: 12 }}
            onClick={cycleInteractionMode}
            title="切换鼠标交互：分离交互（粒子仅单击波纹）/ 空间联动 / 锁定歌词"
          >
            <Hand size={13} color="#e5e5ea" /> {INTERACTION_LABEL[interactionMode]}
          </button>
        )}

        {/* 3. Layout Switcher (Panoramic Lyrics vs Vinyl View) — shown ONLY when Vinyl layout is supported */}
        {supportsVinylLayout && (
          <button
            data-testid="stage-layout-toggle"
            className={`mh-btn ${visual.stageLayout === 'vinyl' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
            style={{ padding: '4px 10px', fontSize: 12, whiteSpace: 'nowrap', flexShrink: 0 }}
            onClick={() =>
              void updateVisualSettings({
                stageLayout: visual.stageLayout === 'panoramic' ? 'vinyl' : 'panoramic',
              })
            }
            title="切换全景歌词 / 黑胶视图"
          >
            {visual.stageLayout === 'panoramic' ? <Disc3 size={13} /> : <AlignCenter size={13} />}
            {visual.stageLayout === 'panoramic' ? '黑胶视图' : '全景歌词'}
          </button>
        )}

        {/* 4. Direct Import Image Popover (Background Image OR Song Cover!) */}
        <button
          type="button"
          data-testid="stage-import-image-btn"
          className={`mh-btn ${importMenuOpen ? 'mh-btn-active' : 'mh-btn-ghost'}`}
          style={{ padding: '4px 10px', fontSize: 12, flexShrink: 0 }}
          onClick={(e) => {
            e.stopPropagation();
            setImportMenuOpen((v) => !v);
            setPresetMenuOpen(false);
            setToolsMenuOpen(false);
            setSyncMenuOpen(false);
          }}
        >
          <ImagePlus size={13} color="#e5e5ea" /> 自定义背景
        </button>

        {/* 4b. Background 3D Particle Effects Toggle — shown ONLY on 3D Spatial Particle stages */}
        {isSpatial3DActive && (
          <button
            type="button"
            data-testid="stage-particles-toggle-btn"
            className={`mh-btn ${visual.particlesEnabled !== false ? 'mh-btn-active' : 'mh-btn-ghost'}`}
            style={{ padding: '4px 9px', fontSize: 12, flexShrink: 0 }}
            onClick={() => {
              const next = visual.particlesEnabled === false;
              void updateVisualSettings({ particlesEnabled: next });
              pushToast(
                next
                  ? '已开启背景 3D 粒子特效'
                  : '已关闭背景 3D 粒子特效（歌词与背景照常显示，更省电流畅）',
                'info'
              );
            }}
            title={
              visual.particlesEnabled !== false
                ? '点击关闭背景 3D 粒子特效（可降低 GPU/CPU 占用）'
                : '点击重新开启背景 3D 粒子特效'
            }
          >
            <Sparkles
              size={13}
              color={visual.particlesEnabled !== false ? 'var(--mh-accent)' : 'rgba(229, 229, 234, 0.55)'}
            />
            {visual.particlesEnabled !== false ? '粒子开' : '粒子关'}
          </button>
        )}

        {/* 4.5 True-Sync v2.2 Minimalist Syllable Sync Status Pill */}
        {currentTrack && (
          <button
            type="button"
            data-testid="stage-sync-status-pill"
            className={`mh-btn ${syncMenuOpen ? 'mh-btn-active' : 'mh-btn-ghost'}`}
            style={{
              padding: '4px 9px',
              fontSize: 11.5,
              flexShrink: 0,
              color:
                trueSyncCalibrating || lyrics?.syllableAlignedBy === 'ctc_forced_align' || lyrics?.syllableAlignedBy === 'amll_ttml'
                  ? 'var(--mh-accent-soft)'
                  : 'rgba(240, 240, 244, 0.86)',
              fontVariantNumeric: 'tabular-nums',
            }}
            onClick={(e) => {
              e.stopPropagation();
              setSyncMenuOpen((v) => !v);
              setPresetMenuOpen(false);
              setImportMenuOpen(false);
              setToolsMenuOpen(false);
            }}
            title="True-Sync v2.2 音节级同步状态 · 点击管理一键校准、AI 模型、声画延迟校准器与 ±25ms 微调"
          >
            <Cpu size={12} color={trueSyncCalibrating ? 'var(--mh-accent)' : '#d8dce6'} />
            <span>{syncPillLabel}</span>
          </button>
        )}

        <span style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.16)', margin: '0 2px' }} />

        {/* 5. Consolidated Stage Tools Popover Button (取色 + 歌词偏移 -0.2s/+0.2s + A-B 复读) */}
        <button
          type="button"
          data-testid="stage-tools-menu-btn"
          className={`mh-btn ${toolsMenuOpen || toolsActive ? 'mh-btn-active' : 'mh-btn-ghost'}`}
          style={{ padding: '4px 9px', fontSize: 12, flexShrink: 0 }}
          onClick={(e) => {
            e.stopPropagation();
            setToolsMenuOpen((v) => !v);
            setPresetMenuOpen(false);
            setImportMenuOpen(false);
            setSyncMenuOpen(false);
          }}
          title="快捷工具：封面取色 · 歌词偏移 (-0.2s/+0.2s) · A-B 复读"
        >
          <Wand2 size={13} color={toolsActive ? 'var(--mh-accent)' : '#e5e5ea'} /> 工具
          {toolsActive && (
            <span
              style={{
                width: 5,
                height: 5,
                borderRadius: '50%',
                background: 'var(--mh-accent)',
                display: 'inline-block',
              }}
            />
          )}
          <ChevronDown size={11} />
        </button>
        {!lyrics?.lines.length && currentTrack && (
          <button
            className="mh-btn mh-btn-ghost"
            style={{ padding: '4px 8px', fontSize: 12 }}
            disabled={searchingLrc}
            onClick={() => void handleFetchOnlineLyrics()}
          >
            <Search size={13} /> 补词
          </button>
        )}
        <button
          data-testid="stage-workbench-btn"
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 8px', fontSize: 12, color: 'var(--mh-accent-soft)' }}
          onClick={() => setStageWorkbenchOpen(true)}
          title="打开视觉调参实验台（41 套一体舞台与 232 种混搭精调、语境模拟与 .meloscene 导出）"
        >
          <Sliders size={13} color="var(--mh-accent)" /> 实验台
        </button>
        <button
          data-testid="stage-notes-btn"
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 8px', fontSize: 12 }}
          onClick={() => openSongNotesModal(currentTrack)}
          title="记录带歌曲时间戳与歌词摘录的私密听歌笔记"
        >
          <BookOpen size={13} color="var(--mh-accent)" /> 笔记
        </button>
        <button
          data-testid="stage-poster-btn"
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 8px', fontSize: 12 }}
          onClick={() => setLyricPosterOpen(true)}
        >
          <ImageIcon size={13} /> 海报卡
        </button>
      </div>
      )}

      {/* Portal-rendered Stage Mode Picker & Custom Background Menus (NEVER clipped by mobile overflow-x: auto toolbar!) */}
      {presetMenuOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-stage-ui="true"
            className="mh-stage-picker-overlay"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 140,
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'center',
              padding: '16px 12px max(156px, calc(env(safe-area-inset-bottom) + 148px))',
              background: 'rgba(4, 4, 6, 0.42)',
            }}
            onClick={() => setPresetMenuOpen(false)}
          >
            <div
              data-testid="stage-preset-popover"
              className="mh-liquid-popover mh-stage-picker-card"
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 'min(448px, calc(100vw - 24px))',
                maxHeight: 'min(62vh, calc(100dvh - 180px))',
                overflow: 'hidden',
                padding: 12,
                borderRadius: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px', gap: 6, flexShrink: 0 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--mh-accent-soft)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Orbit size={14} color="var(--mh-accent)" /> 舞台与动态歌词引擎
                </span>
                <button
                  type="button"
                  className="mh-btn mh-btn-ghost"
                  style={{ padding: 4 }}
                  aria-label="关闭舞台模式菜单"
                  onClick={() => setPresetMenuOpen(false)}
                >
                  <X size={14} />
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, flexShrink: 0 }}>
                <button
                  type="button"
                  data-testid="stage-popover-tab-layered"
                  className={`mh-btn ${presetMenuTab === 'layered' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                  style={{ fontSize: 11.5, padding: '6px 8px', justifyContent: 'center' }}
                  onClick={() => setPresetMenuTab('layered')}
                >
                  ✦ 全新动态歌词 ({BUILTIN_LYRIC_LAYERS.length} 套)
                </button>
                <button
                  type="button"
                  data-testid="stage-popover-tab-preset"
                  className={`mh-btn ${presetMenuTab === 'preset' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                  style={{ fontSize: 11.5, padding: '6px 8px', justifyContent: 'center' }}
                  onClick={() => setPresetMenuTab('preset')}
                >
                  一体舞台效果 ({STAGE_MODE_MANIFEST.length} 套)
                </button>
              </div>
              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 2 }}>
              {presetMenuTab === 'layered' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    <button
                      type="button"
                      className={`mh-btn mh-btn-ghost ${layeredCatFilter === 'all' ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 10.5, padding: '3px 8px' }}
                      onClick={() => setLayeredCatFilter('all')}
                    >
                      全部 ({BUILTIN_LYRIC_LAYERS.length})
                    </button>
                    {LYRIC_LAYER_CATEGORIES.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        className={`mh-btn mh-btn-ghost ${layeredCatFilter === cat.id ? 'mh-btn-active' : ''}`}
                        style={{ fontSize: 10.5, padding: '3px 8px' }}
                        onClick={() => setLayeredCatFilter(cat.id)}
                        title={cat.description}
                      >
                        {cat.shortLabel}
                      </button>
                    ))}
                  </div>
                  <div className="mh-stage-picker-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                    {getLyricLayersByCategory(layeredCatFilter).map((layer) => {
                      const active =
                        visual.stageArchitecture === 'layered_mix' && visual.lyricLayerId === layer.id;
                      const isPhaseNew = layer.category && layer.category !== 'classic';
                      return (
                        <button
                          key={layer.id}
                          type="button"
                          data-testid={`stage-layered-lyric-${layer.id}`}
                          className={`mh-btn ${active ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                          style={{ flexDirection: 'column', alignItems: 'flex-start', padding: '7px 9px', gap: 2, textAlign: 'left' }}
                          onClick={() => {
                            void updateVisualSettings({
                              stageArchitecture: 'layered_mix',
                              lyricLayerId: layer.id,
                              backgroundLayerId: layer.recommendedBgId,
                              stageChromeStyle: 'cinema_dock',
                            });
                            setPresetMenuOpen(false);
                          }}
                        >
                          <span style={{ fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            {layer.shortName}
                            {isPhaseNew && (
                              <span style={{ fontSize: 9, color: 'var(--mh-accent)', fontWeight: 700 }}>NEW</span>
                            )}
                          </span>
                          <span style={{ fontSize: 10, color: 'var(--mh-mist)', lineHeight: 1.3 }}>{layer.sub}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ borderTop: '1px solid rgba(255,255,255,0.1)', paddingTop: 6 }}>
                    <div style={{ fontSize: 11, color: 'var(--mh-accent-soft)', marginBottom: 5, fontWeight: 600 }}>
                      正交背景材质（{BUILTIN_BACKGROUND_LAYERS.length} 套热切 · 替代纯黑底）
                    </div>
                    <div className="mh-stage-picker-bg-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5 }}>
                      {BUILTIN_BACKGROUND_LAYERS.map((bg) => (
                        <button
                          key={bg.id}
                          type="button"
                          className={`mh-btn ${visual.stageArchitecture === 'layered_mix' && visual.backgroundLayerId === bg.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                          style={{ fontSize: 10.5, padding: '5px 4px', justifyContent: 'center' }}
                          onClick={() => {
                            void updateVisualSettings({
                              stageArchitecture: 'layered_mix',
                              backgroundLayerId: bg.id,
                            });
                          }}
                          title={`${bg.name} · ${bg.sub}`}
                        >
                          {bg.shortName}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  <button
                    type="button"
                    data-testid="stage-preset-cat-all"
                    className={`mh-btn mh-btn-ghost ${presetCatFilter === 'all' ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 10.5, padding: '3px 8px' }}
                    onClick={() => setPresetCatFilter('all')}
                  >
                    全部 ({STAGE_MODE_MANIFEST.length})
                  </button>
                  {STAGE_MODE_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      data-testid={`stage-preset-cat-${cat.id}`}
                      className={`mh-btn mh-btn-ghost ${presetCatFilter === cat.id ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 10.5, padding: '3px 8px' }}
                      onClick={() => setPresetCatFilter(cat.id)}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
                <div className="mh-stage-picker-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  {STAGE_MODE_MANIFEST.filter((p) => presetCatFilter === 'all' || p.category === presetCatFilter).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      data-testid={`stage-preset-${p.id}`}
                      className={`mh-btn ${visual.stageArchitecture !== 'layered_mix' && visual.startidePreset === p.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                      style={{ flexDirection: 'column', alignItems: 'flex-start', padding: '8px 10px', gap: 2, textAlign: 'left' }}
                      onClick={() => {
                        void updateVisualSettings({ stageArchitecture: 'preset', startidePreset: p.id, particlesEnabled: true });
                        setPresetMenuOpen(false);
                      }}
                    >
                      <span style={{ fontSize: 12.5, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        {p.name}
                        {(p.isNewInV29 || p.isNewInV28 || p.isNewInV27 || p.isNewInV26 || p.isNewInV15) && (
                          <span style={{ fontSize: 9, color: 'var(--mh-accent)', fontWeight: 700 }}>
                            {p.isNewInV29 ? 'V2.9' : p.isNewInV28 ? 'V2.8' : p.isNewInV27 ? 'V2.7' : p.isNewInV26 ? 'V2.6' : 'V1.5'}
                          </span>
                        )}
                      </span>
                      <span style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>{p.sub}</span>
                    </button>
                  ))}
                  {listRegisteredStageModes()
                    .filter((entry) => entry.isDynamic && (presetCatFilter === 'all' || entry.meta.category === presetCatFilter))
                    .map((entry) => (
                      <button
                        key={`${entry.meta.id}-${meloMods.length}`}
                        type="button"
                        data-testid={`stage-preset-${entry.meta.id}`}
                        className={`mh-btn ${visual.stageArchitecture !== 'layered_mix' && visual.startidePreset === entry.meta.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                        style={{ flexDirection: 'column', alignItems: 'flex-start', padding: '8px 10px', gap: 2, textAlign: 'left' }}
                        onClick={() => {
                          void updateVisualSettings({
                            stageArchitecture: 'preset',
                            startidePreset: entry.meta.id,
                            particlesEnabled: true,
                          });
                          setPresetMenuOpen(false);
                        }}
                      >
                        <span style={{ fontSize: 12.5, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          {entry.meta.name}
                          <span style={{ fontSize: 9, color: '#8ef0b8', fontWeight: 700 }}>MOD</span>
                        </span>
                        <span style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>{entry.meta.sub}</span>
                      </button>
                    ))}
                </div>
              </div>
              )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {importMenuOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-stage-ui="true"
            className="mh-stage-picker-overlay"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 140,
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'center',
              padding: '16px 12px max(156px, calc(env(safe-area-inset-bottom) + 148px))',
              background: 'rgba(4, 4, 6, 0.36)',
            }}
            onClick={() => setImportMenuOpen(false)}
          >
            <div
              className="mh-liquid-popover mh-stage-picker-card"
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 'min(260px, calc(100vw - 24px))',
                padding: 10,
                borderRadius: 18,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ justifyContent: 'flex-start', fontSize: 12.5, padding: '8px 10px' }}
                onClick={() => {
                  setImportMenuOpen(false);
                  void pickBackgroundImage();
                }}
              >
                <ImageIcon size={14} color="#ffffff" /> 选择自定义背景图…
              </button>
              <button
                type="button"
                className="mh-btn mh-btn-ghost"
                style={{ justifyContent: 'flex-start', fontSize: 12.5, padding: '8px 10px' }}
                onClick={() => {
                  setImportMenuOpen(false);
                  void pickCurrentTrackCover();
                }}
              >
                <Disc3 size={14} color="#d1d1d6" /> 导入为当前歌曲封面…
              </button>
              {visual.backdropPath && (
                <>
                  <button
                    type="button"
                    data-testid="stage-adjust-backdrop-btn"
                    className="mh-btn mh-btn-ghost"
                    style={{ justifyContent: 'flex-start', fontSize: 12.5, padding: '8px 10px', color: 'var(--mh-accent-soft)' }}
                    onClick={() => {
                      setImportMenuOpen(false);
                      openScenePanel('theme');
                    }}
                  >
                    <Sliders size={14} color="var(--mh-accent)" /> 调整背景亮度 / 模糊 / 构图…
                  </button>
                  <button
                    type="button"
                    className="mh-btn mh-btn-ghost"
                    style={{ justifyContent: 'flex-start', fontSize: 12, padding: '7px 10px', color: 'var(--mh-mist)' }}
                    onClick={() => {
                      setImportMenuOpen(false);
                      void updateVisualSettings({ scene: 'startide', backdropPath: '' });
                      pushToast('已清除自定义背景，恢复舞台原生背景', 'info');
                    }}
                  >
                    <RotateCcw size={13} /> 清除自定义背景
                  </button>
                </>
              )}
            </div>
          </div>,
          document.body
        )}

      {syncMenuOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-stage-ui="true"
            className="mh-stage-picker-overlay"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 140,
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'center',
              padding: '16px 12px max(156px, calc(env(safe-area-inset-bottom) + 148px))',
              background: 'rgba(4, 4, 6, 0.36)',
            }}
            onClick={() => setSyncMenuOpen(false)}
          >
            <div
              data-testid="stage-sync-popover"
              className="mh-liquid-popover mh-stage-picker-card"
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 'min(316px, calc(100vw - 24px))',
                maxHeight: 'calc(100dvh - 32px)',
                overflowY: 'auto',
                padding: 12,
                borderRadius: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px' }}>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--mh-accent-soft)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Cpu size={13} color="var(--mh-accent)" /> True-Sync v2.2 音节同步
                </span>
                <button
                  type="button"
                  className="mh-btn mh-btn-ghost"
                  style={{ padding: 4 }}
                  aria-label="关闭同步状态面板"
                  onClick={() => setSyncMenuOpen(false)}
                >
                  <X size={14} />
                </button>
              </div>

              {/* Current sync telemetry */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  padding: '8px 10px',
                  borderRadius: 12,
                  background: 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid rgba(255, 255, 255, 0.10)',
                  fontSize: 11.5,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'rgba(255,252,244,0.9)' }}>
                  <span>当前同步引擎</span>
                  <span style={{ color: 'var(--mh-accent-soft)', fontWeight: 600 }}>{syncPillLabel}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--mh-mist)', fontVariantNumeric: 'tabular-nums' }}>
                  <span>自动母带校偏</span>
                  <span>
                    {Math.round(lyrics?.masterShiftMs ?? 0) >= 0
                      ? `+${Math.round(lyrics?.masterShiftMs ?? 0)}ms`
                      : `${Math.round(lyrics?.masterShiftMs ?? 0)}ms`}
                  </span>
                </div>
                {Boolean(lyrics?.audioClipStartMs) && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--mh-mist)', fontVariantNumeric: 'tabular-nums' }}>
                    <span>试听片段起点偏移</span>
                    <span>+{Math.round(lyrics?.audioClipStartMs ?? 0)}ms</span>
                  </div>
                )}
              </div>

              {/* Quick single-track ±25ms micro-trim */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: '8px 10px',
                  borderRadius: 12,
                  background: 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid rgba(255, 255, 255, 0.10)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5 }}>
                  <span style={{ color: 'rgba(255,252,244,0.88)' }}>单曲 ±25ms 精调</span>
                  <span style={{ color: trackLyricOffsetMs !== 0 ? 'var(--mh-accent-soft)' : 'var(--mh-mist)', fontVariantNumeric: 'tabular-nums' }}>
                    {trackLyricOffsetMs > 0 ? `+${trackLyricOffsetMs}ms` : `${trackLyricOffsetMs}ms`}
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 5 }}>
                  <button
                    type="button"
                    data-testid="stage-sync-trim-minus25"
                    className="mh-btn"
                    style={{ fontSize: 11, padding: '5px 8px', justifyContent: 'center' }}
                    onClick={() => void adjustTrackLyricOffset(-25)}
                    title="歌词延后 25ms"
                  >
                    -25ms 延后
                  </button>
                  <button
                    type="button"
                    data-testid="stage-sync-trim-plus25"
                    className="mh-btn"
                    style={{ fontSize: 11, padding: '5px 8px', justifyContent: 'center' }}
                    onClick={() => void adjustTrackLyricOffset(25)}
                    title="歌词提前 25ms"
                  >
                    +25ms 提前
                  </button>
                  {trackLyricOffsetMs !== 0 && (
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ padding: '5px 7px' }}
                      onClick={() => void adjustTrackLyricOffset(-trackLyricOffsetMs)}
                      title="重置单曲偏移"
                    >
                      <RotateCcw size={11} />
                    </button>
                  )}
                </div>
              </div>

              {/* 1-click recalibrate current track */}
              <button
                type="button"
                data-testid="stage-sync-recalibrate-btn"
                className="mh-btn"
                style={{ justifyContent: 'center', fontSize: 12, padding: '7px 10px' }}
                disabled={trueSyncCalibrating}
                onClick={() => void recalibrateCurrentTrackLyrics()}
              >
                <RefreshCw size={13} />
                {trueSyncCalibrating ? '正在重新校准当前音轨…' : '一键重新校准当前音轨'}
              </button>

              {/* Inline Audio-Visual Latency Calibrator toggle */}
              <button
                type="button"
                data-testid="stage-sync-open-calibrator-btn"
                className={`mh-btn ${showInlineCalibrator ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ justifyContent: 'space-between', fontSize: 12, padding: '7px 10px' }}
                onClick={() => setShowInlineCalibrator((v) => !v)}
              >
                <span>打开主链声画延迟校准器</span>
                <ChevronDown size={12} style={{ transform: showInlineCalibrator ? 'rotate(180deg)' : 'none' }} />
              </button>
              {showInlineCalibrator && <AudioLatencyCalibrator />}

              {/* On-demand AI Phoneme CTC Model Manager (never bundled in installer!) */}
              {typeof window !== 'undefined' && window.meloharbor?.trueSyncGetModelStatus && (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    padding: '8px 10px',
                    borderRadius: 12,
                    background: 'rgba(255, 255, 255, 0.04)',
                    border: '1px solid rgba(255, 255, 255, 0.09)',
                    fontSize: 11,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: 'rgba(255,252,244,0.88)', fontWeight: 500 }}>离线 AI 音素模型（按需下载）</span>
                    <span style={{ color: ctcModelStatus?.installed ? '#8ef0b8' : 'var(--mh-mist)' }}>
                      {ctcModelStatus?.installed ? '已就绪' : '未安装'}
                    </span>
                  </div>
                  <div style={{ color: 'var(--mh-mist)', fontSize: 10.5, lineHeight: 1.45 }}>
                    {ctcModelStatus?.installed
                      ? `模型大小 ${((ctcModelStatus.sizeBytes ?? 0) / (1024 * 1024)).toFixed(1)} MB · 后端 ${ctcModelStatus.runtimeKind}`
                      : '未下载时自动使用零模型共振峰+YIN基频+HPSS音节对齐引擎（主安装包零捆绑）。'}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {!ctcModelStatus?.installed ? (
                      <button
                        type="button"
                        className="mh-btn mh-btn-ghost"
                        style={{ flex: 1, fontSize: 11, padding: '5px 8px', justifyContent: 'center' }}
                        disabled={ctcModelBusy}
                        onClick={async () => {
                          if (!window.meloharbor?.trueSyncDownloadModel) return;
                          setCtcModelBusy(true);
                          try {
                            const status = await window.meloharbor.trueSyncDownloadModel();
                            setCtcModelStatus(status);
                            pushToast(
                              status.installed
                                ? '离线 AI 音素模型下载并完成 SHA-256 校验'
                                : status.lastError || '模型暂不可用，继续由零模型共振峰+HPSS引擎提供音节对齐',
                              status.installed ? 'success' : 'warn'
                            );
                          } finally {
                            setCtcModelBusy(false);
                          }
                        }}
                      >
                        <Download size={11} /> {ctcModelBusy ? '下载校验中…' : '按需下载 INT8 模型'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="mh-btn mh-btn-ghost"
                        style={{ flex: 1, fontSize: 11, padding: '5px 8px', justifyContent: 'center', color: '#ff9b8f' }}
                        disabled={ctcModelBusy}
                        onClick={async () => {
                          if (!window.meloharbor?.trueSyncRemoveModel) return;
                          setCtcModelBusy(true);
                          try {
                            const status = await window.meloharbor.trueSyncRemoveModel();
                            setCtcModelStatus(status);
                            pushToast('已移除本地离线 AI 音素模型', 'info');
                          } finally {
                            setCtcModelBusy(false);
                          }
                        }}
                      >
                        <Trash2 size={11} /> 清理本地模型
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}

      {toolsMenuOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-stage-ui="true"
            className="mh-stage-picker-overlay"
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 140,
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'center',
              padding: '16px 12px max(156px, calc(env(safe-area-inset-bottom) + 148px))',
              background: 'rgba(4, 4, 6, 0.36)',
            }}
            onClick={() => setToolsMenuOpen(false)}
          >
            <div
              data-testid="stage-tools-popover"
              className="mh-liquid-popover mh-stage-picker-card"
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 'min(296px, calc(100vw - 24px))',
                maxHeight: 'calc(100dvh - 32px)',
                overflowY: 'auto',
                padding: 12,
                borderRadius: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px' }}>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--mh-accent-soft)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Wand2 size={13} color="var(--mh-accent)" /> 舞台快捷工具
                </span>
                <button
                  type="button"
                  className="mh-btn mh-btn-ghost"
                  style={{ padding: 4 }}
                  aria-label="关闭舞台工具菜单"
                  onClick={() => setToolsMenuOpen(false)}
                >
                  <X size={14} />
                </button>
              </div>

              {/* 1. Adaptive Cover Color Accent */}
              <button
                type="button"
                data-testid="stage-adaptive-accent-btn"
                className={`mh-btn ${visual.adaptiveCoverAccent ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ justifyContent: 'space-between', fontSize: 12.5, padding: '8px 11px' }}
                onClick={() => {
                  const next = !visual.adaptiveCoverAccent;
                  void updateVisualSettings(
                    next ? { adaptiveCoverAccent: true, aiThemeEnabled: false } : { adaptiveCoverAccent: false }
                  );
                  pushToast(next ? '已开启封面智能取色（舞台光色随专辑封面流动）' : '已切回自定义主题色', 'info');
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Palette size={14} color={visual.adaptiveCoverAccent ? 'var(--mh-accent)' : '#e5e5ea'} />
                  封面智能取色
                </span>
                <span style={{ fontSize: 11, color: visual.adaptiveCoverAccent ? 'var(--mh-accent-soft)' : 'var(--mh-mist)' }}>
                  {visual.adaptiveCoverAccent ? '已开启' : '关闭'}
                </span>
              </button>

              {/* 2. Per-Track Lyric Offset (±10ms / ±50ms / ±200ms Precision Trim + Reset) */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: '8px 10px',
                  borderRadius: 12,
                  background: 'rgba(255, 255, 255, 0.05)',
                  border: '1px solid rgba(255, 255, 255, 0.10)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontSize: 12, color: 'rgba(255,252,244,0.88)' }}>歌词精调偏移</span>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span
                      style={{
                        fontSize: 11.5,
                        color: trackLyricOffsetMs !== 0 ? 'var(--mh-accent-soft)' : 'var(--mh-mist)',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {trackLyricOffsetMs > 0 ? `+${trackLyricOffsetMs}ms` : `${trackLyricOffsetMs}ms`}
                    </span>
                    {trackLyricOffsetMs !== 0 && (
                      <button
                        type="button"
                        className="mh-btn mh-btn-ghost"
                        style={{ padding: '2px 5px', fontSize: 11 }}
                        onClick={() => void adjustTrackLyricOffset(-trackLyricOffsetMs)}
                        title="归零歌词偏移"
                      >
                        <RotateCcw size={11} />
                      </button>
                    )}
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 4 }}>
                  <button
                    type="button"
                    data-testid="stage-lyric-offset-minus"
                    className="mh-btn"
                    style={{ padding: '4px 2px', fontSize: 10.5, justifyContent: 'center' }}
                    onClick={() => void adjustTrackLyricOffset(-200)}
                    title="延后 200ms（歌词慢一点）"
                  >
                    -200
                  </button>
                  <button
                    type="button"
                    className="mh-btn"
                    style={{ padding: '4px 2px', fontSize: 10.5, justifyContent: 'center' }}
                    onClick={() => void adjustTrackLyricOffset(-50)}
                    title="延后 50ms（歌词慢一点）"
                  >
                    -50
                  </button>
                  <button
                    type="button"
                    className="mh-btn"
                    style={{ padding: '4px 2px', fontSize: 10.5, justifyContent: 'center' }}
                    onClick={() => void adjustTrackLyricOffset(-10)}
                    title="延后 10ms（歌词慢一点）"
                  >
                    -10
                  </button>
                  <button
                    type="button"
                    className="mh-btn"
                    style={{ padding: '4px 2px', fontSize: 10.5, justifyContent: 'center' }}
                    onClick={() => void adjustTrackLyricOffset(10)}
                    title="提前 10ms（歌词快一点）"
                  >
                    +10
                  </button>
                  <button
                    type="button"
                    className="mh-btn"
                    style={{ padding: '4px 2px', fontSize: 10.5, justifyContent: 'center' }}
                    onClick={() => void adjustTrackLyricOffset(50)}
                    title="提前 50ms（歌词快一点）"
                  >
                    +50
                  </button>
                  <button
                    type="button"
                    data-testid="stage-lyric-offset-plus"
                    className="mh-btn"
                    style={{ padding: '4px 2px', fontSize: 10.5, justifyContent: 'center' }}
                    onClick={() => void adjustTrackLyricOffset(200)}
                    title="提前 200ms（歌词快一点）"
                  >
                    +200
                  </button>
                </div>
              </div>

              {/* 2.5 4-Tap Per-Device Audio-Visual Latency Calibrator */}
              <AudioLatencyCalibrator />

              {/* 3. A-B Loop Point */}
              <button
                type="button"
                data-testid="stage-ab-loop-btn"
                className={`mh-btn ${loopA !== null ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ justifyContent: 'space-between', fontSize: 12.5, padding: '8px 11px' }}
                onClick={toggleAbLoopPoint}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Repeat size={14} color={loopA !== null ? 'var(--mh-accent)' : '#e5e5ea'} />
                  A-B 区间复读
                </span>
                <span style={{ fontSize: 11, color: loopA !== null ? 'var(--mh-accent-soft)' : 'var(--mh-mist)' }}>
                  {loopA === null ? '点击设 A 点' : loopB === null ? '点击设 B 点' : '复读中 · 点击关闭'}
                </span>
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
