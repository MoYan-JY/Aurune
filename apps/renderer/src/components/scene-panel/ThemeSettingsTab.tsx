// SPDX-License-Identifier: GPL-3.0-only

import React, { useRef, useState } from 'react';
import { Film, Image as ImageIcon, Loader2, RotateCcw, Sparkles, Trash2, Upload, X } from 'lucide-react';
import {
  DEFAULT_APP_SETTINGS,
  LYRIC_FONT_CATALOG,
  LYRIC_FONT_CATEGORIES,
} from '@meloharbor/shared';
import { usePlayerStore } from '../../stores/usePlayerStore';
import {
  formatFontSizeLabel,
  importCustomFontFile,
  MAX_CUSTOM_FONT_COUNT,
  removeCustomFontBinary,
} from '../../utils/customFontLoader';
import { SwitchRow, THEME_PRESETS, type ScenePanelScrubProps } from './shared';

export const ThemeSettingsTab: React.FC<ScenePanelScrubProps> = ({
  scrubLabelProps,
  scrubInputProps,
  pickBackdrop,
}) => {
  const settings = usePlayerStore((s) => s.settings);
  const capabilities = usePlayerStore((s) => s.capabilities);
  const updateVisualSettings = usePlayerStore((s) => s.updateVisualSettings);
  const pickBackgroundImage = usePlayerStore((s) => s.pickBackgroundImage);
  const pickCurrentTrackCover = usePlayerStore((s) => s.pickCurrentTrackCover);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [fontCategory, setFontCategory] = useState<
    'all' | 'custom' | 'handwriting' | 'serif' | 'sans' | 'display' | 'mono'
  >('all');
  const customFontInputRef = useRef<HTMLInputElement | null>(null);
  const [importingFont, setImportingFont] = useState(false);

  const { visual } = settings;

  return (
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
  );
};
