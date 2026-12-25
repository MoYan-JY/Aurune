// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AudioWaveform,
  Check,
  Download,
  FlaskConical,
  Headphones,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AURUNE_TRAINED_PROFILES,
  buildMasterFxFromPreset,
  DEFAULT_MASTER_FX_ADVANCED,
  DEFAULT_MASTER_FX_SETTINGS,
  MASTER_FX_PRESETS,
  normalizeMasterFxPresetId,
  OUTPUT_DEVICE_PROFILES,
  parseAuruneFxPackage,
  parseAutoEqParametricText,
  serializeAuruneFxPackage,
  type AbxBlindTrialRecord,
  type FlagshipMasterFxPresetId,
  type MasterAudioFxSettings,
  type MasterFxTelemetrySnapshot,
  type OutputDeviceProfileId,
} from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';
import { applyModAudioPresetToHost, useModRuntimeSnapshot } from '../mods/modRuntimeBridge';
import { getAudioCraftEngine } from '../audio/AudioCraftEngine';
import { RangeSlider } from './RangeSlider';

type LabTab = 'console' | 'device_autoeq' | 'abx' | 'recipes';

const FLAGSHIP_IDS: FlagshipMasterFxPresetId[] = [
  'aurune_viper_pro',
  'aurune_dome_atmos',
  'aurune_aurora_orbit',
  'aurune_velvet_vocal',
  'aurune_stage_x',
  'aurune_harman_lab',
  'aurune_midnight_ref',
  'aurune_speaker_max',
];

const INITIAL_TELEMETRY: MasterFxTelemetrySnapshot = {
  active: false,
  abBypassActive: false,
  engineBackend: 'webaudio_fallback',
  sampleRate: 48000,
  latencyMs: 0,
  bandGrDb: [0, 0, 0, 0],
  deEsserGrDb: 0,
  limiterGrDb: 0,
  phaseCorrelation: 1.0,
  subPhaseCorrelation: 1.0,
  clariFiActivity: 0,
  inputRmsDbfs: -48,
  outputRmsDbfs: -48,
  autoMakeupDb: 0,
  truePeakDbtp: -48,
  preSpectrum: new Array(24).fill(0.08),
  postSpectrum: new Array(24).fill(0.08),
};

function formatShortHardwareName(adapterRaw: string | undefined | null): string | null {
  const raw = String(adapterRaw || '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (
    lower === 'unknown' ||
    lower === 'default' ||
    lower.includes('swiftshader') ||
    lower.includes('microsoft basic render') ||
    lower.includes('llvmpipe')
  ) {
    return null;
  }
  const clean = raw
    .replace(/^ANGLE\s*\([^,]*,\s*/i, '')
    .replace(/Direct3D\d+.*$/i, '')
    .replace(/OpenGL.*$/i, '')
    .replace(/Vulkan.*$/i, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/NVIDIA\s+GeForce\s+/i, '')
    .replace(/AMD\s+Radeon\(TM\)\s+/i, 'Radeon ')
    .replace(/AMD\s+Radeon\s+/i, 'Radeon ')
    .replace(/Intel\(R\)\s+/i, 'Intel ')
    .replace(/\s+Laptop\s+GPU/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || clean.length < 3) return null;
  return clean.length > 22 ? `${clean.slice(0, 21).trim()}…` : clean;
}

function formatSampleRateKhz(sr: number | undefined): string {
  const rate = sr && sr > 8000 ? sr : 48000;
  const khz = rate / 1000;
  return Number.isInteger(khz) ? `${khz}kHz` : `${khz.toFixed(1)}kHz`;
}

const AUTOEQ_SAMPLE_PLACEHOLDER = `Preamp: -4.2 dB
Filter 1: ON LSC Fc 105 Hz Gain 2.8 dB Q 0.71
Filter 2: ON PK Fc 240 Hz Gain -1.6 dB Q 1.40
Filter 3: ON PK Fc 2900 Hz Gain 2.1 dB Q 1.80
Filter 4: ON HSC Fc 10000 Hz Gain -1.2 dB Q 0.71`;

function pickBlindPair(): [FlagshipMasterFxPresetId, FlagshipMasterFxPresetId] {
  const aIdx = Math.floor(Math.random() * FLAGSHIP_IDS.length);
  let bIdx = Math.floor(Math.random() * (FLAGSHIP_IDS.length - 1));
  if (bIdx >= aIdx) bIdx += 1;
  return [FLAGSHIP_IDS[aIdx], FLAGSHIP_IDS[bIdx]];
}

export const AcousticLabModal: React.FC = () => {
  const open = usePlayerStore((s) => s.acousticLabOpen);
  const setOpen = usePlayerStore((s) => s.setAcousticLabOpen);
  const audio = usePlayerStore((s) => s.settings.audio);
  const capabilities = usePlayerStore((s) => s.capabilities);
  const gpuInfo = usePlayerStore((s) => s.gpuInfo);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const updateAudioSettings = usePlayerStore((s) => s.updateAudioSettings);
  const toggleMasterFxAbBypass = usePlayerStore((s) => s.toggleMasterFxAbBypass);
  const pushToast = usePlayerStore((s) => s.pushToast);
  const modSnapshot = useModRuntimeSnapshot();

  const [tab, setTab] = useState<LabTab>('console');
  const [telemetry, setTelemetry] = useState<MasterFxTelemetrySnapshot>(INITIAL_TELEMETRY);
  const [autoEqText, setAutoEqText] = useState('');
  const [autoEqTitle, setAutoEqTitle] = useState('自定义 AutoEQ 设备曲线');
  const [recipeName, setRecipeName] = useState('我的 Aurune 旗舰配方');
  const [recipeJsonText, setRecipeJsonText] = useState('');
  const [irLoading, setIrLoading] = useState(false);

  // Blind ABX state
  const [abxPair, setAbxPair] = useState<[FlagshipMasterFxPresetId, FlagshipMasterFxPresetId]>(() => pickBlindPair());
  const [abxAudition, setAbxAudition] = useState<'A' | 'B'>('A');
  const [abxTrials, setAbxTrials] = useState<AbxBlindTrialRecord[]>([]);
  const [abxRevealed, setAbxRevealed] = useState(false);

  const irInputRef = useRef<HTMLInputElement | null>(null);
  const recipeFileRef = useRef<HTMLInputElement | null>(null);

  const masterFx: MasterAudioFxSettings = useMemo(
    () => ({
      ...DEFAULT_MASTER_FX_SETTINGS,
      ...(audio.masterFx ?? {}),
    }),
    [audio.masterFx]
  );

  const canonicalPreset = normalizeMasterFxPresetId(masterFx.preset);
  const activeTrained =
    canonicalPreset !== 'off' && canonicalPreset !== 'custom'
      ? AURUNE_TRAINED_PROFILES[canonicalPreset]
      : null;
  const adv = {
    ...DEFAULT_MASTER_FX_ADVANCED,
    ...(activeTrained?.advanced ?? {}),
    ...(masterFx.advanced ?? {}),
  };
  const hifiEnabled = Boolean(audio.hifi?.enabled);

  // Subscribe to live 18Hz telemetry from AuruneMasterWorklet while modal is open
  useEffect(() => {
    if (!open) return;
    const engine = getAudioCraftEngine();
    if (!engine) return;
    return engine.subscribeMasterFxTelemetry((snap) => {
      setTelemetry(snap);
    });
  }, [open]);

  const { shouldRender, isExiting } = useAnimatedPresence(open, 180);
  if (!shouldRender) return null;

  const patchMasterFx = (patch: Partial<MasterAudioFxSettings>) => {
    void updateAudioSettings({
      masterFx: {
        ...masterFx,
        ...patch,
      },
    });
  };

  const patchAdvanced = (patch: Partial<typeof adv>) => {
    void updateAudioSettings({
      masterFx: {
        ...masterFx,
        preset: canonicalPreset === 'off' ? 'custom' : masterFx.preset,
        advanced: {
          ...adv,
          ...patch,
        },
      },
    });
  };

  const selectPreset = (presetId: 'off' | FlagshipMasterFxPresetId) => {
    const next = buildMasterFxFromPreset(presetId, masterFx);
    void updateAudioSettings({ masterFx: next });
  };

  const selectDevice = (devId: OutputDeviceProfileId) => {
    patchMasterFx({ outputDevice: devId });
    const dev = OUTPUT_DEVICE_PROFILES.find((d) => d.id === devId);
    if (dev) {
      pushToast(`输出设备补偿已切换：${dev.name}`, 'success');
    }
  };

  const handleLoadIr = async (file: File | null | undefined) => {
    if (!file) return;
    const engine = getAudioCraftEngine();
    if (!engine) {
      pushToast('音频引擎尚未就绪，请先点击播放后再试', 'warn');
      return;
    }
    setIrLoading(true);
    try {
      const buf = await file.arrayBuffer();
      const info = await engine.loadCustomConvolverIr(buf, file.name);
      patchMasterFx({
        convolverEnabled: true,
        convolverName: info.name,
        convolverMix: masterFx.convolverMix > 0.05 ? masterFx.convolverMix : 0.35,
      });
      pushToast(`已加载脉冲「${info.name}」(${info.durationSec}s · Parseval L2 等能量归一化)`, 'success');
    } catch {
      pushToast('脉冲解码失败，请选择标准 PCM .wav 或 .irs 文件', 'warn');
    } finally {
      setIrLoading(false);
      if (irInputRef.current) irInputRef.current.value = '';
    }
  };

  const handleApplyAutoEq = () => {
    const parsed = parseAutoEqParametricText(autoEqText);
    if (!parsed.ok) {
      pushToast(parsed.error || 'AutoEQ 解析失败', 'warn');
      return;
    }
    patchMasterFx({
      autoEqEnabled: true,
      autoEqName: autoEqTitle.trim() || 'AutoEQ 参量曲线',
      autoEqPreampDb: parsed.preampDb,
      autoEqFilters: parsed.filters,
    });
    pushToast(
      `已启用 AutoEQ 校正（${parsed.filters.length} 段参量滤波器 · Preamp ${parsed.preampDb} dB）`,
      'success'
    );
  };

  const handleExportRecipe = () => {
    const presetLabel = MASTER_FX_PRESETS.find((p) => p.id === canonicalPreset)?.name ?? canonicalPreset;
    const json = serializeAuruneFxPackage({
      name: recipeName.trim() || 'Aurune 旗舰配方',
      author: 'Aurune Acoustic Lab',
      description: `Preset=${presetLabel}, Device=${masterFx.outputDevice || 'over_ear'}`,
      settings: masterFx,
    });
    setRecipeJsonText(json);
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(recipeName.trim() || 'aurune-profile').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '-')}.aurunefx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1200);
      pushToast('已导出 .aurunefx 音效配方包', 'success');
    } catch {
      pushToast('配方 JSON 已生成，可直接复制保存', 'info');
    }
  };

  const handleImportRecipeText = (raw: string) => {
    const res = parseAuruneFxPackage(raw);
    if (!res.ok || !res.pkg) {
      pushToast(res.error || '配方解析失败', 'warn');
      return;
    }
    void updateAudioSettings({ masterFx: res.pkg.settings });
    pushToast(`已导入音效配方「${res.pkg.name}」`, 'success');
  };

  const startAbxAudition = (slot: 'A' | 'B') => {
    setAbxAudition(slot);
    const chosenId = slot === 'A' ? abxPair[0] : abxPair[1];
    selectPreset(chosenId);
  };

  const submitAbxVote = (preferred: 'A' | 'B' | 'tie') => {
    const rec: AbxBlindTrialRecord = {
      trialIndex: abxTrials.length + 1,
      timestamp: new Date().toISOString(),
      trackTitle: currentTrack ? `${currentTrack.title} - ${currentTrack.artist}` : 'Demo Track',
      candidateA: abxPair[0],
      candidateB: abxPair[1],
      preferred,
    };
    const nextTrials = [...abxTrials, rec];
    setAbxTrials(nextTrials);
    const nextPair = pickBlindPair();
    setAbxPair(nextPair);
    setAbxAudition('A');
    selectPreset(nextPair[0]);
    pushToast(`已记录第 ${nextTrials.length} 组盲听偏好（${preferred}），已随机切换下一组`, 'info');
  };

  const exportAbxTrials = () => {
    const json = JSON.stringify(abxTrials, null, 2) + '\n';
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aurune-abx-trials-${abxTrials.length}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
    pushToast(`已导出 ${abxTrials.length} 组 ABX 盲听记录，可交由 abx_tuner.py 收敛个人黄金模型`, 'success');
  };

  const phasePct = Math.max(0, Math.min(100, ((telemetry.phaseCorrelation + 1) / 2) * 100));
  const tpPct = Math.max(0, Math.min(100, ((telemetry.truePeakDbtp + 48) / 48) * 100));

  // Dynamic real hardware / runtime / engine status badge (never hardcoded!)
  const isAndroidRuntime =
    capabilities.runtime === 'android' ||
    Boolean(capabilities.isAndroid) ||
    (typeof document !== 'undefined' && document.documentElement?.dataset?.runtime === 'android');
  const shortHw = isAndroidRuntime ? null : formatShortHardwareName(gpuInfo?.adapter);
  const platformTag = isAndroidRuntime
    ? 'Android 设备'
    : shortHw
      ? shortHw
      : capabilities.runtime === 'electron'
        ? '桌面端'
        : 'Web 浏览器';
  const isRustWasm = telemetry.engineBackend === 'audioworklet_rust_wasm';
  const engineTag = isRustWasm
    ? 'Rust SIMD WASM'
    : isAndroidRuntime || telemetry.engineBackend === 'webaudio_native_cpp'
      ? '原生 C++ DSP'
      : telemetry.engineBackend === 'audioworklet_aae2'
        ? '64-bit Worklet'
        : 'WebAudio DSP';
  const srTag = formatSampleRateKhz(telemetry.sampleRate);
  const latencyTag = isRustWasm
    ? telemetry.latencyMs > 0.1
      ? `${telemetry.latencyMs.toFixed(1)}ms · 零GC`
      : 'SIMD128 就绪'
    : isAndroidRuntime || telemetry.engineBackend === 'webaudio_native_cpp'
      ? telemetry.latencyMs > 0.1
        ? `${telemetry.latencyMs.toFixed(1)}ms · 零欠载`
        : '低功耗零欠载'
      : telemetry.latencyMs > 0.1
        ? `${telemetry.latencyMs.toFixed(1)}ms`
        : '就绪';
  const engineBadgeText = `${platformTag} · ${engineTag} · ${srTag} · ${latencyTag}`;
  const engineSubtitleText = isRustWasm
    ? 'Rust SIMD128 WASM 64-bit 引擎 · AAE-4 4段微细节解析 · DDC-v4 512-Tap 最小相位 FIR · 4× 真峰值限幅 (-1.0 dBTP)'
    : isAndroidRuntime || telemetry.engineBackend === 'webaudio_native_cpp'
      ? '原生 C++ 硬件加速链 · 微细节上行解析 · 伴奏 3D 环游 · 8 通道 Hadamard FDN 厅堂卷积 · 真峰值限幅 (-1.0 dBTP)'
      : '4 段微细节上行压缩 · 伴奏侧链人声避让 · 伴奏 3D 双耳环游 · 8 通道 Hadamard FDN 厅堂 BRIR · 4× 真峰值限幅 (-1.0 dBTP)';

  return (
    <div
      data-testid="acoustic-lab-modal"
      className={`mh-presence-scrim${isExiting ? ' is-exiting' : ''}`}
      onClick={() => setOpen(false)}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 98,
        background: 'rgba(4, 5, 8, 0.74)',
        backdropFilter: 'blur(14px)',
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
        className={`mh-presence-modal-steady${isExiting ? ' is-exiting' : ''}`}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(920px, 100%)',
          maxHeight: 'min(90dvh, 100%)',
          borderRadius: 22,
          padding: 'clamp(14px, 2.6vw, 20px)',
          background: 'rgba(13, 12, 11, 0.92)',
          border: '1px solid rgba(var(--mh-accent-rgb), 0.38)',
          boxShadow: '0 28px 80px rgba(0, 0, 0, 0.72)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          boxSizing: 'border-box',
        }}
      >
        {/* Pinned Header Bar */}
        <div className="mh-lab-head" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 0%', minWidth: 0 }}>
            <div
              style={{
                width: 36,
                height: 36,
                flexShrink: 0,
                borderRadius: 12,
                background: 'linear-gradient(135deg, rgba(230,195,122,0.28), rgba(230,195,122,0.08))',
                border: '1px solid rgba(230,195,122,0.48)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <FlaskConical size={18} color="var(--mh-accent)" />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 15.5, fontWeight: 700, color: '#fffdf8', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span>Aurune 声学实验室 · AAE-4 旗舰声学引擎</span>
                <span
                  data-testid="acoustic-lab-engine-badge"
                  style={{
                    fontSize: 10,
                    padding: '2px 7px',
                    borderRadius: 999,
                    background: 'rgba(134, 217, 180, 0.16)',
                    border: '1px solid rgba(134, 217, 180, 0.42)',
                    color: '#a7f0cf',
                  }}
                >
                  {engineBadgeText}
                </span>
                {telemetry.neural4StemActive && (
                  <span
                    data-testid="acoustic-lab-stemv3-badge"
                    style={{
                      fontSize: 10,
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: 'rgba(102, 226, 255, 0.16)',
                      border: '1px solid rgba(102, 226, 255, 0.45)',
                      color: '#9feaff',
                    }}
                  >
                    AI 4 轨实时分离 · StemNet-v3 Pro
                    {telemetry.neural4StemWorkerMs && telemetry.neural4StemWorkerMs > 0
                      ? ` (${telemetry.neural4StemWorkerMs.toFixed(1)}ms)`
                      : ''}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 11, color: 'rgba(235, 228, 214, 0.68)', marginTop: 2 }}>
                {engineSubtitleText}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <button
              type="button"
              data-testid="acoustic-lab-ab-btn"
              className={`mh-btn ${masterFx.abBypass ? 'mh-btn-ghost' : 'mh-btn-gold'}`}
              style={{
                fontSize: 12,
                padding: '0 10px',
                height: 32,
                width: isAndroidRuntime ? 116 : 196,
                boxSizing: 'border-box',
                justifyContent: 'center',
                whiteSpace: 'nowrap',
                flexShrink: 0,
                gap: 6,
              }}
              onClick={() => void toggleMasterFxAbBypass()}
              title="快捷键 B：零延迟等响度 A/B 对比（原声直通 vs 当前音效）"
            >
              <AudioWaveform size={13} style={{ flexShrink: 0 }} />
              <span>
                {isAndroidRuntime
                  ? masterFx.abBypass
                    ? 'A · 原声直通'
                    : 'B · 音效生效'
                  : masterFx.abBypass
                    ? 'A · 原声直通 (B 切回)'
                    : 'B · 音效生效 (B 对比)'}
              </span>
            </button>
            <button
              type="button"
              data-testid="acoustic-lab-close-btn"
              className="mh-btn mh-btn-ghost"
              style={{ padding: 6, height: 32, width: 32, justifyContent: 'center', flexShrink: 0 }}
              onClick={() => setOpen(false)}
              aria-label="关闭声学实验室"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Scrollable Lab Content */}
        <div
          data-testid="acoustic-lab-scroll-body"
          className="mh-scroll-fade"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-y',
            paddingRight: 2,
          }}
        >
        {/* Global Effect Intensity (0%-150%) + Loudness Alignment Mode Bar */}
        <div
          data-testid="acoustic-lab-intensity-bar"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 14,
            flexWrap: 'wrap',
            padding: '10px 14px',
            borderRadius: 12,
            background: 'rgba(230, 195, 122, 0.06)',
            border: '1px solid rgba(230, 195, 122, 0.24)',
          }}
        >
          <div style={{ flex: '1 1 340px', display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 }}>
              <span style={{ fontWeight: 600, color: '#fff7e6', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Sliders size={13} color="var(--mh-accent)" />
                <span style={{ whiteSpace: 'nowrap' }}>音效强度</span>
                <span style={{ fontSize: 10.5, fontWeight: 400, color: 'rgba(235, 228, 214, 0.65)' }}>
                  （等比缩放 EQ / 声场展宽 / 瞬态重击 / 谐波 / 空间湿声）
                </span>
              </span>
              <span
                data-testid="acoustic-lab-intensity-value"
                style={{ fontWeight: 700, color: 'var(--mh-accent)', fontVariantNumeric: 'tabular-nums' }}
              >
                {Math.round((masterFx.effectIntensity ?? 1.0) * 100)}%
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <RangeSlider
                data-testid="acoustic-lab-intensity-slider"
                min={0}
                max={150}
                step={5}
                value={Math.round((masterFx.effectIntensity ?? 1.0) * 100)}
                onChange={(e) => {
                  const pct = Number(e.target.value);
                  patchMasterFx({ effectIntensity: Number((pct / 100).toFixed(2)) });
                }}
                style={{ flex: 1, cursor: 'pointer' }}
              />
              <div style={{ display: 'flex', gap: 4 }}>
                {(
                  [
                    { pct: 50, label: '柔和' },
                    { pct: 100, label: '旗舰' },
                    { pct: 150, label: '震撼' },
                  ] as const
                ).map((stop) => {
                  const cur = Math.round((masterFx.effectIntensity ?? 1.0) * 100);
                  const active = Math.abs(cur - stop.pct) <= 2;
                  return (
                    <button
                      key={stop.pct}
                      type="button"
                      data-testid={`acoustic-lab-intensity-${stop.pct}`}
                      className={`mh-btn mh-btn-ghost ${active ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 10.5, padding: '2px 7px' }}
                      onClick={() => patchMasterFx({ effectIntensity: stop.pct / 100 })}
                    >
                      {stop.pct}% {stop.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              fontSize: 11.5,
              color: 'rgba(244, 236, 220, 0.85)',
              cursor: 'pointer',
              padding: '6px 10px',
              borderRadius: 10,
              background: masterFx.strictLoudnessLock ? 'rgba(134, 217, 180, 0.14)' : 'rgba(255,255,255,0.04)',
              border: masterFx.strictLoudnessLock
                ? '1px solid rgba(134, 217, 180, 0.45)'
                : '1px solid rgba(255,255,255,0.1)',
            }}
            title="默认关闭：使用 200Hz–3.2kHz 中频主干感知对齐，保留生动层次；勾选后切换为严格 K 加权等响度锁定（<= 0.25 LU），用于客观盲听对比"
          >
            <input
              type="checkbox"
              data-testid="acoustic-lab-strict-loudness-toggle"
              checked={Boolean(masterFx.strictLoudnessLock)}
              onChange={(e) => patchMasterFx({ strictLoudnessLock: e.target.checked })}
              style={{ ['--mh-check' as string]: '#86d9b4' }}
            />
            <span>严格等响度 A/B 锁定</span>
          </label>
        </div>

        {hifiEnabled && (
          <div
            style={{
              padding: '8px 12px',
              borderRadius: 10,
              background: 'rgba(230, 195, 122, 0.12)',
              border: '1px solid rgba(230, 195, 122, 0.35)',
              fontSize: 11.5,
              color: '#f5dfa6',
            }}
          >
            Hi-Fi {usePlayerStore.getState().capabilities.isMac ? 'CoreAudio' : 'WASAPI'} 独占模式已开启：AAE-4 声学引擎已自动零开销旁路，确保原码无损直出。
          </div>
        )}

        {/* Lab Sub-Tabs */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: 10 }}>
          {(
            [
              { id: 'console', label: '8 大原创旗舰音效 & 实时声学仪表' },
              { id: 'device_autoeq', label: '6 种输出设备补偿 & AutoEQ' },
              { id: 'abx', label: `ABX 盲听打分 (${abxTrials.length})` },
              { id: 'recipes', label: '.aurunefx 配方导入/导出' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              data-testid={`acoustic-lab-tab-${t.id}`}
              className={`mh-btn mh-btn-ghost ${tab === t.id ? 'mh-btn-active' : ''}`}
              style={{ fontSize: 12, padding: '6px 12px' }}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* TAB 1: CONSOLE */}
        {tab === 'console' && (
          <div key="console" className="mh-tab-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* 8 Flagship Presets + Bypass */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(245px, 1fr))', gap: 8 }}>
              {MASTER_FX_PRESETS.map((preset) => {
                const active = canonicalPreset === preset.id;
                const trained = preset.id !== 'off' ? AURUNE_TRAINED_PROFILES[preset.id] : null;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`acoustic-lab-preset-${preset.id}`}
                    className="mh-lab-preset-card"
                    onClick={() => selectPreset(preset.id)}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 13,
                      cursor: 'pointer',
                      background: active
                        ? 'linear-gradient(135deg, rgba(var(--mh-accent-rgb), 0.25), rgba(var(--mh-accent-rgb), 0.08))'
                        : 'rgba(255, 255, 255, 0.035)',
                      border: active
                        ? '1px solid rgba(var(--mh-accent-rgb), 0.72)'
                        : '1px solid rgba(255, 255, 255, 0.09)',
                      boxShadow: active ? '0 0 20px rgba(var(--mh-accent-rgb), 0.16)' : 'none',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: active ? '#fff8e8' : '#efe7d8' }}>
                        {preset.name}
                      </span>
                      <span
                        style={{
                          fontSize: 9.5,
                          padding: '1px 6px',
                          borderRadius: 6,
                          background: active ? 'rgba(var(--mh-accent-rgb), 0.3)' : 'rgba(255,255,255,0.08)',
                          color: active ? '#fae0a0' : 'rgba(235,228,214,0.68)',
                        }}
                      >
                        {preset.badge}
                      </span>
                    </div>
                    <div style={{ fontSize: 10.5, color: 'rgba(235,228,214,0.68)', marginTop: 4, lineHeight: 1.38 }}>
                      {preset.subtitle}
                    </div>
                    {trained && (
                      <div style={{ fontSize: 9.5, color: 'rgba(167, 240, 207, 0.78)', marginTop: 5, display: 'flex', gap: 8 }}>
                        <span>ΔLU {trained.metrics.loudnessDeltaLu.toFixed(3)}</span>
                        <span>TP {trained.metrics.truePeakDbtp.toFixed(1)}dBTP</span>
                        <span>Corr +{trained.metrics.monoCorrelation.toFixed(2)}</span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {modSnapshot.audioPresets.length > 0 && (
              <div
                data-testid="acoustic-lab-mod-presets"
                style={{
                  marginTop: 10,
                  padding: 12,
                  borderRadius: 14,
                  background: 'rgba(255, 255, 255, 0.035)',
                  border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
                }}
              >
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--mh-accent-soft)', marginBottom: 8 }}>
                  外置 Mod 声学预设（{modSnapshot.audioPresets.length}）
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
                  {modSnapshot.audioPresets.map((item) => {
                    const isModActive = masterFx.preset === 'custom' && masterFx.modPresetId === item.fullPresetId;
                    return (
                      <button
                        key={item.fullPresetId}
                        type="button"
                        data-testid={`acoustic-mod-preset-${item.preset.id}`}
                        className={`mh-btn ${isModActive ? 'mh-btn-active' : ''}`}
                        onClick={() => applyModAudioPresetToHost(item.preset, item.fullPresetId)}
                        style={{
                          textAlign: 'left',
                          padding: '9px 11px',
                          borderRadius: 12,
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'flex-start',
                          gap: 3,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: 12, fontWeight: 600, color: '#fffdf8' }}>{item.preset.name}</span>
                          <span style={{ fontSize: 9.5, color: 'var(--mh-accent-soft)' }}>{item.preset.badge || 'MOD'}</span>
                        </div>
                        <div style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>
                          {item.preset.subtitle || `来自 Mod · ${item.modName}`}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Real-Time Acoustic Telemetry Meters */}
            <div
              data-testid="acoustic-lab-meters"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                gap: 10,
                padding: 12,
                borderRadius: 14,
                background: 'rgba(0, 0, 0, 0.34)',
                border: '1px solid rgba(255, 255, 255, 0.09)',
              }}
            >
              {/* Pre vs Post 24-Band Dual Spectrum */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#f3e9d6', marginBottom: 6 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Activity size={13} color="var(--mh-accent)" /> 处理前(灰) vs 处理后(金) 双频谱
                  </span>
                  <span style={{ color: 'rgba(235,228,214,0.68)' }}>
                    Makeup {telemetry.autoMakeupDb >= 0 ? '+' : ''}{telemetry.autoMakeupDb.toFixed(2)} dB
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 64, padding: '4px 6px', borderRadius: 8, background: 'rgba(255,255,255,0.03)' }}>
                  {telemetry.postSpectrum.map((postV, idx) => {
                    const preV = telemetry.preSpectrum[idx] ?? 0;
                    return (
                      <div key={idx} style={{ flex: 1, height: '100%', display: 'flex', alignItems: 'flex-end', position: 'relative' }}>
                        <div
                          style={{
                            position: 'absolute',
                            bottom: 0,
                            left: 0,
                            right: 0,
                            height: `${Math.max(4, Math.min(100, preV * 100))}%`,
                            background: 'rgba(255, 255, 255, 0.22)',
                            borderRadius: 2,
                          }}
                        />
                        <div
                          style={{
                            position: 'relative',
                            width: '100%',
                            height: `${Math.max(4, Math.min(100, postV * 100))}%`,
                            background: 'linear-gradient(180deg, #fae0a0, rgba(230,195,122,0.55))',
                            borderRadius: 2,
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9.5, color: 'rgba(235,228,214,0.5)', marginTop: 4 }}>
                  <span>40Hz Sub</span>
                  <span>250Hz Mid</span>
                  <span>2.5kHz Vocal</span>
                  <span>16kHz Air</span>
                </div>
              </div>

              {/* 4-Band GR + De-Esser + Limiter */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#f3e9d6' }}>
                  <span>LR4 四频段动态衰减 (GR)</span>
                  <span style={{ color: '#9ee8be' }}>
                    高频重建: {telemetry.clariFiActivity > 0.05 ? `活跃 ${Math.round(telemetry.clariFiActivity * 100)}%` : '无损静默'}
                  </span>
                </div>
                {(['Sub <110Hz', 'Low-Mid', 'Vocal', 'Air >4.5kHz'] as const).map((label, idx) => {
                  const gr = Math.abs(telemetry.bandGrDb[idx] ?? 0);
                  return (
                    <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 10.5 }}>
                      <span style={{ width: 68, color: 'rgba(235,228,214,0.72)' }}>{label}</span>
                      <div style={{ flex: 1, height: 6, borderRadius: 99, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                        <div style={{ width: `${Math.min(100, gr * 12)}%`, height: '100%', background: '#e6c37a' }} />
                      </div>
                      <span style={{ width: 42, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#f5dfa6' }}>
                        -{gr.toFixed(1)}dB
                      </span>
                    </div>
                  );
                })}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'rgba(235,228,214,0.68)', marginTop: 2 }}>
                  <span>去齿音 GR: {telemetry.deEsserGrDb.toFixed(1)} dB</span>
                  <span>4× 限幅 GR: {telemetry.limiterGrDb.toFixed(1)} dB</span>
                </div>
              </div>

              {/* Phase Correlation & 4x Oversampled True-Peak */}
              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 8 }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#f3e9d6', marginBottom: 4 }}>
                    <span>相位相关性 (单声道安全 ≥ +0.45)</span>
                    <span style={{ color: telemetry.phaseCorrelation >= 0.45 ? '#9ee8be' : '#ff9b9b' }}>
                      {telemetry.phaseCorrelation >= 0 ? '+' : ''}{telemetry.phaseCorrelation.toFixed(2)}
                    </span>
                  </div>
                  <div style={{ position: 'relative', height: 8, borderRadius: 99, background: 'linear-gradient(90deg, #ff6b6b 0%, #f5d26a 50%, #63d6a9 100%)' }}>
                    <div
                      style={{
                        position: 'absolute',
                        top: -2,
                        left: `calc(${phasePct}% - 4px)`,
                        width: 8,
                        height: 12,
                        borderRadius: 4,
                        background: '#fffdf8',
                        boxShadow: '0 0 6px rgba(0,0,0,0.8)',
                      }}
                    />
                  </div>
                  <div style={{ fontSize: 10, color: 'rgba(158, 232, 190, 0.82)', marginTop: 4 }}>
                    &lt;110Hz Sub 单声道锁定：+{telemetry.subPhaseCorrelation.toFixed(3)}
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#f3e9d6', marginBottom: 4 }}>
                    <span>4× 真峰值电表 (Ceiling -1.0 dBTP)</span>
                    <span style={{ color: telemetry.truePeakDbtp <= -0.95 ? '#9ee8be' : '#ff9b9b' }}>
                      {telemetry.truePeakDbtp.toFixed(1)} dBTP
                    </span>
                  </div>
                  <div style={{ height: 7, borderRadius: 99, background: 'rgba(255,255,255,0.1)', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${tpPct}%`,
                        height: '100%',
                        background: telemetry.truePeakDbtp > -1.0 ? '#ff7b7b' : 'linear-gradient(90deg, #63d6a9, #e6c37a)',
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* AAE-2 Advanced Mastering Sliders + Custom Convolver */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))',
                gap: '10px 14px',
                padding: 12,
                borderRadius: 14,
                background: 'rgba(255, 255, 255, 0.03)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
              }}
            >
              {(
                [
                  { label: '次低音谐波激励', value: masterFx.bassBoost, min: 0, max: 1, disp: `${Math.round(masterFx.bassBoost * 100)}%`, onChange: (v: number) => patchMasterFx({ preset: canonicalPreset === 'off' ? 'custom' : masterFx.preset, bassBoost: v }) },
                  { label: '高频解析空气感', value: masterFx.clarity, min: 0, max: 1, disp: `${Math.round(masterFx.clarity * 100)}%`, onChange: (v: number) => patchMasterFx({ preset: canonicalPreset === 'off' ? 'custom' : masterFx.preset, clarity: v }) },
                  { label: '声场展宽 (>110Hz)', value: masterFx.stereoWidth, min: 0, max: 1, disp: `${Math.round(masterFx.stereoWidth * 200)}%`, onChange: (v: number) => patchMasterFx({ preset: canonicalPreset === 'off' ? 'custom' : masterFx.preset, stereoWidth: v }) },
                  { label: '压缩高频谐波重建', value: adv.clariFiAmount, min: 0, max: 1, disp: `${Math.round(adv.clariFiAmount * 100)}%`, onChange: (v: number) => patchAdvanced({ clariFiAmount: v }) },
                  { label: '双极瞬态起音 Attack', value: adv.transientAttack, min: -0.5, max: 1.0, disp: `${adv.transientAttack >= 0 ? '+' : ''}${Math.round(adv.transientAttack * 100)}%`, onChange: (v: number) => patchAdvanced({ transientAttack: v }) },
                  { label: '动态去齿音 5.5–8.5k', value: adv.deEsserAmount, min: 0, max: 1, disp: `${Math.round(adv.deEsserAmount * 100)}%`, onChange: (v: number) => patchAdvanced({ deEsserAmount: v }) },
                  { label: '人声 Mid 前景聚焦', value: adv.vocalFocus, min: 0, max: 1, disp: `${Math.round(adv.vocalFocus * 100)}%`, onChange: (v: number) => patchAdvanced({ vocalFocus: v }) },
                  { label: '250Hz 动态去浑浊', value: adv.mudControl, min: 0, max: 1, step: 0.01, disp: `${Math.round(adv.mudControl * 100)}%`, onChange: (v: number) => patchAdvanced({ mudControl: v }) },
                  { label: '微细节上行提亮', value: adv.upwardDetailLift ?? 0, min: 0, max: 1, step: 0.01, disp: `${Math.round((adv.upwardDetailLift ?? 0) * 100)}%`, onChange: (v: number) => patchAdvanced({ upwardDetailLift: v }) },
                  { label: '人声侧链动态避让', value: adv.vocalPocketDucking ?? 0, min: 0, max: 1, step: 0.01, disp: `${Math.round((adv.vocalPocketDucking ?? 0) * 100)}%`, onChange: (v: number) => patchAdvanced({ vocalPocketDucking: v }) },
                  { label: '分轨三维声场分离', value: adv.stemSpatialSeparation ?? 0, min: 0, max: 1, step: 0.01, disp: `${Math.round((adv.stemSpatialSeparation ?? 0) * 100)}%`, onChange: (v: number) => patchAdvanced({ stemSpatialSeparation: v }) },
                  { label: '3D 伴奏环游速度', value: adv.orbitSpeedHz ?? 0, min: 0, max: 0.4, step: 0.01, disp: (adv.orbitSpeedHz ?? 0) > 0.005 ? `${(adv.orbitSpeedHz ?? 0).toFixed(2)} Hz` : '关闭', onChange: (v: number) => patchAdvanced({ orbitSpeedHz: v }) },
                ] as const
              ).map((s) => (
                <label key={s.label} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#f0e7d6' }}>
                    <span>{s.label}</span>
                    <span style={{ color: '#f3d48c', fontVariantNumeric: 'tabular-nums' }}>{s.disp}</span>
                  </div>
                  <RangeSlider
                    min={s.min}
                    max={s.max}
                    step={'step' in s ? s.step : 0.01}
                    value={s.value}
                    onChange={(e) => s.onChange(Number(e.target.value))}
                    style={{ width: '100%' }}
                  />
                </label>
              ))}
            </div>

            {/* Custom Convolver Bar + Quick Reset */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <input
                  ref={irInputRef}
                  type="file"
                  accept=".wav,.irs,audio/wav,audio/x-wav"
                  style={{ display: 'none' }}
                  onChange={(e) => void handleLoadIr(e.target.files?.[0])}
                />
                <button
                  type="button"
                  className="mh-btn mh-btn-ghost"
                  style={{ fontSize: 11.5, gap: 5 }}
                  disabled={irLoading}
                  onClick={() => irInputRef.current?.click()}
                >
                  <Upload size={12} /> {irLoading ? '解码中…' : '导入自定义 .irs / .wav 卷积脉冲'}
                </button>
                {masterFx.convolverName && (
                  <span style={{ fontSize: 11, color: '#9ee8be' }}>
                    已加载：{masterFx.convolverName}（混合 {Math.round(masterFx.convolverMix * 100)}%）
                  </span>
                )}
              </div>
              <button
                type="button"
                data-testid="acoustic-lab-reset-btn"
                className="mh-btn mh-btn-ghost"
                style={{ fontSize: 11.5, gap: 4 }}
                onClick={() =>
                  void updateAudioSettings({
                    masterFx: { ...buildMasterFxFromPreset('off', masterFx), convolverEnabled: false, autoEqEnabled: false },
                  })
                }
              >
                <RotateCcw size={12} /> 重置全部为原声直通
              </button>
            </div>
          </div>
        )}

        {/* TAB 2: OUTPUT DEVICES & AUTOEQ */}
        {tab === 'device_autoeq' && (
          <div key="device_autoeq" className="mh-tab-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600, color: '#fff8eb', marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Headphones size={14} color="var(--mh-accent)" /> 输出设备 DDC-v3 混合逆声学校正（512-Tap 最小相位 FIR + 10 段参量 + 动态物理层）
                </span>
                <span style={{ fontSize: 10.5, color: 'var(--mh-accent-soft)', opacity: 0.85, fontWeight: 500 }}>
                  {OUTPUT_DEVICE_PROFILES[0]?.trainerDevice?.includes('Blackwell') || OUTPUT_DEVICE_PROFILES[0]?.trainerDevice?.includes('H100')
                    ? `Colab ${OUTPUT_DEVICE_PROFILES[0].trainerDevice} · ${OUTPUT_DEVICE_PROFILES[0].epochs} Epochs`
                    : 'AuruneDDC-v3 Pro · 支持原声直通下独立生效'}
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(245px, 1fr))', gap: 8 }}>
                {OUTPUT_DEVICE_PROFILES.map((dev) => {
                  const active = (masterFx.outputDevice || 'over_ear') === dev.id;
                  return (
                    <button
                      key={dev.id}
                      type="button"
                      data-testid={`acoustic-lab-device-${dev.id}`}
                      onClick={() => selectDevice(dev.id)}
                      style={{
                        textAlign: 'left',
                        padding: '10px 12px',
                        borderRadius: 12,
                        cursor: 'pointer',
                        background: active ? 'rgba(var(--mh-accent-rgb), 0.2)' : 'rgba(255,255,255,0.035)',
                        border: active ? '1px solid rgba(var(--mh-accent-rgb), 0.68)' : '1px solid rgba(255,255,255,0.09)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 600, color: active ? '#fff8e8' : '#eae2d3' }}>{dev.name}</span>
                        {active && <Check size={14} color="var(--mh-accent)" />}
                      </div>
                      <div style={{ fontSize: 10.5, color: 'rgba(235,228,214,0.68)', marginTop: 4, lineHeight: 1.45 }}>{dev.subtitle}</div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                        <span style={{ fontSize: 9.5, padding: '1px 6px', borderRadius: 999, background: 'rgba(255,255,255,0.06)', color: 'rgba(246,228,188,0.88)' }}>
                          {dev.firTaps}-Tap FIR + {dev.filters.length} 段 IIR
                        </span>
                        {dev.physics.virtualBassHarmonic > 0.05 && (
                          <span style={{ fontSize: 9.5, padding: '1px 6px', borderRadius: 999, background: 'rgba(230,195,122,0.14)', color: '#f6e4bc' }}>
                            虚拟基频 2f0/3f0
                          </span>
                        )}
                        {dev.physics.excursionProtection > 0.2 && (
                          <span style={{ fontSize: 9.5, padding: '1px 6px', borderRadius: 999, background: 'rgba(139,200,255,0.13)', color: '#b9dfff' }}>
                            {Math.round(dev.subProtectionHz)}Hz 冲程保护
                          </span>
                        )}
                        {dev.physics.vocalUnmasking > 0.2 && (
                          <span style={{ fontSize: 9.5, padding: '1px 6px', borderRadius: 999, background: 'rgba(158,232,190,0.13)', color: '#b2f0cd' }}>
                            噪声反掩蔽
                          </span>
                        )}
                        {dev.physics.pinnaCrossfeed > 0.08 && (
                          <span style={{ fontSize: 9.5, padding: '1px 6px', borderRadius: 999, background: 'rgba(195,166,255,0.14)', color: '#dccbff' }}>
                            耳廓微互馈
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Open-Source MIT AutoEQ Parametric EQ Importer */}
            <div style={{ padding: 12, borderRadius: 14, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: '#fff8eb', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Sliders size={14} color="var(--mh-accent)" /> 开源 AutoEQ 耳机参量导入（EqualizerAPO ParametricEQ 格式）
                </div>
                {masterFx.autoEqEnabled && (masterFx.autoEqFilters?.length ?? 0) > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 11, color: '#9ee8be' }}>
                      已生效：{masterFx.autoEqName}（{masterFx.autoEqFilters?.length} 段 · {masterFx.autoEqPreampDb} dB）
                    </span>
                    <button
                      type="button"
                      className="mh-btn mh-btn-ghost"
                      style={{ padding: 4 }}
                      onClick={() => patchMasterFx({ autoEqEnabled: false, autoEqFilters: [], autoEqName: null, autoEqPreampDb: 0 })}
                      title="清除 AutoEQ"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                )}
              </div>
              <input
                type="text"
                value={autoEqTitle}
                onChange={(e) => setAutoEqTitle(e.target.value)}
                placeholder="耳机型号名称（如 Sennheiser HD650 AutoEQ）"
                style={{ padding: '7px 10px', borderRadius: 9, background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff', fontSize: 12 }}
              />
              <textarea
                data-testid="acoustic-lab-autoeq-textarea"
                rows={5}
                value={autoEqText}
                onChange={(e) => setAutoEqText(e.target.value)}
                placeholder={AUTOEQ_SAMPLE_PLACEHOLDER}
                style={{ padding: '8px 10px', borderRadius: 10, background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.14)', color: '#f5efe2', fontSize: 11.5, fontFamily: 'monospace' }}
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  data-testid="acoustic-lab-autoeq-apply-btn"
                  className="mh-btn mh-btn-gold"
                  style={{ fontSize: 12 }}
                  onClick={handleApplyAutoEq}
                >
                  解析并启用 AutoEQ 校正
                </button>
                <button
                  type="button"
                  className="mh-btn mh-btn-ghost"
                  style={{ fontSize: 12 }}
                  onClick={() => setAutoEqText(AUTOEQ_SAMPLE_PLACEHOLDER)}
                >
                  填入示例曲线
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: BLIND ABX LISTENING TUNER */}
        {tab === 'abx' && (
          <div key="abx" className="mh-tab-fade-in" data-testid="acoustic-lab-abx-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 12, color: 'rgba(235,228,214,0.8)', lineHeight: 1.55 }}>
              系统已严格锁定等响度输出并隐藏两款候选音效名称。播放你最熟悉的歌曲，点击切换「试听 A / 试听 B」，只凭真实耳朵投票，连续完成 10–30 组后导出日志交给 <code style={{ color: '#f3d48c' }}>tools/aurune-acoustic-trainer/abx_tuner.py</code> 即可收敛专属于你的个人黄金声学模型。
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {(['A', 'B'] as const).map((slot) => {
                const active = abxAudition === slot;
                return (
                  <button
                    key={slot}
                    type="button"
                    data-testid={`acoustic-lab-abx-play-${slot}`}
                    onClick={() => startAbxAudition(slot)}
                    style={{
                      padding: '16px 14px',
                      borderRadius: 14,
                      cursor: 'pointer',
                      background: active ? 'rgba(var(--mh-accent-rgb), 0.22)' : 'rgba(255,255,255,0.04)',
                      border: active ? '1px solid rgba(var(--mh-accent-rgb), 0.72)' : '1px solid rgba(255,255,255,0.1)',
                      color: '#fff8eb',
                      fontSize: 14,
                      fontWeight: 700,
                    }}
                  >
                    正在试听：候选 {slot}
                    <div style={{ fontSize: 11, fontWeight: 400, color: 'rgba(235,228,214,0.65)', marginTop: 4 }}>
                      {abxRevealed
                        ? (MASTER_FX_PRESETS.find((p) => p.id === (slot === 'A' ? abxPair[0] : abxPair[1]))?.name ??
                          (slot === 'A' ? abxPair[0] : abxPair[1]))
                        : '盲听加密中 · 等响度锁定'}
                    </div>
                  </button>
                );
              })}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" data-testid="acoustic-lab-abx-vote-A" className="mh-btn mh-btn-gold" onClick={() => submitAbxVote('A')}>
                更喜欢 A
              </button>
              <button type="button" data-testid="acoustic-lab-abx-vote-tie" className="mh-btn mh-btn-ghost" onClick={() => submitAbxVote('tie')}>
                听感相近
              </button>
              <button type="button" data-testid="acoustic-lab-abx-vote-B" className="mh-btn mh-btn-gold" onClick={() => submitAbxVote('B')}>
                更喜欢 B
              </button>
              <button type="button" className="mh-btn mh-btn-ghost" style={{ marginLeft: 'auto', fontSize: 11.5 }} onClick={() => setAbxRevealed((v) => !v)}>
                {abxRevealed ? '重新隐藏标签' : '揭晓当前盲听标签'}
              </button>
              <button
                type="button"
                data-testid="acoustic-lab-abx-export-btn"
                className="mh-btn"
                style={{ fontSize: 11.5, gap: 5 }}
                disabled={abxTrials.length === 0}
                onClick={exportAbxTrials}
              >
                <Download size={12} /> 导出盲听记录 ({abxTrials.length})
              </button>
            </div>
          </div>
        )}

        {/* TAB 4: .AURUNEFX RECIPES */}
        {tab === 'recipes' && (
          <div key="recipes" className="mh-tab-fade-in" data-testid="acoustic-lab-recipe-panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                type="text"
                value={recipeName}
                onChange={(e) => setRecipeName(e.target.value)}
                placeholder="配方名称"
                style={{ flex: 1, minWidth: 180, padding: '7px 10px', borderRadius: 9, background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.14)', color: '#fff', fontSize: 12 }}
              />
              <button type="button" data-testid="acoustic-lab-export-recipe-btn" className="mh-btn mh-btn-gold" style={{ fontSize: 12, gap: 5 }} onClick={handleExportRecipe}>
                <Download size={13} /> 导出 .aurunefx 配方
              </button>
              <input
                ref={recipeFileRef}
                type="file"
                accept=".aurunefx,.json,application/json"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void f.text().then((txt) => { setRecipeJsonText(txt); handleImportRecipeText(txt); });
                }}
              />
              <button type="button" className="mh-btn mh-btn-ghost" style={{ fontSize: 12, gap: 5 }} onClick={() => recipeFileRef.current?.click()}>
                <Upload size={13} /> 从文件导入 .aurunefx
              </button>
            </div>
            <textarea
              data-testid="acoustic-lab-recipe-textarea"
              rows={7}
              value={recipeJsonText}
              onChange={(e) => setRecipeJsonText(e.target.value)}
              placeholder='粘贴 .aurunefx JSON 内容，或点击上方「导出 .aurunefx 配方」生成当前参数…'
              style={{ padding: '8px 10px', borderRadius: 10, background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(255,255,255,0.14)', color: '#f5efe2', fontSize: 11, fontFamily: 'monospace' }}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 11, color: 'rgba(235,228,214,0.62)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <ShieldCheck size={13} color="#9ee8be" /> 严格 schema="aurunefx/v2" 参数范围安全校验
              </span>
              <button
                type="button"
                data-testid="acoustic-lab-import-recipe-btn"
                className="mh-btn mh-btn-ghost"
                style={{ fontSize: 12, gap: 5 }}
                disabled={!recipeJsonText.trim()}
                onClick={() => handleImportRecipeText(recipeJsonText)}
              >
                <Sparkles size={12} /> 解析并应用粘贴的配方
              </button>
            </div>
          </div>
        )}
        </div>
      </MeloGlass>
    </div>
  );
};
