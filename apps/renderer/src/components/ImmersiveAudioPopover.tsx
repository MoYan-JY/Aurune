// SPDX-License-Identifier: GPL-3.0-only

import React, { useMemo, useRef, useState } from 'react';
import { Headphones, Radio, RotateCcw, Sliders, Sparkles, Trash2, Upload, Waves, X } from 'lucide-react';
import {
  buildMasterFxFromPreset,
  computeBinauralStemPositions,
  computeChorusExpansionParams,
  DEFAULT_APP_SETTINGS,
  DEFAULT_MASTER_FX_SETTINGS,
  MASTER_FX_PRESETS,
  normalizeMasterFxPresetId,
  type AcousticChamberId,
  type BinauralPresetId,
  type ImmersiveAudioSettings,
  type MasterAudioFxSettings,
  type MasterFxPresetId,
  type RitualStartMode,
  type SpatialStemKey,
} from '@meloharbor/shared';
import { MeloGlass } from '../glass/MeloGlass';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { usePlayerStore } from '../stores/usePlayerStore';
import { getAudioCraftEngine } from '../audio/AudioCraftEngine';

const BINAURAL_PRESETS: Array<{ id: BinauralPresetId; label: string; desc: string }> = [
  { id: 'livehouse_front', label: 'Livehouse 前排', desc: '主唱居中、乐队宽弧环绕' },
  { id: 'orbit_360', label: '星轨 360°', desc: '伴奏星轨缓转、主唱稳锁中轴' },
  { id: 'whisper_close', label: '耳畔私语', desc: '极近距温暖亲密人声' },
  { id: 'custom', label: '自定义雷达', desc: '拖拽下方 4 轨音球排座' },
];

const CHAMBER_CARDS: Array<{ id: AcousticChamberId; label: string; subtitle: string }> = [
  { id: 'off', label: '原声直通', subtitle: '无物理听音舱染音' },
  { id: 'next_room', label: '隔壁深夜', subtitle: '隔墙衰减低通 + 暖暗回响' },
  { id: 'car_cabin', label: '雨夜车厢', subtitle: '密闭车厢中频电台包围感' },
  { id: 'warm_tape', label: '暖机磁带', subtitle: '偶次谐波饱和 + 0.15% 抖晃' },
  { id: 'underwater', label: '深海潜航', subtitle: '深潜闷水滤境 · 按住浮出水面' },
  { id: 'late_night', label: '深夜轻语', subtitle: 'Fletcher-Munson 等响度护耳' },
];

const RITUAL_OPTIONS: Array<{ id: RitualStartMode; label: string }> = [
  { id: 'off', label: '直出无前奏' },
  { id: 'vinyl_needle', label: '黑胶落针 (0.45s)' },
  { id: 'tape_engage', label: '磁带入仓 (0.45s)' },
];

const STEM_NODES: Array<{ key: SpatialStemKey; label: string; color: string }> = [
  { key: 'vocals', label: '人声', color: '#f3d07c' },
  { key: 'drums', label: '鼓点', color: '#ff8a6b' },
  { key: 'bass', label: '贝斯', color: '#70b8ff' },
  { key: 'other', label: '伴奏', color: '#a2f0c1' },
];

export const ImmersiveAudioPopover: React.FC = () => {
  const open = usePlayerStore((s) => s.immersivePopoverOpen);
  const setOpen = usePlayerStore((s) => s.setImmersivePopoverOpen);
  const setAcousticLabOpen = usePlayerStore((s) => s.setAcousticLabOpen);
  const audio = usePlayerStore((s) => s.settings.audio);
  const isChorusActive = usePlayerStore((s) => s.isChorusActive);
  const hifiEnabled = Boolean(audio.hifi?.enabled);
  const updateAudioSettings = usePlayerStore((s) => s.updateAudioSettings);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const def = DEFAULT_APP_SETTINGS.audio.immersive!;
  const imm: ImmersiveAudioSettings = {
    binaural: { ...def.binaural, ...(audio.immersive?.binaural ?? {}) },
    chamber: { ...def.chamber, ...(audio.immersive?.chamber ?? {}) },
    chorusExpander: { ...def.chorusExpander, ...(audio.immersive?.chorusExpander ?? {}) },
    ritual: { ...def.ritual, ...(audio.immersive?.ritual ?? {}) },
  };

  const masterFx: MasterAudioFxSettings = {
    ...DEFAULT_MASTER_FX_SETTINGS,
    ...(audio.masterFx ?? {}),
  };

  const radarRef = useRef<HTMLDivElement | null>(null);
  const irFileInputRef = useRef<HTMLInputElement | null>(null);
  const [draggingStem, setDraggingStem] = useState<SpatialStemKey | null>(null);
  const [surfacedHeld, setSurfacedHeld] = useState(false);
  const [irLoading, setIrLoading] = useState(false);
  const [fineTuneExpanded, setFineTuneExpanded] = useState(false);

  const patchMasterFx = (patch: Partial<MasterAudioFxSettings>) => {
    void updateAudioSettings({
      masterFx: {
        ...masterFx,
        ...patch,
      },
    });
  };

  const selectMasterPreset = (presetId: Exclude<MasterFxPresetId, 'custom'>) => {
    const next = buildMasterFxFromPreset(presetId, masterFx);
    void updateAudioSettings({ masterFx: next });
  };

  const handleLoadIrFile = async (file: File | null | undefined) => {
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
      pushToast(
        `已加载脉冲响应「${info.name}」(${info.durationSec}s · ${Math.round(info.sampleRate / 1000)}kHz · 自动等能量归一化)`,
        'success'
      );
    } catch {
      pushToast('脉冲文件解码失败，请选择标准 PCM .wav 或 .irs 文件', 'warn');
    } finally {
      setIrLoading(false);
      if (irFileInputRef.current) {
        irFileInputRef.current.value = '';
      }
    }
  };

  const handleClearIr = () => {
    getAudioCraftEngine()?.clearCustomConvolverIr();
    patchMasterFx({
      convolverEnabled: false,
      convolverName: null,
    });
    pushToast('已移除自定义卷积脉冲', 'info');
  };

  const canonicalPreset = normalizeMasterFxPresetId(masterFx.preset);
  const activePresetDef = MASTER_FX_PRESETS.find((p) => p.id === canonicalPreset);
  const activePresetLabel =
    canonicalPreset === 'custom'
      ? '自定义精调'
      : activePresetDef?.name ?? '原声直通';
  const liveIrStatus = getAudioCraftEngine()?.getCustomConvolverStatus();
  const irNeedsReimport =
    Boolean(masterFx.convolverName) &&
    Boolean(liveIrStatus && !liveIrStatus.loaded);
  const masterFxIsActive =
    masterFx.preset !== 'off' ||
    (masterFx.convolverEnabled && Boolean(masterFx.convolverName) && !irNeedsReimport) ||
    masterFx.bassBoost > 0.005 ||
    masterFx.clarity > 0.005 ||
    Math.abs(masterFx.stereoWidth - 0.5) > 0.005 ||
    masterFx.tubeWarmth > 0.005 ||
    masterFx.crossfeed > 0.005 ||
    masterFx.surroundReverb > 0.005;

  const patchImm = (patch: Partial<ImmersiveAudioSettings>) => {
    void updateAudioSettings({
      immersive: {
        binaural: patch.binaural ? { ...imm.binaural, ...patch.binaural } : imm.binaural,
        chamber: patch.chamber ? { ...imm.chamber, ...patch.chamber } : imm.chamber,
        chorusExpander: patch.chorusExpander
          ? { ...imm.chorusExpander, ...patch.chorusExpander }
          : imm.chorusExpander,
        ritual: patch.ritual ? { ...imm.ritual, ...patch.ritual } : imm.ritual,
      },
    });
  };

  const stemPositions = useMemo(
    () =>
      computeBinauralStemPositions({
        preset: imm.binaural.preset === 'off' ? 'livehouse_front' : imm.binaural.preset,
        timeSec: 1.2,
        chorusEnergy: isChorusActive ? 0.85 : 0.2,
        stageYawRad: 0,
        stageCoupled: imm.binaural.stageCoupled,
        customPositions: imm.binaural.customPositions,
      }),
    [imm.binaural.preset, imm.binaural.stageCoupled, imm.binaural.customPositions, isChorusActive]
  );

  const chorusPreview = useMemo(
    () =>
      computeChorusExpansionParams(
        isChorusActive ? 0.88 : 0.16,
        imm.chorusExpander.enabled,
        imm.chorusExpander.intensity
      ),
    [isChorusActive, imm.chorusExpander.enabled, imm.chorusExpander.intensity]
  );

  const { shouldRender, isExiting } = useAnimatedPresence(open, 170);
  if (!shouldRender) return null;

  const updateRadarCoord = (clientX: number, clientY: number, stemKey: SpatialStemKey) => {
    const el = radarRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = Math.max(-2.5, Math.min(2.5, (((clientX - rect.left) / rect.width) * 2 - 1) * 2.5));
    const nz = Math.max(-3.2, Math.min(2.5, (((clientY - rect.top) / rect.height) * 2 - 1) * 2.8));
    patchImm({
      binaural: {
        ...imm.binaural,
        enabled: true,
        preset: 'custom',
        customPositions: {
          ...(imm.binaural.customPositions ?? {}),
          [stemKey]: { x: Number(nx.toFixed(2)), z: Number(nz.toFixed(2)) },
        },
      },
    });
  };

  return (
    <>
      <div className="mh-mobile-sheet-backdrop" onClick={() => setOpen(false)} />
      <div
        data-testid="immersive-audio-popover"
        className={`mh-presence-popover ${isExiting ? 'is-exiting' : ''}`}
      style={{
        position: 'fixed',
        right: 'min(22px, 3vw)',
        top: 'calc(64px + var(--mh-safe-top, 0px))',
        bottom: 'calc(96px + var(--mh-safe-bottom, 0px))',
        width: 454,
        maxWidth: 'calc(100vw - 24px)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        zIndex: 96,
      }}
    >
      <MeloGlass
        interactive={false}
        style={{
          flex: '1 1 auto',
          minHeight: 0,
          maxHeight: '100%',
          borderRadius: 20,
          padding: 16,
          background: 'rgba(13, 12, 11, 0.88)',
          border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.62)',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
        }}
      >
        {/* Pinned Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <Headphones size={16} color="var(--mh-accent)" style={{ flexShrink: 0 }} />
            <span style={{ fontSize: 14, fontWeight: 600, color: '#fffdf8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Aurune SoundCraft · 大师音效 & 沉浸声场
            </span>
          </div>
          <button
            type="button"
            className="mh-btn mh-btn-ghost"
            style={{ padding: 5, flexShrink: 0 }}
            onClick={() => setOpen(false)}
            aria-label="关闭沉浸听音面板"
          >
            <X size={15} />
          </button>
        </div>

        <div
          data-testid="immersive-audio-scroll-body"
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-y',
            paddingRight: 2,
          }}
        >

        {hifiEnabled && (
          <div
            data-testid="immersive-hifi-bypass-notice"
            style={{
              marginBottom: 12,
              padding: '7px 10px',
              borderRadius: 10,
              background: 'rgba(230, 195, 122, 0.12)',
              border: '1px solid rgba(230, 195, 122, 0.35)',
              fontSize: 11.5,
              color: '#f5dfa6',
            }}
          >
            Hi-Fi {usePlayerStore.getState().capabilities.isMac ? 'CoreAudio' : 'WASAPI'} 独占模式已开启：以下 WebAudio 渲染引擎已自动旁路，确保原码直出无染。
          </div>
        )}

        {/* Section S0: Aurune SoundCraft Master Audio FX Engine (6 Profiles + Fine Sliders + Custom WAV/IRS Convolver) */}
        <div
          data-testid="master-fx-section"
          style={{
            padding: 12,
            borderRadius: 14,
            background:
              'linear-gradient(155deg, rgba(230, 195, 122, 0.085), rgba(255, 255, 255, 0.025))',
            border: '1px solid rgba(var(--mh-accent-rgb), 0.28)',
            marginBottom: 12,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              marginBottom: 9,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Sliders size={14} color="var(--mh-accent)" />
              <span style={{ fontSize: 12.5, fontWeight: 600, color: '#fff8eb' }}>
                S0 · 大师声学音效引擎
              </span>
              <span
                data-testid="master-fx-active-badge"
                style={{
                  fontSize: 10,
                  padding: '2px 7px',
                  borderRadius: 999,
                  background: masterFxIsActive
                    ? 'rgba(var(--mh-accent-rgb), 0.22)'
                    : 'rgba(255,255,255,0.08)',
                  color: masterFxIsActive ? '#f6d992' : 'rgba(235,228,214,0.68)',
                  border: masterFxIsActive
                    ? '1px solid rgba(var(--mh-accent-rgb), 0.45)'
                    : '1px solid rgba(255,255,255,0.1)',
                }}
              >
                {activePresetLabel}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <button
                type="button"
                data-testid="master-fx-open-lab-btn"
                className="mh-btn mh-btn-gold"
                style={{ fontSize: 10.5, padding: '3px 8px' }}
                onClick={() => {
                  setOpen(false);
                  setAcousticLabOpen(true);
                }}
              >
                声学实验室 →
              </button>
              <button
                type="button"
                data-testid="master-fx-toggle-finetune"
                className={`mh-btn mh-btn-ghost ${fineTuneExpanded ? 'mh-btn-active' : ''}`}
                style={{ fontSize: 10.5, padding: '3px 8px' }}
                onClick={() => setFineTuneExpanded((v) => !v)}
              >
                {fineTuneExpanded ? '收起精调' : '高级精调'}
              </button>
              <button
                type="button"
                data-testid="master-fx-reset-btn"
                className="mh-btn mh-btn-ghost"
                style={{ fontSize: 10.5, padding: '3px 7px', gap: 3 }}
                onClick={() =>
                  void updateAudioSettings({
                    masterFx: {
                      ...buildMasterFxFromPreset('off', masterFx),
                      convolverEnabled: false,
                    },
                  })
                }
                title="一键重置全部大师音效与卷积为原声直通"
              >
                <RotateCcw size={11} />
                原声
              </button>
            </div>
          </div>

          {/* 6 Master Acoustic Profile Cards + Bypass */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 7, marginBottom: 10 }}>
            {MASTER_FX_PRESETS.map((preset) => {
              const active = canonicalPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`master-fx-preset-${preset.id}`}
                  onClick={() => selectMasterPreset(preset.id)}
                  style={{
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: 11,
                    cursor: 'pointer',
                    background: active
                      ? 'linear-gradient(135deg, rgba(var(--mh-accent-rgb), 0.24), rgba(var(--mh-accent-rgb), 0.08))'
                      : 'rgba(255, 255, 255, 0.035)',
                    border: active
                      ? '1px solid rgba(var(--mh-accent-rgb), 0.65)'
                      : '1px solid rgba(255, 255, 255, 0.08)',
                    boxShadow: active ? '0 0 16px rgba(var(--mh-accent-rgb), 0.16)' : 'none',
                    transition: 'border-color 140ms ease, background 140ms ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        color: active ? '#fff8e8' : 'rgba(245, 238, 224, 0.9)',
                      }}
                    >
                      {preset.name}
                    </span>
                    <span
                      style={{
                        fontSize: 9.5,
                        padding: '1px 5px',
                        borderRadius: 6,
                        background: active ? 'rgba(var(--mh-accent-rgb), 0.28)' : 'rgba(255,255,255,0.07)',
                        color: active ? '#fae0a0' : 'rgba(235, 228, 214, 0.6)',
                        flexShrink: 0,
                      }}
                    >
                      {preset.badge}
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: 10,
                      color: 'rgba(235, 228, 214, 0.62)',
                      marginTop: 3,
                      lineHeight: 1.32,
                    }}
                  >
                    {preset.subtitle}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Live 6-Parameter Mastering Sliders */}
          {fineTuneExpanded && (
            <div
              data-testid="master-fx-finetune-sliders"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: '8px 12px',
                padding: '9px 10px',
                borderRadius: 11,
                background: 'rgba(0, 0, 0, 0.26)',
                border: '1px solid rgba(255, 255, 255, 0.07)',
                marginBottom: 10,
              }}
            >
              {(
                [
                  {
                    key: 'bassBoost',
                    label: '次低音谐波激励',
                    value: masterFx.bassBoost,
                    display: `${Math.round(masterFx.bassBoost * 100)}%`,
                  },
                  {
                    key: 'clarity',
                    label: '高频防齿音解析',
                    value: masterFx.clarity,
                    display: `${Math.round(masterFx.clarity * 100)}%`,
                  },
                  {
                    key: 'stereoWidth',
                    label: '立体声场宽度',
                    value: masterFx.stereoWidth,
                    display: `${Math.round(masterFx.stereoWidth * 200)}%`,
                  },
                  {
                    key: 'tubeWarmth',
                    label: '甲类胆机暖度',
                    value: masterFx.tubeWarmth,
                    display: `${Math.round(masterFx.tubeWarmth * 100)}%`,
                  },
                  {
                    key: 'crossfeed',
                    label: 'BS2B 耳机互馈',
                    value: masterFx.crossfeed,
                    display: `${Math.round(masterFx.crossfeed * 100)}%`,
                  },
                  {
                    key: 'surroundReverb',
                    label: '影院早反射环绕',
                    value: masterFx.surroundReverb,
                    display: `${Math.round(masterFx.surroundReverb * 100)}%`,
                  },
                ] as const
              ).map((ctrl) => (
                <label key={ctrl.key} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: 10.5,
                      color: 'rgba(240, 232, 218, 0.86)',
                    }}
                  >
                    <span>{ctrl.label}</span>
                    <span style={{ color: '#f2d389', fontVariantNumeric: 'tabular-nums' }}>
                      {ctrl.display}
                    </span>
                  </div>
                  <input
                    type="range"
                    data-testid={`master-fx-slider-${ctrl.key}`}
                    min={0}
                    max={1}
                    step={0.01}
                    value={ctrl.value}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      patchMasterFx({
                        preset: masterFx.preset === 'off' ? 'custom' : masterFx.preset,
                        [ctrl.key]: val,
                      });
                    }}
                    style={{ width: '100%', accentColor: 'var(--mh-accent)' }}
                  />
                </label>
              ))}
              <div
                style={{
                  gridColumn: '1 / -1',
                  fontSize: 10,
                  color: 'rgba(235, 228, 214, 0.52)',
                  marginTop: 2,
                }}
              >
                全链路内置 150Hz 低频锁中防相位抵消 + 自动等响度补偿，切换音效不炸耳不破音。
              </div>
            </div>
          )}

          {/* Custom .wav / .irs Convolver Engine */}
          <div
            data-testid="master-fx-convolver-box"
            style={{
              padding: '8px 10px',
              borderRadius: 11,
              background: 'rgba(255, 255, 255, 0.03)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
            }}
          >
            <input
              ref={irFileInputRef}
              type="file"
              accept=".wav,.irs,audio/wav,audio/x-wav"
              style={{ display: 'none' }}
              onChange={(e) => void handleLoadIrFile(e.target.files?.[0])}
            />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 11.5, fontWeight: 600, color: '#f5efe2' }}>
                  自定义脉冲响应卷积器 (.wav / .irs)
                </div>
                <div
                  style={{
                    fontSize: 10,
                    color: irNeedsReimport ? '#f3c66c' : 'rgba(235, 228, 214, 0.6)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {masterFx.convolverName
                    ? irNeedsReimport
                      ? `「${masterFx.convolverName}」为大文件，重启后请重新导入`
                      : `当前脉冲：${masterFx.convolverName}`
                    : '兼容 ViPER4Android .irs 与录音室 .wav 脉冲 · 自动等能量归一化'}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                <button
                  type="button"
                  data-testid="master-fx-load-ir-btn"
                  className="mh-btn mh-btn-ghost"
                  style={{ fontSize: 10.5, padding: '4px 8px', gap: 4 }}
                  disabled={irLoading}
                  onClick={() => irFileInputRef.current?.click()}
                >
                  <Upload size={11} />
                  {irLoading ? '解码中...' : '导入脉冲'}
                </button>
                {masterFx.convolverName && (
                  <>
                    <button
                      type="button"
                      data-testid="master-fx-toggle-ir-btn"
                      className={`mh-btn mh-btn-ghost ${masterFx.convolverEnabled ? 'mh-btn-active' : ''}`}
                      style={{ fontSize: 10.5, padding: '4px 8px' }}
                      onClick={() => patchMasterFx({ convolverEnabled: !masterFx.convolverEnabled })}
                    >
                      {masterFx.convolverEnabled ? '已启用' : '已旁路'}
                    </button>
                    <button
                      type="button"
                      data-testid="master-fx-clear-ir-btn"
                      className="mh-btn mh-btn-ghost"
                      style={{ padding: 4 }}
                      onClick={handleClearIr}
                      title="清除自定义脉冲"
                      aria-label="清除自定义脉冲"
                    >
                      <Trash2 size={11} />
                    </button>
                  </>
                )}
              </div>
            </div>
            {masterFx.convolverName && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 7 }}>
                <span style={{ fontSize: 10.5, color: 'rgba(235, 228, 214, 0.72)', flexShrink: 0 }}>
                  卷积干湿比
                </span>
                <input
                  type="range"
                  data-testid="master-fx-slider-convolverMix"
                  min={0}
                  max={1}
                  step={0.01}
                  value={masterFx.convolverMix}
                  onChange={(e) => patchMasterFx({ convolverMix: Number(e.target.value) })}
                  style={{ flex: 1, accentColor: 'var(--mh-accent)' }}
                />
                <span style={{ fontSize: 10.5, color: '#f2d389', width: 34, textAlign: 'right' }}>
                  {Math.round(masterFx.convolverMix * 100)}%
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Section A1: 3D HRTF Binaural Spatial Soundstage + Draggable Radar */}
        <div
          style={{
            padding: 12,
            borderRadius: 14,
            background: 'rgba(255, 255, 255, 0.035)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            marginBottom: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, color: '#f7f1e6' }}>A1 · 3D 双耳空间声场 (HRTF)</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'rgba(235,228,214,0.8)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={imm.binaural.stageCoupled}
                  onChange={(e) =>
                    patchImm({ binaural: { ...imm.binaural, stageCoupled: e.target.checked } })
                  }
                />
                声随景动
              </label>
              <button
                type="button"
                data-testid="btn-toggle-binaural"
                className={`mh-btn mh-btn-ghost ${imm.binaural.enabled ? 'mh-btn-active' : ''}`}
                style={{ fontSize: 11, padding: '3px 9px' }}
                onClick={() =>
                  patchImm({
                    binaural: {
                      ...imm.binaural,
                      enabled: !imm.binaural.enabled,
                      preset: imm.binaural.preset === 'off' ? 'livehouse_front' : imm.binaural.preset,
                    },
                  })
                }
              >
                {imm.binaural.enabled ? '已开启' : '开启'}
              </button>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6, marginBottom: 10 }}>
            {BINAURAL_PRESETS.map((pr) => (
              <button
                key={pr.id}
                type="button"
                data-testid={`binaural-preset-${pr.id}`}
                className={`mh-btn mh-btn-ghost ${imm.binaural.enabled && imm.binaural.preset === pr.id ? 'mh-btn-active' : ''}`}
                style={{
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  padding: '6px 9px',
                  fontSize: 11.5,
                  textAlign: 'left',
                  gap: 2,
                }}
                onClick={() =>
                  patchImm({ binaural: { ...imm.binaural, enabled: true, preset: pr.id } })
                }
              >
                <span style={{ fontWeight: 600 }}>{pr.label}</span>
                <span style={{ fontSize: 10, opacity: 0.72 }}>{pr.desc}</span>
              </button>
            ))}
          </div>

          {/* Interactive 3D Soundstage Radar Pad */}
          <div
            ref={radarRef}
            data-testid="binaural-radar-pad"
            onPointerMove={(e) => {
              if (draggingStem) updateRadarCoord(e.clientX, e.clientY, draggingStem);
            }}
            onPointerUp={() => setDraggingStem(null)}
            onPointerLeave={() => setDraggingStem(null)}
            style={{
              position: 'relative',
              height: 126,
              borderRadius: 12,
              background:
                'radial-gradient(circle at 50% 50%, rgba(var(--mh-accent-rgb), 0.14) 0%, rgba(10, 12, 16, 0.72) 72%)',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              overflow: 'hidden',
              userSelect: 'none',
              touchAction: 'none',
            }}
          >
            {[28, 52, 76].map((r) => (
              <div
                key={r}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  width: r * 2,
                  height: r * 2,
                  transform: 'translate(-50%, -50%)',
                  borderRadius: '50%',
                  border: '1px dashed rgba(255,255,255,0.12)',
                  pointerEvents: 'none',
                }}
              />
            ))}
            <div
              style={{
                position: 'absolute',
                left: '50%',
                top: '50%',
                transform: 'translate(-50%, -50%)',
                width: 16,
                height: 16,
                borderRadius: '50%',
                background: 'rgba(255,255,255,0.2)',
                border: '1px solid rgba(255,255,255,0.75)',
                fontSize: 9,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#fff',
                pointerEvents: 'none',
              }}
            >
              耳
            </div>

            {STEM_NODES.map((node) => {
              const c = stemPositions[node.key];
              const leftPct = Math.max(8, Math.min(92, (c.x / 5 + 0.5) * 100));
              const topPct = Math.max(12, Math.min(88, (c.z / 6.4 + 0.62) * 100));
              return (
                <div
                  key={node.key}
                  data-testid={`radar-stem-${node.key}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setDraggingStem(node.key);
                  }}
                  style={{
                    position: 'absolute',
                    left: `${leftPct}%`,
                    top: `${topPct}%`,
                    transform: 'translate(-50%, -50%)',
                    padding: '3px 7px',
                    borderRadius: 999,
                    background: 'rgba(12, 11, 10, 0.86)',
                    border: `1.5px solid ${node.color}`,
                    boxShadow: `0 0 12px ${node.color}55`,
                    color: node.color,
                    fontSize: 10.5,
                    fontWeight: 600,
                    cursor: 'grab',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {node.label}
                </div>
              );
            })}
          </div>
        </div>

        {/* Section A2: 5 Physical Acoustic Chambers + Distance Slider */}
        <div
          style={{
            padding: 12,
            borderRadius: 14,
            background: 'rgba(255, 255, 255, 0.035)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            marginBottom: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, color: '#f7f1e6' }}>
              <Radio size={14} color="var(--mh-accent)" /> A2 · 物理声学沉浸舱 (5 滤境)
            </div>
            <span style={{ fontSize: 11, color: 'rgba(235,228,214,0.68)' }}>
              距离感 {Math.round(imm.chamber.distance * 100)}%
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, marginBottom: 10 }}>
            {CHAMBER_CARDS.map((ch) => (
              <button
                key={ch.id}
                type="button"
                data-testid={`chamber-${ch.id}`}
                className={`mh-btn mh-btn-ghost ${imm.chamber.mode === ch.id ? 'mh-btn-active' : ''}`}
                style={{ padding: '6px 7px', fontSize: 11, justifyContent: 'center' }}
                onClick={() => patchImm({ chamber: { ...imm.chamber, mode: ch.id } })}
                title={ch.subtitle}
              >
                {ch.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, color: 'rgba(235,228,214,0.7)', whiteSpace: 'nowrap' }}>近场</span>
            <input
              data-testid="chamber-distance-slider"
              className="mh-slider"
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={imm.chamber.distance}
              onChange={(e) =>
                patchImm({ chamber: { ...imm.chamber, distance: Number(e.target.value) } })
              }
              style={{ flex: 1 }}
            />
            <span style={{ fontSize: 11, color: 'rgba(235,228,214,0.7)', whiteSpace: 'nowrap' }}>远场</span>
          </div>

          {imm.chamber.mode === 'underwater' && (
            <button
              type="button"
              data-testid="btn-underwater-surface"
              className={`mh-btn ${surfacedHeld ? 'mh-btn-gold' : 'mh-btn-ghost'}`}
              style={{ width: '100%', marginTop: 8, fontSize: 11.5, justifyContent: 'center' }}
              onPointerDown={() => {
                setSurfacedHeld(true);
                getAudioCraftEngine()?.setUnderwaterSurfaced(true);
              }}
              onPointerUp={() => {
                setSurfacedHeld(false);
                getAudioCraftEngine()?.setUnderwaterSurfaced(false);
              }}
              onPointerLeave={() => {
                if (surfacedHeld) {
                  setSurfacedHeld(false);
                  getAudioCraftEngine()?.setUnderwaterSurfaced(false);
                }
              }}
            >
              {surfacedHeld ? '✦ 已浮出水面 · 全频清澈展开' : '按住浮出水面（瞬时打开全频空气感）'}
            </button>
          )}
        </div>

        {/* Section A3: Dynamic Chorus Acoustic Expander */}
        <div
          style={{
            padding: 12,
            borderRadius: 14,
            background: 'rgba(255, 255, 255, 0.035)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            marginBottom: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, color: '#f7f1e6' }}>
              <Sparkles size={14} color="var(--mh-accent)" /> A3 · 副歌呼吸动态声场 (M/S)
            </div>
            <button
              type="button"
              data-testid="btn-toggle-chorus-expander"
              className={`mh-btn mh-btn-ghost ${imm.chorusExpander.enabled ? 'mh-btn-active' : ''}`}
              style={{ fontSize: 11, padding: '3px 9px' }}
              onClick={() =>
                patchImm({
                  chorusExpander: {
                    ...imm.chorusExpander,
                    enabled: !imm.chorusExpander.enabled,
                  },
                })
              }
            >
              {imm.chorusExpander.enabled ? '已开启' : '关闭'}
            </button>
          </div>
          <div style={{ fontSize: 11, color: 'rgba(235,228,214,0.72)', marginBottom: 6 }}>
            当前宽度 {chorusPreview.stereoWidth.toFixed(2)}x · 空气感 +{chorusPreview.airShelfGainDb.toFixed(1)}dB · 暖低频 +
            {chorusPreview.warmBassGainDb.toFixed(1)}dB
          </div>
          <input
            className="mh-slider"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={imm.chorusExpander.intensity}
            onChange={(e) =>
              patchImm({
                chorusExpander: {
                  ...imm.chorusExpander,
                  intensity: Number(e.target.value),
                },
              })
            }
            style={{ width: '100%' }}
          />
        </div>

        {/* Section A4: Procedural Ritual + 4-7-8 Breathing Sleep Sea + Camelot Harmonic Foley */}
        <div
          style={{
            padding: 12,
            borderRadius: 14,
            background: 'rgba(255, 255, 255, 0.035)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600, color: '#f7f1e6', marginBottom: 8 }}>
            <Waves size={14} color="var(--mh-accent)" /> A4 · 聆听仪式与同调微声
          </div>

          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            {RITUAL_OPTIONS.map((r) => (
              <button
                key={r.id}
                type="button"
                data-testid={`ritual-${r.id}`}
                className={`mh-btn mh-btn-ghost ${imm.ritual.startMode === r.id ? 'mh-btn-active' : ''}`}
                style={{ flex: 1, fontSize: 11, padding: '5px 6px', justifyContent: 'center' }}
                onClick={() => patchImm({ ritual: { ...imm.ritual, startMode: r.id } })}
              >
                {r.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#f2eadc', cursor: 'pointer' }}>
              <input
                data-testid="toggle-sleep-breath-478"
                type="checkbox"
                checked={imm.ritual.breathingSleepEnabled}
                onChange={(e) =>
                  patchImm({
                    ritual: { ...imm.ritual, breathingSleepEnabled: e.target.checked },
                  })
                }
              />
              4-7-8 呼吸助眠海浪
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#f2eadc', cursor: 'pointer' }}>
              <input
                data-testid="toggle-harmonic-foley"
                type="checkbox"
                checked={imm.ritual.harmonicFoleyEnabled}
                onChange={(e) =>
                  patchImm({
                    ritual: { ...imm.ritual, harmonicFoleyEnabled: e.target.checked },
                  })
                }
              />
              Camelot 同调交互微声
            </label>
          </div>
        </div>
        </div>
      </MeloGlass>
    </div>
    </>
  );
};
