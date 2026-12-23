// SPDX-License-Identifier: GPL-3.0-only

import React, { useMemo, useState } from 'react';
import {
  CloudRain,
  Download,
  Flame,
  RotateCcw,
  Shuffle,
  Sliders,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import {
  BUILTIN_BACKGROUND_LAYERS,
  BUILTIN_LYRIC_LAYERS,
  DEFAULT_STAGE_MODE_TUNING,
  LYRIC_LAYER_CATEGORIES,
  STAGE_LAYER_COMBINATION_COUNT,
  STAGE_MODE_CATEGORIES,
  getBackgroundLayerMeta,
  getLyricLayerMeta,
  getLyricLayersByCategory,
  normalizeStageModeTuning,
  type BackgroundLayerId,
  type LyricLayerCategory,
  type LyricLayerId,
  type ParsedLyrics,
  type StageArchitecture,
  type StageModeCategory,
  type StageModeTuning,
  type StageWeatherSignal,
  type StartidePreset,
  type WeatherIconKind,
} from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';
import { StageHostCanvas, mapLocalWeatherToStageSignal } from '../stage/StageHostCanvas';
import { listRegisteredStageModes } from '../stage/registry';

type SimScenarioId = 'current' | 'long_cjk' | 'bilingual' | 'duet_bg' | 'chorus';
type SimWeatherChoice = 'live' | 'rain' | 'snow' | 'moon' | 'sun';

const SIM_LYRICS_MAP: Record<Exclude<SimScenarioId, 'current'>, ParsedLyrics> = {
  long_cjk: {
    format: 'lrc',
    offsetMs: 0,
    hasChorus: false,
    lines: [
      {
        startMs: 0,
        endMs: 4200,
        text: '当海风穿过薄雾漫过灯塔的石阶，远航的船灯在星潮里缓缓苏醒',
      },
      {
        startMs: 4200,
        endMs: 8400,
        text: '那些未曾寄出的信笺被潮汐温柔折叠，在静谧的港湾里泛起细碎金光',
      },
      {
        startMs: 8400,
        endMs: 12600,
        text: '无需追问明晨的风向何处，只需聆听这一刻跃动的心跳与浪声',
      },
    ],
  },
  bilingual: {
    format: 'lrc',
    offsetMs: 0,
    hasChorus: true,
    lines: [
      {
        startMs: 0,
        endMs: 4000,
        text: '夜色在玻璃窗上凝结成细雨',
        translation: 'Night condenses into quiet rain across the windowpane',
        romaji: 'Ye se zai bo li chuang shang ning jie cheng xi yu',
      },
      {
        startMs: 4000,
        endMs: 8000,
        text: '而你留下的旋律仍点亮整座港湾',
        translation: 'Yet the melody you left still illuminates the entire harbor',
        romaji: 'Er ni liu xia de xuan lv reng dian liang zheng zuo gang wan',
        isChorus: true,
        chorusOrigin: 'source_tag',
      },
      {
        startMs: 8000,
        endMs: 12000,
        text: '星轨旋转着把思念送回耳畔',
        translation: 'Starlight orbits carry longing softly back to my ear',
        isChorus: true,
        chorusOrigin: 'source_tag',
      },
    ],
  },
  duet_bg: {
    format: 'ttml',
    offsetMs: 0,
    hasChorus: true,
    lines: [
      {
        startMs: 0,
        endMs: 3600,
        text: '如果今晚的风停在旧码头',
        speaker: '男声 · A',
        role: 'duet_a',
        bgText: 'Ooh~ 潮声轻叹',
      },
      {
        startMs: 3600,
        endMs: 7200,
        text: '我会沿着灯火走向你的岸边',
        speaker: '女声 · B',
        role: 'duet_b',
        bgText: 'Stay with the tide',
      },
      {
        startMs: 7200,
        endMs: 10800,
        text: '两道声音在副歌里彼此回应',
        speaker: '合唱 · ALL',
        role: 'duet_a',
        isChorus: true,
        chorusOrigin: 'source_tag',
        bgText: 'Ah~ 星海共鸣',
      },
    ],
  },
  chorus: {
    format: 'lrc',
    offsetMs: 0,
    hasChorus: true,
    lines: [
      {
        startMs: 0,
        endMs: 3800,
        text: '让星海与浪潮在这一瞬全部点燃',
        translation: 'Ignite the starlight and rising tide in this very moment',
        isChorus: true,
        chorusOrigin: 'source_tag',
      },
      {
        startMs: 3800,
        endMs: 7600,
        text: '穿过黑夜所有沉默向着炽光奔赴',
        translation: 'Run past every silence of the night toward blazing gold',
        isChorus: true,
        chorusOrigin: 'source_tag',
      },
      {
        startMs: 7600,
        endMs: 11400,
        text: '听见心跳与银河同频震荡的回声',
        translation: 'Hear the echo where our pulse resonates with the galaxy',
        isChorus: true,
        chorusOrigin: 'source_tag',
      },
    ],
  },
};

const SLIDER_SPECS: Array<{
  key: keyof StageModeTuning;
  label: string;
  min: number;
  max: number;
  step: number;
}> = [
  { key: 'intensity', label: '声律能量强度', min: 0.2, max: 2.0, step: 0.05 },
  { key: 'density', label: '粒子 / 纹理密度', min: 0.2, max: 2.0, step: 0.05 },
  { key: 'glow', label: '辉光晕染', min: 0.2, max: 2.0, step: 0.05 },
  { key: 'speed', label: '动效流速', min: 0.2, max: 2.0, step: 0.05 },
  { key: 'blur', label: '景深柔焦', min: 0.0, max: 2.0, step: 0.05 },
  { key: 'fontScale', label: '歌词字号倍率', min: 0.6, max: 2.0, step: 0.05 },
];

export const StageWorkbenchModal: React.FC = () => {
  const open = usePlayerStore((s) => s.stageWorkbenchOpen);
  const setOpen = usePlayerStore((s) => s.setStageWorkbenchOpen);
  const visual = usePlayerStore((s) => s.settings.visual);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const adaptiveCoverHex = usePlayerStore((s) => s.adaptiveCoverHex);
  const currentMoodTheme = usePlayerStore((s) => s.currentMoodTheme);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const localWeather = usePlayerStore((s) => s.localWeather);
  const isChorusActive = usePlayerStore((s) => s.isChorusActive);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const refreshTrackMoodTheme = usePlayerStore((s) => s.refreshTrackMoodTheme);
  const pushToast = usePlayerStore((s) => s.pushToast);
  const meloMods = usePlayerStore((s) => s.meloMods);
  const meloModSafeMode = usePlayerStore((s) => s.meloModSafeMode);

  const [scenario, setScenario] = useState<SimScenarioId>('current');
  const [weatherSim, setWeatherSim] = useState<SimWeatherChoice>('live');
  const [lyricCatFilter, setLyricCatFilter] = useState<LyricLayerCategory | 'all'>('all');
  const [presetCatFilter, setPresetCatFilter] = useState<StageModeCategory | 'all'>('all');
  const [snapshotA, setSnapshotA] = useState<StageModeTuning | null>(null);
  const [comparingA, setComparingA] = useState(false);
  const [generatingTheme, setGeneratingTheme] = useState(false);

  const modes = useMemo(() => listRegisteredStageModes(), [meloMods, meloModSafeMode]);
  const activeArch: StageArchitecture = visual.stageArchitecture || 'preset';
  const activeModeId: StartidePreset = visual.startidePreset;
  const activeBgLayerId: BackgroundLayerId = visual.backgroundLayerId || 'bg_porcelain_fold';
  const activeLyricLayerId: LyricLayerId = visual.lyricLayerId || 'lyric_diorama_ribbon';
  const activeLyricMeta = getLyricLayerMeta(activeLyricLayerId);
  const recommendedBgMeta = getBackgroundLayerMeta(activeLyricMeta.recommendedBgId);
  const filteredLyricLayers = useMemo(
    () => getLyricLayersByCategory(lyricCatFilter),
    [lyricCatFilter]
  );
  const activeTuningKey = activeArch === 'layered_mix' ? `layered:${activeLyricLayerId}` : activeModeId;
  const savedTuning = useMemo(
    () => normalizeStageModeTuning(visual.modeTunings?.[activeTuningKey]),
    [visual.modeTunings, activeTuningKey]
  );

  const previewTuning = comparingA && snapshotA ? snapshotA : savedTuning;

  const previewWeather: StageWeatherSignal | null = useMemo(() => {
    if (weatherSim === 'live') {
      return mapLocalWeatherToStageSignal(localWeather, visual.weatherSyncEnabled !== false);
    }
    const kindMap: Record<Exclude<SimWeatherChoice, 'live'>, WeatherIconKind> = {
      rain: 'rain',
      snow: 'snow',
      moon: 'moon',
      sun: 'sun',
    };
    return {
      weatherKind: kindMap[weatherSim],
      isDay: weatherSim === 'sun',
      intensity: weatherSim === 'rain' || weatherSim === 'snow' ? 0.92 : 0.35,
      temperatureC: weatherSim === 'snow' ? -2 : weatherSim === 'rain' ? 16 : 22,
    };
  }, [weatherSim, localWeather, visual.weatherSyncEnabled]);

  const { shouldRender, isExiting } = useAnimatedPresence(open, 180);
  if (!shouldRender) return null;

  const effectiveAccent =
    visual.aiThemeEnabled && currentMoodTheme?.dark?.accent
      ? currentMoodTheme.dark.accent
      : visual.adaptiveCoverAccent && adaptiveCoverHex
        ? adaptiveCoverHex
        : visual.themeAccent || '#e6c37a';

  const overrideLyrics = scenario === 'current' ? null : SIM_LYRICS_MAP[scenario];
  const overrideTrack =
    scenario === 'current'
      ? null
      : {
          title: '星港实验样曲',
          artist: 'Aurune Lab',
          album: 'Sprint 1 Workbench',
        };
  const previewChorus =
    scenario === 'chorus' || (visual.chorusIgnitionEnabled !== false && isChorusActive);

  const updateTuningField = (key: keyof StageModeTuning, value: number) => {
    setComparingA(false);
    const nextTuning: StageModeTuning = { ...savedTuning, [key]: value };
    void updateVisualSettings({
      modeTunings: {
        ...(visual.modeTunings ?? {}),
        [activeTuningKey]: nextTuning,
      },
    });
  };

  const resetCurrentTuning = () => {
    setComparingA(false);
    void updateVisualSettings({
      modeTunings: {
        ...(visual.modeTunings ?? {}),
        [activeTuningKey]: { ...DEFAULT_STAGE_MODE_TUNING },
      },
    });
    pushToast('已重置当前舞台模式参数为默认平衡值', 'info');
  };

  const handleExportMeloScene = async () => {
    const modeName =
      activeArch === 'layered_mix'
        ? `${BUILTIN_LYRIC_LAYERS.find((l) => l.id === activeLyricLayerId)?.shortName ?? activeLyricLayerId}×${BUILTIN_BACKGROUND_LAYERS.find((b) => b.id === activeBgLayerId)?.shortName ?? activeBgLayerId}`
        : modes.find((m) => m.meta.id === activeModeId)?.meta.name ?? activeModeId;
    const res = await window.meloharbor.exportScenePack(
      `Aurune·${modeName}调参方案`,
      `由视觉调参实验台导出（含 ${modeName} 精调参数与气象/副歌策略）`
    );
    if (res.saved) {
      pushToast(`已导出场景包：${res.filePath ?? '.meloscene'}`, 'success');
    }
  };

  const handleGenerateAiTheme = async () => {
    if (!currentTrack || generatingTheme) return;
    setGeneratingTheme(true);
    try {
      await updateVisualSettings({ aiThemeEnabled: true });
      await refreshTrackMoodTheme(true);
      pushToast(`已为《${currentTrack.title}》生成并缓存 WCAG AA 双态词境主题`, 'success');
    } finally {
      setGeneratingTheme(false);
    }
  };

  return (
    <div
      data-testid="stage-workbench-modal"
      className={`mh-presence-scrim${isExiting ? ' is-exiting' : ''}`}
      onClick={() => setOpen(false)}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 95,
        background: 'rgba(4, 5, 8, 0.72)',
        backdropFilter: 'blur(12px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding:
          'calc(12px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(12px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
        boxSizing: 'border-box',
      }}
    >
      <MeloGlass
        dense
        interactive={false}
        className={`mh-presence-modal mh-workbench-modal-card${isExiting ? ' is-exiting' : ''}`}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(1240px, 100%)',
          height: 'min(760px, 100%)',
          maxHeight: 'min(90dvh, 100%)',
          padding: 'clamp(12px, 2vw, 18px)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
        }}
      >
        <div
          className="mh-workbench-grid"
          style={{
            display: 'grid',
            gridTemplateColumns: '1.3fr 1fr',
            gap: 18,
            width: '100%',
            flex: '1 1 auto',
            minHeight: 0,
            overflow: 'hidden',
          }}
        >
        {/* Left: Live StageHostCanvas Workbench Preview + Simulation Controls */}
        <div className="mh-workbench-col-left" style={{ display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sliders size={16} color="var(--mh-accent)" />
              <span style={{ fontSize: 16, fontWeight: 600, color: '#fffdf8' }}>
                视觉调参实验台 · Live Stage Workbench
              </span>
              {comparingA && (
                <span
                  style={{
                    fontSize: 11,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: 'rgba(var(--mh-accent-rgb), 0.24)',
                    color: 'var(--mh-accent-soft)',
                  }}
                >
                  正在对比快照 A
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                data-testid="workbench-save-snapshot-btn"
                className="mh-btn mh-btn-ghost"
                style={{ fontSize: 11, padding: '4px 10px' }}
                onClick={() => {
                  setSnapshotA({ ...savedTuning });
                  setComparingA(false);
                  pushToast('已保存当前参数为对比快照 A', 'info');
                }}
              >
                存为快照 A
              </button>
              {snapshotA && (
                <button
                  data-testid="workbench-compare-ab-btn"
                  className={`mh-btn ${comparingA ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                  style={{ fontSize: 11, padding: '4px 10px' }}
                  onClick={() => setComparingA((v) => !v)}
                >
                  {comparingA ? '切回当前 B' : '对比快照 A'}
                </button>
              )}
            </div>
          </div>

          {/* Live Preview Stage Container */}
          <div
            data-testid="workbench-preview-viewport"
            className="mh-workbench-preview"
            style={{
              position: 'relative',
              flex: 1,
              minHeight: 200,
              borderRadius: 18,
              overflow: 'hidden',
              border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
              background: '#050608',
            }}
          >
            <StageHostCanvas
              surface="workbench"
              modeId={activeModeId}
              stageArchitecture={activeArch}
              backgroundLayerId={activeBgLayerId}
              lyricLayerId={activeLyricLayerId}
              active={open}
              showLyrics={true}
              particlesEnabled={visual.particlesEnabled !== false}
              interactionMode="split"
              transparentBg={false}
              motion={visual.motion}
              qualityTier="balanced"
              coverImageUrl={currentCoverUrl || ''}
              themeAccent={effectiveAccent}
              chorusActive={previewChorus}
              weatherSignal={previewWeather}
              lyricSizePx={visual.lyricSize || 62}
              tuning={previewTuning}
              overrideLyrics={overrideLyrics}
              overrideTrack={overrideTrack}
            />
          </div>

          {/* Scenario & Weather Simulators */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: 'var(--mh-mist)', marginRight: 4 }}>语境测试：</span>
            {(
              [
                ['current', '当前实况'],
                ['long_cjk', '超长中文句'],
                ['bilingual', '中英双语'],
                ['duet_bg', '双声对白+和声'],
                ['chorus', '副歌高潮'],
              ] as Array<[SimScenarioId, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                data-testid={`workbench-sim-${id}`}
                className={`mh-btn ${scenario === id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ fontSize: 11, padding: '4px 9px' }}
                onClick={() => setScenario(id)}
              >
                {label}
              </button>
            ))}

            <span style={{ fontSize: 11, color: 'var(--mh-mist)', marginLeft: 8, marginRight: 2 }}>
              气象：
            </span>
            {(
              [
                ['live', '实况'],
                ['rain', '雨夜'],
                ['snow', '初雪'],
                ['sun', '晴昼'],
              ] as Array<[SimWeatherChoice, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                className={`mh-btn ${weatherSim === id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ fontSize: 11, padding: '4px 8px' }}
                onClick={() => setWeatherSim(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Right: Dual-Layer 8x11 & Classic 19-Mode Picker + Fine Sliders + E1/E2/E3/T1.4 Toggles */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                data-testid="workbench-arch-layered"
                className={`mh-btn ${activeArch === 'layered_mix' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ fontSize: 11.5, padding: '5px 10px' }}
                onClick={() => {
                  setComparingA(false);
                  void updateVisualSettings({ stageArchitecture: 'layered_mix' });
                }}
              >
                ✦ 双层混搭 ({BUILTIN_BACKGROUND_LAYERS.length}×{BUILTIN_LYRIC_LAYERS.length}={STAGE_LAYER_COMBINATION_COUNT})
              </button>
              <button
                type="button"
                data-testid="workbench-arch-preset"
                className={`mh-btn ${activeArch !== 'layered_mix' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ fontSize: 11.5, padding: '5px 10px' }}
                onClick={() => {
                  setComparingA(false);
                  void updateVisualSettings({ stageArchitecture: 'preset' });
                }}
              >
                经典预设 ({modes.length} 套)
              </button>
            </div>
            <button
              data-testid="workbench-close-btn"
              className="mh-btn mh-btn-ghost"
              style={{ padding: 5 }}
              onClick={() => setOpen(false)}
            >
              <X size={16} />
            </button>
          </div>

          <div
            style={{
              flex: '1 1 auto',
              minHeight: 0,
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              WebkitOverflowScrolling: 'touch',
              touchAction: 'pan-y',
              paddingRight: 4,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            {activeArch === 'layered_mix' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 6,
                      marginBottom: 6,
                    }}
                  >
                    <span style={{ fontSize: 11.5, color: 'var(--mh-accent-soft)', fontWeight: 600 }}>
                      歌词编舞层（{filteredLyricLayers.length}/{BUILTIN_LYRIC_LAYERS.length} 套 · 含{' '}
                      {BUILTIN_LYRIC_LAYERS.filter((l) => l.isOriginal).length} 套 Aurune 独创）
                    </span>
                    <button
                      type="button"
                      data-testid="workbench-pair-recommended-bg"
                      className={`mh-btn mh-btn-ghost ${activeBgLayerId === activeLyricMeta.recommendedBgId ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 10, padding: '2px 8px' }}
                      onClick={() => {
                        setComparingA(false);
                        void updateVisualSettings({
                          stageArchitecture: 'layered_mix',
                          backgroundLayerId: activeLyricMeta.recommendedBgId,
                        });
                        pushToast(`已配对推荐背景「${recommendedBgMeta.name}」`, 'info');
                      }}
                    >
                      ✦ 配对推荐景 · {recommendedBgMeta.shortName}
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 6 }}>
                    <button
                      type="button"
                      data-testid="workbench-lyric-cat-all"
                      className={`mh-btn mh-btn-ghost ${lyricCatFilter === 'all' ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 10, padding: '2px 8px' }}
                      onClick={() => setLyricCatFilter('all')}
                    >
                      全部 ({BUILTIN_LYRIC_LAYERS.length})
                    </button>
                    {LYRIC_LAYER_CATEGORIES.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        data-testid={`workbench-lyric-cat-${cat.id}`}
                        className={`mh-btn mh-btn-ghost ${lyricCatFilter === cat.id ? 'mh-btn-active' : ''}`}
                        style={{ fontSize: 10, padding: '2px 8px' }}
                        onClick={() => setLyricCatFilter(cat.id)}
                        title={cat.description}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                    {filteredLyricLayers.map((layer) => (
                      <button
                        key={layer.id}
                        type="button"
                        data-testid={`workbench-lyric-${layer.id}`}
                        className={`mh-btn ${activeLyricLayerId === layer.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                        style={{ fontSize: 11, padding: '6px 7px', justifyContent: 'space-between' }}
                        onClick={() => {
                          setComparingA(false);
                          void updateVisualSettings({
                            stageArchitecture: 'layered_mix',
                            lyricLayerId: layer.id,
                          });
                        }}
                        title={`${layer.name} · ${layer.sub}`}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {layer.shortName}
                        </span>
                        {layer.isOriginal && (
                          <span style={{ fontSize: 9, color: 'var(--mh-accent)', fontWeight: 700 }}>独创</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: 11.5, color: 'var(--mh-accent-soft)', fontWeight: 600, marginBottom: 6 }}>
                    背景材质层（8 套 · 含雨夜车窗独创）
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5 }}>
                    {BUILTIN_BACKGROUND_LAYERS.map((bg) => (
                      <button
                        key={bg.id}
                        type="button"
                        data-testid={`workbench-bg-${bg.id}`}
                        className={`mh-btn ${activeBgLayerId === bg.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                        style={{ fontSize: 11, padding: '6px 7px', justifyContent: 'space-between' }}
                        onClick={() => {
                          setComparingA(false);
                          void updateVisualSettings({
                            stageArchitecture: 'layered_mix',
                            backgroundLayerId: bg.id,
                          });
                        }}
                        title={bg.sub}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {bg.shortName}
                        </span>
                        {bg.isOriginal && (
                          <span style={{ fontSize: 9, color: 'var(--mh-accent)', fontWeight: 700 }}>独创</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              /* 41 Integrated Stage Modes with Category Filter Pills */
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  <button
                    type="button"
                    data-testid="workbench-mode-cat-all"
                    className={`mh-btn mh-btn-ghost ${presetCatFilter === 'all' ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 10, padding: '2px 8px' }}
                    onClick={() => setPresetCatFilter('all')}
                  >
                    全部 ({modes.length})
                  </button>
                  {STAGE_MODE_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      data-testid={`workbench-mode-cat-${cat.id}`}
                      className={`mh-btn mh-btn-ghost ${presetCatFilter === cat.id ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 10, padding: '2px 8px' }}
                      onClick={() => setPresetCatFilter(cat.id)}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                  {modes
                    .filter(({ meta }) => presetCatFilter === 'all' || meta.category === presetCatFilter)
                    .map(({ meta }) => (
                      <button
                        key={meta.id}
                        type="button"
                        data-testid={`workbench-mode-${meta.id}`}
                        className={`mh-btn ${activeModeId === meta.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                        style={{ fontSize: 11, padding: '6px 7px', justifyContent: 'space-between' }}
                        title={`${meta.name} · ${meta.sub}`}
                        onClick={() => {
                          setComparingA(false);
                          void updateVisualSettings({
                            stageArchitecture: 'preset',
                            startidePreset: meta.id,
                            particlesEnabled: true,
                          });
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {meta.name}
                        </span>
                        {(meta.isNewInV29 || meta.isNewInV28 || meta.isNewInV27 || meta.isNewInV26 || meta.isNewInV15) && (
                          <span style={{ fontSize: 9, color: 'var(--mh-accent)', fontWeight: 700 }}>
                            {meta.isNewInV29 ? 'V2.9' : meta.isNewInV28 ? 'V2.8' : meta.isNewInV27 ? 'V2.7' : meta.isNewInV26 ? 'V2.6' : 'V1.5'}
                          </span>
                        )}
                      </button>
                    ))}
                </div>
              </div>
            )}

            {/* Per-Mode 6 Fine-Grained Sliders */}
            <div
              style={{
                padding: 12,
                borderRadius: 14,
                background: 'rgba(255, 255, 255, 0.035)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                display: 'flex',
                flexDirection: 'column',
                gap: 9,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: '#fffdf8' }}>单模式精细调参</span>
                <button
                  data-testid="workbench-reset-tuning-btn"
                  className="mh-btn mh-btn-ghost"
                  style={{ fontSize: 11, padding: '2px 8px' }}
                  onClick={resetCurrentTuning}
                >
                  <RotateCcw size={11} /> 恢复默认
                </button>
              </div>
              {SLIDER_SPECS.map((spec) => (
                <label key={spec.key} style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--mh-mist)' }}>
                    <span>{spec.label}</span>
                    <span style={{ color: '#fffdf8', fontVariantNumeric: 'tabular-nums' }}>
                      {previewTuning[spec.key].toFixed(2)}x
                    </span>
                  </span>
                  <input
                    data-testid={`workbench-slider-${spec.key}`}
                    className="mh-slider"
                    type="range"
                    min={spec.min}
                    max={spec.max}
                    step={spec.step}
                    value={previewTuning[spec.key]}
                    onChange={(e) => updateTuningField(spec.key, Number(e.target.value))}
                  />
                </label>
              ))}
            </div>

            {/* E1 Weather Sync + E2 Chorus Ignition + E3 Random Per Song */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <button
                data-testid="workbench-toggle-weather"
                className={`mh-btn ${visual.weatherSyncEnabled !== false ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ fontSize: 11, padding: '7px 8px', justifyContent: 'flex-start' }}
                onClick={() =>
                  void updateVisualSettings({ weatherSyncEnabled: visual.weatherSyncEnabled === false })
                }
              >
                <CloudRain size={13} color="var(--mh-accent)" /> 气象共鸣
              </button>
              <button
                data-testid="workbench-toggle-chorus"
                className={`mh-btn ${visual.chorusIgnitionEnabled !== false ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ fontSize: 11, padding: '7px 8px', justifyContent: 'flex-start' }}
                onClick={() =>
                  void updateVisualSettings({ chorusIgnitionEnabled: visual.chorusIgnitionEnabled === false })
                }
              >
                <Flame size={13} color="var(--mh-accent)" /> 副歌高潮编舞
              </button>
              <button
                data-testid="workbench-toggle-random"
                className={`mh-btn ${visual.randomModePerSong ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ fontSize: 11, padding: '7px 8px', justifyContent: 'flex-start' }}
                onClick={() => void updateVisualSettings({ randomModePerSong: !visual.randomModePerSong })}
              >
                <Shuffle size={13} color="var(--mh-accent)" /> 每歌随机舞台
              </button>
              <button
                data-testid="workbench-toggle-aitheme"
                className={`mh-btn ${visual.aiThemeEnabled ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                style={{ fontSize: 11, padding: '7px 8px', justifyContent: 'flex-start' }}
                onClick={() => {
                  const next = !visual.aiThemeEnabled;
                  void updateVisualSettings(
                    next ? { aiThemeEnabled: true, adaptiveCoverAccent: false } : { aiThemeEnabled: false }
                  );
                  if (next) void refreshTrackMoodTheme(false);
                }}
              >
                <Sparkles size={13} color="var(--mh-accent)" /> AI 词境主题
              </button>
            </div>

            {/* T1.4 AI Dual-State Mood Theme Inspector */}
            <div
              style={{
                padding: 11,
                borderRadius: 14,
                background: 'rgba(255, 255, 255, 0.03)',
                border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
                  一曲一境 · AI 双态词境色盘
                </span>
                <button
                  data-testid="workbench-gen-aitheme-btn"
                  className="mh-btn mh-btn-gold"
                  style={{ fontSize: 11, padding: '4px 10px' }}
                  disabled={!currentTrack || generatingTheme}
                  onClick={() => void handleGenerateAiTheme()}
                >
                  <Wand2 size={12} /> {generatingTheme ? '生成中…' : '生成/刷新词境'}
                </button>
              </div>
              {currentMoodTheme ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 11 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#fffdf8' }}>
                    <span>
                      {currentMoodTheme.moodLabel}
                      {currentMoodTheme.poetLine ? ` · ${currentMoodTheme.poetLine}` : ''}
                    </span>
                    <span style={{ color: 'var(--mh-accent)' }}>
                      WCAG AA {currentMoodTheme.dark.contrastRatio}:1
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    {[
                      currentMoodTheme.dark.bgPrimary,
                      currentMoodTheme.dark.accent,
                      currentMoodTheme.dark.wordGradientTo,
                      currentMoodTheme.light.bgPrimary,
                      currentMoodTheme.light.accent,
                    ].map((hex, idx) => (
                      <span
                        key={`${hex}_${idx}`}
                        title={hex}
                        style={{
                          width: 22,
                          height: 14,
                          borderRadius: 4,
                          background: hex,
                          border: '1px solid rgba(255,255,255,0.28)',
                        }}
                      />
                    ))}
                    <span style={{ color: 'var(--mh-mist)', marginLeft: 'auto' }}>
                      {currentMoodTheme.source === 'ai_llm' ? 'LLM 生成' : '封面/规则安全回退'}
                    </span>
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                  开启后将结合歌词意境生成暗/亮双态色盘并通过 WCAG AA 对比度消毒，离线自动回退封面智能取色。
                </div>
              )}
            </div>
          </div>

          {/* Footer Action: Save to .meloscene */}
          <button
            data-testid="workbench-export-scene-btn"
            className="mh-btn mh-btn-gold"
            style={{ width: '100%', padding: '9px 14px', fontSize: 12.5, justifyContent: 'center' }}
            onClick={() => void handleExportMeloScene()}
          >
            <Download size={14} /> 将当前精调参数导出为 .meloscene 场景包
          </button>
        </div>
        </div>
      </MeloGlass>
    </div>
  );
};
