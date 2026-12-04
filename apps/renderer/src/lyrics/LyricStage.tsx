// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  BookOpen,
  ChevronDown,
  Disc3,
  EyeOff,
  Hand,
  Image as ImageIcon,
  ImagePlus,
  ListMusic,
  Orbit,
  Palette,
  Repeat,
  RotateCcw,
  Search,
  Sliders,
  Sparkles,
} from 'lucide-react';
import type { SpatialInteractionMode } from '@meloharbor/shared';
import { STAGE_MODE_MANIFEST } from '@meloharbor/shared';
import { usePlayerStore } from '../stores/usePlayerStore';
import { isWebGL3DLyricsActive } from '../stage/StageBackdrop';
import { listRegisteredStageModes } from '../stage/registry';
import { MicroGuideCard } from '../components/MicroGuideCard';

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

export const LyricStage: React.FC<{ chromeVisible: boolean }> = ({ chromeVisible }) => {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const activeIdx = usePlayerStore((s) => s.activeLyricIndex);
  const isChorusActive = usePlayerStore((s) => s.isChorusActive);
  const trackLyricOffsetMs = usePlayerStore((s) => s.trackLyricOffsetMs);
  const playing = usePlayerStore((s) => s.playing);
  const visual = usePlayerStore((s) => s.settings.visual);
  const loopA = usePlayerStore((s) => s.loopA);
  const loopB = usePlayerStore((s) => s.loopB);

  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const adjustTrackLyricOffset = usePlayerStore((s) => s.adjustTrackLyricOffset);
  const pickBackgroundImage = usePlayerStore((s) => s.pickBackgroundImage);
  const pickCurrentTrackCover = usePlayerStore((s) => s.pickCurrentTrackCover);
  const toggleAbLoopPoint = usePlayerStore((s) => s.toggleAbLoopPoint);
  const setLyricPosterOpen = usePlayerStore((s) => s.setLyricPosterOpen);
  const setStageWorkbenchOpen = usePlayerStore((s) => s.setStageWorkbenchOpen);
  const openSongNotesModal = usePlayerStore((s) => s.openSongNotesModal);
  const meloMods = usePlayerStore((s) => s.meloMods);
  const setAiDrawerOpen = usePlayerStore((s) => s.setAiDrawerOpen);
  const stageDirectoryOpen = usePlayerStore((s) => s.stageDirectoryOpen);
  const setStageDirectoryOpen = usePlayerStore((s) => s.setStageDirectoryOpen);
  const translatingLyrics = usePlayerStore((s) => s.translatingLyrics);
  const toggleLyricTranslation = usePlayerStore((s) => s.toggleLyricTranslation);
  const translateCurrentTrackLyrics = usePlayerStore((s) => s.translateCurrentTrackLyrics);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [searchingLrc, setSearchingLrc] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const activeDomLineRef = useRef<HTMLDivElement | null>(null);

  // Single source of truth with StageBackdrop -> ZERO duplicate lyrics ever!
  const lyricsRenderedInWebGL3D = isWebGL3DLyricsActive(visual);
  const interactionMode: SpatialInteractionMode = visual.interactionMode || 'split';

  useEffect(() => {
    if (!lyricsRenderedInWebGL3D && visual.stageLayout === 'vinyl' && activeDomLineRef.current) {
      activeDomLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeIdx, lyricsRenderedInWebGL3D, visual.stageLayout]);

  const handleFetchOnlineLyrics = async () => {
    if (!currentTrack || searchingLrc) return;
    setSearchingLrc(true);
    try {
      const res = await window.meloharbor.lyricsSearchOnlineAndSave(currentTrack.trackId);
      if (res.saved && res.lyrics) {
        usePlayerStore.setState({ lyrics: res.lyrics });
        pushToast(res.message, 'success');
        if (usePlayerStore.getState().settings.visual.showTranslation) {
          void translateCurrentTrackLyrics({ silent: true });
        }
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

  const activeLine = activeIdx >= 0 && lyrics ? lyrics.lines[activeIdx] : null;
  const nextLine =
    activeIdx + 1 >= 0 && lyrics && activeIdx + 1 < lyrics.lines.length
      ? lyrics.lines[activeIdx + 1]
      : null;

  const currentPresetMeta =
    STAGE_MODE_MANIFEST.find((p) => p.id === visual.startidePreset) ?? STAGE_MODE_MANIFEST[0];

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
      }}
    >
      {/* MODE A: WebGL Native 3D Spatial Lyrics (rendered inside SpatialParticleUniverse!) */}
      {lyricsRenderedInWebGL3D ? (
        <>
          <div className="mh-sr-only" data-testid="stage-active-lyric">
            {activeLine?.text || currentTrack?.title || '音栈 MeloHarbor · 3D 空间声场'}
          </div>
          <div className="mh-sr-only" data-testid="stage-active-translation">
            {visual.showTranslation ? activeLine?.translation || '' : ''}
          </div>
          <div className="mh-sr-only" data-testid="stage-next-lyric">
            {nextLine?.text || ''}
          </div>

          {/* Top-Left Floating Background Particle Toggle (v2.3.0 — visible on all classic 3D/WebGL stages) */}
          {visual.stageArchitecture !== 'layered_mix' && (
            <button
              type="button"
              data-testid="stage-particles-toggle"
              data-stage-ui="true"
              className={`mh-btn mh-chrome-fade ${visual.particlesEnabled === false ? 'mh-btn-active' : 'mh-btn-ghost'} ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
              onClick={(e) => {
                e.stopPropagation();
                const next = visual.particlesEnabled === false;
                void updateVisualSettings({ particlesEnabled: next });
                pushToast(next ? '已开启背景粒子效果' : '已关闭背景粒子效果（保留歌词与画面）', 'info');
              }}
              title={visual.particlesEnabled === false ? '开启背景 3D 粒子效果' : '关闭背景 3D 粒子效果（保留歌词与画面）'}
              style={{
                position: 'absolute',
                top: 8,
                left: 26,
                zIndex: 42,
                pointerEvents: 'auto',
                padding: '5px 12px',
                borderRadius: 999,
                fontSize: 11.5,
                background:
                  visual.particlesEnabled === false
                    ? 'rgba(var(--mh-accent-rgb), 0.22)'
                    : 'linear-gradient(155deg, rgba(255,255,255,0.06), rgba(10,8,6,0.22))',
                backdropFilter: 'blur(var(--mh-glass-blur)) saturate(130%)',
                WebkitBackdropFilter: 'blur(var(--mh-glass-blur)) saturate(130%)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.3)',
                boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.2), 0 10px 26px rgba(0, 0, 0, 0.36)',
                color: visual.particlesEnabled === false ? 'var(--mh-accent-soft)' : '#f2ede4',
              }}
            >
              {visual.particlesEnabled === false ? (
                <>
                  <Sparkles size={13} color="var(--mh-accent)" /> 开启背景粒子效果
                </>
              ) : (
                <>
                  <EyeOff size={13} color="#e5e5ea" /> 关闭背景粒子效果
                </>
              )}
            </button>
          )}

          {/* Crisp Top Hint Pill showing active interaction mode (only on interactive Three.js 3D stages, hidden in layered_mix!) */}
          {visual.stageArchitecture !== 'layered_mix' && currentPresetMeta.engine === 'three_spatial' && (
          <>
          <div
            data-stage-ui="true"
            className={`mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
            style={{
              position: 'absolute',
              top: 8,
              pointerEvents: 'auto',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '5px 14px',
              borderRadius: 999,
              background: 'linear-gradient(155deg, rgba(255,255,255,0.06), rgba(10,8,6,0.16))',
              backdropFilter: 'blur(var(--mh-glass-blur)) saturate(130%)',
              WebkitBackdropFilter: 'blur(var(--mh-glass-blur)) saturate(130%)',
              border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
              boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 10px 28px rgba(0, 0, 0, 0.4)',
              fontSize: 11,
              color: 'var(--mh-accent-soft)',
            }}
          >
            <Orbit size={12} color="var(--mh-accent)" />
            <span>{INTERACTION_HINT[interactionMode]}</span>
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
            className={`mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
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
              className={`mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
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
            style={{
              height: '100%',
              overflowY: 'auto',
              padding: '30% 18px',
              maskImage: 'linear-gradient(transparent 0%, #000 18%, #000 82%, transparent 100%)',
              WebkitMaskImage: 'linear-gradient(transparent 0%, #000 18%, #000 82%, transparent 100%)',
            }}
          >
            {lyrics && lyrics.lines.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {lyrics.lines.map((line, i) => {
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
                          {line.text}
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
                  {currentTrack?.title || '音栈 MeloHarbor'}
                </div>
                <div className="mh-lyric-sub" style={{ fontSize: 15, marginTop: 10 }}>
                  {currentTrack ? `${currentTrack.artist} · ${currentTrack.album}` : '暂无同步歌词'}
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
                      {currentTrack?.title || 'MeloHarbor'}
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
              {activeLine
                ? activeLine.text
                : currentTrack?.title || '选择一首歌，进入空间舞台'}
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
          {visual.showNextLine && (
            <div
              data-testid="stage-next-lyric"
              className="mh-lyric-sub"
              style={{
                cursor: 'default',
                fontSize: Math.max(15, Math.min(21, visual.lyricSize * 0.32)),
                opacity: 0.7,
                marginTop: 6,
                minHeight: 26,
              }}
            >
              {nextLine
                ? nextLine.text
                : !lyrics?.lines.length && currentTrack
                  ? `${currentTrack.artist}  ·  ${currentTrack.album}`
                  : ''}
            </div>
          )}
        </div>
      )}

      {/* Clean, Grouped Stage Floating Micro-Toolbar (Apple iPhone Liquid Frosted Pill — hidden in cinema_dock / minimal_pill) */}
      {(visual.stageChromeStyle || 'classic_bar') === 'classic_bar' && (
      <div
        data-stage-ui="true"
        className={`mh-chrome-fade ${chromeVisible ? '' : 'mh-chrome-hidden'}`}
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
          background: 'linear-gradient(155deg, rgba(255,255,255,0.06), rgba(10,8,6,0.16))',
          backdropFilter: 'blur(var(--mh-glass-blur)) saturate(130%)',
          WebkitBackdropFilter: 'blur(var(--mh-glass-blur)) saturate(130%)',
          border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
          boxShadow: '0 16px 40px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.24)',
        }}
      >
        <button
          data-testid="stage-toggle-layered-dock"
          className={`mh-btn ${visual.stageArchitecture === 'layered_mix' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
          style={{ padding: '4px 8px', fontSize: 11.5, color: 'var(--mh-accent-soft)', whiteSpace: 'nowrap', flexShrink: 0 }}
          onClick={() => {
            void updateVisualSettings({
              stageArchitecture: 'layered_mix',
              stageChromeStyle: 'cinema_dock',
              dockCollapsed: false,
            });
            pushToast('已切入 v2.1 双层混搭舞台 · 右侧影院坞（按 F 折叠）', 'info');
          }}
          title="切换至 8×11 双层混搭舞台与右侧影院悬浮坞"
        >
          ✦ 混搭
        </button>
        {/* 1. 11-Mode 3D Particle Formation Popover Picker + One-Click Particles Toggle */}
        {lyricsRenderedInWebGL3D && (
          <>
            <div style={{ position: 'relative' }}>
              <button
                data-testid="stage-preset-picker-btn"
                className={`mh-btn mh-btn-ghost ${presetMenuOpen ? 'mh-btn-active' : ''}`}
                style={{ padding: '4px 10px', fontSize: 12, color: 'var(--mh-accent-soft)' }}
                onClick={() => {
                  setPresetMenuOpen(!presetMenuOpen);
                  setImportMenuOpen(false);
                }}
              >
                <Orbit size={13} color="var(--mh-accent)" /> {currentPresetMeta.name} <ChevronDown size={12} />
              </button>

              {presetMenuOpen && (
                <div
                  data-testid="stage-preset-popover"
                  style={{
                    position: 'absolute',
                    bottom: 46,
                    left: 0,
                    width: 438,
                    maxHeight: '62vh',
                    overflowY: 'auto',
                    padding: 10,
                    borderRadius: 20,
                    background: 'linear-gradient(155deg, rgba(255,255,255,0.07), rgba(10,8,6,0.68))',
                    backdropFilter: 'blur(16px) saturate(140%)',
                    WebkitBackdropFilter: 'blur(16px) saturate(140%)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
                    boxShadow: '0 22px 54px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.24)',
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 6,
                    zIndex: 80,
                  }}
                >
                  {STAGE_MODE_MANIFEST.map((p) => (
                    <button
                      key={p.id}
                      data-testid={`stage-preset-${p.id}`}
                      className={`mh-btn ${visual.startidePreset === p.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                      style={{ flexDirection: 'column', alignItems: 'flex-start', padding: '7px 10px', gap: 2 }}
                      onClick={() => {
                        void updateVisualSettings({ startidePreset: p.id, particlesEnabled: true });
                        setPresetMenuOpen(false);
                      }}
                    >
                      <span style={{ fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        {p.name}
                        {p.isNewInV15 && (
                          <span style={{ fontSize: 9, color: 'var(--mh-accent)', fontWeight: 700 }}>NEW</span>
                        )}
                      </span>
                      <span style={{ fontSize: 10, color: 'var(--mh-mist)' }}>{p.sub}</span>
                    </button>
                  ))}
                  {listRegisteredStageModes()
                    .filter((entry) => entry.isDynamic)
                    .map((entry) => (
                      <button
                        key={`${entry.meta.id}-${meloMods.length}`}
                        data-testid={`stage-preset-${entry.meta.id}`}
                        className={`mh-btn ${visual.startidePreset === entry.meta.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                        style={{ flexDirection: 'column', alignItems: 'flex-start', padding: '7px 10px', gap: 2 }}
                        onClick={() => {
                          void updateVisualSettings({
                            startidePreset: entry.meta.id,
                            particlesEnabled: true,
                          });
                          setPresetMenuOpen(false);
                        }}
                      >
                        <span style={{ fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          {entry.meta.name}
                          <span style={{ fontSize: 9, color: '#8ef0b8', fontWeight: 700 }}>MOD</span>
                        </span>
                        <span style={{ fontSize: 10, color: 'var(--mh-mist)' }}>{entry.meta.sub}</span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          </>
        )}

        {/* 2. Separated Interaction Mode Toggle (Split / Linked / Lock Lyrics) */}
        {lyricsRenderedInWebGL3D && (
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

        {/* 3. Layout Switcher (Panoramic Lyrics vs Vinyl View) */}
        <button
          data-testid="stage-layout-toggle"
          className={`mh-btn mh-btn-ghost ${visual.stageLayout === 'vinyl' ? 'mh-btn-active' : ''}`}
          style={{ padding: '4px 10px', fontSize: 12 }}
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

        {/* 4. Direct Import Image Popover (Background Image OR Song Cover!) */}
        <div style={{ position: 'relative' }}>
          <button
            data-testid="stage-import-image-btn"
            className={`mh-btn mh-btn-ghost ${importMenuOpen ? 'mh-btn-active' : ''}`}
            style={{ padding: '4px 10px', fontSize: 12 }}
            onClick={() => {
              setImportMenuOpen(!importMenuOpen);
              setPresetMenuOpen(false);
            }}
          >
            <ImagePlus size={13} color="#e5e5ea" /> 自定义背景
          </button>

          {importMenuOpen && (
            <div
              style={{
                position: 'absolute',
                bottom: 46,
                left: 0,
                width: 214,
                padding: 8,
                borderRadius: 16,
                background: 'linear-gradient(155deg, rgba(255,255,255,0.07), rgba(10,8,6,0.64))',
                backdropFilter: 'blur(16px) saturate(140%)',
                WebkitBackdropFilter: 'blur(16px) saturate(140%)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
                boxShadow: '0 18px 46px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.22)',
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
                zIndex: 80,
              }}
            >
              <button
                className="mh-btn mh-btn-ghost"
                style={{ justifyContent: 'flex-start', fontSize: 12 }}
                onClick={() => {
                  setImportMenuOpen(false);
                  void pickBackgroundImage();
                }}
              >
                <ImageIcon size={13} color="#ffffff" /> 选择自定义背景图…
              </button>
              <button
                className="mh-btn mh-btn-ghost"
                style={{ justifyContent: 'flex-start', fontSize: 12 }}
                onClick={() => {
                  setImportMenuOpen(false);
                  void pickCurrentTrackCover();
                }}
              >
                <Disc3 size={13} color="#d1d1d6" /> 导入为当前歌曲封面…
              </button>
            </div>
          )}
        </div>

        <span style={{ width: 1, height: 16, background: 'rgba(255,255,255,0.16)', margin: '0 2px' }} />

        {/* 5. Bilingual Translation Toggle + Adaptive Cover Palette + Sync / A-B / Poster / AI */}
        <button
          data-testid="stage-translation-toggle"
          className={`mh-btn ${visual.showTranslation ? 'mh-btn-active' : 'mh-btn-ghost'}`}
          style={{
            padding: '4px 8px',
            fontSize: 12,
            color: visual.showTranslation ? 'var(--mh-accent)' : '#e5e5ea',
            fontWeight: visual.showTranslation ? 600 : 500,
          }}
          onClick={() => void toggleLyricTranslation()}
          title={
            translatingLyrics
              ? '正在匹配中文歌词翻译…'
              : visual.showTranslation
                ? '歌词翻译：已开启（点击隐藏双语译文）'
                : '歌词翻译：已关闭（点击自动匹配并显示译文）'
          }
        >
          {translatingLyrics ? '译…' : '译'}
        </button>
        <button
          data-testid="stage-adaptive-accent-btn"
          className={`mh-btn ${visual.adaptiveCoverAccent ? 'mh-btn-active' : 'mh-btn-ghost'}`}
          style={{ padding: '4px 8px', fontSize: 12 }}
          onClick={() => {
            const next = !visual.adaptiveCoverAccent;
            void updateVisualSettings({ adaptiveCoverAccent: next });
            pushToast(next ? '已开启封面智能取色（舞台光色随专辑封面流动）' : '已切回自定义黑金主题色', 'info');
          }}
          title="根据当前歌曲专辑封面自动提取舞台光色"
        >
          <Palette size={13} color={visual.adaptiveCoverAccent ? 'var(--mh-accent)' : '#e5e5ea'} /> 取色
        </button>
        <button
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 6px', fontSize: 11 }}
          onClick={() => void adjustTrackLyricOffset(-200)}
          title="当前曲目歌词提前 0.2s（单曲持久化）"
        >
          -0.2s
        </button>
        <button
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 6px', fontSize: 11 }}
          onClick={() => void adjustTrackLyricOffset(200)}
          title="当前曲目歌词延后 0.2s（单曲持久化）"
        >
          +0.2s
        </button>
        <button
          className={`mh-btn mh-btn-ghost ${loopA !== null ? 'mh-btn-active' : ''}`}
          style={{ padding: '4px 8px', fontSize: 12 }}
          onClick={toggleAbLoopPoint}
        >
          <Repeat size={13} /> {loopA === null ? 'A-B' : loopB === null ? 'B点' : '关A-B'}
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
          title="打开视觉调参实验台（19 套引擎精细调参、语境模拟与 .meloscene 导出）"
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
        <button
          data-testid="stage-toolbar-directory-btn"
          className={`mh-btn mh-btn-ghost ${stageDirectoryOpen ? 'mh-btn-active' : ''}`}
          style={{ padding: '4px 9px', fontSize: 12 }}
          onClick={() => setStageDirectoryOpen(!stageDirectoryOpen)}
          title="展开/收起右侧歌曲目录"
        >
          <ListMusic size={13} color="var(--mh-accent-soft)" /> 目录
        </button>
        <button
          className="mh-btn mh-btn-ghost"
          style={{ padding: '4px 9px', fontSize: 12, color: '#ffffff' }}
          onClick={() => setAiDrawerOpen(true)}
        >
          <Sparkles size={13} /> AI
        </button>
      </div>
      )}
    </div>
  );
};
