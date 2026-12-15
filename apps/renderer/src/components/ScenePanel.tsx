// SPDX-License-Identifier: GPL-3.0-only

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  Cpu,
  Download,
  Film,
  FolderOpen,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Loader2,
  MapPin,
  Monitor,
  Moon,
  Orbit,
  Palette,
  Radio,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Shield,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type {
  BeatFxMode,
  EqPresetId,
  InstallFlavor,
  LyricLayerCategory,
  ModCompanionBridgeStatus,
  ModLogEntry,
  ModSettingField,
  ParsedLyrics,
  QualityTier,
  SavedWeatherLocation,
  SceneId,
  SpatialInteractionMode,
  TrueSyncModelStatus,
  WeatherLocationCandidate,
} from '@meloharbor/shared';
import {
  ANDROID_APP_VERSION,
  AURUNE_MOD_CATEGORY_LABELS,
  BUILTIN_BACKGROUND_LAYERS,
  formatGpuClassLabel,
  formatWeatherLocationLabel,
  isValidSavedWeatherLocation,
  BUILTIN_LYRIC_LAYERS,
  LYRIC_LAYER_CATEGORIES,
  STAGE_LAYER_COMBINATION_COUNT,
  buildMasterFxFromPreset,
  DEFAULT_APP_SETTINGS,
  DEFAULT_MASTER_FX_SETTINGS,
  DEFAULT_UPDATE_SETTINGS,
  APP_VERSION,
  EQ_FREQUENCIES,
  EQ_PRESETS,
  getLyricLayersByCategory,
  hasActiveMeloModCapability,
  LYRIC_FONT_CATALOG,
  LYRIC_FONT_CATEGORIES,
  MASTER_FX_PRESETS,
  MELO_MOD_CAPABILITY_LABELS,
  STREAM_QUALITY_OPTIONS,
} from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { OpenSourceNoticesCard } from './OpenSourceNoticesCard';
import { MicroGuideCard } from './MicroGuideCard';
import { AudioLatencyCalibrator } from '../lyrics/AudioLatencyCalibrator';
import { usePlayerStore } from '../stores/usePlayerStore';
import { ModSlotHost } from '../mods/ModSlotHost';
import { getModRuntime, useModRuntimeSnapshot } from '../mods/modRuntimeBridge';
import { SPATIAL_PRESET_CATALOG } from '../stage/spatialPresetCatalog';
import {
  computeAndroidResolutionSummary,
  formatAndroidThermalLabel,
  formatQualityTierLabel,
  resolveEffectiveVisualTier,
} from '../stage/stagePerfGovernor';
import { canInstallPwa, subscribePwaState, triggerPwaInstall } from '../bridge/initBridge';
import {
  formatFontSizeLabel,
  importCustomFontFile,
  MAX_CUSTOM_FONT_COUNT,
  removeCustomFontBinary,
} from '../utils/customFontLoader';

const FLAVOR_BADGE: Record<InstallFlavor, string> = {
  nsis: 'NSIS 安装版',
  portable_exe: '单文件便携版',
  portable_zip: '绿色解压版',
  mac_app: 'macOS 应用包',
  mac_readonly: 'macOS 只读镜像',
  dev: '开发运行态',
};

const THEME_PRESETS = [
  { id: 'black_gold', name: '黑金典藏', hex: '#e6c37a' },
  { id: 'champagne_rose', name: '黑曜玫瑰金', hex: '#e8a2ad' },
  { id: 'obsidian_white', name: '极简星银白', hex: '#f2f2f7' },
  { id: 'deep_sapphire', name: '深空苍蓝', hex: '#6cb8ff' },
  { id: 'emerald_night', name: '黑金翡翠绿', hex: '#63d6a9' },
  { id: 'nebula_violet', name: '暗夜星云紫', hex: '#b695ff' },
];

type PanelTab = 'theme' | 'visual' | 'audio' | 'system';

/** One-line setting row: title + description on the left, pill switch on the right. */
const SwitchRow: React.FC<{
  title: string;
  desc?: string;
  on: boolean;
  onToggle: () => void;
  testId?: string;
}> = ({ title, desc, on, onToggle, testId }) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 14,
      padding: '11px 14px',
      borderRadius: 12,
      background: 'rgba(255,255,255,0.045)',
      border: '1px solid rgba(255,255,255,0.07)',
    }}
  >
    <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      <span style={{ fontSize: 13, color: '#f7f4ee' }}>{title}</span>
      {desc && <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>{desc}</span>}
    </span>
    <button
      type="button"
      role="switch"
      aria-checked={on}
      data-testid={testId}
      className={`mh-switch ${on ? 'is-on' : ''}`}
      aria-label={title}
      onClick={onToggle}
    />
  </div>
);

/** Structured Country / Province-State / City weather location picker in Settings, synced with Home widget. */
const WeatherLocationSettingsCard: React.FC = () => {
  const weatherCity = usePlayerStore((s) => s.settings.desktop.weatherCity ?? '');
  const weatherLocation = usePlayerStore((s) => s.settings.desktop.weatherLocation ?? null);
  const weatherLocationEnabled = usePlayerStore((s) => Boolean(s.settings.desktop.weatherLocationEnabled));
  const localWeather = usePlayerStore((s) => s.localWeather);
  const updateDesktopSettings = usePlayerStore((s) => s.updateDesktopSettings);
  const setLocalWeather = usePlayerStore((s) => s.setLocalWeather);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const validSavedLoc = isValidSavedWeatherLocation(weatherLocation) ? weatherLocation : null;

  const [countryDraft, setCountryDraft] = useState<string>(validSavedLoc?.country ?? '');
  const [regionDraft, setRegionDraft] = useState<string>(validSavedLoc?.region ?? '');
  const [cityDraft, setCityDraft] = useState<string>(validSavedLoc?.city ?? weatherCity ?? '');
  const [candidates, setCandidates] = useState<WeatherLocationCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [applying, setApplying] = useState(false);
  const [userEdited, setUserEdited] = useState(false);
  const searchSeqRef = useRef(0);

  // Sync drafts whenever persisted weather location changes externally (e.g. from Home widget)
  useEffect(() => {
    setCountryDraft(validSavedLoc?.country ?? '');
    setRegionDraft(validSavedLoc?.region ?? '');
    setCityDraft(validSavedLoc?.city ?? weatherCity ?? '');
    setCandidates([]);
    setUserEdited(false);
  }, [
    weatherCity,
    validSavedLoc?.city,
    validSavedLoc?.region,
    validSavedLoc?.country,
    validSavedLoc?.lat,
    validSavedLoc?.lon,
  ]);

  // Debounced live candidate search while editing
  useEffect(() => {
    if (!userEdited) {
      setCandidates([]);
      setSearching(false);
      return;
    }
    const trimmedCity = cityDraft.trim();
    if (!trimmedCity) {
      setCandidates([]);
      setSearching(false);
      return;
    }
    const seq = ++searchSeqRef.current;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const list =
          (await window.meloharbor.searchWeatherLocations?.({
            city: trimmedCity,
            region: regionDraft.trim() || undefined,
            country: countryDraft.trim() || undefined,
          })) ?? [];
        if (searchSeqRef.current === seq) {
          setCandidates(list.slice(0, 6));
        }
      } catch {
        if (searchSeqRef.current === seq) setCandidates([]);
      } finally {
        if (searchSeqRef.current === seq) setSearching(false);
      }
    }, 280);
    return () => window.clearTimeout(timer);
  }, [userEdited, cityDraft, regionDraft, countryDraft]);

  const applyCandidate = useCallback(
    async (cand: WeatherLocationCandidate) => {
      const pinned: SavedWeatherLocation = {
        city: cand.city,
        region: cand.region || undefined,
        country: cand.country || undefined,
        countryCode: cand.countryCode || undefined,
        lat: cand.lat,
        lon: cand.lon,
      };
      setApplying(true);
      setUserEdited(false);
      setCandidates([]);
      try {
        await updateDesktopSettings({ weatherCity: pinned.city, weatherLocation: pinned });
        const label = formatWeatherLocationLabel(pinned);
        try {
          const fresh = await window.meloharbor.getLocalWeather(pinned.city, true, pinned);
          if (fresh) setLocalWeather(fresh);
        } catch {
          // Home widget will refresh on next mount/poll
        }
        pushToast(`已固定天气位置：${label}`, 'success');
      } finally {
        setApplying(false);
      }
    },
    [pushToast, setLocalWeather, updateDesktopSettings]
  );

  const handleApplyManual = useCallback(async () => {
    const trimmedCity = cityDraft.trim();
    if (!trimmedCity) {
      pushToast('请输入地级市、城市或区县名称', 'info');
      return;
    }
    setApplying(true);
    try {
      let top: WeatherLocationCandidate | null = null;
      if (window.meloharbor.searchWeatherLocations) {
        const list = await window.meloharbor.searchWeatherLocations({
          city: trimmedCity,
          region: regionDraft.trim() || undefined,
          country: countryDraft.trim() || undefined,
        });
        top = list[0] ?? null;
      }
      if (!top && candidates.length > 0) {
        top = candidates[0];
      }
      if (top) {
        await applyCandidate(top);
        return;
      }
      const queryStr = [countryDraft.trim(), regionDraft.trim(), trimmedCity].filter(Boolean).join(' ');
      setUserEdited(false);
      setCandidates([]);
      await updateDesktopSettings({ weatherCity: queryStr, weatherLocation: null });
      try {
        const fresh = await window.meloharbor.getLocalWeather(queryStr, true, null);
        if (fresh) setLocalWeather(fresh);
      } catch {
        // ignore transient network failure
      }
      pushToast(`已设置天气位置：${queryStr}`, 'success');
    } finally {
      setApplying(false);
    }
  }, [applyCandidate, candidates, cityDraft, countryDraft, pushToast, regionDraft, setLocalWeather, updateDesktopSettings]);

  const handleResetAutoLocate = useCallback(async () => {
    setApplying(true);
    setUserEdited(false);
    setCandidates([]);
    try {
      await updateDesktopSettings({
        weatherCity: '',
        weatherLocation: null,
        weatherLocationEnabled: true,
      });
      try {
        const fresh = await window.meloharbor.getLocalWeather('', true, null);
        if (fresh) setLocalWeather(fresh);
      } catch {
        // ignore transient network failure
      }
      pushToast('已切回自动定位（简体中文归属）', 'info');
    } finally {
      setApplying(false);
    }
  }, [pushToast, setLocalWeather, updateDesktopSettings]);

  const statusText = validSavedLoc
    ? `已固定：${formatWeatherLocationLabel(validSavedLoc)}`
    : weatherCity.trim()
      ? `已固定：${weatherCity.trim()}`
      : weatherLocationEnabled
        ? `自动定位中${localWeather?.city ? ` · ${formatWeatherLocationLabel(localWeather)}` : ''}`
        : '未固定位置（可在下方指定城市或开启自动定位）';

  const inputStyle: React.CSSProperties = {
    flex: '1 1 130px',
    minWidth: 0,
    padding: '7px 10px',
    borderRadius: 9,
    border: '1px solid rgba(255,255,255,0.14)',
    background: 'rgba(255,255,255,0.06)',
    color: '#f7f4ee',
    fontSize: 12,
    outline: 'none',
  };

  return (
    <div
      data-testid="settings-weather-location-card"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '12px 14px',
        borderRadius: 12,
        background: 'rgba(255,255,255,0.04)',
        border: '1px solid rgba(255,255,255,0.075)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: '#f7f4ee' }}>
          <MapPin size={13} color="var(--mh-accent)" />
          固定天气位置（国家/地区 · 省/州 · 地级市/城市）
        </span>
        <span style={{ fontSize: 11, color: 'var(--mh-accent-soft)' }}>{statusText}</span>
      </div>
      <div style={{ fontSize: 11, color: 'var(--mh-mist)', lineHeight: 1.45 }}>
        支持国内与全球重名城市精准区分（如 山东·青岛、云南·大理、US·Oregon·Portland），点选候选将锁定精确经纬度避免漂移，与主页天气组件双向同步。
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
        <input
          type="text"
          data-testid="settings-weather-country-input"
          value={countryDraft}
          onChange={(e) => {
            setCountryDraft(e.target.value);
            setUserEdited(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleApplyManual();
          }}
          placeholder="国家/地区（选填，如 中国 / 美国 / 日本）"
          style={inputStyle}
        />
        <input
          type="text"
          data-testid="settings-weather-region-input"
          value={regionDraft}
          onChange={(e) => {
            setRegionDraft(e.target.value);
            setUserEdited(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleApplyManual();
          }}
          placeholder="省 / 州（选填，如 山东 / 云南 / Oregon）"
          style={inputStyle}
        />
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 7 }}>
        <input
          type="text"
          data-testid="settings-weather-city-input"
          value={cityDraft}
          onChange={(e) => {
            setCityDraft(e.target.value);
            setUserEdited(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleApplyManual();
          }}
          placeholder="地级市 / 城市 / 区县（如 青岛 / 大理 / Portland）"
          style={{ ...inputStyle, flex: '2 1 180px' }}
        />
        <button
          type="button"
          className="mh-btn mh-btn-accent"
          data-testid="settings-weather-apply-btn"
          disabled={applying}
          style={{ fontSize: 11.5, padding: '6px 12px', flexShrink: 0 }}
          onClick={() => void handleApplyManual()}
        >
          {applying ? <Loader2 size={12} className="mh-spin" /> : '应用位置'}
        </button>
        <button
          type="button"
          className="mh-btn mh-btn-ghost"
          data-testid="settings-weather-autolocate-btn"
          disabled={applying}
          style={{ fontSize: 11.5, padding: '6px 10px', flexShrink: 0 }}
          onClick={() => void handleResetAutoLocate()}
        >
          自动定位
        </button>
      </div>
      {userEdited && (searching || candidates.length > 0) && (
        <div
          data-testid="settings-weather-candidate-list"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            maxHeight: 200,
            overflowY: 'auto',
            paddingTop: 4,
            borderTop: '1px solid rgba(255,255,255,0.08)',
          }}
        >
          {searching && candidates.length === 0 ? (
            <div style={{ fontSize: 11, color: 'var(--mh-mist)', padding: '6px 4px', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Loader2 size={12} className="mh-spin" /> 正在检索全球匹配城市…
            </div>
          ) : (
            candidates.map((cand, idx) => {
              const sub = [cand.region, cand.country].filter(Boolean).join(' · ');
              return (
                <button
                  key={`${cand.id}-${idx}`}
                  type="button"
                  data-testid={`settings-weather-candidate-${idx}`}
                  onClick={() => void applyCandidate(cand)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    width: '100%',
                    padding: '7px 10px',
                    borderRadius: 8,
                    border: '1px solid rgba(255,255,255,0.08)',
                    background: 'rgba(255,255,255,0.04)',
                    color: '#f7f4ee',
                    fontSize: 12,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                    <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {cand.city}
                    </span>
                    {sub && (
                      <span style={{ fontSize: 10.5, color: 'var(--mh-mist)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {sub}
                      </span>
                    )}
                  </span>
                  {cand.levelLabel && (
                    <span
                      style={{
                        fontSize: 10,
                        padding: '2px 7px',
                        borderRadius: 999,
                        background: 'rgba(var(--mh-accent-rgb), 0.16)',
                        color: 'var(--mh-accent-soft)',
                        flexShrink: 0,
                      }}
                    >
                      {cand.levelLabel}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};

const formatCountdown = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

function formatTrueSyncStatusLabel(lyrics: ParsedLyrics | null, calibrating: boolean): string {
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

/** True-Sync v2.2 Syllable Synchronization Status & Calibration Card inside Settings → 音频工坊. */
const TrueSyncSettingsCard: React.FC = () => {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const trackLyricOffsetMs = usePlayerStore((s) => s.trackLyricOffsetMs);
  const trueSyncCalibrating = usePlayerStore((s) => s.trueSyncCalibrating);
  const adjustTrackLyricOffset = usePlayerStore((s) => s.adjustTrackLyricOffset);
  const recalibrateCurrentTrackLyrics = usePlayerStore((s) => s.recalibrateCurrentTrackLyrics);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [showCalibrator, setShowCalibrator] = useState(false);
  const [ctcModelStatus, setCtcModelStatus] = useState<TrueSyncModelStatus | null>(null);
  const [ctcModelBusy, setCtcModelBusy] = useState(false);

  const statusLabel = formatTrueSyncStatusLabel(lyrics, trueSyncCalibrating);

  useEffect(() => {
    let cancelled = false;
    void window.meloharbor?.trueSyncGetModelStatus?.()
      .then((st) => {
        if (!cancelled && st) setCtcModelStatus(st);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div
      data-testid="settings-true-sync-card"
      style={{
        borderTop: '1px solid rgba(255,255,255,0.12)',
        paddingTop: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div className="mh-scene-group-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 0 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Cpu size={13} color="var(--mh-accent)" /> True-Sync v2.2 音节级歌词同步
        </span>
        <span
          data-testid="settings-true-sync-status-badge"
          style={{
            fontSize: 11,
            fontWeight: 600,
            color:
              trueSyncCalibrating || lyrics?.syllableAlignedBy === 'ctc_forced_align' || lyrics?.syllableAlignedBy === 'amll_ttml'
                ? 'var(--mh-accent-soft)'
                : 'rgba(240, 240, 244, 0.86)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {statusLabel}
        </span>
      </div>

      {/* Telemetry summary */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
          padding: '8px 10px',
          borderRadius: 12,
          background: 'rgba(255, 255, 255, 0.045)',
          border: '1px solid rgba(255, 255, 255, 0.08)',
          fontSize: 11.5,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, color: 'rgba(255,252,244,0.9)' }}>
          <span style={{ color: 'var(--mh-mist)', flexShrink: 0 }}>当前音轨</span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {currentTrack ? `${currentTrack.title} · ${currentTrack.artist}` : '未播放曲目'}
          </span>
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

      {/* Single-track ±25ms micro-trim & 1-click recalibrate */}
      {currentTrack && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            padding: '8px 10px',
            borderRadius: 12,
            background: 'rgba(255, 255, 255, 0.045)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5 }}>
            <span style={{ color: 'rgba(255,252,244,0.88)' }}>当前曲目 ±25ms 精调</span>
            <span style={{ color: trackLyricOffsetMs !== 0 ? 'var(--mh-accent-soft)' : 'var(--mh-mist)', fontVariantNumeric: 'tabular-nums' }}>
              {trackLyricOffsetMs > 0 ? `+${trackLyricOffsetMs}ms` : `${trackLyricOffsetMs}ms`}
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: trackLyricOffsetMs !== 0 ? '1fr 1fr auto' : '1fr 1fr', gap: 6 }}>
            <button
              type="button"
              data-testid="settings-sync-trim-minus25"
              className="mh-btn"
              style={{ fontSize: 11, padding: '5px 8px', justifyContent: 'center' }}
              onClick={() => void adjustTrackLyricOffset(-25)}
              title="歌词延后 25ms"
            >
              -25ms 延后
            </button>
            <button
              type="button"
              data-testid="settings-sync-trim-plus25"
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
          <button
            type="button"
            data-testid="settings-sync-recalibrate-btn"
            className="mh-btn"
            style={{ justifyContent: 'center', fontSize: 11.5, padding: '6px 10px' }}
            disabled={trueSyncCalibrating}
            onClick={() => void recalibrateCurrentTrackLyrics()}
          >
            <RefreshCw size={12} />
            {trueSyncCalibrating ? '正在重新校准当前音轨…' : '一键重新校准当前音轨'}
          </button>
        </div>
      )}

      {/* Main-chain Audio-Visual Latency Calibrator toggle */}
      <button
        type="button"
        data-testid="settings-sync-open-calibrator-btn"
        className={`mh-btn ${showCalibrator ? 'mh-btn-active' : 'mh-btn-ghost'}`}
        style={{ justifyContent: 'space-between', fontSize: 12, padding: '7px 10px' }}
        onClick={() => setShowCalibrator((v) => !v)}
      >
        <span>主链声画延迟校准器（蓝牙 / 声卡设备补偿）</span>
        <ChevronDown size={12} style={{ transform: showCalibrator ? 'rotate(180deg)' : 'none' }} />
      </button>
      {showCalibrator && <AudioLatencyCalibrator />}

      {/* On-demand Offline AI Phoneme CTC Model Manager (never bundled in installer!) */}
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
  );
};

const ModSettingFieldRow: React.FC<{
  modId: string;
  field: ModSettingField;
  value: unknown;
  secretSet: boolean;
  onCommit: (patch: Record<string, string | number | boolean>) => Promise<void>;
}> = ({ modId, field, value, secretSet, onCommit }) => {
  const [draft, setDraft] = useState<string>(() =>
    field.type === 'password' ? '' : String(value ?? field.defaultValue ?? '')
  );
  const [saving, setSaving] = useState(false);
  const skipNextBlurCommitRef = useRef(false);

  useEffect(() => {
    if (field.type !== 'password') {
      setDraft(String(value ?? field.defaultValue ?? ''));
    }
  }, [field.type, field.defaultValue, value]);

  const handleInputBlur = () => {
    if (skipNextBlurCommitRef.current) {
      skipNextBlurCommitRef.current = false;
      return;
    }
    void commitDraft();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      skipNextBlurCommitRef.current = true;
      setDraft(field.type === 'password' ? '' : String(value ?? field.defaultValue ?? ''));
      e.currentTarget.blur();
    }
  };

  const commitDraft = async () => {
    if (saving) return;
    if (field.type === 'number') {
      let n = Number(draft);
      if (!Number.isFinite(n)) {
        setDraft(String(value ?? field.defaultValue ?? 0));
        return;
      }
      if (typeof field.min === 'number' && Number.isFinite(field.min)) {
        n = Math.max(field.min, n);
      }
      if (typeof field.max === 'number' && Number.isFinite(field.max)) {
        n = Math.min(field.max, n);
      }
      setDraft(String(n));
      if (n === Number(value ?? field.defaultValue)) return;
      setSaving(true);
      try {
        await onCommit({ [field.key]: n });
      } finally {
        setSaving(false);
      }
      return;
    }
    if (field.type === 'password') {
      const trimmed = draft.trim();
      if (!trimmed) return;
      setSaving(true);
      try {
        await onCommit({ [field.key]: trimmed });
        setDraft('');
      } finally {
        setSaving(false);
      }
      return;
    }
    if (draft === String(value ?? field.defaultValue ?? '')) return;
    setSaving(true);
    try {
      await onCommit({ [field.key]: draft });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-testid={`mod-setting-${modId}-${field.key}`}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 8,
        fontSize: 11,
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 140, flex: '1 1 160px' }}>
        <span style={{ color: '#f7f4ee', fontWeight: 500 }}>{field.label}</span>
        {field.description && (
          <span style={{ fontSize: 10, color: 'var(--mh-mist)', lineHeight: 1.35 }}>
            {field.description}
          </span>
        )}
      </div>
      {field.type === 'boolean' ? (
        <button
          type="button"
          className={`mh-btn ${value ? 'mh-btn-active' : 'mh-btn-ghost'}`}
          style={{ fontSize: 10, padding: '2px 10px', flexShrink: 0 }}
          onClick={() => void onCommit({ [field.key]: !value })}
        >
          {value ? '开' : '关'}
        </button>
      ) : field.type === 'select' && field.options ? (
        <select
          value={String(value ?? field.defaultValue ?? '')}
          onChange={(e) => void onCommit({ [field.key]: e.target.value })}
          style={{
            minWidth: 140,
            maxWidth: 210,
            padding: '4px 8px',
            borderRadius: 8,
            background: 'rgba(18,16,14,0.75)',
            border: '1px solid rgba(255,255,255,0.14)',
            color: '#fffdf8',
            fontSize: 11,
            flexShrink: 0,
          }}
        >
          {field.options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      ) : field.type === 'password' ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          <input
            type="password"
            value={draft}
            disabled={saving}
            placeholder={secretSet ? '已加密保存（输入新值替换）' : '输入密钥（回车保存）…'}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={handleInputBlur}
            onKeyDown={handleInputKeyDown}
            style={{
              width: 176,
              padding: '4px 8px',
              borderRadius: 8,
              background: 'rgba(255,255,255,0.07)',
              border: '1px solid rgba(255,255,255,0.14)',
              color: '#fffdf8',
              fontSize: 11,
            }}
          />
          {secretSet && (
            <button
              type="button"
              className="mh-btn mh-btn-ghost"
              style={{ fontSize: 10, padding: '3px 6px', color: '#f3a48e' }}
              title="清除已保存的加密密钥"
              onClick={async () => {
                setSaving(true);
                try {
                  await onCommit({ [field.key]: '' });
                  setDraft('');
                } finally {
                  setSaving(false);
                }
              }}
            >
              清除
            </button>
          )}
        </div>
      ) : field.type === 'number' ? (
        <input
          type="number"
          min={field.min}
          max={field.max}
          step={field.step ?? 1}
          value={draft}
          disabled={saving}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={handleInputBlur}
          onKeyDown={handleInputKeyDown}
          style={{
            width: 112,
            padding: '4px 8px',
            borderRadius: 8,
            background: 'rgba(255,255,255,0.07)',
            border: '1px solid rgba(255,255,255,0.14)',
            color: '#fffdf8',
            fontSize: 11,
            flexShrink: 0,
          }}
        />
      ) : (
        <input
          type="text"
          value={draft}
          disabled={saving}
          placeholder="回车或失焦保存"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={handleInputBlur}
          onKeyDown={handleInputKeyDown}
          style={{
            width: 196,
            padding: '4px 8px',
            borderRadius: 8,
            background: 'rgba(255,255,255,0.07)',
            border: '1px solid rgba(255,255,255,0.14)',
            color: '#fffdf8',
            fontSize: 11,
            flexShrink: 0,
          }}
        />
      )}
    </div>
  );
};

export const ScenePanel: React.FC = () => {
  const open = usePlayerStore((s) => s.scenePanelOpen);
  const setOpen = usePlayerStore((s) => s.setScenePanelOpen);
  const setSceneLiveScrubbing = usePlayerStore((s) => s.setSceneLiveScrubbing);
  const setImmersivePopoverOpen = usePlayerStore((s) => s.setImmersivePopoverOpen);
  const setAcousticLabOpen = usePlayerStore((s) => s.setAcousticLabOpen);
  const settings = usePlayerStore((s) => s.settings);
  const gpuInfo = usePlayerStore((s) => s.gpuInfo);
  const androidHealth = usePlayerStore((s) => s.androidHealth);
  const stageDrsScale = usePlayerStore((s) => s.stageDrsScale);
  const capabilities = usePlayerStore((s) => s.capabilities);
  const webPendingFolderCount = usePlayerStore((s) => s.webPendingFolderCount);
  const webSetGatewayUrl = usePlayerStore((s) => s.webSetGatewayUrl);
  const webRestoreFolderPermissions = usePlayerStore((s) => s.webRestoreFolderPermissions);
  const isAndroidRuntime = Boolean(capabilities.isAndroid || capabilities.runtime === 'android');
  const isWebRuntime = capabilities.runtime === 'web_static' || capabilities.runtime === 'web_gateway';
  const [gatewayUrlInput, setGatewayUrlInput] = useState(capabilities.gatewayBaseUrl ?? '');
  const [pwaInstallable, setPwaInstallable] = useState(() => canInstallPwa());

  useEffect(() => {
    setGatewayUrlInput(capabilities.gatewayBaseUrl ?? '');
  }, [capabilities.gatewayBaseUrl]);

  useEffect(() => {
    if (!isWebRuntime) return;
    return subscribePwaState(() => setPwaInstallable(canInstallPwa()));
  }, [isWebRuntime]);
  const sleepTimer = usePlayerStore((s) => s.sleepTimer);
  const scenePanelTabRequest = usePlayerStore((s) => s.scenePanelTab);
  const scenePanelFocusAiApiKey = usePlayerStore((s) => s.scenePanelFocusAiApiKey);
  const consumeScenePanelTab = usePlayerStore((s) => s.consumeScenePanelTab);
  const wallpaperEngineItems = usePlayerStore((s) => s.wallpaperEngineItems);
  const wallpaperEngineRoot = usePlayerStore((s) => s.wallpaperEngineRoot);
  const desktopLyricsOpen = usePlayerStore((s) => s.desktopLyricsOpen);
  const desktopLyricsLocked = usePlayerStore((s) => s.desktopLyricsLocked);
  const miniCapsuleOpen = usePlayerStore((s) => s.miniCapsuleOpen);
  const perfHudOpen = usePlayerStore((s) => s.perfHudOpen);
  const analysisStatus = usePlayerStore((s) => s.analysisStatus);
  const hifiStatus = usePlayerStore((s) => s.hifiStatus);
  const wallpaperStatus = usePlayerStore((s) => s.wallpaperStatus);
  const wallpaperDisplays = usePlayerStore((s) => s.wallpaperDisplays);
  const stageGatewayStatus = usePlayerStore((s) => s.stageGatewayStatus);
  const syncStatus = usePlayerStore((s) => s.syncStatus);
  const meloMods = usePlayerStore((s) => s.meloMods);
  const meloModSafeMode = usePlayerStore((s) => s.meloModSafeMode);

  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const updateAudioSettings = usePlayerStore((s) => s.updateAudioSettings);
  const updateDesktopSettings = usePlayerStore((s) => s.updateDesktopSettings);
  const refreshAnalysisStatus = usePlayerStore((s) => s.refreshAnalysisStatus);
  const probeHiFiMpv = usePlayerStore((s) => s.probeHiFiMpv);
  const toggleHiFiMode = usePlayerStore((s) => s.toggleHiFiMode);
  const refreshWallpaperState = usePlayerStore((s) => s.refreshWallpaperState);
  const toggleWallpaperMode = usePlayerStore((s) => s.toggleWallpaperMode);
  const refreshStageGateway = usePlayerStore((s) => s.refreshStageGateway);
  const configureStageGateway = usePlayerStore((s) => s.configureStageGateway);
  const rotateStageGatewayCode = usePlayerStore((s) => s.rotateStageGatewayCode);
  const refreshSyncStatus = usePlayerStore((s) => s.refreshSyncStatus);
  const refreshMeloMods = usePlayerStore((s) => s.refreshMeloMods);
  const resetOnboardingGuides = usePlayerStore((s) => s.resetOnboardingGuides);
  const pickBackgroundImage = usePlayerStore((s) => s.pickBackgroundImage);
  const pickCurrentTrackCover = usePlayerStore((s) => s.pickCurrentTrackCover);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);
  const scanWallpaperEngine = usePlayerStore((s) => s.scanWallpaperEngine);
  const toggleDesktopLyrics = usePlayerStore((s) => s.toggleDesktopLyrics);
  const toggleDesktopLyricsLock = usePlayerStore((s) => s.toggleDesktopLyricsLock);
  const toggleMiniCapsule = usePlayerStore((s) => s.toggleMiniCapsule);
  const setPerfHudOpen = usePlayerStore((s) => s.setPerfHudOpen);
  const setStageWorkbenchOpen = usePlayerStore((s) => s.setStageWorkbenchOpen);
  const pushToast = usePlayerStore((s) => s.pushToast);
  const updaterState = usePlayerStore((s) => s.updaterState);
  const updateActionPending = usePlayerStore((s) => s.updateActionPending);
  const isCheckingUpdate = updaterState?.status === 'checking' || updateActionPending === 'checking';
  const checkForUpdates = usePlayerStore((s) => s.checkForUpdates);
  const downloadUpdate = usePlayerStore((s) => s.downloadUpdate);
  const installUpdateAndRestart = usePlayerStore((s) => s.installUpdateAndRestart);
  const skipAvailableUpdate = usePlayerStore((s) => s.skipAvailableUpdate);
  const updateUpdaterSettings = usePlayerStore((s) => s.updateUpdaterSettings);
  const setUpdateModalOpen = usePlayerStore((s) => s.setUpdateModalOpen);
  const [panelLayeredCat, setPanelLayeredCat] = useState<LyricLayerCategory | 'all'>('all');
  const [fontCategory, setFontCategory] = useState<'all' | 'custom' | 'handwriting' | 'serif' | 'sans' | 'display' | 'mono'>('all');
  const customFontInputRef = useRef<HTMLInputElement | null>(null);
  const [importingFont, setImportingFont] = useState(false);

  const [tab, setTab] = useState<PanelTab>('visual');
  const modSnapshot = useModRuntimeSnapshot();
  const inspectAndPromptModFile = usePlayerStore((s) => s.inspectAndPromptModFile);
  const [bridgeStatuses, setBridgeStatuses] = useState<Record<string, ModCompanionBridgeStatus>>({});
  const [expandedModIds, setExpandedModIds] = useState<Record<string, boolean>>({});
  const [expandedDiagModIds, setExpandedDiagModIds] = useState<Record<string, boolean>>({});
  const [bridgeLogsByMod, setBridgeLogsByMod] = useState<Record<string, string[]>>({});
  const [diagRefreshTick, setDiagRefreshTick] = useState(0);

  const loadBridgeLogsForMod = useCallback(async (modId: string) => {
    try {
      const lines = (await window.meloharbor?.meloModGetBridgeLogs?.(modId)) ?? [];
      setBridgeLogsByMod((prev) => ({ ...prev, [modId]: Array.isArray(lines) ? lines : [] }));
      setDiagRefreshTick((t) => t + 1);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!open) {
      // Flush any focused non-password Mod setting draft before collapsing & unmounting inputs
      if (typeof document !== 'undefined') {
        const activeEl = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
        if (
          activeEl &&
          activeEl.closest?.('[data-testid="scene-panel"]') &&
          (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') &&
          activeEl.type !== 'password' &&
          typeof activeEl.blur === 'function'
        ) {
          activeEl.blur();
        }
      }
      setExpandedModIds({});
      setExpandedDiagModIds({});
      return;
    }
    let active = true;
    void window.meloharbor?.meloModGetBridgeStatuses?.().then((list) => {
      if (!active || !Array.isArray(list)) return;
      const map: Record<string, ModCompanionBridgeStatus> = {};
      for (const st of list) map[st.modId] = st;
      setBridgeStatuses(map);
    }).catch(() => {});
    const unsub = window.meloharbor?.onMeloModBridgeStatus?.((status) => {
      if (!active) return;
      setBridgeStatuses((prev) => ({ ...prev, [status.modId]: status }));
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [open]);
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [activeScrubKey, setActiveScrubKey] = useState<string | null>(null);
  const isLiveScrubbing = activeScrubKey !== null;
  const [lastTimerMinutes, setLastTimerMinutes] = useState(30);
  const [showCustomTimer, setShowCustomTimer] = useState(false);
  const [customTimerMinutes, setCustomTimerMinutes] = useState('45');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [defaultAudioDeviceLabel, setDefaultAudioDeviceLabel] = useState('');
  const [aiApiKeyInput, setAiApiKeyInput] = useState('');
  const [aiBaseUrl, setAiBaseUrl] = useState(settings.ai.baseUrl);
  const [aiModel, setAiModel] = useState(settings.ai.model);
  const [showWeList, setShowWeList] = useState(false);
  const [syncEndpoint, setSyncEndpoint] = useState(settings.desktop.sync?.endpointUrl || '');
  const [syncTokenInput, setSyncTokenInput] = useState('');
  const [syncE2eeInput, setSyncE2eeInput] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);
  const [gpuAccel, setGpuAccel] = useState(true);
  const [gpuAdapter, setGpuAdapter] = useState('');

  // Updater custom feed & AI quick-focus refs
  const updaterCfg = { ...DEFAULT_UPDATE_SETTINGS, ...(settings.desktop.updater ?? {}) };
  const [customFeedInput, setCustomFeedInput] = useState((updaterCfg.customFeedUrls ?? []).join('\n'));
  const [showCustomFeed, setShowCustomFeed] = useState(false);
  const aiConfigSectionRef = useRef<HTMLDivElement | null>(null);
  const aiApiKeyInputRef = useRef<HTMLInputElement | null>(null);
  const aiFocusTimerRef = useRef<number | null>(null);
  const aiGlowTimerRef = useRef<number | null>(null);
  const [highlightAiConfig, setHighlightAiConfig] = useState(false);

  const refreshAudioOutputDevices = useCallback(async (showFeedback = false) => {
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!md || typeof md.enumerateDevices !== 'function') return;
    try {
      const devs = await md.enumerateDevices();
      const defaultEntry = devs.find((d) => d.kind === 'audiooutput' && d.deviceId === 'default');
      const cleanedDefaultLabel = (defaultEntry?.label || '')
        .replace(/^Default\s*-\s*/i, '')
        .replace(/^默认\s*-\s*/i, '')
        .trim();
      setDefaultAudioDeviceLabel(cleanedDefaultLabel);
      const seen = new Set<string>();
      const cleaned = devs.filter((d) => {
        if (d.kind !== 'audiooutput') return false;
        if (!d.deviceId || d.deviceId === 'default' || d.deviceId === 'communications') return false;
        if (seen.has(d.deviceId)) return false;
        seen.add(d.deviceId);
        return true;
      });
      setAudioDevices(cleaned);
      if (showFeedback) {
        pushToast(`已刷新音频输出接口（共检测到 ${cleaned.length} 个可用输出设备）`, 'info');
      }
    } catch {
      // ignore permission/enumeration errors
    }
  }, [pushToast]);

  useEffect(() => {
    if (!open) return;
    setAiBaseUrl(settings.ai.baseUrl);
    setAiModel(settings.ai.model);
    setSyncEndpoint(settings.desktop.sync?.endpointUrl || '');
    setCustomFeedInput((settings.desktop.updater?.customFeedUrls ?? []).join('\n'));
    void refreshWallpaperState();
    void refreshStageGateway();
    void refreshSyncStatus();
    void refreshMeloMods();
    void refreshAudioOutputDevices(false);
    void refreshAnalysisStatus();
    void window.meloharbor
      .getGpuAcceleration()
      .then((r) => {
        setGpuAccel(r.hardwareAcceleration);
        setGpuAdapter(r.adapter);
      })
      .catch(() => {});
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    const onDeviceChange = () => {
      void refreshAudioOutputDevices(false);
    };
    md?.addEventListener?.('devicechange', onDeviceChange);
    return () => {
      md?.removeEventListener?.('devicechange', onDeviceChange);
    };
  }, [open, settings.ai.baseUrl, settings.ai.model, settings.desktop.updater, refreshAnalysisStatus, refreshAudioOutputDevices]);

  useEffect(() => {
    return () => {
      if (aiFocusTimerRef.current !== null) window.clearTimeout(aiFocusTimerRef.current);
      if (aiGlowTimerRef.current !== null) window.clearTimeout(aiGlowTimerRef.current);
    };
  }, []);

  // Honor an external request to open a specific section (e.g. from the AI copilot API Key CTA).
  useEffect(() => {
    if (!open || !scenePanelTabRequest) return;
    const shouldFocusAi = scenePanelFocusAiApiKey;
    setTab(scenePanelTabRequest);
    consumeScenePanelTab();

    if (shouldFocusAi) {
      const currentAiMode = usePlayerStore.getState().settings.ai.mode;
      if (currentAiMode === 'offline_rules') {
        void window.meloharbor
          .aiUpdateConfig({ mode: 'openai_compatible' })
          .then((nextAi) => {
            usePlayerStore.setState((s) => ({ settings: { ...s.settings, ai: nextAi } }));
          })
          .catch(() => {});
      }
      setHighlightAiConfig(true);
      if (aiFocusTimerRef.current !== null) window.clearTimeout(aiFocusTimerRef.current);
      if (aiGlowTimerRef.current !== null) window.clearTimeout(aiGlowTimerRef.current);
      aiFocusTimerRef.current = window.setTimeout(() => {
        aiConfigSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        aiApiKeyInputRef.current?.focus();
      }, 140);
      aiGlowTimerRef.current = window.setTimeout(() => {
        setHighlightAiConfig(false);
      }, 2400);
    }
  }, [open, scenePanelTabRequest, scenePanelFocusAiApiKey, consumeScenePanelTab]);

  // Keep the modal mounted through its exit animation instead of unmounting instantly on close.
  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (!rendered) return;
    setClosing(true);
    const timer = setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, 190);
    return () => clearTimeout(timer);
  }, [open, rendered]);

  // Live-Scrub 3D Stage Peek: release pointer/mouse/touch anywhere to restore Settings panel cleanly
  useEffect(() => {
    setSceneLiveScrubbing(isLiveScrubbing);
    if (!isLiveScrubbing) return;
    const endScrub = () => setActiveScrubKey(null);
    window.addEventListener('pointerup', endScrub, true);
    window.addEventListener('pointercancel', endScrub, true);
    window.addEventListener('mouseup', endScrub, true);
    window.addEventListener('touchend', endScrub, true);
    window.addEventListener('blur', endScrub);
    return () => {
      window.removeEventListener('pointerup', endScrub, true);
      window.removeEventListener('pointercancel', endScrub, true);
      window.removeEventListener('mouseup', endScrub, true);
      window.removeEventListener('touchend', endScrub, true);
      window.removeEventListener('blur', endScrub);
    };
  }, [isLiveScrubbing, setSceneLiveScrubbing]);

  useEffect(() => {
    if (!open) setActiveScrubKey(null);
  }, [open]);

  const scrubLabelProps = (key: string, isGlass = false) => ({
    'data-scrub-active': activeScrubKey === key ? 'true' : undefined,
    'data-scrub-glass': isGlass ? 'true' : undefined,
  });

  const scrubInputProps = (key: string) => ({
    onPointerDown: () => setActiveScrubKey(key),
    onMouseDown: () => setActiveScrubKey(key),
    onTouchStart: () => setActiveScrubKey(key),
    onPointerUp: () => setActiveScrubKey(null),
    onMouseUp: () => setActiveScrubKey(null),
    onTouchEnd: () => setActiveScrubKey(null),
  });

  // Live countdown ticker for the 定时关闭 card (only runs while Settings modal is open).
  useEffect(() => {
    if (!open || !sleepTimer.active) return;
    setNowTick(Date.now());
    const tick = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [open, sleepTimer.active, sleepTimer.endsAtMs]);

  if (!rendered) return null;

  const { visual, audio, desktop, ai } = settings;

  const pickBackdrop = async (kind: 'image' | 'video') => {
    const picked = await window.meloharbor.pickFiles(kind);
    if (!picked[0]) return;
    await updateVisualSettings({
      scene: 'harbor',
      backdropType: kind,
      backdropPath: picked[0],
      overlayParticlesOnCustom: true,
    });
    pushToast(kind === 'video' ? '已载入自定义静音循环视频背景' : '已切换自定义背景图片', 'success');
  };

  return (
    <div
      className={`mh-scene-overlay${closing ? ' is-closing' : ''}${isLiveScrubbing ? ' is-live-scrubbing' : ''}`}
      data-testid="scene-panel-overlay"
      data-live-scrubbing={isLiveScrubbing ? 'true' : 'false'}
      onClick={() => {
        if (!isLiveScrubbing) setOpen(false);
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 95,
        background: 'rgba(4, 5, 8, 0.72)',
        backdropFilter: 'blur(12px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
    >
      {isLiveScrubbing && (
        <div
          data-testid="scene-live-scrub-pill"
          style={{
            position: 'fixed',
            top: 66,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 110,
            pointerEvents: 'none',
            padding: '6px 14px',
            borderRadius: 999,
            background: 'rgba(8, 10, 14, 0.62)',
            border: '1px solid rgba(var(--mh-accent-rgb), 0.45)',
            backdropFilter: 'blur(10px)',
            WebkitBackdropFilter: 'blur(10px)',
            color: 'var(--mh-accent-soft)',
            fontSize: 12,
            letterSpacing: 0.3,
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
          }}
        >
          实时透视 3D 舞台中 · 松开滑块返回设置
        </div>
      )}
      <MeloGlass
        dense
        className={`mh-scene-panel${closing ? ' is-closing' : ''}${isLiveScrubbing ? ' is-live-scrubbing' : ''}`}
        data-testid="scene-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(1180px, 94vw)',
          height: 'min(864px, 88vh)',
          padding: 24,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
        <div
          className="mh-scene-header"
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 18 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Orbit size={18} color="var(--mh-accent)" />
            <div>
              <div style={{ fontSize: 19, fontWeight: 600, color: '#ffffff', lineHeight: 1.2 }}>3D 空间调景与工坊</div>
              <div style={{ fontSize: 11.5, color: 'rgba(240, 234, 224, 0.52)', marginTop: 3 }}>
                外观 · 舞台 · 声场 · 桌面，全部设置集中于此
              </div>
            </div>
          </div>
          <button
            className="mh-btn mh-btn-ghost"
            style={{ padding: 6, borderRadius: 999 }}
            onClick={() => setOpen(false)}
            title="关闭面板（Esc）"
          >
            <X size={17} />
          </button>
        </div>

        <div className="mh-scene-body">
          <div className="mh-scene-nav">
            <button
              data-testid="panel-tab-theme"
              className={tab === 'theme' ? 'is-active' : ''}
              onClick={() => setTab('theme')}
            >
              <Palette size={15} /> 外观主题
            </button>
            <button
              data-testid="panel-tab-visual"
              className={tab === 'visual' ? 'is-active' : ''}
              onClick={() => setTab('visual')}
            >
              <Orbit size={15} /> 3D 空间
            </button>
            <button
              data-testid="panel-tab-audio"
              className={tab === 'audio' ? 'is-active' : ''}
              onClick={() => setTab('audio')}
            >
              <Sliders size={15} /> 音频工坊
            </button>
            <button
              data-testid="panel-tab-system"
              className={tab === 'system' ? 'is-active' : ''}
              onClick={() => setTab('system')}
            >
              <Monitor size={15} /> {capabilities.isAndroid ? '系统与 AI' : '桌面与 AI'}
            </button>
            </div>

        <div className="mh-scene-scroll-wrap">
          <div className="mh-scene-scroll">
          {tab === 'theme' && (
            <>
              <div>
                <div className="mh-scene-group-title">主题配色</div>
                <div className="mh-scene-group-desc">默认黑金典藏，选中即时生效，无需保存</div>
                {(visual.aiThemeEnabled || visual.adaptiveCoverAccent) && (
                  <div
                    data-testid="theme-dynamic-override-banner"
                    style={{
                      marginBottom: 10,
                      padding: '9px 12px',
                      borderRadius: 12,
                      background: 'rgba(var(--mh-accent-rgb), 0.12)',
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      fontSize: 11.5,
                      color: '#fffdf8',
                    }}
                  >
                    <span>
                      当前正由「{visual.aiThemeEnabled ? 'AI 词境主题' : '封面智能取色'}」动态接管主色；点选下方配色将自动切回手动主题
                    </span>
                    <button
                      type="button"
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 11, padding: '4px 10px', flexShrink: 0 }}
                      onClick={() => {
                        void updateVisualSettings({
                          themeAccent: '#e6c37a',
                          aiThemeEnabled: false,
                          adaptiveCoverAccent: false,
                        });
                        pushToast('已切回默认「黑金典藏」主题', 'success');
                      }}
                    >
                      切回黑金典藏
                    </button>
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                  {THEME_PRESETS.map((tp) => {
                    const dynamicOverride = Boolean(visual.aiThemeEnabled || visual.adaptiveCoverAccent);
                    const active =
                      !dynamicOverride && (visual.themeAccent || '#e6c37a').toLowerCase() === tp.hex.toLowerCase();
                    return (
                      <button
                        key={tp.id}
                        data-testid={`theme-preset-${tp.id}`}
                        className={`mh-btn ${active ? 'mh-btn-active' : ''}`}
                        style={{ justifyContent: 'flex-start', fontSize: 12, padding: '9px 11px' }}
                        onClick={() =>
                          void updateVisualSettings({
                            themeAccent: tp.hex,
                            aiThemeEnabled: false,
                            adaptiveCoverAccent: false,
                          })
                        }
                      >
                        <span
                          style={{
                            width: 14,
                            height: 14,
                            borderRadius: '50%',
                            background: tp.hex,
                            border: '1px solid rgba(255,255,255,0.45)',
                            flexShrink: 0,
                          }}
                        />
                        <span>{tp.name}</span>
                      </button>
                    );
                  })}
                </div>

                <div
                  style={{
                    marginTop: 10,
                    padding: '11px 14px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.045)',
                    border: '1px solid rgba(255,255,255,0.08)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span style={{ fontSize: 13 }}>自定义主题主色</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 11.5, color: 'var(--mh-mist)', fontVariantNumeric: 'tabular-nums' }}>
                      {(visual.themeAccent || '#e6c37a').toUpperCase()}
                    </span>
                    <input
                      data-testid="theme-color-picker"
                      type="color"
                      value={visual.themeAccent || '#e6c37a'}
                      onChange={(e) =>
                        void updateVisualSettings({
                          themeAccent: e.target.value,
                          aiThemeEnabled: false,
                          adaptiveCoverAccent: false,
                        })
                      }
                      style={{ width: 32, height: 24, border: 'none', background: 'transparent', cursor: 'pointer', padding: 0 }}
                    />
                  </div>
                </div>
              </div>

              <div>
                {(() => {
                  const customFonts = visual.customFonts ?? [];
                  const handleImportCustomFonts = async (files: FileList | null) => {
                    if (!files || files.length === 0) return;
                    const existing = usePlayerStore.getState().settings.visual.customFonts ?? [];
                    const remainingSlots = Math.max(0, MAX_CUSTOM_FONT_COUNT - existing.length);
                    if (remainingSlots <= 0) {
                      pushToast(`最多支持导入 ${MAX_CUSTOM_FONT_COUNT} 款自定义字体，请先删除旧字体`, 'warn');
                      return;
                    }
                    setImportingFont(true);
                    const importedList = [...existing];
                    let addedCount = 0;
                    let latestId: (typeof existing)[number]['id'] | null = null;
                    let lastError = '';
                    try {
                      const batch = Array.from(files).slice(0, remainingSlots);
                      for (const file of batch) {
                        try {
                          const entry = await importCustomFontFile(file);
                          importedList.unshift(entry);
                          latestId = entry.id;
                          addedCount += 1;
                        } catch (err) {
                          lastError = err instanceof Error ? err.message : '字体文件导入失败';
                        }
                      }
                      if (addedCount > 0 && latestId) {
                        await updateVisualSettings({
                          customFonts: importedList,
                          lyricFontFamily: latestId,
                        });
                        setFontCategory('custom');
                        pushToast(
                          addedCount === 1
                            ? `已导入并应用自定义字体：${importedList[0].name}`
                            : `已成功导入 ${addedCount} 款自定义字体并自动启用`,
                          'success'
                        );
                      } else if (lastError) {
                        pushToast(lastError, 'warn');
                      }
                    } finally {
                      setImportingFont(false);
                    }
                  };

                  const handleRemoveCustomFont = async (fontId: string, fontName: string) => {
                    await removeCustomFontBinary(fontId);
                    const curVisual = usePlayerStore.getState().settings.visual;
                    const nextCustom = (curVisual.customFonts ?? []).filter((cf) => cf.id !== fontId);
                    await updateVisualSettings({
                      customFonts: nextCustom,
                      ...(curVisual.lyricFontFamily === fontId ? { lyricFontFamily: 'system_sans' } : {}),
                    });
                    pushToast(`已移除自定义字体：${fontName}`, 'info');
                  };

                  return (
                    <>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          marginBottom: 4,
                        }}
                      >
                        <div className="mh-scene-group-title" style={{ marginBottom: 0 }}>
                          歌词字体（{LYRIC_FONT_CATALOG.length + customFonts.length} 款 · 含手写书法 & 本地导入）
                        </div>
                        <button
                          type="button"
                          data-testid="lyric-font-import-btn"
                          className="mh-btn mh-btn-active"
                          disabled={importingFont}
                          style={{ padding: '4px 10px', fontSize: 11.5, gap: 5, flexShrink: 0 }}
                          onClick={() => customFontInputRef.current?.click()}
                          title="支持导入电脑中的 .ttf / .otf / .woff / .woff2 字体文件，立即同步全部 3D 舞台与桌面歌词"
                        >
                          {importingFont ? <Loader2 size={12} className="mh-spin" /> : <Upload size={12} />}
                          {importingFont ? '导入中...' : '+ 导入字体'}
                        </button>
                        <input
                          ref={customFontInputRef}
                          data-testid="lyric-font-file-input"
                          type="file"
                          accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
                          multiple
                          style={{ display: 'none' }}
                          onChange={(e) => {
                            void handleImportCustomFonts(e.target.files);
                            e.target.value = '';
                          }}
                        />
                      </div>
                      <div className="mh-scene-group-desc">
                        实时切换 3D 舞台、全景歌词与桌面悬浮歌词字体；支持导入本地 .ttf / .otf / .woff / .woff2 字体文件
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 8 }}>
                        <button
                          type="button"
                          data-testid="lyric-font-cat-all"
                          className={`mh-btn ${fontCategory === 'all' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                          style={{ padding: '4px 10px', fontSize: 11 }}
                          onClick={() => setFontCategory('all')}
                        >
                          全部 ({LYRIC_FONT_CATALOG.length + customFonts.length})
                        </button>
                        <button
                          type="button"
                          data-testid="lyric-font-cat-custom"
                          className={`mh-btn ${fontCategory === 'custom' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                          style={{ padding: '4px 10px', fontSize: 11 }}
                          onClick={() => setFontCategory('custom')}
                        >
                          自定义 ({customFonts.length})
                        </button>
                        {LYRIC_FONT_CATEGORIES.filter((c) => c.id !== 'all').map((cat) => {
                          const count = LYRIC_FONT_CATALOG.filter((f) => f.category === cat.id).length;
                          const activeCat = fontCategory === cat.id;
                          return (
                            <button
                              key={cat.id}
                              type="button"
                              data-testid={`lyric-font-cat-${cat.id}`}
                              className={`mh-btn ${activeCat ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                              style={{ padding: '4px 10px', fontSize: 11 }}
                              onClick={() => setFontCategory(cat.id)}
                            >
                              {cat.label} ({count})
                            </button>
                          );
                        })}
                      </div>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(3, 1fr)',
                          gap: 8,
                          maxHeight: 270,
                          overflowY: 'auto',
                          paddingRight: 4,
                        }}
                      >
                        {(fontCategory === 'all' || fontCategory === 'custom') &&
                          customFonts.map((cf) => {
                            const active = (visual.lyricFontFamily || 'system_sans') === cf.id;
                            return (
                              <div
                                key={cf.id}
                                role="button"
                                tabIndex={0}
                                data-testid={`lyric-font-${cf.id}`}
                                className={`mh-btn ${active ? 'mh-btn-active' : ''}`}
                                style={{
                                  position: 'relative',
                                  flexDirection: 'column',
                                  alignItems: 'flex-start',
                                  gap: 2,
                                  padding: '8px 26px 8px 11px',
                                  cursor: 'pointer',
                                  textAlign: 'left',
                                }}
                                onClick={() => {
                                  void updateVisualSettings({ lyricFontFamily: cf.id });
                                  pushToast(`已切换自定义字体：${cf.name}`, 'info');
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    void updateVisualSettings({ lyricFontFamily: cf.id });
                                    pushToast(`已切换自定义字体：${cf.name}`, 'info');
                                  }
                                }}
                              >
                                <span
                                  style={{
                                    fontSize: 13.5,
                                    fontFamily: cf.cssFamily,
                                    fontWeight: 600,
                                    color: '#fffdf8',
                                    maxWidth: '100%',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                  title={cf.name}
                                >
                                  {cf.name}
                                </span>
                                <span
                                  style={{
                                    fontSize: 10.5,
                                    fontFamily: cf.cssFamily,
                                    color: 'var(--mh-accent-soft)',
                                  }}
                                >
                                  本地 · {(cf.format || 'font').toUpperCase()} · {formatFontSizeLabel(cf.sizeBytes)}
                                </span>
                                <button
                                  type="button"
                                  data-testid={`lyric-font-remove-${cf.id}`}
                                  title={`移除自定义字体「${cf.name}」`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleRemoveCustomFont(cf.id, cf.name);
                                  }}
                                  style={{
                                    position: 'absolute',
                                    top: 6,
                                    right: 6,
                                    width: 18,
                                    height: 18,
                                    borderRadius: '50%',
                                    border: 'none',
                                    background: 'rgba(255,255,255,0.08)',
                                    color: 'rgba(255,255,255,0.72)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    cursor: 'pointer',
                                    padding: 0,
                                  }}
                                >
                                  <X size={11} />
                                </button>
                              </div>
                            );
                          })}

                        {fontCategory === 'custom' && customFonts.length === 0 && (
                          <button
                            type="button"
                            data-testid="lyric-font-custom-empty-import"
                            className="mh-btn mh-btn-ghost"
                            onClick={() => customFontInputRef.current?.click()}
                            style={{
                              gridColumn: '1 / -1',
                              flexDirection: 'column',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 6,
                              padding: '22px 14px',
                              borderStyle: 'dashed',
                              borderColor: 'rgba(var(--mh-accent-rgb), 0.35)',
                              color: 'var(--mh-mist)',
                            }}
                          >
                            <Upload size={18} style={{ color: 'var(--mh-accent-soft)' }} />
                            <span style={{ fontSize: 12.5, color: '#fffdf8', fontWeight: 500 }}>
                              点击导入电脑本地字体文件
                            </span>
                            <span style={{ fontSize: 11, opacity: 0.72 }}>
                              支持 .ttf / .otf / .woff / .woff2（单文件最大 28 MB，导入后持久保存）
                            </span>
                          </button>
                        )}

                        {fontCategory !== 'custom' &&
                          LYRIC_FONT_CATALOG.filter((f) => fontCategory === 'all' || f.category === fontCategory).map((f) => {
                            const active = (visual.lyricFontFamily || 'system_sans') === f.id;
                            return (
                              <button
                                key={f.id}
                                type="button"
                                data-testid={`lyric-font-${f.id}`}
                                className={`mh-btn ${active ? 'mh-btn-active' : ''}`}
                                style={{
                                  flexDirection: 'column',
                                  alignItems: 'flex-start',
                                  gap: 2,
                                  padding: '8px 11px',
                                }}
                                onClick={() => {
                                  void updateVisualSettings({ lyricFontFamily: f.id });
                                  pushToast(`已切换歌词字体：${f.name}`, 'info');
                                }}
                              >
                                <span style={{ fontSize: 13.5, fontFamily: f.cssFamily, fontWeight: 600, color: '#fffdf8' }}>
                                  {f.name}
                                </span>
                                <span style={{ fontSize: 10.5, fontFamily: f.cssFamily, color: 'var(--mh-mist)' }}>
                                  {f.sample} · Abc
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    </>
                  );
                })()}
              </div>

              <div>
                <div className="mh-scene-group-title">背景描边轮廓字样式</div>
                <div className="mh-scene-group-desc">切换潮汐诗稿等舞台背景中巨幅镂空轮廓字层的视觉风格</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                  {(
                    [
                      {
                        id: 'contrast_outline' as const,
                        name: '清晰黑底轮廓',
                        desc: '当前样式 · 亮图清晰',
                      },
                      {
                        id: 'classic_subtle' as const,
                        name: '原版轻雅细线',
                        desc: '之前样式 · 极简通透',
                      },
                      {
                        id: 'hidden' as const,
                        name: '隐藏轮廓字',
                        desc: '仅保留主歌词',
                      },
                    ] as const
                  ).map((opt) => {
                    const active = (visual.editorialWatermarkStyle || 'contrast_outline') === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`watermark-style-${opt.id}`}
                        className={`mh-btn ${active ? 'mh-btn-active' : ''}`}
                        style={{
                          flexDirection: 'column',
                          alignItems: 'flex-start',
                          gap: 2,
                          padding: '8px 11px',
                        }}
                        onClick={() => {
                          void updateVisualSettings({ editorialWatermarkStyle: opt.id });
                          pushToast(`已切换背景轮廓字样式：${opt.name}`, 'info');
                        }}
                      >
                        <span style={{ fontSize: 13, fontWeight: 600, color: '#fffdf8' }}>{opt.name}</span>
                        <span style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>{opt.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mh-scene-group-title">玻璃材质</div>
                <div className="mh-scene-group-desc">微调全局毛玻璃面板的浓度与模糊（拖动滑块实时透视舞台）</div>

                <label
                  {...scrubLabelProps('glassOpacity', true)}
                  style={{ fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}
                >
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>玻璃底色浓度</span>
                    <span style={{ color: 'var(--mh-accent-soft)' }}>{Math.round(visual.glassOpacity * 100)}%</span>
                  </span>
                  <input
                    className="mh-slider"
                    type="range"
                    min={0}
                    max={0.45}
                    step={0.01}
                    value={visual.glassOpacity}
                    {...scrubInputProps('glassOpacity')}
                    onChange={(e) => void updateVisualSettings({ glassOpacity: Number(e.target.value) })}
                  />
                </label>

                <label
                  {...scrubLabelProps('glassBlur', true)}
                  style={{ fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}
                >
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>玻璃光学模糊</span>
                    <span style={{ color: 'var(--mh-accent-soft)' }}>{visual.glassBlur}px</span>
                  </span>
                  <input
                    className="mh-slider"
                    type="range"
                    min={0}
                    max={36}
                    step={1}
                    value={visual.glassBlur}
                    {...scrubInputProps('glassBlur')}
                    onChange={(e) => void updateVisualSettings({ glassBlur: Number(e.target.value) })}
                  />
                </label>

                <label
                  {...scrubLabelProps('playerBarWidth', true)}
                  style={{ fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}
                >
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>底部播放条长度</span>
                    <span style={{ color: 'var(--mh-accent-soft)' }}>{Math.round(visual.playerBarWidthPct ?? 82)}%</span>
                  </span>
                  <input
                    data-testid="playerbar-width-slider"
                    className="mh-slider"
                    type="range"
                    min={58}
                    max={96}
                    step={2}
                    value={visual.playerBarWidthPct ?? 82}
                    {...scrubInputProps('playerBarWidth')}
                    onChange={(e) => void updateVisualSettings({ playerBarWidthPct: Number(e.target.value) })}
                  />
                </label>

                <label style={{ fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={visual.glassDispersion}
                    onChange={(e) => void updateVisualSettings({ glassDispersion: e.target.checked })}
                  />
                  启用玻璃边缘高光倒角
                </label>

                <button
                  data-testid="theme-restore-default-btn"
                  className="mh-btn"
                  style={{ fontSize: 12, marginTop: 14, alignSelf: 'flex-start' }}
                  onClick={() => {
                    void updateVisualSettings({
                      themeAccent: '#e6c37a',
                      glassOpacity: 0.02,
                      glassBlur: 4,
                      playerBarWidthPct: 82,
                      glassDispersion: true,
                      lyricFontFamily: 'system_sans',
                      aiThemeEnabled: false,
                      adaptiveCoverAccent: false,
                    });
                    pushToast('已恢复默认「黑金典藏 + 液态水晶玻璃」', 'success');
                  }}
                >
                  <Sparkles size={13} /> 恢复默认「黑金 + 液态水晶玻璃」
                </button>
              </div>

              <div>
                <div className="mh-scene-group-title">背景图</div>
                <div className="mh-scene-group-desc">自定义主界面与舞台底图，支持图片或静音视频</div>

                <div
                  style={{
                    padding: '11px 14px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.045)',
                    border: '1px solid rgba(255,255,255,0.08)',
                    fontSize: 12,
                    color: 'var(--mh-mist)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    marginBottom: 10,
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {visual.backdropPath
                      ? `当前：${visual.backdropPath.split(/[\\/]/).pop()}`
                      : '当前：内置默认背景'}
                  </span>
                  {visual.backdropPath && (
                    <button
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11.5, padding: '4px 10px', flexShrink: 0 }}
                      onClick={() => void updateVisualSettings({ scene: 'startide', backdropPath: '' })}
                    >
                      恢复默认
                    </button>
                  )}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <button
                    data-testid="theme-pick-background"
                    className="mh-btn mh-btn-gold"
                    style={{ fontSize: 12 }}
                    onClick={() => void pickBackgroundImage()}
                  >
                    <ImageIcon size={13} /> 选择背景图片…
                  </button>
                  <button
                    className="mh-btn"
                    style={{ fontSize: 12 }}
                    onClick={() => void pickBackdrop('video')}
                  >
                    <Film size={13} /> 选择静音视频…
                  </button>
                </div>

                {visual.backdropPath && (
                  <div
                    data-testid="custom-backdrop-adjust-panel"
                    style={{
                      marginTop: 12,
                      padding: '12px 14px',
                      borderRadius: 14,
                      background: 'rgba(255,255,255,0.04)',
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 11,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
                        自定义背景画面精调
                      </span>
                      <button
                        type="button"
                        data-testid="custom-backdrop-reset-btn"
                        className="mh-btn mh-btn-ghost"
                        style={{ fontSize: 11, padding: '3px 9px' }}
                        onClick={() => {
                          void updateVisualSettings({
                            dim: 0.24,
                            backdropBrightness: 1.0,
                            backdropContrast: 1.0,
                            backdropSaturation: 1.0,
                            backdropBlur: 0,
                            backdropScale: 1.0,
                            backdropFocusX: 0.5,
                            backdropFocusY: 0.5,
                          });
                          pushToast('已重置自定义背景画面参数', 'info');
                        }}
                      >
                        重置参数
                      </button>
                    </div>

                    <label
                      {...scrubLabelProps('backdropDim')}
                      style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 5 }}
                    >
                      <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>背景压暗（亮图护眼 / 增强歌词清晰度）</span>
                        <span style={{ color: 'var(--mh-accent-soft)' }}>{Math.round((visual.dim ?? 0.14) * 100)}%</span>
                      </span>
                      <input
                        data-testid="backdrop-dim-slider"
                        className="mh-slider"
                        type="range"
                        min={0}
                        max={0.85}
                        step={0.01}
                        value={visual.dim ?? 0.14}
                        {...scrubInputProps('backdropDim')}
                        onChange={(e) => void updateVisualSettings({ dim: Number(e.target.value) })}
                      />
                    </label>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                      <label
                        {...scrubLabelProps('backdropBrightness')}
                        style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 5 }}
                      >
                        <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>亮度</span>
                          <span style={{ color: 'var(--mh-accent-soft)' }}>
                            {Math.round((visual.backdropBrightness ?? 1) * 100)}%
                          </span>
                        </span>
                        <input
                          data-testid="backdrop-brightness-slider"
                          className="mh-slider"
                          type="range"
                          min={0.3}
                          max={1.4}
                          step={0.02}
                          value={visual.backdropBrightness ?? 1}
                          {...scrubInputProps('backdropBrightness')}
                          onChange={(e) => void updateVisualSettings({ backdropBrightness: Number(e.target.value) })}
                        />
                      </label>

                      <label
                        {...scrubLabelProps('backdropContrast')}
                        style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 5 }}
                      >
                        <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>对比度</span>
                          <span style={{ color: 'var(--mh-accent-soft)' }}>
                            {Math.round((visual.backdropContrast ?? 1) * 100)}%
                          </span>
                        </span>
                        <input
                          data-testid="backdrop-contrast-slider"
                          className="mh-slider"
                          type="range"
                          min={0.6}
                          max={1.5}
                          step={0.02}
                          value={visual.backdropContrast ?? 1}
                          {...scrubInputProps('backdropContrast')}
                          onChange={(e) => void updateVisualSettings({ backdropContrast: Number(e.target.value) })}
                        />
                      </label>

                      <label
                        {...scrubLabelProps('backdropSaturation')}
                        style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 5 }}
                      >
                        <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>饱和度</span>
                          <span style={{ color: 'var(--mh-accent-soft)' }}>
                            {Math.round((visual.backdropSaturation ?? 1) * 100)}%
                          </span>
                        </span>
                        <input
                          data-testid="backdrop-saturation-slider"
                          className="mh-slider"
                          type="range"
                          min={0}
                          max={1.8}
                          step={0.02}
                          value={visual.backdropSaturation ?? 1}
                          {...scrubInputProps('backdropSaturation')}
                          onChange={(e) => void updateVisualSettings({ backdropSaturation: Number(e.target.value) })}
                        />
                      </label>

                      <label
                        {...scrubLabelProps('backdropBlur')}
                        style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 5 }}
                      >
                        <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>景深模糊</span>
                          <span style={{ color: 'var(--mh-accent-soft)' }}>{Math.round(visual.backdropBlur ?? 0)}px</span>
                        </span>
                        <input
                          data-testid="backdrop-blur-slider"
                          className="mh-slider"
                          type="range"
                          min={0}
                          max={28}
                          step={1}
                          value={visual.backdropBlur ?? 0}
                          {...scrubInputProps('backdropBlur')}
                          onChange={(e) => void updateVisualSettings({ backdropBlur: Number(e.target.value) })}
                        />
                      </label>

                      <label
                        {...scrubLabelProps('backdropScale')}
                        style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 5 }}
                      >
                        <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>画面缩放</span>
                          <span style={{ color: 'var(--mh-accent-soft)' }}>
                            {Math.round((visual.backdropScale ?? 1) * 100)}%
                          </span>
                        </span>
                        <input
                          data-testid="backdrop-scale-slider"
                          className="mh-slider"
                          type="range"
                          min={1}
                          max={1.5}
                          step={0.01}
                          value={visual.backdropScale ?? 1}
                          {...scrubInputProps('backdropScale')}
                          onChange={(e) => void updateVisualSettings({ backdropScale: Number(e.target.value) })}
                        />
                      </label>

                      <label
                        {...scrubLabelProps('backdropFocusX')}
                        style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 5 }}
                      >
                        <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>水平焦点</span>
                          <span style={{ color: 'var(--mh-accent-soft)' }}>
                            {Math.round((visual.backdropFocusX ?? 0.5) * 100)}%
                          </span>
                        </span>
                        <input
                          className="mh-slider"
                          type="range"
                          min={0}
                          max={1}
                          step={0.01}
                          value={visual.backdropFocusX ?? 0.5}
                          {...scrubInputProps('backdropFocusX')}
                          onChange={(e) => void updateVisualSettings({ backdropFocusX: Number(e.target.value) })}
                        />
                      </label>
                    </div>

                    <label
                      {...scrubLabelProps('backdropFocusY')}
                      style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 5 }}
                    >
                      <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>垂直构图焦点</span>
                        <span style={{ color: 'var(--mh-accent-soft)' }}>
                          {Math.round((visual.backdropFocusY ?? 0.5) * 100)}%
                        </span>
                      </span>
                      <input
                        className="mh-slider"
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={visual.backdropFocusY ?? 0.5}
                        {...scrubInputProps('backdropFocusY')}
                        onChange={(e) => void updateVisualSettings({ backdropFocusY: Number(e.target.value) })}
                      />
                    </label>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'visual' && (
            <>
              <div>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>空间模式</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                  {(
                    [
                      ['startide', '3D 粒子'],
                      ['silk', '宇宙流光'],
                      ['darkroom', 'OLED 暗室'],
                      ['harbor', '自选媒体'],
                    ] as Array<[SceneId, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      data-testid={`panel-scene-${id}`}
                      className={`mh-btn ${visual.scene === id ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 11, padding: '7px 4px' }}
                      onClick={() =>
                        void updateVisualSettings(
                          id === 'startide'
                            ? { scene: id }
                            : { scene: id, stageArchitecture: 'preset' }
                        )
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* New Aurune Dual-Layer Kinetic Stage Picker (8 Backgrounds × 29 Lyric Engines = 232 Combos) */}
              <div
                style={{
                  padding: 10,
                  borderRadius: 12,
                  background: 'rgba(var(--mh-accent-rgb), 0.06)',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
                    ✦ 全新双层动态舞台（{BUILTIN_BACKGROUND_LAYERS.length}×{BUILTIN_LYRIC_LAYERS.length}={STAGE_LAYER_COMBINATION_COUNT}）
                  </span>
                  <button
                    type="button"
                    className={`mh-btn ${visual.stageArchitecture === 'layered_mix' ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                    style={{ fontSize: 10.5, padding: '2px 8px' }}
                    onClick={() =>
                      void updateVisualSettings({
                        stageArchitecture: 'layered_mix',
                        stageChromeStyle: 'cinema_dock',
                        dockCollapsed: false,
                      })
                    }
                  >
                    {visual.stageArchitecture === 'layered_mix' ? '已启用' : '一键启用'}
                  </button>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {LYRIC_LAYER_CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      className={`mh-btn mh-btn-ghost ${panelLayeredCat === cat.id ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 10, padding: '2px 7px' }}
                      onClick={() => setPanelLayeredCat(panelLayeredCat === cat.id ? 'all' : cat.id)}
                      title={cat.description}
                    >
                      {cat.shortLabel}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 5, maxHeight: 170, overflowY: 'auto' }}>
                  {getLyricLayersByCategory(panelLayeredCat).map((layer) => {
                    const isAct = visual.stageArchitecture === 'layered_mix' && visual.lyricLayerId === layer.id;
                    return (
                      <button
                        key={layer.id}
                        type="button"
                        data-testid={`panel-layered-${layer.id}`}
                        className={`mh-btn ${isAct ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                        style={{ fontSize: 10.5, padding: '5px 7px', justifyContent: 'space-between' }}
                        onClick={() =>
                          void updateVisualSettings({
                            stageArchitecture: 'layered_mix',
                            lyricLayerId: layer.id,
                            backgroundLayerId: layer.recommendedBgId,
                          })
                        }
                        title={`${layer.name} · ${layer.sub}`}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {layer.shortName}
                        </span>
                        {layer.category && layer.category !== 'classic' && (
                          <span style={{ fontSize: 9, color: 'var(--mh-accent)', fontWeight: 700 }}>NEW</span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
                  {BUILTIN_BACKGROUND_LAYERS.map((bg) => (
                    <button
                      key={bg.id}
                      type="button"
                      className={`mh-btn ${visual.stageArchitecture === 'layered_mix' && visual.backgroundLayerId === bg.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                      style={{ fontSize: 10, padding: '4px 3px', justifyContent: 'center' }}
                      onClick={() =>
                        void updateVisualSettings({
                          stageArchitecture: 'layered_mix',
                          backgroundLayerId: bg.id,
                        })
                      }
                      title={`${bg.name} · ${bg.sub}`}
                    >
                      {bg.shortName}
                    </button>
                  ))}
                </div>
              </div>

              {(visual.scene === 'startide' || (visual.scene === 'harbor' && visual.overlayParticlesOnCustom)) && (
                <>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                        经典 3D 粒子舞台（共 {SPATIAL_PRESET_CATALOG.length} 套）
                      </span>
                      <button
                        data-testid="panel-open-workbench-btn"
                        className="mh-btn mh-btn-gold"
                        style={{ fontSize: 10.5, padding: '3px 9px' }}
                        onClick={() => {
                          setOpen(false);
                          setStageWorkbenchOpen(true);
                        }}
                      >
                        <Sliders size={11} /> 调参实验台
                      </button>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 5 }}>
                      {SPATIAL_PRESET_CATALOG.map((p) => (
                        <button
                          key={p.id}
                          data-testid={`panel-preset-${p.id}`}
                          className={`mh-btn ${visual.stageArchitecture !== 'layered_mix' && visual.startidePreset === p.id ? 'mh-btn-active' : ''}`}
                          style={{ fontSize: 11, padding: '6px 8px', justifyContent: 'space-between' }}
                          onClick={() =>
                            void updateVisualSettings({
                              stageArchitecture: 'preset',
                              startidePreset: p.id,
                              particlesEnabled: true,
                            })
                          }
                        >
                          <span>{p.name}</span>
                          <span style={{ fontSize: 10, opacity: 0.68 }}>{p.sub.slice(0, 4)}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>
                      鼠标交互方式（歌词与粒子独立控制）
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                      {(
                        [
                          ['split', '分离交互'],
                          ['linked', '空间联动'],
                          ['particles_only', '锁定歌词'],
                        ] as Array<[SpatialInteractionMode, string]>
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          className={`mh-btn ${(visual.interactionMode || 'split') === mode ? 'mh-btn-active' : ''}`}
                          style={{ fontSize: 11, padding: '6px 4px' }}
                          onClick={() => void updateVisualSettings({ interactionMode: mode })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>
                      BeatFX 真节拍舞台联动（三档 · 零高频重渲染）
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                      {(
                        [
                          ['off', '关闭'],
                          ['analyzed_only', '仅已分析'],
                          ['auto_analyze', '自动分析'],
                        ] as Array<[BeatFxMode, string]>
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          data-testid={`beatfx-mode-${mode}`}
                          className={`mh-btn ${(visual.beatFxMode ?? 'analyzed_only') === mode ? 'mh-btn-active' : ''}`}
                          style={{ fontSize: 11, padding: '6px 4px' }}
                          onClick={() => void updateVisualSettings({ beatFxMode: mode })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {/* Sliders (dragging any slider transparently reveals live 3D stage behind!) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label
                  {...scrubLabelProps('stageMotion')}
                  style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}
                >
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>粒子动能速率</span>
                    <span>{visual.motion.toFixed(2)}x</span>
                  </span>
                  <input
                    className="mh-slider"
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={visual.motion}
                    {...scrubInputProps('stageMotion')}
                    onChange={(e) => void updateVisualSettings({ motion: Number(e.target.value) })}
                  />
                </label>

                <label
                  {...scrubLabelProps('stageLyricSize')}
                  style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}
                >
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>空间歌词字号</span>
                    <span>{visual.lyricSize}px</span>
                  </span>
                  <input
                    data-testid="lyric-size-slider"
                    className="mh-slider"
                    type="range"
                    min={28}
                    max={140}
                    step={2}
                    value={visual.lyricSize}
                    {...scrubInputProps('stageLyricSize')}
                    onChange={(e) => void updateVisualSettings({ lyricSize: Number(e.target.value) })}
                  />
                </label>

                <label
                  {...scrubLabelProps('stageDim')}
                  style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}
                >
                  <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>深空压暗强度</span>
                    <span>{Math.round(visual.dim * 100)}%</span>
                  </span>
                  <input
                    className="mh-slider"
                    type="range"
                    min={0}
                    max={0.85}
                    step={0.01}
                    value={visual.dim}
                    {...scrubInputProps('stageDim')}
                    onChange={(e) => void updateVisualSettings({ dim: Number(e.target.value) })}
                  />
                </label>
              </div>

              {/* Toggles */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9, fontSize: 12.5 }}>
                <div className="mh-scene-group-title">背景与歌词显示</div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                  <input
                    data-testid="settings-auto-stage-match-toggle"
                    type="checkbox"
                    checked={Boolean(visual.autoStageMatch)}
                    onChange={(e) => void updateVisualSettings({ autoStageMatch: e.target.checked })}
                  />
                  智能自动搭配（根据每首歌的 BPM、节奏、情感与意境自动选择最佳舞台与主题色）
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                  <input
                    data-testid="settings-particles-toggle"
                    type="checkbox"
                    checked={visual.particlesEnabled !== false}
                    onChange={(e) => void updateVisualSettings({ particlesEnabled: e.target.checked })}
                  />
                  背景 3D 粒子特效（关闭后歌词与画面照常显示）
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                  <input
                    data-testid="settings-rhythm-emotion-toggle"
                    type="checkbox"
                    checked={visual.rhythmEmotionMotionEnabled !== false}
                    onChange={(e) => void updateVisualSettings({ rhythmEmotionMotionEnabled: e.target.checked })}
                  />
                  音乐节奏与情感自适应动效（慢歌抒情缓流，快歌/副歌随节拍跃动）
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(visual.adaptiveCoverAccent)}
                    onChange={(e) =>
                      void updateVisualSettings(
                        e.target.checked
                          ? { adaptiveCoverAccent: true, aiThemeEnabled: false }
                          : { adaptiveCoverAccent: false }
                      )
                    }
                  />
                  封面智能取色（舞台光色自动随当前专辑封面流动）
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={visual.showNextLine}
                    onChange={(e) => void updateVisualSettings({ showNextLine: e.target.checked })}
                  />
                  在 3D 空间中展示上下文歌词走廊
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={visual.showTranslation}
                    onChange={(e) => void updateVisualSettings({ showTranslation: e.target.checked })}
                  />
                  显示双语译文
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={visual.showRomaji}
                    onChange={(e) => void updateVisualSettings({ showRomaji: e.target.checked })}
                  />
                  显示日韩罗马音
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={visual.glassDispersion}
                    onChange={(e) => void updateVisualSettings({ glassDispersion: e.target.checked })}
                  />
                  液态磨砂玻璃高光边缘折射
                </label>
              </div>

              {/* Import Own Images / Custom Video / Wallpaper Engine */}
              <div style={{ borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 10 }}>
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 6 }}>
                  {capabilities.isAndroid ? '导入自己的图片 / 静音视频' : '导入自己的图片 / 静音视频 / Wallpaper Engine'}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <button className="mh-btn mh-btn-gold" style={{ fontSize: 12 }} onClick={() => void pickBackgroundImage()}>
                    <ImageIcon size={13} /> 导入背景图片…
                  </button>
                  <button className="mh-btn" style={{ fontSize: 12 }} onClick={() => void pickCurrentTrackCover()}>
                    <ImageIcon size={13} color="#e5e5ea" /> 替换当前歌封面…
                  </button>
                  <button className="mh-btn" style={{ fontSize: 12 }} onClick={() => void pickBackdrop('video')}>
                    <Film size={13} /> 自选静音视频…
                  </button>
                  <button
                    data-testid="panel-demo-video-btn"
                    className={`mh-btn ${visual.scene === 'harbor' && visual.backdropType === 'builtin_video' ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 12 }}
                    onClick={() =>
                      void updateVisualSettings({
                        scene: 'harbor',
                        backdropType: 'builtin_video',
                        backdropPath: '',
                      })
                    }
                  >
                    静音循环演示视频
                  </button>
                </div>

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 8 }}>
                  <input
                    type="checkbox"
                    checked={visual.overlayParticlesOnCustom}
                    onChange={(e) => void updateVisualSettings({ overlayParticlesOnCustom: e.target.checked })}
                  />
                  在自选图片/视频上叠加 3D 交互粒子与空间歌词
                </label>

                <button
                  className="mh-btn"
                  style={{ width: '100%', fontSize: 12, color: '#ffffff', marginTop: 6 }}
                  onClick={() =>
                    void updateVisualSettings({
                      scene: 'startide',
                      startidePreset: 'nebula_vortex',
                      backdropPath: '',
                    })
                  }
                >
                  <Sparkles size={12} /> 回到纯黑 3D 粒子宇宙
                </button>

                {!capabilities.isAndroid && capabilities.supportsWinWallpaper && (
                <div style={{ marginTop: 8 }}>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="mh-btn"
                      style={{ flex: 1, fontSize: 12 }}
                      onClick={async () => {
                        await scanWallpaperEngine();
                        setShowWeList(true);
                      }}
                    >
                      <FolderOpen size={13} color="#e5e5ea" /> 扫描 Wallpaper Engine
                    </button>
                    <button
                      className="mh-btn"
                      style={{ fontSize: 12 }}
                      onClick={async () => {
                        const picked = await window.meloharbor.pickFiles('folder');
                        if (picked[0]) {
                          await scanWallpaperEngine(picked[0]);
                          setShowWeList(true);
                        }
                      }}
                    >
                      自选目录
                    </button>
                  </div>
                  {showWeList && (
                    <div
                      style={{
                        marginTop: 6,
                        maxHeight: 120,
                        overflowY: 'auto',
                        padding: 8,
                        borderRadius: 12,
                        background: 'rgba(18, 18, 20, 0.45)',
                        border: '1px solid rgba(255,255,255,0.14)',
                      }}
                    >
                      {wallpaperEngineItems.length === 0 ? (
                        <div style={{ fontSize: 11, color: 'var(--mh-text-muted)' }}>
                          {wallpaperEngineRoot
                            ? '该目录未发现标准视频/图片型壁纸项目'
                            : '未自动检测到 Steam Wallpaper Engine 目录'}
                        </div>
                      ) : (
                        wallpaperEngineItems.map((we) => (
                          <button
                            key={we.id}
                            className="mh-btn mh-btn-ghost"
                            style={{ width: '100%', justifyContent: 'space-between', padding: '5px 8px', fontSize: 12 }}
                            onClick={() =>
                              void updateVisualSettings({
                                scene: 'harbor',
                                backdropType: 'wallpaper_engine',
                                backdropPath: we.filePath,
                              })
                            }
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {we.title}
                            </span>
                            <span style={{ fontSize: 10, color: '#e5e5ea' }}>{we.type}</span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
                )}
              </div>

              {/* 4-Tier Performance Quality + Ultrabook / No-GPU Smart Optimizer */}
              <div
                data-testid="ultrabook-perf-card"
                style={{
                  padding: 10,
                  borderRadius: 12,
                  background: 'rgba(255, 255, 255, 0.035)',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                {(() => {
                  const effectiveTierNow = resolveEffectiveVisualTier({
                    qualityTier: visual.qualityTier,
                    autoQualityTier: visual.autoQualityTier !== false,
                    isAndroid: isAndroidRuntime,
                    gpuInfo,
                    androidHealth,
                  });
                  const androidRes = isAndroidRuntime
                    ? computeAndroidResolutionSummary({
                        qualityTier: effectiveTierNow,
                        viewportW: typeof window !== 'undefined' ? window.innerWidth || 393 : 393,
                        viewportH: typeof window !== 'undefined' ? window.innerHeight || 873 : 873,
                        rawDpr: typeof window !== 'undefined' ? window.devicePixelRatio || 2 : 2,
                        androidHealth,
                        drsScale: stageDrsScale,
                      })
                    : null;
                  const androidWarm = (androidHealth?.thermalStatus ?? 0) >= 2 || Boolean(androidHealth?.lowPowerMode);
                  return (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: '#ffffff' }}>
                          {isAndroidRuntime ? '画质与能耗档位（分层高清 + 智能控温）' : '画质与能耗档位（轻薄本 / 无GPU优化）'}
                        </div>
                        <span
                          style={{
                            fontSize: 10,
                            padding: '2px 7px',
                            borderRadius: 999,
                            background: isAndroidRuntime
                              ? androidWarm
                                ? 'rgba(245, 158, 11, 0.22)'
                                : 'rgba(52, 211, 153, 0.18)'
                              : gpuInfo?.gpuClass === 'software'
                                ? 'rgba(245, 158, 11, 0.22)'
                                : gpuInfo?.onBattery
                                  ? 'rgba(52, 211, 153, 0.2)'
                                  : 'rgba(var(--mh-accent-rgb), 0.16)',
                            color: isAndroidRuntime
                              ? androidWarm
                                ? '#fcd34d'
                                : '#6ee7b7'
                              : gpuInfo?.gpuClass === 'software'
                                ? '#fcd34d'
                                : gpuInfo?.onBattery
                                  ? '#6ee7b7'
                                  : 'var(--mh-accent)',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {isAndroidRuntime
                            ? `${formatAndroidThermalLabel(androidHealth)}${typeof androidHealth?.batteryPercent === 'number' ? ` · ${androidHealth.batteryPercent}%` : ''}`
                            : `${formatGpuClassLabel(gpuInfo?.gpuClass)}${gpuInfo?.onBattery ? ' · 电池续航' : ''}`}
                        </span>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5 }}>
                        {(
                          isAndroidRuntime
                            ? ([
                                ['ultra', '极致原画'],
                                ['balanced', '高清省电'],
                                ['eco', '超长续航'],
                                ['still', '零动效省电'],
                              ] as Array<[QualityTier, string]>)
                            : ([
                                ['ultra', '极致 60'],
                                ['balanced', '平衡 60'],
                                ['eco', '轻薄省电 30'],
                                ['still', '无GPU零动效'],
                              ] as Array<[QualityTier, string]>)
                        ).map(([tier, label]) => (
                          <button
                            key={tier}
                            className={`mh-btn ${visual.qualityTier === tier ? 'mh-btn-active' : ''}`}
                            style={{ fontSize: 11, padding: '6px 4px' }}
                            onClick={() => void updateVisualSettings({ qualityTier: tier, autoQualityTier: false })}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      {isAndroidRuntime && androidRes && (
                        <div
                          data-testid="android-split-dpr-telemetry"
                          style={{
                            fontSize: 10.5,
                            padding: '6px 8px',
                            borderRadius: 8,
                            background: 'rgba(var(--mh-accent-rgb), 0.1)',
                            border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                            color: 'rgba(255, 250, 240, 0.9)',
                            lineHeight: 1.45,
                          }}
                        >
                          分层清晰度：文字 <strong>{androidRes.typographyDpr.toFixed(2)}×</strong> · 舞台{' '}
                          <strong>{androidRes.stage2dDpr.toFixed(2)}×</strong> · 3D{' '}
                          <strong>{androidRes.stage3dDpr.toFixed(2)}×</strong> · 背景{' '}
                          <strong>{androidRes.backgroundDpr.toFixed(2)}×</strong> ·{' '}
                          {androidRes.targetFps > 0 ? `${androidRes.targetFps}fps` : '静态 0fps'}
                          {stageDrsScale < 0.99 ? ` · DRS ${Math.round(stageDrsScale * 100)}%` : ''} · {androidRes.thermalLabel}
                        </div>
                      )}

                      <SwitchRow
                        testId="toggle-auto-quality-tier"
                        title={isAndroidRuntime ? '智能温控与弹性动态分辨率（DRS）' : '智能适配核显、电池与掉帧自降载'}
                        desc={
                          isAndroidRuntime
                            ? '正常离电保持视网膜级锐利歌词；仅在机身发热、系统省电或低电量（≤15%）时自动微调背景/3D 负载并流畅回升'
                            : '轻薄本离电自动降 30 FPS / 去毛玻璃；无GPU或软渲染自动启用零 WebGL 纯享舞台'
                        }
                        on={visual.autoQualityTier !== false}
                        onToggle={() => {
                          const nextAuto = !(visual.autoQualityTier !== false);
                          void updateVisualSettings({
                            autoQualityTier: nextAuto,
                            ...(nextAuto && gpuInfo?.recommendedTier ? { qualityTier: gpuInfo.recommendedTier } : {}),
                          });
                          pushToast(
                            nextAuto
                              ? `已开启智能硬件适配（当前推荐：${formatQualityTierLabel(gpuInfo?.recommendedTier || 'balanced', isAndroidRuntime)}）`
                              : '已关闭自动画质调控，保持当前手动档位',
                            'info'
                          );
                        }}
                      />

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                        <button
                          type="button"
                          data-testid="preset-ultrabook-eco"
                          className={`mh-btn ${(isAndroidRuntime ? visual.qualityTier === 'balanced' && visual.autoQualityTier !== false : visual.qualityTier === 'eco') ? 'mh-btn-active' : ''}`}
                          style={{ fontSize: 11, padding: '6px 8px' }}
                          onClick={() => {
                            if (isAndroidRuntime) {
                              void updateVisualSettings({
                                qualityTier: 'balanced',
                                autoQualityTier: true,
                              });
                              pushToast('已启用移动端高清省电（锐利歌词高分渲染 · 背景低像素省电 · 40fps 控温）', 'success');
                            } else {
                              void updateVisualSettings({
                                qualityTier: 'eco',
                                autoQualityTier: false,
                                motion: Math.min(visual.motion, 0.78),
                              });
                              pushToast('已启用轻薄本静音省电（30 FPS · 单层背景 · 关闭实时毛玻璃）', 'success');
                            }
                          }}
                        >
                          {isAndroidRuntime ? '一键高清省电（推荐）' : '一键轻薄本静音省电'}
                        </button>
                        <button
                          type="button"
                          data-testid="preset-zero-gpu-still"
                          className={`mh-btn ${visual.qualityTier === 'still' ? 'mh-btn-active' : ''}`}
                          style={{ fontSize: 11, padding: '6px 8px' }}
                          onClick={() => {
                            void updateVisualSettings({
                              qualityTier: 'still',
                              autoQualityTier: false,
                              particlesEnabled: false,
                            });
                            pushToast(
                              isAndroidRuntime
                                ? '已启用零动效省电模式（高清静态歌词 · 0 WebGL · 极致续航）'
                                : '已启用无GPU极速纯享模式（0 WebGL · 0 实时模糊 · 极低 CPU）',
                              'success'
                            );
                          }}
                        >
                          {isAndroidRuntime ? '一键零动效省电' : '一键无GPU极速纯享'}
                        </button>
                      </div>

                      <div style={{ fontSize: 10.5, color: 'var(--mh-text-muted)', lineHeight: 1.45 }}>
                        {isAndroidRuntime
                          ? effectiveTierNow === 'still'
                            ? '当前运行零动效省电舞台：高清静态歌词渲染，彻底关闭实时动画与着色器，显著延长手机续航。'
                            : '已启用感知分层渲染（文字高 DPR 锐利显示 + 背景低像素柔焦省电 + 像素面积预算防平板爆显存），切后台自动 0% GPU 休眠。'
                          : visual.qualityTier === 'still' || (gpuInfo?.isSoftwareRenderer && visual.autoQualityTier)
                            ? '当前运行零 WebGL 纯 DOM 舞台：完全跳过显卡着色器与毛玻璃合成，无独显/核显电脑风扇静音无卡顿。'
                            : visual.qualityTier === 'eco' || (gpuInfo?.onBattery && visual.autoQualityTier)
                              ? '当前运行轻薄本低功耗策略：30 FPS 锁帧、高分屏 0.8x 智能缩放、关闭实时毛玻璃模糊、双层舞台降为单层渲染，暂停自动降 4 FPS。'
                              : '暂停播放或切换后台时仍会自动降频休眠，兼顾流畅观感与笔记本散热。'}
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* .meloscene Export / Import */}
              <div style={{ display: 'flex', gap: 8, paddingTop: 4 }}>
                <button
                  className="mh-btn"
                  style={{ flex: 1, fontSize: 12 }}
                  onClick={async () => {
                    const res = await window.meloharbor.exportScenePack('我的 3D 空间声场');
                    if (res.saved) pushToast('已导出 .meloscene 场景包（零账号隐私）', 'success');
                  }}
                >
                  <Download size={13} /> 导出 .meloscene
                </button>
                <button
                  className="mh-btn"
                  style={{ flex: 1, fontSize: 12 }}
                  onClick={async () => {
                    const res = await window.meloharbor.importScenePack();
                    if (res.imported && res.settings) {
                      usePlayerStore.setState({ settings: res.settings });
                      pushToast(`已导入场景包「${res.pack?.name}」`, 'success');
                    } else if (res.error) {
                      pushToast(`导入失败：${res.error}`, 'warn');
                    }
                  }}
                >
                  <Upload size={13} /> 导入场景包
                </button>
              </div>
            </>
          )}

          {/* TAB 2: AUDIO CRAFT */}
          {tab === 'audio' && (
            <>
              <div
                data-testid="scene-panel-master-fx-card"
                style={{
                  padding: 12,
                  borderRadius: 14,
                  background:
                    'linear-gradient(145deg, rgba(230, 195, 122, 0.1), rgba(255, 255, 255, 0.03))',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.3)',
                  marginBottom: 18,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 9 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Sparkles size={14} color="var(--mh-accent)" />
                    <span style={{ fontSize: 13, fontWeight: 600 }}>Aurune SoundCraft · 大师音效</span>
                    {audio.masterFx?.preset === 'custom' && (
                      <span
                        style={{
                          fontSize: 10,
                          padding: '1px 6px',
                          borderRadius: 999,
                          background: 'rgba(var(--mh-accent-rgb), 0.2)',
                          color: '#f6d992',
                        }}
                      >
                        精调中
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      data-testid="scene-panel-open-acoustic-lab-btn"
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 11, padding: '4px 10px' }}
                      onClick={() => {
                        setOpen(false);
                        setAcousticLabOpen(true);
                      }}
                    >
                      打开声学实验室 →
                    </button>
                    <button
                      type="button"
                      data-testid="scene-panel-open-soundcraft-btn"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11, padding: '4px 10px' }}
                      onClick={() => {
                        setOpen(false);
                        setImmersivePopoverOpen(true);
                      }}
                    >
                      精调 &amp; 脉冲 →
                    </button>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
                  {MASTER_FX_PRESETS.map((p) => {
                    const curFx = { ...DEFAULT_MASTER_FX_SETTINGS, ...(audio.masterFx ?? {}) };
                    const active = curFx.preset === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        data-testid={`scene-master-fx-${p.id}`}
                        className={`mh-btn mh-btn-ghost ${active ? 'mh-btn-active' : ''}`}
                        style={{
                          flexDirection: 'column',
                          alignItems: 'flex-start',
                          gap: 2,
                          padding: '7px 8px',
                          fontSize: 11.5,
                        }}
                        onClick={() =>
                          void updateAudioSettings({
                            masterFx: buildMasterFxFromPreset(p.id, curFx),
                          })
                        }
                      >
                        <span style={{ fontWeight: 600 }}>{p.name}</span>
                        <span style={{ fontSize: 9.5, opacity: 0.68 }}>{p.badge}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mh-scene-group-title">在线播放音质</div>
                <div className="mh-scene-group-desc">默认优先请求平台最高音质（Hi-Res / 母带 / 无损），无对应权益时自动平滑降级</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                  {STREAM_QUALITY_OPTIONS.map((q) => {
                    const active = (audio.streamQuality || 'max') === q.id;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        data-testid={`stream-quality-${q.id}`}
                        className={`mh-btn ${active ? 'mh-btn-active' : ''}`}
                        style={{
                          position: 'relative',
                          flexDirection: 'column',
                          alignItems: 'flex-start',
                          gap: 3,
                          padding: '10px 12px',
                          background: active
                            ? 'linear-gradient(135deg, rgba(var(--mh-accent-rgb), 0.28), rgba(var(--mh-accent-rgb), 0.12))'
                            : 'rgba(255, 255, 255, 0.035)',
                          border: active
                            ? '1.5px solid var(--mh-accent)'
                            : '1px solid rgba(255, 255, 255, 0.10)',
                          boxShadow: active
                            ? '0 0 0 1px rgba(var(--mh-accent-rgb), 0.35), 0 8px 20px rgba(0, 0, 0, 0.35)'
                            : 'none',
                        }}
                        onClick={() => {
                          void updateAudioSettings({ streamQuality: q.id });
                          pushToast(`在线播放音质已切换为「${q.label}」（下首或重新播放生效）`, 'info');
                        }}
                      >
                        <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                          <span style={{ fontSize: 12.5, fontWeight: active ? 700 : 600, color: active ? '#fffdf8' : 'rgba(244, 240, 232, 0.86)' }}>
                            {q.label}
                          </span>
                          {active && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                padding: '1px 7px',
                                borderRadius: 999,
                                background: 'var(--mh-accent)',
                                color: '#14110b',
                                letterSpacing: '0.02em',
                              }}
                            >
                              ✓ 当前
                            </span>
                          )}
                        </div>
                        <span style={{ fontSize: 10.5, opacity: active ? 0.92 : 0.68, color: active ? '#f6e7c6' : undefined }}>{q.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>均衡器</span>
                  <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={audio.eqEnabled}
                      onChange={(e) => void updateAudioSettings({ eqEnabled: e.target.checked })}
                    />
                    启用 EQ
                  </label>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
                  <select
                    className="mh-eq-select"
                    value={audio.eqPreset}
                    onChange={(e) => {
                      const key = e.target.value as EqPresetId;
                      if (key === 'custom') {
                        void updateAudioSettings({ eqEnabled: true, eqPreset: 'custom' });
                        return;
                      }
                      void updateAudioSettings({
                        eqEnabled: true,
                        eqPreset: key,
                        eqBands: [...EQ_PRESETS[key as Exclude<EqPresetId, 'custom'>].bands],
                      });
                    }}
                  >
                    <option value="custom">自定义</option>
                    {(Object.keys(EQ_PRESETS) as Array<Exclude<EqPresetId, 'custom'>>).map((key) => (
                      <option key={key} value={key}>
                        {EQ_PRESETS[key].label}
                      </option>
                    ))}
                  </select>
                  <button
                    className="mh-btn mh-btn-ghost"
                    style={{ fontSize: 12, padding: '8px 18px' }}
                    onClick={() =>
                      void updateAudioSettings({
                        eqEnabled: true,
                        eqPreset: 'custom',
                        eqBands: EQ_FREQUENCIES.map(() => 0),
                      })
                    }
                  >
                    重置
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 16, opacity: audio.eqEnabled ? 1 : 0.45 }}>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      height: 150,
                      paddingBottom: 26,
                      fontSize: 11,
                      color: 'rgba(240, 234, 224, 0.45)',
                      textAlign: 'right',
                      flexShrink: 0,
                    }}
                  >
                    <span>+12dB</span>
                    <span>0dB</span>
                    <span>-12dB</span>
                  </div>

                  <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(10, 1fr)', gap: 4 }}>
                    {EQ_FREQUENCIES.map((freq, idx) => (
                      <div key={freq} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 9 }}>
                        <input
                          className="mh-eq-slider"
                          type="range"
                          min={-12}
                          max={12}
                          step={0.5}
                          value={audio.eqBands[idx] ?? 0}
                          onChange={(e) => {
                            const next = [...audio.eqBands];
                            next[idx] = Number(e.target.value);
                            void updateAudioSettings({ eqEnabled: true, eqPreset: 'custom', eqBands: next });
                          }}
                          title={`${freq >= 1000 ? `${freq / 1000}k` : freq}Hz · ${(audio.eqBands[idx] ?? 0).toFixed(1)}dB`}
                        />
                        <span style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>
                          {freq >= 1000 ? `${freq / 1000}k` : freq}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div style={{ marginTop: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ fontSize: 12, color: 'var(--mh-mist)' }}>增强音效</div>
                  <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>低音</span>
                      <span>
                        {(audio.eqBands[0] ?? 0) > 0 ? '+' : ''}
                        {(audio.eqBands[0] ?? 0).toFixed(1)} dB
                      </span>
                    </span>
                    <input
                      className="mh-slider"
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={audio.eqBands[0] ?? 0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        const next = [...audio.eqBands];
                        next[0] = v;
                        next[1] = v;
                        void updateAudioSettings({ eqEnabled: true, eqPreset: 'custom', eqBands: next });
                      }}
                    />
                  </label>
                  <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>高音</span>
                      <span>
                        {(audio.eqBands[9] ?? 0) > 0 ? '+' : ''}
                        {(audio.eqBands[9] ?? 0).toFixed(1)} dB
                      </span>
                    </span>
                    <input
                      className="mh-slider"
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={audio.eqBands[9] ?? 0}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        const next = [...audio.eqBands];
                        next[8] = v;
                        next[9] = v;
                        void updateAudioSettings({ eqEnabled: true, eqPreset: 'custom', eqBands: next });
                      }}
                    />
                  </label>
                </div>
              </div>

              <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>播放倍速</span>
                  <span>{audio.playbackRate.toFixed(2)}x</span>
                </span>
                <input
                  className="mh-slider"
                  type="range"
                  min={0.5}
                  max={1.75}
                  step={0.05}
                  value={audio.playbackRate}
                  onChange={(e) => void updateAudioSettings({ playbackRate: Number(e.target.value) })}
                />
              </label>

              <div
                data-testid="audio-output-device-card"
                style={{
                  padding: '12px 14px',
                  borderRadius: 14,
                  background: 'rgba(255, 255, 255, 0.045)',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    marginBottom: 6,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#f5f5f7', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Volume2 size={13} color="var(--mh-accent)" />
                      音频输出接口
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--mh-mist)', marginTop: 2 }}>
                      默认跟随系统当前音频输出，也可手动指定声卡 / 耳机 / USB DAC 热切换
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="refresh-audio-devices-btn"
                    className="mh-btn mh-btn-ghost"
                    style={{ fontSize: 11, padding: '4px 9px', flexShrink: 0 }}
                    onClick={() => void refreshAudioOutputDevices(true)}
                  >
                    刷新设备
                  </button>
                </div>
                {(() => {
                  const activeSinkId = audio.outputDeviceId || 'default';
                  const selectedExists =
                    activeSinkId === 'default' || audioDevices.some((d) => d.deviceId === activeSinkId);
                  return (
                    <select
                      data-testid="audio-output-device-select"
                      value={activeSinkId}
                      onChange={(e) => {
                        const nextId = e.target.value || 'default';
                        void updateAudioSettings({ outputDeviceId: nextId });
                        const matched = audioDevices.find((d) => d.deviceId === nextId);
                        const label =
                          nextId === 'default'
                            ? '跟随系统默认'
                            : nextId === 'communications'
                              ? matched?.label || '系统通信默认设备'
                              : matched?.label || `音频接口 (${nextId.slice(0, 8)})`;
                        pushToast(`已切换音频输出接口：${label}`, 'success');
                      }}
                      style={{
                        width: '100%',
                        padding: '8px 10px',
                        borderRadius: 10,
                        background: 'rgba(18, 18, 22, 0.86)',
                        color: '#f5f5f7',
                        border: '1px solid rgba(255, 255, 255, 0.16)',
                        fontSize: 12.5,
                      }}
                    >
                      <option value="default">
                        {defaultAudioDeviceLabel
                          ? `跟随系统默认（当前：${defaultAudioDeviceLabel}）`
                          : '跟随系统默认（自动切换）'}
                      </option>
                      {!selectedExists && (
                        <option value={activeSinkId}>
                          已选接口（当前离线 · 自动回退系统默认）
                        </option>
                      )}
                      {audioDevices.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.deviceId === 'communications'
                            ? d.label || '系统通信默认设备'
                            : d.label || `音频接口 (${d.deviceId.slice(0, 8)})`}
                        </option>
                      ))}
                    </select>
                  );
                })()}
              </div>

              <div>
                <div className="mh-scene-group-title">定时关闭</div>

                <div
                  style={{
                    borderRadius: 18,
                    background: 'rgba(255, 255, 255, 0.055)',
                    border: '1px solid rgba(255, 255, 255, 0.07)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '16px 20px',
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: '#f7f4ee' }}>
                      上次定时
                      <Moon size={15} color="var(--mh-accent-soft)" />
                      <span style={{ fontVariantNumeric: 'tabular-nums', letterSpacing: '0.02em' }}>
                        {sleepTimer.active && sleepTimer.endsAtMs
                          ? formatCountdown(Math.max(0, sleepTimer.endsAtMs - nowTick))
                          : `${String(lastTimerMinutes).padStart(2, '0')}:00`}
                      </span>
                    </span>
                    <button
                      className={`mh-switch ${sleepTimer.active && sleepTimer.mode === 'minutes' ? 'is-on' : ''}`}
                      aria-label="定时关闭开关"
                      onClick={() =>
                        void setSleepTimer(
                          sleepTimer.active && sleepTimer.mode === 'minutes' ? 'off' : 'minutes',
                          lastTimerMinutes
                        )
                      }
                    />
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(6, 1fr)',
                      gap: 10,
                      padding: '4px 20px 18px',
                    }}
                  >
                    {[10, 20, 30, 45, 60, 90].map((m) => (
                      <button
                        key={m}
                        className="mh-timer-circle"
                        onClick={() => {
                          setLastTimerMinutes(m);
                          void setSleepTimer('minutes', m);
                        }}
                      >
                        {m}
                      </button>
                    ))}
                  </div>

                  <div style={{ height: 1, background: 'rgba(255, 255, 255, 0.08)' }} />

                  <button
                    style={{
                      width: '100%',
                      padding: '15px 20px',
                      border: 0,
                      background: 'transparent',
                      color: 'rgba(247, 244, 238, 0.86)',
                      fontSize: 14,
                      cursor: 'pointer',
                      textAlign: 'center',
                    }}
                    onClick={() => setShowCustomTimer((v) => !v)}
                  >
                    自定义
                  </button>

                  {showCustomTimer && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 20px 18px' }}>
                      <input
                        type="number"
                        min={1}
                        max={480}
                        value={customTimerMinutes}
                        onChange={(e) => setCustomTimerMinutes(e.target.value)}
                        style={{
                          flex: 1,
                          padding: '9px 12px',
                          borderRadius: 10,
                          border: '1px solid rgba(255,255,255,0.16)',
                          background: 'rgba(0,0,0,0.35)',
                          color: '#f5f5f7',
                          fontSize: 13,
                        }}
                      />
                      <span style={{ fontSize: 12.5, color: 'var(--mh-mist)' }}>分钟</span>
                      <button
                        className="mh-btn mh-btn-gold"
                        style={{ fontSize: 12, padding: '8px 16px' }}
                        onClick={() => {
                          const m = Math.max(1, Math.min(480, Math.round(Number(customTimerMinutes) || 0)));
                          setLastTimerMinutes(m);
                          void setSleepTimer('minutes', m);
                          setShowCustomTimer(false);
                        }}
                      >
                        开始
                      </button>
                    </div>
                  )}
                </div>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    marginTop: 16,
                    fontSize: 12.5,
                    color: 'rgba(247, 244, 238, 0.72)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={sleepTimer.active && sleepTimer.mode === 'end_of_track'}
                    onChange={(e) => void setSleepTimer(e.target.checked ? 'end_of_track' : 'off')}
                  />
                  播完整首歌再停止播放
                </label>
              </div>

              <div>
                <div className="mh-scene-group-title">高级播放引擎</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12.5 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={audio.gaplessEnabled}
                      onChange={(e) => void updateAudioSettings({ gaplessEnabled: e.target.checked })}
                    />
                    现场专辑 Gapless 0ms 真无缝衔接
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={audio.replayGainEnabled}
                      onChange={(e) => void updateAudioSettings({ replayGainEnabled: e.target.checked })}
                    />
                    EBU R128 跨平台响度标准化（目标 {audio.targetLufs} LUFS）
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                    <input
                      data-testid="toggle-automix-v2"
                      type="checkbox"
                      checked={audio.autoMixEnabled}
                      onChange={(e) => void updateAudioSettings({ autoMixEnabled: e.target.checked })}
                    />
                    AutoMix 2.0 真节拍智能过渡（Bass Swap / 踩点切 / 余韵托举）
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={audio.crossfadeEnabled}
                      onChange={(e) => void updateAudioSettings({ crossfadeEnabled: e.target.checked })}
                    />
                    非专辑队列平滑 Crossfade（{audio.crossfadeSec.toFixed(1)}s）
                  </label>
                  {(audio.crossfadeEnabled || audio.autoMixEnabled) && (
                    <input
                      className="mh-slider"
                      type="range"
                      min={1}
                      max={10}
                      step={0.5}
                      value={audio.crossfadeSec}
                      onChange={(e) => void updateAudioSettings({ crossfadeSec: Number(e.target.value) })}
                    />
                  )}
                </div>
              </div>

              {/* True-Sync v2.2 Syllable Sync Status, ±25ms Trim, Calibrator & On-Demand AI CTC Model */}
              <TrueSyncSettingsCard />

              {/* Sprint 2 (T2.1): Local FFmpeg & Optional ONNX Models Runtime Card (Desktop only) */}
              {capabilities.supportsFfmpegExport && (
              <div
                data-testid="analysis-runtime-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>端侧音频分析与可选 ONNX 模型</span>
                  <span style={{ fontSize: 10.5, color: 'var(--mh-accent-soft)' }}>
                    RSS {analysisStatus?.rssMb ?? 0} MB
                  </span>
                </div>
                <div
                  style={{
                    padding: '7px 9px',
                    borderRadius: 10,
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    fontSize: 11,
                    color: 'var(--mh-mist)',
                    lineHeight: 1.5,
                  }}
                >
                  <div>
                    本机 FFmpeg：
                    {analysisStatus?.ffmpegPath ? (
                      <span style={{ color: '#9ee8be' }}>
                        已就绪 ({analysisStatus.ffmpegVersion || 'OK'}
                        {analysisStatus.hasRubberband ? ' · librubberband 保速变调可用' : ''})
                      </span>
                    ) : (
                      <span>未探测到外部 FFmpeg（默认内置纯 TS + WebAudio 兜底）</span>
                    )}
                  </div>
                  <div style={{ fontSize: 10, opacity: 0.72 }}>
                    零打包合规隔离：仅运行时外部进程调用，绝不内置捆绑二进制
                  </div>
                </div>
                {analysisStatus?.models && analysisStatus.models.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {analysisStatus.models.map((m) => (
                      <div
                        key={m.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '6px 9px',
                          borderRadius: 9,
                          background: 'rgba(255,255,255,0.04)',
                          border: '1px solid rgba(255,255,255,0.08)',
                          fontSize: 11,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ color: '#fff', fontWeight: 500 }}>{m.name}</div>
                          <div style={{ fontSize: 10, color: 'var(--mh-mist)' }}>
                            {m.installed ? `已安装校验 (${m.sizeMb} MB)` : '可选导入 · 默认零模型开箱可用'}
                          </div>
                        </div>
                        {m.installed ? (
                          <button
                            className="mh-btn"
                            style={{ fontSize: 10.5, padding: '3px 8px', color: '#ff9fa8' }}
                            onClick={async () => {
                              const st = await window.meloharbor.analysisRemoveModel(m.id);
                              usePlayerStore.setState({ analysisStatus: st });
                              pushToast(`已清理可选模型 ${m.name}`, 'info');
                            }}
                          >
                            清理
                          </button>
                        ) : (
                          <button
                            className="mh-btn"
                            style={{ fontSize: 10.5, padding: '3px 8px' }}
                            onClick={async () => {
                              const r = await window.meloharbor.analysisVerifyOrInstallModel(m.id);
                              usePlayerStore.setState({ analysisStatus: r.status });
                              pushToast(r.message, r.ok ? 'success' : 'info');
                            }}
                          >
                            导入校验
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              )}

              {/* Sprint 2 (T2.4): Optional External MPV WASAPI Exclusive Hi-Fi Mode (Desktop only) */}
              {capabilities.supportsHiFiMpv && (
              <div
                data-testid="hifi-wasapi-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                    {capabilities.isMac
                      ? 'Hi-Fi CoreAudio 独占直通 (可选外部 MPV)'
                      : 'Hi-Fi WASAPI 独占直通 (可选外部 MPV)'}
                  </span>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    {capabilities.isMac && (
                      <button
                        type="button"
                        className="mh-btn mh-btn-ghost"
                        style={{ fontSize: 10.5, padding: '3px 8px' }}
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText('brew install ffmpeg mpv');
                            pushToast('已复制安装命令：brew install ffmpeg mpv', 'success');
                          } catch {
                            pushToast('请在终端运行：brew install ffmpeg mpv', 'info');
                          }
                        }}
                        title="复制 Homebrew 一键安装命令（Aurune 零捆绑外部二进制）"
                      >
                        <Copy size={11} /> 复制 brew 命令
                      </button>
                    )}
                    {window.meloharbor.pickExternalBinary && (
                      <button
                        type="button"
                        className="mh-btn mh-btn-ghost"
                        style={{ fontSize: 10.5, padding: '3px 8px' }}
                        onClick={async () => {
                          try {
                            const picked = await window.meloharbor.pickExternalBinary?.('mpv');
                            if (picked) {
                              const st = await probeHiFiMpv();
                              pushToast(
                                st.available ? `已验证并载入 MPV (${st.mpvVersion || 'OK'})` : '未检测到有效 mpv 可执行文件',
                                st.available ? 'success' : 'warn'
                              );
                            }
                          } catch (err) {
                            pushToast(err instanceof Error ? err.message : '选择 mpv 失败', 'warn');
                          }
                        }}
                      >
                        指定路径
                      </button>
                    )}
                    <button
                      data-testid="btn-probe-mpv"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 10.5, padding: '3px 8px' }}
                      onClick={async () => {
                        const st = await probeHiFiMpv();
                        pushToast(
                          st.available
                            ? `已探测到外部 MPV (${st.mpvVersion || 'OK'})`
                            : st.lastError || (capabilities.isMac ? '未探测到本机 mpv' : '未探测到 mpv.exe'),
                          st.available ? 'success' : 'info'
                        );
                      }}
                    >
                      探测本机 MPV
                    </button>
                  </div>
                </div>
                <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    data-testid="toggle-hifi-wasapi"
                    type="checkbox"
                    checked={Boolean((audio.hifi ?? DEFAULT_APP_SETTINGS.audio.hifi!).enabled)}
                    onChange={(e) => void toggleHiFiMode(e.target.checked)}
                  />
                  {capabilities.isMac
                    ? '启用 CoreAudio 独占直通（Hog Mode · 自动匹配 DAC 物理采样率）'
                    : '启用 WASAPI Exclusive 位精确直通（绕过系统混音器）'}
                </label>
                <div style={{ fontSize: 10.5, color: 'var(--mh-mist)', lineHeight: 1.45 }}>
                  状态：
                  {hifiStatus?.available
                    ? `已就绪 (${hifiStatus.mpvVersion || 'mpv'})`
                    : capabilities.isMac
                      ? '未检测到本机 mpv（可在终端运行 brew install ffmpeg mpv；默认使用内置 WebAudio 引擎）'
                      : '未检测到本机 mpv.exe（默认使用内置 WebAudio 引擎）'}
                  。提示：开启独占直通时，WebAudio 10 段 EQ、分轨人声分离与港湾声景混响将自动旁路以保证母带原样输出。
                </div>
              </div>
              )}
            </>
          )}

          {/* TAB 3: DESKTOP & AI */}
          {tab === 'system' && (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="mh-scene-group-title">
                  {isAndroidRuntime
                    ? '安卓端窗口与悬浮体验'
                    : isWebRuntime
                      ? '网页端窗口与小窗体验'
                      : capabilities.isMac
                        ? 'macOS 桌面生态'
                        : 'Windows 桌面生态'}
                </div>

                {capabilities.supportsMenuBarLyrics && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 4 }}>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>顶部菜单栏歌词（刘海屏安全档位）</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                      {(
                        [
                          { id: 'off', label: '关闭' },
                          { id: 'compact', label: '紧凑 8 字' },
                          { id: 'standard', label: '标准 14 字' },
                          { id: 'wide', label: '宽屏 24 字' },
                        ] as const
                      ).map((opt) => {
                        const active = (desktop.macMenuBarLyricsMode ?? 'off') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            className={`mh-btn ${active ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                            style={{ fontSize: 11, padding: '5px 6px' }}
                            onClick={async () => {
                              await window.meloharbor.systemSetMacMenuBarLyricsMode?.(opt.id);
                              await updateDesktopSettings({ macMenuBarLyricsMode: opt.id });
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {capabilities.supportsTaskbarWidget && (
                  <SwitchRow
                    testId="toggle-taskbar-widget"
                    title="任务栏歌词"
                    desc="在屏幕下方任务栏显示滚动歌词小部件"
                    on={Boolean(desktop.taskbarWidgetEnabled)}
                    onToggle={() =>
                      void updateDesktopSettings({ taskbarWidgetEnabled: !desktop.taskbarWidgetEnabled })
                    }
                  />
                )}
                {(capabilities.supportsNativeLyricsWindow || capabilities.supportsDocumentPiP || capabilities.supportsFloatingLyrics) && (
                  <SwitchRow
                    testId="toggle-desktop-lyrics"
                    title={
                      isAndroidRuntime
                        ? '系统级悬浮穿透歌词'
                        : isWebRuntime
                          ? '置顶悬浮画中画歌词'
                          : '桌面悬浮歌词'
                    }
                    desc={
                      isAndroidRuntime
                        ? '基于 Android SYSTEM_ALERT_WINDOW 在桌面或其他应用上方显示双语悬浮歌词'
                        : isWebRuntime
                          ? '基于 Chrome/Edge Document PiP 在桌面任意窗口上方置顶显示双语歌词'
                          : '在桌面上显示独立的悬浮歌词窗口'
                    }
                    on={desktopLyricsOpen}
                    onToggle={() => void toggleDesktopLyrics()}
                  />
                )}
                {(capabilities.supportsNativeLyricsWindow || capabilities.supportsFloatingLyrics) && (
                  <SwitchRow
                    testId="toggle-desktop-lyrics-lock"
                    title="悬浮歌词锁定穿透"
                    desc="锁定后触摸/鼠标可完全穿透，不影响刷其他应用"
                    on={desktopLyricsLocked}
                    onToggle={() => void toggleDesktopLyricsLock()}
                  />
                )}
                {(capabilities.supportsNativeLyricsWindow || capabilities.supportsDocumentPiP) && (
                  <SwitchRow
                    testId="toggle-mini-capsule"
                    title={isWebRuntime ? '置顶迷你胶囊窗 (PiP)' : '迷你悬浮胶囊窗'}
                    desc={
                      isWebRuntime
                        ? '基于浏览器 Document PiP 的独立置顶迷你播放控制条'
                        : '收起为超窄胶囊条，常驻桌面角落'
                    }
                    on={miniCapsuleOpen}
                    onToggle={() => void toggleMiniCapsule()}
                  />
                )}
                <SwitchRow
                  testId="toggle-perf-hud"
                  title="性能诊断浮层"
                  desc="实时显示 FPS、帧耗时与内存占用"
                  on={perfHudOpen}
                  onToggle={() => setPerfHudOpen(!perfHudOpen)}
                />

                {capabilities.supportsNativeLyricsWindow && (
                  <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
                    <span style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>桌面悬浮歌词字号</span>
                      <span>{desktop.desktopLyricsFontSize}px</span>
                    </span>
                    <input
                      data-testid="desktop-lyric-size-slider"
                      className="mh-slider"
                      type="range"
                      min={22}
                      max={76}
                      step={2}
                      value={desktop.desktopLyricsFontSize}
                      onChange={(e) =>
                        void updateDesktopSettings({ desktopLyricsFontSize: Number(e.target.value) })
                      }
                    />
                  </label>
                )}

                {!isWebRuntime && !isAndroidRuntime && (
                  <>
                    {capabilities.isMac ? (
                      <SwitchRow
                        title="关闭窗口常驻顶部菜单栏"
                        desc="点击红色关闭按钮时隐藏窗口并继续在后台播放（按 ⌘Q 彻底退出）"
                        on={true}
                        onToggle={() => {
                          void updateDesktopSettings({ closeToTray: true });
                          pushToast('遵循 macOS 原生规范：关闭主窗口将隐藏至菜单栏继续播放，如需彻底退出请按 ⌘Q', 'info');
                        }}
                      />
                    ) : (
                      <div
                        data-testid="close-behavior-selector"
                        style={{
                          padding: '10px 12px',
                          borderRadius: 12,
                          background: 'rgba(255, 255, 255, 0.04)',
                          border: '1px solid rgba(255, 255, 255, 0.09)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <div>
                          <div style={{ fontSize: 12.5, fontWeight: 600, color: '#f5f5f7' }}>
                            关闭主窗口时
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--mh-mist)', marginTop: 2 }}>
                            默认退出到系统托盘继续后台播放，可在托盘右键菜单彻底退出
                          </div>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                          <button
                            type="button"
                            data-testid="close-behavior-tray"
                            className={`mh-btn ${(desktop.closeBehavior ? desktop.closeBehavior === 'tray' : desktop.closeToTray !== false) ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                            style={{ fontSize: 12, padding: '7px 10px' }}
                            onClick={() => {
                              void updateDesktopSettings({ closeToTray: true, closeBehavior: 'tray' });
                              pushToast('关闭窗口将退出到系统托盘（后台继续播放）', 'info');
                            }}
                          >
                            退出到托盘（默认）
                          </button>
                          <button
                            type="button"
                            data-testid="close-behavior-quit"
                            className={`mh-btn ${(desktop.closeBehavior ? desktop.closeBehavior === 'quit' : desktop.closeToTray === false) ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                            style={{ fontSize: 12, padding: '7px 10px' }}
                            onClick={() => {
                              void updateDesktopSettings({ closeToTray: false, closeBehavior: 'quit' });
                              pushToast('关闭窗口将直接退出程序', 'info');
                            }}
                          >
                            直接退出程序
                          </button>
                        </div>
                      </div>
                    )}
                    {capabilities.supportsLoginItem && (
                      <SwitchRow
                        title="开机自动启动（系统登录项）"
                        desc="通过苹果原生 SMAppService 注册，随时可在系统设置中取消"
                        on={Boolean(desktop.launchAtLogin)}
                        onToggle={async () => {
                          const next = !desktop.launchAtLogin;
                          const res = await window.meloharbor.systemSetLaunchAtLogin?.(next);
                          const applied = res ? res.enabled : next;
                          await updateDesktopSettings({ launchAtLogin: applied });
                          if (res && applied !== next) {
                            pushToast(
                              '系统未能修改登录项，请确认 Aurune.app 位于「应用程序」并在「系统设置 → 通用 → 登录项」中允许',
                              'warn'
                            );
                          }
                        }}
                      />
                    )}
                    <SwitchRow
                      title="全局媒体键与快捷键"
                      desc={capabilities.isMac ? '支持 F7–F9 媒体键 · ⌥⌘L 切换桌面歌词锁定' : 'Ctrl+Alt+L 切换歌词 · Ctrl+Alt+W 切壁纸'}
                      on={desktop.globalHotkeysEnabled}
                      onToggle={() =>
                        void updateDesktopSettings({ globalHotkeysEnabled: !desktop.globalHotkeysEnabled })
                      }
                    />
                  </>
                )}
                <SwitchRow
                  testId="toggle-pause-on-disconnect"
                  title="拔出耳机 / 断开蓝牙时自动暂停"
                  desc="音频输出设备断开切回扬声器时立即暂停播放，防止意外公放"
                  on={desktop.pauseOnAudioDeviceDisconnect !== false}
                  onToggle={() =>
                    void updateDesktopSettings({
                      pauseOnAudioDeviceDisconnect: desktop.pauseOnAudioDeviceDisconnect === false,
                    })
                  }
                />
                {!isWebRuntime && !isAndroidRuntime && (
                  <div
                    data-testid="desktop-data-security-actions"
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 6,
                      paddingTop: 6,
                      borderTop: '1px solid rgba(255,255,255,0.1)',
                    }}
                  >
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11.5, padding: '5px 10px' }}
                      onClick={async () => {
                        const res = await window.meloharbor.systemClearCache?.();
                        if (res) pushToast(res.message, res.ok ? 'success' : 'warn');
                      }}
                    >
                      <Trash2 size={12} /> 清理缓存
                    </button>
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11.5, padding: '5px 10px' }}
                      onClick={async () => {
                        const res = await window.meloharbor.systemBackupDatabase?.();
                        if (res && res.message) pushToast(res.message, res.ok ? 'success' : 'info');
                      }}
                    >
                      <Download size={12} /> 导出数据备份
                    </button>
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11.5, padding: '5px 10px', color: '#ffb4a8' }}
                      onClick={async () => {
                        await usePlayerStore.getState().logoutAllAccounts();
                      }}
                    >
                      <Shield size={12} /> 注销全部账号并清除凭据
                    </button>
                  </div>
                )}
                <SwitchRow
                  title="优先本地无损"
                  desc="在线曲目自动匹配本地 FLAC/WAV 母带文件"
                  on={desktop.preferredLocalLossless}
                  onToggle={() =>
                    void updateDesktopSettings({ preferredLocalLossless: !desktop.preferredLocalLossless })
                  }
                />
                <SwitchRow
                  testId="toggle-weather-location"
                  title="允许自动获取位置信息（天气定位）"
                  desc="默认关闭（不联网获取 IP 位置）；开启后通过公开天气接口自动显示本地天气，也可在下方或主页手动指定国家/省州/城市"
                  on={Boolean(desktop.weatherLocationEnabled)}
                  onToggle={() => {
                    const next = !desktop.weatherLocationEnabled;
                    void updateDesktopSettings({ weatherLocationEnabled: next });
                    pushToast(
                      next ? '已开启位置定位（天气小组件将自动获取所在城市天气）' : '已关闭位置定位（仅在手动填写城市时查询天气）',
                      'info'
                    );
                  }}
                />
                <WeatherLocationSettingsCard />
                {capabilities.supportsProviders &&
                  hasActiveMeloModCapability(meloMods, meloModSafeMode, 'vip_cross_source_fallback') && (
                  <SwitchRow
                    testId="toggle-cross-source-fallback"
                    title="跨平台补全完整版（外置 Mod）"
                    desc="试听/无版权时自动匹配本地无损、NAS 或其他已登录平台完整版"
                    on={desktop.crossSourceFallbackEnabled !== false}
                    onToggle={() =>
                      void updateDesktopSettings({
                        crossSourceFallbackEnabled: desktop.crossSourceFallbackEnabled === false,
                      })
                    }
                  />
                )}
              </div>

              {!isWebRuntime && !isAndroidRuntime && (
              <div>
                <div className="mh-scene-group-title">性能与渲染</div>
                <SwitchRow
                  testId="toggle-gpu-acceleration"
                  title="GPU 硬件加速"
                  desc={
                    gpuAdapter
                      ? `当前显卡：${gpuAdapter} · 关闭后改用 CPU 软件渲染，需重启生效`
                      : '关闭后改用 CPU 软件渲染，需重启生效'
                  }
                  on={gpuAccel}
                  onToggle={() => {
                    const next = !gpuAccel;
                    setGpuAccel(next);
                    void window.meloharbor.setGpuAcceleration(next);
                    pushToast(next ? '已开启 GPU 硬件加速，重启后生效' : '已关闭 GPU 硬件加速，重启后生效', 'info');
                  }}
                />
                <button
                  className="mh-btn"
                  style={{ fontSize: 12, alignSelf: 'flex-start', marginTop: 2 }}
                  onClick={() => void window.meloharbor.relaunchApp()}
                >
                  <RefreshCw size={13} /> 立即重启应用以应用显卡设置
                </button>
              </div>
              )}

              {/* T3.1 Windows Dynamic Lyrics Wallpaper Mode (Desktop Win10/11 only) */}
              {capabilities.supportsWinWallpaper && (
              <div
                data-testid="wallpaper-mode-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 9,
                }}
              >
                <MicroGuideCard guideKey="wallpaper_mode" compact />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Monitor size={14} color="#e6c37a" />
                    Windows 动态歌词壁纸模式
                  </div>
                  <span
                    style={{
                      fontSize: 10,
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: wallpaperStatus?.koffiLoaded
                        ? 'rgba(142, 240, 184, 0.14)'
                        : 'rgba(255, 255, 255, 0.08)',
                      color: wallpaperStatus?.koffiLoaded ? '#8ef0b8' : 'var(--mh-mist)',
                    }}
                  >
                    {wallpaperStatus?.koffiLoaded
                      ? `koffi v${wallpaperStatus.koffiVersion || '3.4'} 就绪`
                      : '安全降级'}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--mh-mist)', lineHeight: 1.45 }}>
                  兼容 Win10 全版本 &amp; Win11 21H2–24H2+ 双架构 WorkerW 探针 · 零重启原位挂载 · 退出快捷键{' '}
                  <code>Ctrl+Alt+W</code> 或托盘右键。
                </div>

                {/* Multi-Monitor Visual Topology Selector */}
                {wallpaperDisplays.length > 0 && (
                  <div
                    data-testid="wallpaper-display-topology"
                    style={{
                      display: 'flex',
                      gap: 7,
                      flexWrap: 'wrap',
                      padding: 8,
                      borderRadius: 12,
                      background: 'rgba(0,0,0,0.34)',
                      border: '1px solid rgba(255,255,255,0.1)',
                    }}
                  >
                    {wallpaperDisplays.map((disp) => {
                      const selectedId =
                        desktop.wallpaper?.displayId ??
                        wallpaperDisplays.find((d) => d.isPrimary)?.id ??
                        disp.id;
                      const isSel = selectedId === disp.id;
                      return (
                        <button
                          key={disp.id}
                          data-testid={`wallpaper-display-${disp.id}`}
                          className={`mh-btn ${isSel ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                          style={{
                            flex: '1 1 120px',
                            flexDirection: 'column',
                            alignItems: 'flex-start',
                            padding: '7px 10px',
                            gap: 2,
                          }}
                          onClick={() =>
                            void updateDesktopSettings({
                              wallpaper: {
                                displayId: disp.id,
                                interactiveMouse: desktop.wallpaper?.interactiveMouse ?? true,
                                pauseOnFullscreen: desktop.wallpaper?.pauseOnFullscreen ?? true,
                                confirmedFirstWarning:
                                  desktop.wallpaper?.confirmedFirstWarning ?? false,
                              },
                            })
                          }
                        >
                          <span style={{ fontSize: 11, fontWeight: 600 }}>
                            {disp.label} {disp.isPrimary ? '(主屏)' : ''}
                          </span>
                          <span style={{ fontSize: 10, opacity: 0.72 }}>
                            {disp.physicalBounds.width}×{disp.physicalBounds.height} · DPI{' '}
                            {Math.round(disp.scaleFactor * 100)}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={desktop.wallpaper?.interactiveMouse !== false}
                    onChange={(e) =>
                      void updateDesktopSettings({
                        wallpaper: {
                          displayId: desktop.wallpaper?.displayId ?? null,
                          interactiveMouse: e.target.checked,
                          pauseOnFullscreen: desktop.wallpaper?.pauseOnFullscreen ?? true,
                          confirmedFirstWarning: desktop.wallpaper?.confirmedFirstWarning ?? false,
                        },
                      })
                    }
                  />
                  裸桌面鼠标星波涟漪互动（不拦截图标与右键）
                </label>
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={desktop.wallpaper?.pauseOnFullscreen !== false}
                    onChange={(e) =>
                      void updateDesktopSettings({
                        wallpaper: {
                          displayId: desktop.wallpaper?.displayId ?? null,
                          interactiveMouse: desktop.wallpaper?.interactiveMouse ?? true,
                          pauseOnFullscreen: e.target.checked,
                          confirmedFirstWarning: desktop.wallpaper?.confirmedFirstWarning ?? false,
                        },
                      })
                    }
                  />
                  全屏游戏 / 视频遮挡自动停帧（GPU 占用归零）
                </label>

                <button
                  data-testid="wallpaper-toggle-btn"
                  className={`mh-btn ${wallpaperStatus?.active ? 'mh-btn-active' : 'mh-btn-gold'}`}
                  style={{ fontSize: 12 }}
                  disabled={!wallpaperStatus?.supported}
                  onClick={() => void toggleWallpaperMode()}
                >
                  <Monitor size={13} />
                  {wallpaperStatus?.active
                    ? '退出动态歌词壁纸模式（恢复普通窗口）'
                    : '设为 Windows 动态歌词壁纸'}
                </button>
              </div>
              )}

              {/* T3.3 Open Stage Gateway (OBS Transparent Source + LAN Mobile Remote + AI Copilot 3.0) */}
              {!isWebRuntime && !isAndroidRuntime && (
              <div
                data-testid="stage-gateway-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 9,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Radio size={14} color="#e6c37a" />
                    Stage 开放网关（OBS &amp; 手机遥控）
                  </div>
                  <span
                    style={{
                      fontSize: 10,
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: stageGatewayStatus?.running
                        ? 'rgba(142, 240, 184, 0.14)'
                        : 'rgba(255, 255, 255, 0.08)',
                      color: stageGatewayStatus?.running ? '#8ef0b8' : 'var(--mh-mist)',
                    }}
                  >
                    {stageGatewayStatus?.running
                      ? `运行中 :${stageGatewayStatus.port}`
                      : '已关闭（默认安全）'}
                  </span>
                </div>

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    data-testid="toggle-stage-gateway"
                    type="checkbox"
                    checked={Boolean(stageGatewayStatus?.running)}
                    onChange={(e) => void configureStageGateway({ enabled: e.target.checked })}
                  />
                  启用 Stage 开放网关（默认仅监听 127.0.0.1 本机 OBS）
                </label>

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    data-testid="toggle-stage-lan"
                    type="checkbox"
                    checked={Boolean(desktop.stageGateway?.allowLanRemote)}
                    onChange={(e) =>
                      void configureStageGateway({
                        enabled: true,
                        allowLanRemote: e.target.checked,
                      })
                    }
                  />
                  <Smartphone size={12} color="#e6c37a" />
                  允许局域网手机扫码遥控（联动 AI 副驾 3.0）
                </label>

                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={desktop.stageGateway?.autoEcoOnObsConnect !== false}
                    onChange={(e) =>
                      void configureStageGateway({ autoEcoOnObsConnect: e.target.checked })
                    }
                  />
                  检测到 OBS 活跃连接时主窗自动省电降帧
                </label>

                {stageGatewayStatus?.running && (
                  <div
                    style={{
                      padding: 10,
                      borderRadius: 12,
                      background: 'rgba(0,0,0,0.36)',
                      border: '1px solid rgba(230,195,122,0.28)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <div style={{ fontSize: 11, color: 'var(--mh-mist)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        OBS 透明源：<code>{stageGatewayStatus.obsTransparentUrl}</code>
                      </div>
                      <button
                        data-testid="copy-obs-url-btn"
                        className="mh-btn mh-btn-ghost"
                        style={{ fontSize: 11, padding: '3px 8px', flexShrink: 0 }}
                        onClick={() => {
                          void navigator.clipboard.writeText(stageGatewayStatus.obsTransparentUrl);
                          pushToast('已复制 OBS 透明歌词源 URL', 'success');
                        }}
                      >
                        <Copy size={11} /> 复制
                      </button>
                    </div>

                    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                      {stageGatewayStatus.qrDataUrl && (
                        <img
                          data-testid="stage-gateway-qr"
                          src={stageGatewayStatus.qrDataUrl}
                          alt="手机遥控连接二维码"
                          style={{
                            width: 96,
                            height: 96,
                            borderRadius: 10,
                            border: '2px solid rgba(230,195,122,0.45)',
                            background: '#fffdf8',
                            flexShrink: 0,
                          }}
                        />
                      )}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 11, color: 'var(--mh-mist)' }}>6 位动态配对码（Bearer 鉴权）</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span
                            data-testid="stage-gateway-code"
                            style={{
                              fontSize: 18,
                              fontWeight: 700,
                              letterSpacing: '0.18em',
                              color: '#f8e3b0',
                            }}
                          >
                            {stageGatewayStatus.pairingCode}
                          </span>
                          <button
                            data-testid="rotate-stage-code-btn"
                            className="mh-btn mh-btn-ghost"
                            style={{ fontSize: 11, padding: '3px 7px' }}
                            title="轮换配对码并踢出旧令牌"
                            onClick={() => void rotateStageGatewayCode()}
                          >
                            <RefreshCw size={11} /> 刷新
                          </button>
                        </div>
                        <div style={{ fontSize: 10, color: 'rgba(240,234,224,0.68)', wordBreak: 'break-all' }}>
                          {stageGatewayStatus.remoteLanUrl || stageGatewayStatus.remoteLocalUrl}
                        </div>
                        <div style={{ fontSize: 10, color: '#8ef0b8' }}>
                          在线客户端：OBS {stageGatewayStatus.obsClientCount} · 手机遥控{' '}
                          {stageGatewayStatus.remoteClientCount}
                          {stageGatewayStatus.tlsEnabled ? ' · HTTPS/WSS TLS 加密' : ' · 本机回环 + Token 鉴权'}
                        </div>
                        {stageGatewayStatus.tlsEnabled && stageGatewayStatus.tlsFingerprint && (
                          <div style={{ fontSize: 9.5, color: 'rgba(235,228,214,0.56)', wordBreak: 'break-all' }}>
                            TLS SHA-256 指纹：{stageGatewayStatus.tlsFingerprint.slice(0, 35)}…
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
              )}

              <div
                ref={aiConfigSectionRef}
                data-testid="me-ai-config-section"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  padding: highlightAiConfig ? '12px 12px 12px' : '12px 0 0',
                  borderRadius: highlightAiConfig ? 12 : 0,
                  background: highlightAiConfig ? 'rgba(var(--mh-accent-rgb), 0.11)' : 'transparent',
                  boxShadow: highlightAiConfig ? '0 0 0 1px rgba(var(--mh-accent-rgb), 0.45)' : 'none',
                  transition: 'background 300ms ease, box-shadow 300ms ease, padding 200ms ease',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  <Cpu size={13} style={{ verticalAlign: -2, marginRight: 5, color: '#ffffff' }} />
                  AI 听歌副驾 3.0 引擎配置
                </div>
                <select
                  value={ai.mode}
                  onChange={async (e) => {
                    const nextAi = await window.meloharbor.aiUpdateConfig({
                      mode: e.target.value as typeof ai.mode,
                    });
                    usePlayerStore.setState((s) => ({ settings: { ...s.settings, ai: nextAi } }));
                  }}
                  style={{
                    width: '100%',
                    padding: '7px 10px',
                    borderRadius: 10,
                    background: 'rgba(24,24,26,0.72)',
                    color: '#f5f5f7',
                    border: '1px solid rgba(255,255,255,0.16)',
                    fontSize: 12,
                  }}
                >
                  <option value="offline_rules">纯离线中文声学规则引擎（零网络 · 毫秒级）</option>
                  <option value="ollama">本地 Ollama（断网自动回退声学规则）</option>
                  <option value="openai_compatible">自定义 OpenAI 兼容 API（Gemini / DeepSeek 等）</option>
                </select>

                {ai.mode !== 'offline_rules' && (
                  <>
                    <input
                      value={aiBaseUrl}
                      onChange={(e) => setAiBaseUrl(e.target.value)}
                      placeholder="API Base URL (如 http://127.0.0.1:11434/v1)"
                      style={{ padding: 7, borderRadius: 10, background: 'rgba(24,24,26,0.58)', border: '1px solid rgba(255,255,255,0.16)', color: '#fff', fontSize: 12 }}
                    />
                    <input
                      value={aiModel}
                      onChange={(e) => setAiModel(e.target.value)}
                      placeholder="模型名称 (如 qwen2.5:7b / gemini-2.5-flash)"
                      style={{ padding: 7, borderRadius: 10, background: 'rgba(24,24,26,0.58)', border: '1px solid rgba(255,255,255,0.16)', color: '#fff', fontSize: 12 }}
                    />
                    {ai.mode === 'openai_compatible' && (
                      <input
                        ref={aiApiKeyInputRef}
                        data-testid="me-ai-apikey-input"
                        type="password"
                        value={aiApiKeyInput}
                        onChange={(e) => setAiApiKeyInput(e.target.value)}
                        placeholder={
                          ai.hasApiKey
                            ? `已安全加密存储至 ${capabilities.isAndroid ? 'Android Keystore' : capabilities.isMac ? 'macOS Keychain' : 'DPAPI'}（留空保持不变）`
                            : `输入 API Key（${capabilities.isAndroid ? 'Android Keystore' : capabilities.isMac ? 'macOS Keychain' : 'DPAPI'} 加密存储）`
                        }
                        style={{ padding: 7, borderRadius: 10, background: 'rgba(24,24,26,0.58)', border: '1px solid rgba(255,255,255,0.16)', color: '#fff', fontSize: 12 }}
                      />
                    )}
                    <button
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 12 }}
                      onClick={async () => {
                        if (aiApiKeyInput.trim()) {
                          await window.meloharbor.aiSetApiKey(aiApiKeyInput.trim());
                          setAiApiKeyInput('');
                        }
                        const updatedAi = await window.meloharbor.aiUpdateConfig({
                          baseUrl: aiBaseUrl.trim(),
                          model: aiModel.trim(),
                        });
                        usePlayerStore.setState((s) => ({ settings: { ...s.settings, ai: updatedAi } }));
                        pushToast('AI 引擎配置已安全保存', 'success');
                      }}
                    >
                      保存 AI 配置
                    </button>
                  </>
                )}
              </div>

              {/* E8.3 256-Bucket XOR Merkle Optional Cloud Sync (Strictly Zero Credentials) */}
              <div
                data-testid="sync-settings-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Cloud size={14} color="var(--mh-accent)" /> 256 桶 Merkle 可选云同步
                  </div>
                  <span style={{ fontSize: 10, color: syncStatus?.e2eeEnabled ? '#8ef0b8' : 'var(--mh-mist)' }}>
                    {syncStatus?.e2eeEnabled ? '🔒 E2EE 端到端加密' : 'HTTPS 传输'}
                    {syncStatus ? ` · ${syncStatus.localRecordCount} 条` : ''}
                  </span>
                </div>
                <div
                  style={{
                    fontSize: 10.5,
                    color: 'var(--mh-mist)',
                    lineHeight: 1.5,
                    padding: '7px 9px',
                    borderRadius: 9,
                    background: 'rgba(255,255,255,0.04)',
                    border: '1px solid rgba(255,255,255,0.09)',
                  }}
                >
                  <div>
                    <strong style={{ color: '#fff' }}>强制 HTTPS 传输</strong>（拒绝明文 HTTP，防窃听私密笔记与令牌）。
                  </div>
                  <div>
                    <strong style={{ color: '#fff' }}>服务端可读数据说明：</strong>
                    {syncStatus?.e2eeEnabled ? (
                      <span style={{ color: '#8ef0b8' }}>
                        已开启客户端 AES-256-GCM 端到端加密——笔记正文、歌词摘录、自建歌单与主题均在本机加密后再上传，同步服务端仅存密文，无法读取正文。
                      </span>
                    ) : (
                      <span>
                        未设置加密口令时，同步服务将以 JSON 存储并<strong>可读取</strong>您上传的歌曲笔记正文、歌词摘录、自建歌单名、AI 词境主题与视觉/歌词偏好（绝不上传音乐平台 Cookie/密码或本地路径）。如需服务端零可读，请在下方设置端到端加密口令。
                      </span>
                    )}
                  </div>
                </div>
                <input
                  data-testid="sync-endpoint-input"
                  value={syncEndpoint}
                  onChange={(e) => setSyncEndpoint(e.target.value)}
                  placeholder="同步端点 URL（强制 https://，如 https://sync.example.com）"
                  style={{
                    padding: 7,
                    borderRadius: 10,
                    background: 'rgba(24,24,26,0.58)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    color: '#fff',
                    fontSize: 12,
                  }}
                />
                <input
                  type="password"
                  value={syncTokenInput}
                  onChange={(e) => setSyncTokenInput(e.target.value)}
                  placeholder={
                    syncStatus?.hasAuthToken
                      ? 'Bearer Token 已加密存储（留空不变）'
                      : `可选 Bearer Token（${capabilities.isAndroid ? 'Android Keystore' : capabilities.isMac ? 'macOS Keychain' : 'DPAPI'} 加密）`
                  }
                  style={{
                    padding: 7,
                    borderRadius: 10,
                    background: 'rgba(24,24,26,0.58)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    color: '#fff',
                    fontSize: 12,
                  }}
                />
                <input
                  data-testid="sync-e2ee-input"
                  type="password"
                  value={syncE2eeInput}
                  onChange={(e) => setSyncE2eeInput(e.target.value)}
                  placeholder={
                    syncStatus?.e2eeEnabled
                      ? '端到端加密口令已配置（留空保持不变，多端须一致）'
                      : '推荐：设置端到端加密口令（AES-256-GCM 本机加密后再上传）'
                  }
                  style={{
                    padding: 7,
                    borderRadius: 10,
                    background: 'rgba(24,24,26,0.58)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    color: '#fff',
                    fontSize: 12,
                  }}
                />
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    className="mh-btn"
                    style={{ flex: 1, fontSize: 11.5 }}
                    disabled={syncBusy}
                    onClick={async () => {
                      const trimmedUrl = syncEndpoint.trim();
                      if (trimmedUrl && !/^https:\/\//i.test(trimmedUrl)) {
                        pushToast('云同步强制要求 https:// 加密地址，已拦截明文 HTTP', 'warn');
                        return;
                      }
                      setSyncBusy(true);
                      try {
                        await window.meloharbor.syncConfigure({
                          enabled: Boolean(trimmedUrl),
                          endpointUrl: trimmedUrl,
                          ...(syncTokenInput.trim() ? { authToken: syncTokenInput.trim() } : {}),
                          ...(syncE2eeInput.trim() ? { e2eePassphrase: syncE2eeInput.trim() } : {}),
                        });
                        setSyncTokenInput('');
                        setSyncE2eeInput('');
                        await refreshSyncStatus();
                        pushToast('云同步端点配置已安全保存', 'success');
                      } catch (err) {
                        pushToast(err instanceof Error ? err.message : '保存同步配置失败', 'warn');
                      } finally {
                        setSyncBusy(false);
                      }
                    }}
                  >
                    保存同步配置
                  </button>
                  <button
                    data-testid="sync-run-now-btn"
                    className="mh-btn mh-btn-gold"
                    style={{ flex: 1, fontSize: 11.5 }}
                    disabled={syncBusy}
                    onClick={async () => {
                      setSyncBusy(true);
                      try {
                        const res = await window.meloharbor.syncRunNow();
                        await refreshSyncStatus();
                        pushToast(
                          res.ok
                            ? `256 桶同步完成：差异桶 ${res.divergentBuckets} · 推 ${res.pushed} / 拉 ${res.pulled}`
                            : res.error || '同步失败',
                          res.ok ? 'success' : 'warn'
                        );
                      } finally {
                        setSyncBusy(false);
                      }
                    }}
                  >
                    <RefreshCw size={12} /> 立即同步
                  </button>
                </div>
                {syncStatus?.lastResult && (
                  <div style={{ fontSize: 10.5, color: 'var(--mh-accent-soft)' }}>{syncStatus.lastResult}</div>
                )}
              </div>

              {/* E8.4 MeloMod Lightweight Visual Theme Sandbox */}
              <div
                data-testid="melomod-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Layers size={14} color="var(--mh-accent)" /> Aurune 开放 Mod 插件中心
                  </div>
                  <span
                    style={{
                      fontSize: 10,
                      padding: '2px 7px',
                      borderRadius: 99,
                      background: meloModSafeMode ? 'rgba(241, 165, 118, 0.2)' : 'rgba(142, 240, 184, 0.14)',
                      color: meloModSafeMode ? '#f5be95' : '#8ef0b8',
                    }}
                  >
                    {meloModSafeMode ? '安全模式已启用' : `已装 ${meloMods.length} 个`}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--mh-mist)', lineHeight: 1.45 }}>
                  开放 <strong>Aurune Mod Framework v2</strong> 插件沙箱（兼容 <code>.aurunemod</code> 与 <code>.melomod.json</code>）：支持视觉主题、Liquid Glass 小组件、AAE-2 声学预设、歌词/数据源与自动化扩展，Web Worker 隔离运行并严格校验权限白名单。
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    data-testid="melomod-import-btn"
                    className="mh-btn mh-btn-gold"
                    style={{ flex: 1, fontSize: 11.5 }}
                    onClick={async () => {
                      await inspectAndPromptModFile();
                    }}
                  >
                    <Upload size={12} /> 导入 Mod (.aurunemod / .melomod.json)
                  </button>
                  <button
                    data-testid="melomod-safemode-toggle"
                    className={`mh-btn ${meloModSafeMode ? 'mh-btn-active' : ''}`}
                    style={{ fontSize: 11.5 }}
                    onClick={async () => {
                      await window.meloharbor.meloModSetSafeMode(!meloModSafeMode);
                      await refreshMeloMods();
                      pushToast(
                        !meloModSafeMode
                          ? '已开启 Mod 安全模式（瞬间熔断并停止所有沙箱与扩展插件）'
                          : '已关闭安全模式，恢复加载已启用的 Mod 插件',
                        'info'
                      );
                    }}
                  >
                    <Shield size={12} /> 安全模式：{meloModSafeMode ? '开' : '关'}
                  </button>
                </div>
                {meloMods.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {meloMods.map((mod) => {
                      const isFeature = mod.manifest.kind === 'feature_mod';
                      const isUniversal = mod.manifest.schemaVersion === 2;
                      const rt = modSnapshot.statuses[mod.id];
                      const bridgeSt = bridgeStatuses[mod.id];
                      const catTags =
                        mod.manifest.categories && mod.manifest.categories.length > 0
                          ? mod.manifest.categories.map((c) => AURUNE_MOD_CATEGORY_LABELS[c] || c)
                          : (mod.manifest.capabilities ?? ['stage_theme']).map(
                              (c) => MELO_MOD_CAPABILITY_LABELS[c] || c
                            );
                      const settingsFields = mod.manifest.settingsSchema ?? [];
                      const isExpanded = Boolean(expandedModIds[mod.id]);
                      const toggleModExpanded = () => {
                        if (isExpanded && typeof document !== 'undefined') {
                          const activeEl = document.activeElement as HTMLElement | null;
                          if (
                            activeEl &&
                            activeEl.closest?.(`[data-testid="mod-card-${mod.id}"]`) &&
                            (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')
                          ) {
                            activeEl.blur();
                          }
                        }
                        const next = !isExpanded;
                        setExpandedModIds((prev) => ({ ...prev, [mod.id]: next }));
                        if (next && expandedDiagModIds[mod.id]) {
                          void loadBridgeLogsForMod(mod.id);
                        }
                      };
                      const collapsedBridgeBadge: { text: string; bg: string; color: string } | null =
                        !isExpanded && mod.manifest.companionBridge && mod.enabled && !meloModSafeMode && !capabilities.isAndroid
                          ? !mod.nativeCompanionApproval?.approved
                            ? { text: '待授权原生', bg: 'rgba(230, 195, 122, 0.22)', color: '#f5d288' }
                            : bridgeSt?.state === 'running'
                              ? { text: `● :${bridgeSt.port}`, bg: 'rgba(142, 240, 184, 0.16)', color: '#8ef0b8' }
                              : bridgeSt?.state === 'external'
                                ? { text: `◎ :${bridgeSt.port}`, bg: 'rgba(147, 197, 253, 0.16)', color: '#93c5fd' }
                                : bridgeSt?.state === 'error'
                                  ? { text: '伴生异常', bg: 'rgba(241, 165, 118, 0.24)', color: '#f5be95' }
                                  : bridgeSt?.state === 'installing' || bridgeSt?.state === 'starting'
                                    ? { text: '启动中', bg: 'rgba(230, 195, 122, 0.16)', color: 'var(--mh-accent-soft)' }
                                    : null
                          : null;
                      const hasRuntimeControls = Boolean(
                        (mod.enabled && !meloModSafeMode && mod.hasScript) ||
                          (mod.manifest.companionBridge && window.meloharbor.meloModSetNativeApproval) ||
                          (mod.enabled &&
                            !meloModSafeMode &&
                            mod.manifest.companionBridge &&
                            window.meloharbor.meloModRestartBridge) ||
                          mod.hasScript ||
                          mod.manifest.companionBridge
                      );
                      return (
                      <div
                        key={mod.id}
                        data-testid={`mod-card-${mod.id}`}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 12,
                          background: 'rgba(255,255,255,0.04)',
                          border:
                            rt?.state === 'error'
                              ? '1px solid rgba(241, 165, 118, 0.45)'
                              : isExpanded
                                ? '1px solid rgba(var(--mh-accent-rgb), 0.28)'
                                : '1px solid rgba(255,255,255,0.1)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: isExpanded ? 8 : 0,
                          transition: 'border-color 160ms ease',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={toggleModExpanded}
                            style={{
                              minWidth: 0,
                              flex: 1,
                              display: 'flex',
                              alignItems: 'center',
                              gap: 7,
                              cursor: 'pointer',
                              userSelect: 'none',
                              background: 'transparent',
                              border: 'none',
                              padding: 0,
                              textAlign: 'left',
                              color: 'inherit',
                            }}
                            title={
                              rt?.lastError && !isExpanded
                                ? `${rt.lastError}（点击展开查看详情）`
                                : isExpanded
                                  ? '点击收起 Mod 详情与设置'
                                  : '点击展开 Mod 详情与设置'
                            }
                          >
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                width: 18,
                                height: 18,
                                borderRadius: 6,
                                background: isExpanded
                                  ? 'rgba(var(--mh-accent-rgb), 0.18)'
                                  : 'rgba(255,255,255,0.06)',
                                color: isExpanded ? 'var(--mh-accent-soft)' : 'var(--mh-mist)',
                                flexShrink: 0,
                              }}
                            >
                              {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                            </span>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontSize: 12, fontWeight: 600, color: '#fffdf8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 5 }}>
                                <span style={{ minWidth: 0, flexShrink: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{mod.manifest.name}</span>
                                <span style={{ fontSize: 10, opacity: 0.65, flexShrink: 0 }}>v{mod.manifest.version}</span>
                                <span
                                  style={{
                                    fontSize: 9.5,
                                    padding: '1px 5px',
                                    borderRadius: 99,
                                    flexShrink: 0,
                                    background:
                                      rt?.state === 'error'
                                        ? 'rgba(241, 165, 118, 0.25)'
                                        : mod.manifest.companionBridge
                                          ? 'rgba(239, 68, 68, 0.22)'
                                          : isUniversal || isFeature
                                            ? 'rgba(230, 195, 122, 0.2)'
                                            : 'rgba(142, 240, 184, 0.14)',
                                    color:
                                      rt?.state === 'error'
                                        ? '#f5be95'
                                        : mod.manifest.companionBridge
                                          ? '#fca5a5'
                                          : isUniversal || isFeature
                                            ? 'var(--mh-accent-soft)'
                                            : '#8ef0b8',
                                  }}
                                >
                                  {rt?.state === 'error'
                                    ? '异常熔断'
                                    : mod.manifest.companionBridge
                                      ? '本机原生进程'
                                      : mod.hasScript
                                        ? '沙箱 v2'
                                        : isUniversal
                                          ? '声明式 v2'
                                          : isFeature
                                            ? '功能扩展'
                                            : '视觉主题'}
                                </span>
                                {collapsedBridgeBadge && (
                                  <span
                                    data-testid={`mod-collapsed-bridge-badge-${mod.id}`}
                                    style={{
                                      fontSize: 9.5,
                                      padding: '1px 5px',
                                      borderRadius: 99,
                                      flexShrink: 0,
                                      background: collapsedBridgeBadge.bg,
                                      color: collapsedBridgeBadge.color,
                                    }}
                                  >
                                    {collapsedBridgeBadge.text}
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: 10, color: 'var(--mh-mist)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                作者 {mod.manifest.author} · {catTags.join(' / ')}
                                {!isExpanded && settingsFields.length > 0 ? ` · ${settingsFields.length} 项设置` : ''}
                              </div>
                            </div>
                          </button>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                            <button
                              type="button"
                              data-testid={`mod-expand-toggle-${mod.id}`}
                              aria-expanded={isExpanded}
                              className={`mh-btn ${isExpanded ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                              style={{ fontSize: 10, padding: '3px 7px', display: 'inline-flex', alignItems: 'center', gap: 2 }}
                              title={isExpanded ? '收起 Mod 详情与设置' : '展开 Mod 详情与设置'}
                              onClick={toggleModExpanded}
                            >
                              {isExpanded ? '收起' : '展开'}
                              {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                            </button>
                            <button
                              type="button"
                              className={`mh-btn ${mod.enabled ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                              style={{ fontSize: 10.5, padding: '3px 7px' }}
                              onClick={async () => {
                                await window.meloharbor.meloModSetEnabled(mod.id, !mod.enabled);
                                await refreshMeloMods();
                              }}
                            >
                              {mod.enabled ? '已启用' : '已禁用'}
                            </button>
                            <button
                              type="button"
                              className="mh-btn mh-btn-ghost"
                              style={{ padding: 4, color: '#f3a48e' }}
                              onClick={async () => {
                                await window.meloharbor.meloModRemove(mod.id);
                                setExpandedModIds((prev) => {
                                  if (!prev[mod.id]) return prev;
                                  const next = { ...prev };
                                  delete next[mod.id];
                                  return next;
                                });
                                setExpandedDiagModIds((prev) => {
                                  if (!prev[mod.id]) return prev;
                                  const next = { ...prev };
                                  delete next[mod.id];
                                  return next;
                                });
                                await refreshMeloMods();
                              }}
                              title="移除 Mod 插件"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                        {isExpanded && (
                          <div
                            data-testid={`mod-expand-body-${mod.id}`}
                            style={{
                              paddingTop: 7,
                              borderTop: '1px solid rgba(255,255,255,0.08)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 7,
                            }}
                          >
                            {mod.manifest.description && (
                              <div style={{ fontSize: 10.5, color: 'rgba(235, 230, 222, 0.82)', lineHeight: 1.5 }}>
                                {mod.manifest.description}
                              </div>
                            )}
                            {mod.manifest.companionBridge && (
                              <div
                                style={{
                                  fontSize: 10,
                                  color:
                                    bridgeSt?.state === 'running'
                                      ? '#8ef0b8'
                                      : bridgeSt?.state === 'external'
                                        ? '#93c5fd'
                                        : bridgeSt?.state === 'error'
                                          ? '#f5be95'
                                          : bridgeSt?.state === 'installing' || bridgeSt?.state === 'starting'
                                            ? 'var(--mh-accent-soft)'
                                            : 'var(--mh-mist)',
                                }}
                              >
                                {capabilities.isAndroid
                                  ? '○ 移动端暂不支持自动拉起桌面伴生进程（仅支持纯脚本或远程桥接）'
                                  : bridgeSt
                                    ? bridgeSt.state === 'running'
                                      ? `● 托管伴生服务运行中（127.0.0.1:${bridgeSt.port} · 已校验握手）`
                                      : bridgeSt.state === 'external'
                                        ? `◎ 外部手动桥接已连接（127.0.0.1:${bridgeSt.port} · 非宿主托管）`
                                        : bridgeSt.state === 'installing'
                                          ? `◐ ${bridgeSt.message}`
                                          : bridgeSt.state === 'starting'
                                            ? `◐ 正在后台启动伴生服务（:${bridgeSt.port}）…`
                                            : bridgeSt.state === 'error'
                                              ? `▲ ${bridgeSt.message}`
                                              : bridgeSt.message || '○ 后台伴生服务已关闭'
                                    : mod.enabled && !meloModSafeMode
                                      ? mod.nativeCompanionApproval?.approved
                                        ? `○ 后台伴生服务托管中（:${mod.manifest.companionBridge.port}）`
                                        : '▲ 尚未授权本机原生执行（点击下方“授权原生”启用）'
                                      : '○ 后台伴生服务未运行（启用并授权后自动启动）'}
                              </div>
                            )}
                            {rt?.lastError && (
                              <div style={{ fontSize: 10, color: '#f5be95' }}>
                                {rt.lastError}
                              </div>
                            )}
                            {hasRuntimeControls && (
                              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 5 }}>
                                {mod.enabled && !meloModSafeMode && mod.hasScript && (
                                  <button
                                    type="button"
                                    data-testid={`mod-reload-${mod.id}`}
                                    className="mh-btn mh-btn-ghost"
                                    style={{ fontSize: 10, padding: '3px 7px' }}
                                    title="热重载该 Mod 的沙箱 Worker"
                                    onClick={async () => {
                                      await getModRuntime().reloadMod(mod.id);
                                      pushToast(`已重载 Mod「${mod.manifest.name}」`, 'info');
                                    }}
                                  >
                                    重载
                                  </button>
                                )}
                                {mod.manifest.companionBridge &&
                                  window.meloharbor.meloModSetNativeApproval && (
                                    <button
                                      type="button"
                                      data-testid={`mod-native-approval-${mod.id}`}
                                      className={`mh-btn ${mod.nativeCompanionApproval?.approved ? 'mh-btn-ghost' : 'mh-btn-gold'}`}
                                      style={{ fontSize: 10, padding: '3px 7px' }}
                                      title={
                                        mod.nativeCompanionApproval?.approved
                                          ? '撤销本机原生 Python 伴生进程执行授权'
                                          : '明确授权该 Mod 运行本机原生 Python 伴生进程'
                                      }
                                      onClick={async () => {
                                        const nextApproved = !mod.nativeCompanionApproval?.approved;
                                        const res = await window.meloharbor.meloModSetNativeApproval?.(
                                          mod.id,
                                          nextApproved
                                        );
                                        if (res && !res.ok && res.error) {
                                          pushToast(`更新原生授权失败：${res.error}`, 'warn');
                                          return;
                                        }
                                        await refreshMeloMods();
                                        pushToast(
                                          nextApproved
                                            ? `已授予「${mod.manifest.name}」本机原生伴生执行权限`
                                            : `已撤销「${mod.manifest.name}」本机原生伴生执行权限并停止后台`,
                                          nextApproved ? 'info' : 'warn'
                                        );
                                      }}
                                    >
                                      {mod.nativeCompanionApproval?.approved ? '撤销原生' : '授权原生'}
                                    </button>
                                  )}
                                {mod.enabled &&
                                  !meloModSafeMode &&
                                  mod.manifest.companionBridge &&
                                  window.meloharbor.meloModRestartBridge && (
                                    <button
                                      type="button"
                                      data-testid={`mod-restart-bridge-${mod.id}`}
                                      className="mh-btn mh-btn-ghost"
                                      style={{ fontSize: 10, padding: '3px 7px' }}
                                      title="强制重启该 Mod 的本地后台伴生服务"
                                      onClick={async () => {
                                        const res = await window.meloharbor.meloModRestartBridge?.(mod.id);
                                        if (res && !res.ok && res.error) {
                                          pushToast(`重启后台失败：${res.error}`, 'warn');
                                          return;
                                        }
                                        pushToast(`正在重启「${mod.manifest.name}」后台服务…`, 'info');
                                      }}
                                    >
                                      重启后台
                                    </button>
                                  )}
                                {(mod.hasScript || mod.manifest.companionBridge) && (
                                  <button
                                    type="button"
                                    data-testid={`mod-diag-toggle-${mod.id}`}
                                    className={`mh-btn ${expandedDiagModIds[mod.id] ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                                    style={{ fontSize: 10, padding: '3px 7px' }}
                                    title="查看 JS 沙箱与伴生后台诊断日志"
                                    onClick={() => {
                                      const next = !expandedDiagModIds[mod.id];
                                      setExpandedDiagModIds((prev) => ({ ...prev, [mod.id]: next }));
                                      if (next) void loadBridgeLogsForMod(mod.id);
                                    }}
                                  >
                                    日志
                                  </button>
                                )}
                              </div>
                            )}
                            {expandedDiagModIds[mod.id] && (() => {
                              const jsLogs: ModLogEntry[] = getModRuntime().getModLogs(mod.id);
                              const bridgeLines = bridgeLogsByMod[mod.id] ?? [];
                              void diagRefreshTick;
                              return (
                                <div
                                  data-testid={`mod-diag-panel-${mod.id}`}
                                  style={{
                                    padding: '8px 10px',
                                    borderRadius: 10,
                                    background: 'rgba(0,0,0,0.38)',
                                    border: '1px solid rgba(255,255,255,0.1)',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 5,
                                    fontSize: 10.5,
                                  }}
                                >
                                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                    <span style={{ color: 'var(--mh-accent-soft)', fontWeight: 600 }}>
                                      诊断日志（沙箱 {jsLogs.length} 条 · 伴生 {bridgeLines.length} 行）
                                    </span>
                                    <button
                                      type="button"
                                      className="mh-btn mh-btn-ghost"
                                      style={{ fontSize: 10, padding: '2px 6px' }}
                                      onClick={() => void loadBridgeLogsForMod(mod.id)}
                                    >
                                      <RefreshCw size={10} /> 刷新
                                    </button>
                                  </div>
                                  <div
                                    style={{
                                      maxHeight: 130,
                                      overflowY: 'auto',
                                      fontFamily: 'ui-monospace, Consolas, monospace',
                                      fontSize: 10,
                                      lineHeight: 1.45,
                                      color: 'rgba(245, 240, 232, 0.85)',
                                      whiteSpace: 'pre-wrap',
                                      wordBreak: 'break-all',
                                    }}
                                  >
                                    {jsLogs.length === 0 && bridgeLines.length === 0 ? (
                                      <div style={{ color: 'var(--mh-mist)' }}>暂无运行日志</div>
                                    ) : (
                                      <>
                                        {jsLogs.map((l, i) => (
                                          <div
                                            key={`js-${i}`}
                                            style={{
                                              color:
                                                l.level === 'error'
                                                  ? '#f5be95'
                                                  : l.level === 'warn'
                                                    ? '#f2d388'
                                                    : 'rgba(235,230,222,0.85)',
                                            }}
                                          >
                                            [JS/{l.level}] {l.message}
                                          </div>
                                        ))}
                                        {bridgeLines.map((line, i) => (
                                          <div key={`br-${i}`} style={{ color: 'rgba(142, 240, 184, 0.85)' }}>
                                            [BRIDGE] {line}
                                          </div>
                                        ))}
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            })()}
                            {settingsFields.length > 0 && window.meloharbor.meloModUpdateConfig && (
                              mod.enabled && !meloModSafeMode ? (
                                <div
                                  style={{
                                    paddingTop: mod.manifest.description || mod.manifest.companionBridge || hasRuntimeControls ? 6 : 0,
                                    borderTop:
                                      mod.manifest.description || mod.manifest.companionBridge || hasRuntimeControls
                                        ? '1px solid rgba(255,255,255,0.08)'
                                        : 'none',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 7,
                                  }}
                                >
                                  {settingsFields.map((field) => {
                                    const curVal = mod.manifest.config?.[field.key] ?? field.defaultValue;
                                    const isSecretSet = Boolean(mod.secretKeysSet?.includes(field.key));
                                    return (
                                      <ModSettingFieldRow
                                        key={field.key}
                                        modId={mod.id}
                                        field={field}
                                        value={curVal}
                                        secretSet={isSecretSet}
                                        onCommit={async (patch) => {
                                          await window.meloharbor.meloModUpdateConfig?.(mod.id, patch);
                                          await refreshMeloMods();
                                        }}
                                      />
                                    );
                                  })}
                                </div>
                              ) : (
                                <div style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>
                                  {meloModSafeMode
                                    ? `安全模式已开启，关闭安全模式后可调整 ${settingsFields.length} 项设置。`
                                    : `启用该 Mod 后可调整 ${settingsFields.length} 项设置。`}
                                </div>
                              )
                            )}
                            {!mod.manifest.description &&
                              !mod.manifest.companionBridge &&
                              !rt?.lastError &&
                              !hasRuntimeControls &&
                              settingsFields.length === 0 && (
                                <div style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>
                                  扩展能力：{catTags.join(' / ')} · 该 Mod 暂无额外配置项
                                </div>
                              )}
                          </div>
                        )}
                      </div>
                      );
                    })}
                  </div>
                )}
                <ModSlotHost slot="settings.section" />
              </div>

              {/* Contextual Micro-Guides Reset */}
              <div style={{ borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 10 }}>
                <button
                  data-testid="reset-onboarding-btn"
                  className="mh-btn mh-btn-ghost"
                  style={{ width: '100%', fontSize: 11.5 }}
                  onClick={() => void resetOnboardingGuides()}
                >
                  <HelpCircle size={13} color="var(--mh-accent)" /> 重看全部场景化微引导提示
                </button>
              </div>

              {/* Version & Online Auto-Update Card (Desktop) OR Web/PWA Host Card (Web) */}
              {capabilities.supportsDesktopUpdater ? (
              <div
                data-testid="me-updater-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ShieldCheck size={14} color="var(--mh-accent)" />
                    版本与在线更新
                  </div>
                  <span
                    data-testid="me-updater-flavor-badge"
                    style={{
                      fontSize: 10.5,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: 'rgba(var(--mh-accent-rgb), 0.14)',
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                      color: 'var(--mh-accent-soft)',
                    }}
                  >
                    {FLAVOR_BADGE[updaterState?.flavor ?? 'dev']}
                  </span>
                </div>

                <div
                  data-testid="about-version-card"
                  style={{
                    padding: '13px 15px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.045)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    fontSize: 12,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
                      Aurune {updaterState?.currentDisplayVersion || APP_VERSION}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                      {updaterState?.lastCheckedAt
                        ? `上次检查：${new Date(updaterState.lastCheckedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                        : '尚未检查'}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--mh-mist)' }}>
                    版权归属：Copyright © 2026 · 作者：MoYan · GPL-3.0-only
                  </div>

                  {/* Official Public Release Channel */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: 11.5, color: 'var(--mh-mist)' }}>更新通道</span>
                    <span
                      data-testid="updater-channel-stable"
                      style={{
                        fontSize: 11,
                        padding: '3px 10px',
                        borderRadius: 999,
                        background: 'rgba(var(--mh-accent-rgb), 0.14)',
                        border: '1px solid rgba(var(--mh-accent-rgb), 0.4)',
                        color: 'var(--mh-accent-soft)',
                        fontWeight: 500,
                      }}
                    >
                      正式版（公开发布最新）
                    </span>
                  </div>

                  <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={updaterCfg.autoCheckOnStartup !== false}
                      onChange={(e) => void updateUpdaterSettings({ autoCheckOnStartup: e.target.checked })}
                    />
                    启动 8 秒后静默检查更新（不打扰听歌）
                  </label>
                  <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 7, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={updaterCfg.silentInstall !== false}
                      onChange={(e) => void updateUpdaterSettings({ silentInstall: e.target.checked })}
                    />
                    NSIS 安装版升级时使用静默覆盖安装
                  </label>

                  {/* Advanced: Custom Mirror Feed URL */}
                  <div>
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11, padding: '2px 4px', color: 'var(--mh-mist)' }}
                      onClick={() => setShowCustomFeed((v) => !v)}
                    >
                      {showCustomFeed ? '▾ 收起自定义更新源' : '▸ 高级：自定义更新源 URL（内网/自建镜像）'}
                    </button>
                    {showCustomFeed && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                        <textarea
                          data-testid="updater-custom-feed-input"
                          rows={2}
                          value={customFeedInput}
                          onChange={(e) => setCustomFeedInput(e.target.value)}
                          placeholder="每行一个 HTTPS 更新源 URL（如 https://releases.example.com/latest/update-manifest.json）"
                          style={{
                            width: '100%',
                            padding: 7,
                            borderRadius: 9,
                            background: 'rgba(0,0,0,0.34)',
                            border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                            color: '#fffdf8',
                            fontSize: 11,
                            resize: 'vertical',
                          }}
                        />
                        <button
                          type="button"
                          data-testid="updater-save-feeds-btn"
                          className="mh-btn"
                          style={{ fontSize: 11, alignSelf: 'flex-end', padding: '4px 10px' }}
                          onClick={async () => {
                            const urls = customFeedInput
                              .split(/\r?\n/)
                              .map((s) => s.trim())
                              .filter(Boolean);
                            const invalid = urls.find((u) => !/^https:\/\//i.test(u) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(u));
                            if (invalid) {
                              pushToast(`自定义更新源必须以 https:// 开头：${invalid}`, 'warn');
                              return;
                            }
                            await updateUpdaterSettings({ customFeedUrls: urls });
                            pushToast('已保存自定义更新源配置', 'success');
                          }}
                        >
                          保存更新源
                        </button>
                      </div>
                    )}
                  </div>

                  {updaterState?.status === 'downloading' && updaterState.progress && (
                    <div style={{ fontSize: 11.5, color: 'var(--mh-accent)' }}>
                      {updaterState.progress.receivedBytes === 0 && updaterState.progress.activeMirrorHost
                        ? `正在连接镜像节点：${updaterState.progress.activeMirrorHost}…`
                        : `正在下载新版本：${updaterState.progress.percent}%${updaterState.progress.activeMirrorHost ? `（${updaterState.progress.activeMirrorHost}）` : ''}（点击下方查看详情）`}
                    </div>
                  )}
                  {updaterState?.status === 'error' && updaterState.error && (
                    <div style={{ fontSize: 11, color: '#ffb4b4' }}>{updaterState.error}</div>
                  )}

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                    {updaterState?.status === 'ready_to_install' ? (
                      <button
                        type="button"
                        data-testid="updater-install-btn"
                        className="mh-btn mh-btn-gold"
                        style={{ flex: 1, fontSize: 12 }}
                        disabled={updateActionPending === 'installing'}
                        aria-busy={updateActionPending === 'installing'}
                        onClick={() => void installUpdateAndRestart()}
                      >
                        {updateActionPending === 'installing' ? (
                          <Loader2 size={13} className="mh-spin" />
                        ) : (
                          <RotateCw size={13} />
                        )}{' '}
                        {updateActionPending === 'installing'
                          ? '正在准备重启安装…'
                          : `立即重启完成更新 (${updaterState.availableRelease?.displayVersion})`}
                      </button>
                    ) : updaterState?.status === 'available' && updaterState.availableRelease ? (
                      <>
                        <button
                          type="button"
                          data-testid="updater-open-modal-btn"
                          className="mh-btn mh-btn-gold"
                          style={{ flex: 1, fontSize: 12 }}
                          onClick={() => setUpdateModalOpen(true)}
                        >
                          <Download size={13} /> 一键下载更新 ({updaterState.availableRelease.displayVersion})
                        </button>
                        {!updaterState.availableRelease.forceUpdate && (
                          <button
                            type="button"
                            className="mh-btn mh-btn-ghost"
                            style={{ fontSize: 11 }}
                            onClick={() => void skipAvailableUpdate()}
                          >
                            跳过
                          </button>
                        )}
                      </>
                    ) : updaterState?.status === 'downloading' || updaterState?.status === 'verifying' ? (
                      <button
                        type="button"
                        className="mh-btn mh-btn-gold"
                        style={{ flex: 1, fontSize: 12 }}
                        onClick={() => setUpdateModalOpen(true)}
                      >
                        <Loader2 size={13} className="mh-spin" /> 查看下载进度 ({updaterState.progress?.percent ?? 0}%)
                      </button>
                    ) : updaterState?.status === 'error' && updaterState.availableRelease ? (
                      <>
                        <button
                          type="button"
                          data-testid="updater-retry-download-btn"
                          className="mh-btn mh-btn-gold"
                          style={{ flex: 1, fontSize: 12 }}
                          disabled={updateActionPending === 'downloading'}
                          onClick={() => {
                            setUpdateModalOpen(true);
                            void downloadUpdate();
                          }}
                        >
                          <Download size={13} /> 重试下载 ({updaterState.availableRelease.displayVersion})
                        </button>
                        <button
                          type="button"
                          data-testid="updater-check-btn"
                          className="mh-btn"
                          style={{ fontSize: 11.5 }}
                          disabled={isCheckingUpdate}
                          onClick={() => void checkForUpdates({ manual: true })}
                        >
                          <RefreshCw size={12} /> 重新检查
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        data-testid="updater-check-btn"
                        data-loading={isCheckingUpdate ? 'true' : 'false'}
                        aria-busy={isCheckingUpdate}
                        className="mh-btn mh-btn-gold"
                        style={{ flex: 1, fontSize: 12 }}
                        disabled={isCheckingUpdate}
                        onClick={() => void checkForUpdates({ manual: true })}
                      >
                        {isCheckingUpdate ? (
                          <Loader2 size={13} className="mh-spin" data-testid="updater-check-spinner" />
                        ) : (
                          <RefreshCw size={13} />
                        )}{' '}
                        {isCheckingUpdate ? '正在检查更新…' : '检查更新'}
                      </button>
                    )}
                    {updaterState?.status === 'available' && (
                      <button
                        type="button"
                        className="mh-btn"
                        style={{ fontSize: 11.5 }}
                        disabled={updateActionPending === 'downloading'}
                        onClick={() => void downloadUpdate()}
                      >
                        {updateActionPending === 'downloading' ? (
                          <>
                            <Loader2 size={12} className="mh-spin" /> 准备下载…
                          </>
                        ) : (
                          '后台下载'
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>
              ) : capabilities.isAndroid ? (
              <div
                data-testid="android-host-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Smartphone size={14} color="var(--mh-accent)" />
                    Aurune 安卓原生端 · 独立正式更新通道
                  </div>
                  <span
                    data-testid="android-flavor-badge"
                    style={{
                      fontSize: 10.5,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: 'rgba(var(--mh-accent-rgb), 0.14)',
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                      color: 'var(--mh-accent-soft)',
                    }}
                  >
                    {capabilities.androidFlavor === 'store' ? '应用商店渠道 (store)' : '直装正式渠道 (direct)'}
                  </span>
                </div>

                <div
                  data-testid="about-version-card"
                  style={{
                    padding: '13px 15px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.045)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 9,
                    fontSize: 12,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
                      Aurune {updaterState?.currentDisplayVersion?.split(' (')[0] || ANDROID_APP_VERSION} · Android (arm64-v8a)
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>
                      {capabilities.androidFlavor === 'store' ? 'Ed25519 验签 · 应用商店渠道' : 'Ed25519 验签 · 支持增量热更'}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--mh-mist)', lineHeight: 1.5 }}>
                    {capabilities.androidFlavor === 'store'
                      ? '版权归属：Copyright © 2026 · 作者：MoYan · GPL-3.0-only。零捆绑 FFmpeg/mpv；商店版仅校验新版并跳转应用商店升级。'
                      : '版权归属：Copyright © 2026 · 作者：MoYan · GPL-3.0-only。零捆绑 FFmpeg/mpv；直装版优先文件级增量热更，原生大版本自动回退全量 APK 校验安装。'}
                  </div>

                  {updaterState?.status === 'available' && updaterState.availableRelease && (
                    <div
                      data-testid="android-update-available-banner"
                      style={{
                        padding: '8px 10px',
                        borderRadius: 10,
                        background: 'rgba(var(--mh-accent-rgb), 0.14)',
                        border: '1px solid rgba(var(--mh-accent-rgb), 0.42)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <span style={{ fontSize: 11.5, color: '#fff8e8' }}>
                        发现新版 {updaterState.availableRelease.displayVersion}
                        {capabilities.androidFlavor === 'store'
                          ? '（请前往应用商店升级）'
                          : updaterState.updateMode === 'delta_patch'
                            ? '（支持增量差异热更）'
                            : '（全量 APK）'}
                      </span>
                      <button
                        type="button"
                        data-testid="android-open-update-modal-btn"
                        className="mh-btn mh-btn-gold"
                        style={{ fontSize: 11.5, padding: '4px 12px' }}
                        onClick={() => setUpdateModalOpen(true)}
                      >
                        立即一键更新
                      </button>
                    </div>
                  )}

                  {updaterState?.status === 'ready_to_install' && updaterState.availableRelease && (
                    <button
                      type="button"
                      data-testid="android-install-ready-btn"
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 12 }}
                      onClick={() => void installUpdateAndRestart()}
                    >
                      <RotateCw size={13} />{' '}
                      {updaterState.updateMode === 'delta_patch'
                        ? `立即热重载升级 (${updaterState.availableRelease.displayVersion})`
                        : `立即安装 APK (${updaterState.availableRelease.displayVersion})`}
                    </button>
                  )}

                  {/* Advanced: Custom Mirror Feed URL (Android) */}
                  <div>
                    <button
                      type="button"
                      data-testid="android-custom-feed-toggle"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 11, padding: '2px 4px', color: 'var(--mh-mist)' }}
                      onClick={() => setShowCustomFeed((v) => !v)}
                    >
                      {showCustomFeed ? '▾ 收起自定义更新源' : '▸ 高级：自定义更新源 URL（国内自建站 / 内网镜像）'}
                    </button>
                    {showCustomFeed && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                        <textarea
                          data-testid="updater-custom-feed-input"
                          rows={2}
                          value={customFeedInput}
                          onChange={(e) => setCustomFeedInput(e.target.value)}
                          placeholder="每行一个 HTTPS 更新源 URL（如 https://aurune.pages.dev/dl/latest/manifest-android.json）"
                          style={{
                            width: '100%',
                            padding: 7,
                            borderRadius: 9,
                            background: 'rgba(0,0,0,0.34)',
                            border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                            color: '#fffdf8',
                            fontSize: 11,
                            resize: 'vertical',
                          }}
                        />
                        <button
                          type="button"
                          data-testid="updater-save-feeds-btn"
                          className="mh-btn"
                          style={{ fontSize: 11, alignSelf: 'flex-end', padding: '4px 10px' }}
                          onClick={async () => {
                            const urls = customFeedInput
                              .split(/\r?\n/)
                              .map((s) => s.trim())
                              .filter(Boolean);
                            const invalid = urls.find((u) => !/^https:\/\//i.test(u) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(u));
                            if (invalid) {
                              pushToast(`自定义更新源必须以 https:// 开头：${invalid}`, 'warn');
                              return;
                            }
                            await updateUpdaterSettings({ customFeedUrls: urls });
                            pushToast('已保存自定义更新源配置', 'success');
                          }}
                        >
                          保存更新源
                        </button>
                      </div>
                    )}
                  </div>

                  {updaterState?.status === 'downloading' && updaterState.progress && (
                    <div style={{ fontSize: 11.5, color: 'var(--mh-accent)' }}>
                      {updaterState.progress.receivedBytes === 0 && updaterState.progress.activeMirrorHost
                        ? `正在连接镜像节点：${updaterState.progress.activeMirrorHost}…`
                        : `正在下载新版本：${updaterState.progress.percent}%${updaterState.progress.activeMirrorHost ? `（${updaterState.progress.activeMirrorHost}）` : ''}`}
                    </div>
                  )}
                  {updaterState?.status === 'error' && updaterState.error && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontSize: 11, color: '#ffb4b4' }}>{updaterState.error}</div>
                      {updaterState.availableRelease && capabilities.androidFlavor !== 'store' && (
                        <button
                          type="button"
                          data-testid="android-retry-download-btn"
                          className="mh-btn mh-btn-gold"
                          style={{ fontSize: 11.5, alignSelf: 'flex-start', padding: '5px 12px' }}
                          disabled={updateActionPending === 'downloading'}
                          onClick={() => {
                            setUpdateModalOpen(true);
                            void downloadUpdate();
                          }}
                        >
                          <Download size={12} /> 重试下载 ({updaterState.availableRelease.displayVersion})
                        </button>
                      )}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      data-testid="android-scan-mediastore-btn"
                      className="mh-btn"
                      style={{ fontSize: 12 }}
                      onClick={() =>
                        void window.meloharbor
                          .libraryImportPaths(['__android_mediastore__'])
                          .then((res) => pushToast(`本机曲库扫描完成：新增 ${res.added} 首曲目`, 'success'))
                          .catch(() => pushToast('扫描本机音频失败，请检查存储音频权限', 'warn'))
                      }
                    >
                      <FolderOpen size={13} color="var(--mh-accent)" /> 扫描手机本地曲库
                    </button>
                    <button
                      type="button"
                      data-testid="android-floating-lyrics-btn"
                      className="mh-btn"
                      style={{ fontSize: 12 }}
                      onClick={() => void toggleDesktopLyrics()}
                    >
                      悬浮穿透歌词
                    </button>
                    <button
                      type="button"
                      data-testid="android-floating-lyrics-lock-btn"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 12 }}
                      onClick={() => void toggleDesktopLyricsLock()}
                    >
                      锁定/解锁穿透
                    </button>
                    <button
                      type="button"
                      data-testid="updater-check-btn"
                      data-loading={isCheckingUpdate ? 'true' : 'false'}
                      aria-busy={isCheckingUpdate}
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 12, flex: 1, minWidth: 140 }}
                      disabled={isCheckingUpdate}
                      onClick={() => void checkForUpdates({ manual: true })}
                    >
                      {isCheckingUpdate ? (
                        <Loader2 size={13} className="mh-spin" data-testid="updater-check-spinner" />
                      ) : (
                        <RefreshCw size={13} />
                      )}{' '}
                      {isCheckingUpdate
                        ? '正在校验签名…'
                        : capabilities.androidFlavor === 'store'
                          ? '检查商店新版'
                          : '检查安卓正式版更新'}
                    </button>
                  </div>
                </div>
              </div>
              ) : (
              <div
                data-testid="web-host-card"
                style={{
                  borderTop: '1px solid rgba(255,255,255,0.12)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ShieldCheck size={14} color="var(--mh-accent)" />
                    Aurune 网页版 · PWA &amp; 可选伴生网关
                  </div>
                  <span
                    style={{
                      fontSize: 10.5,
                      padding: '2px 8px',
                      borderRadius: 999,
                      background: 'rgba(var(--mh-accent-rgb), 0.14)',
                      border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                      color: 'var(--mh-accent-soft)',
                    }}
                  >
                    {capabilities.runtime === 'web_gateway' ? '伴生网关增强' : '纯静态 PWA'}
                  </span>
                </div>

                <div
                  data-testid="about-version-card"
                  style={{
                    padding: '13px 15px',
                    borderRadius: 14,
                    background: 'rgba(255,255,255,0.045)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.22)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 9,
                    fontSize: 12,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--mh-accent-soft)' }}>
                      Aurune {APP_VERSION} · HTML / PWA
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--mh-mist)' }}>IndexedDB 本地持久化</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--mh-mist)', lineHeight: 1.5 }}>
                    版权归属：Copyright © 2026 · 作者：MoYan · GPL-3.0-only。本地曲库、个人资料与视觉调参均仅存于您的浏览器本地 IndexedDB，绝不上传第三方服务器。
                  </div>

                  <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      data-testid="web-settings-download-desktop-btn"
                      className="mh-btn mh-btn-gold"
                      style={{ fontSize: 12, flex: 1, minWidth: 160 }}
                      onClick={() =>
                        void window.meloharbor.openExternalUrl('https://github.com/MoYan-JY/Aurune/releases/latest')
                      }
                    >
                      <Download size={13} /> 下载 Windows 完整版
                    </button>
                    <a
                      data-testid="web-settings-download-lite-btn"
                      href={`./lite/Aurune-Lite-${APP_VERSION.replace(/\s+/g, '-')}.exe`}
                      download={`Aurune-Lite-${APP_VERSION.replace(/\s+/g, '-')}.exe`}
                      className="mh-btn"
                      style={{ fontSize: 12, textDecoration: 'none' }}
                      title={`Aurune Lite ${APP_VERSION} — 内嵌单 HTML + Ed25519 验签原子更新，双击即开`}
                    >
                      <Download size={13} color="var(--mh-accent)" /> 下载极速轻量版 (.exe)
                    </a>
                    {pwaInstallable && (
                      <button
                        type="button"
                        data-testid="web-settings-install-pwa-btn"
                        className="mh-btn"
                        style={{ fontSize: 12 }}
                        onClick={() => void triggerPwaInstall()}
                      >
                        <Smartphone size={13} color="var(--mh-accent)" /> 安装为桌面 PWA 应用
                      </button>
                    )}
                    {capabilities.supportsFileSystemAccess && (
                      <button
                        type="button"
                        data-testid="web-settings-restore-folders-btn"
                        className="mh-btn"
                        style={{ fontSize: 12 }}
                        onClick={() => void webRestoreFolderPermissions()}
                      >
                        <FolderOpen size={13} color="var(--mh-accent)" /> 恢复本地目录授权
                        {webPendingFolderCount > 0 ? ` (${webPendingFolderCount})` : ''}
                      </button>
                    )}
                  </div>

                  <div
                    style={{
                      borderTop: '1px solid rgba(255,255,255,0.08)',
                      paddingTop: 9,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ fontSize: 11.5, color: '#f7f4ee', fontWeight: 500 }}>
                      可选自托管伴生网关（解锁四大平台扫码登录）
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--mh-mist)', lineHeight: 1.45 }}>
                      留空即以零服务端纯静态模式运行；若已通过 <code>docker-compose.web.yml</code> 自托管伴生网关，填入地址即可解锁网易云/QQ/酷狗/汽水聚合扫码。
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        data-testid="web-gateway-url-input"
                        type="url"
                        value={gatewayUrlInput}
                        onChange={(e) => setGatewayUrlInput(e.target.value)}
                        placeholder="例如 https://aurune-gw.example.com"
                        style={{
                          flex: 1,
                          padding: '6px 9px',
                          borderRadius: 9,
                          background: 'rgba(0,0,0,0.34)',
                          border: '1px solid rgba(var(--mh-accent-rgb), 0.24)',
                          color: '#fffdf8',
                          fontSize: 11.5,
                        }}
                      />
                      <button
                        type="button"
                        data-testid="web-gateway-save-btn"
                        className="mh-btn"
                        style={{ fontSize: 11.5, padding: '5px 12px' }}
                        onClick={() => void webSetGatewayUrl(gatewayUrlInput)}
                      >
                        应用
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              )}

              {/* Open-Source Licenses & Attribution (Bottom of Settings) */}
              <OpenSourceNoticesCard />
            </>
          )}
          </div>
        </div>
        </div>
        </div>
      </MeloGlass>
    </div>
  );
};
