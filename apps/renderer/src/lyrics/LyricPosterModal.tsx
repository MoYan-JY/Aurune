// SPDX-License-Identifier: GPL-3.0-only

﻿import React, { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  computeEffectiveLyricOffsetMs,
  computeVocalProminenceEnvelope,
  detectAudioLyricOffsetFromEnvelope,
  hasActiveMeloModCapability,
  lyricMsToAudioPosSec,
  resolveLyricFontCss,
  STAGE_MODE_MANIFEST,
  type StartidePreset,
  type VideoAspectRatio,
  type VideoExportCapabilities,
  type VideoExportFormat,
  type VideoExportProgress,
  type VideoExportResolution,
} from '@meloharbor/shared';
import { ModSlotHost } from '../mods/ModSlotHost';
import { MeloGlass } from '../glass/MeloGlass';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { MicroGuideCard } from '../components/MicroGuideCard';
import { usePlayerStore } from '../stores/usePlayerStore';
import { ensureCustomFontLoadedById } from '../utils/customFontLoader';

const MAX_POSTER_LINES = 20;

type StudioTab = 'poster' | 'video';
type PosterTimeMode = 'datetime' | 'date' | 'off';

function formatPosterTimestamp(date: Date, mode: Exclude<PosterTimeMode, 'off'>): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  if (mode === 'date') return `${y}.${m}.${d}`;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}.${m}.${d}  ${hh}:${mm}`;
}

function formatLyricMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function truncateCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function resolvePreviewAspectSize(aspect: VideoAspectRatio): { w: number; h: number; label: string } {
  if (aspect === '9:16') return { w: 186, h: 330, label: '1080×1920 竖屏短视频' };
  if (aspect === '1:1') return { w: 256, h: 256, label: '1080×1080 方形封面' };
  return { w: 304, h: 171, label: '1920×1080 横屏 PV' };
}

/**
 * 音栈创作工坊（T3.2 + E7）：
 * - Tab 1：静态歌词海报卡（支持 1-20 句、长海报防重叠排版、自定义背景图、剪贴板/PNG 导出）
 * - Tab 2：双通道动态歌词 PV 导出（通道 A 免 FFmpeg 极速 MP4 + ISO BMFF 时长回填；
 *          通道 B 本机 FFmpeg RTX NVENC MP4 / ProRes 4444 透明 Alpha MOV / VP9 透明 WebM；
 *          E7 16:9 / 9:16 抖音小红书安全区 / 1:1 一键构图切换）
 */
export const LyricPosterModal: React.FC = () => {
  const open = usePlayerStore((s) => s.lyricPosterOpen);
  const setOpen = usePlayerStore((s) => s.setLyricPosterOpen);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const activeVideoRef = usePlayerStore((s) => s.activeVideoElementRef);
  const settings = usePlayerStore((s) => s.settings);
  const trackLyricOffsetMs = usePlayerStore((s) => s.trackLyricOffsetMs);
  const loopA = usePlayerStore((s) => s.loopA);
  const loopB = usePlayerStore((s) => s.loopB);
  const durationSec = usePlayerStore((s) => s.durationSec);
  const pushToast = usePlayerStore((s) => s.pushToast);
  const meloMods = usePlayerStore((s) => s.meloMods);
  const meloModSafeMode = usePlayerStore((s) => s.meloModSafeMode);
  const openScenePanel = usePlayerStore((s) => s.openScenePanel);
  const isMac = usePlayerStore((s) => s.capabilities.isMac);

  const pvExportModEnabled = hasActiveMeloModCapability(meloMods, meloModSafeMode, 'lyric_pv_export');
  const [activeTab, setActiveTab] = useState<StudioTab>('poster');

  useEffect(() => {
    if (!pvExportModEnabled && activeTab === 'video') {
      setActiveTab('poster');
    }
  }, [pvExportModEnabled, activeTab]);

  // --- Tab 1: Static Poster state ---
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [customPosterBgUrl, setCustomPosterBgUrl] = useState<string | null>(null);
  const [timeStampMode, setTimeStampMode] = useState<PosterTimeMode>('datetime');
  const [posterCreatedAt, setPosterCreatedAt] = useState<Date>(() => new Date());
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const renderSeqRef = useRef(0);

  // --- Tab 2: Dual-Channel Video Export (E7) state ---
  const [caps, setCaps] = useState<VideoExportCapabilities | null>(null);
  const [aspectRatio, setAspectRatio] = useState<VideoAspectRatio>('16:9');
  const [format, setFormat] = useState<VideoExportFormat>('mp4_fast');
  const [resolution, setResolution] = useState<VideoExportResolution>('1080p');
  const [fps, setFps] = useState<30 | 60>(60);
  const [stageMode, setStageMode] = useState<StartidePreset>(
    settings.visual.startidePreset || 'nebula_vortex'
  );
  const [startSec, setStartSec] = useState<number>(0);
  const [endSec, setEndSec] = useState<number>(12);
  const [selectedPvIndices, setSelectedPvIndices] = useState<number[]>([]);
  const lastPvClickIdxRef = useRef<number | null>(null);
  const [includeAudio, setIncludeAudio] = useState<boolean>(false);
  const [showSafeGuides, setShowSafeGuides] = useState<boolean>(true);
  const [exporting, setExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<VideoExportProgress | null>(null);
  const channelACancelRef = useRef(false);

  const lines = lyrics?.lines ?? [];
  const lyricFontCss = resolveLyricFontCss(
    settings.visual.lyricFontFamily,
    settings.visual.customFonts
  );
  const totalLyricOffsetMs = computeEffectiveLyricOffsetMs(
    lyrics,
    (settings.visual.lyricOffsetMs ?? 0) + (trackLyricOffsetMs ?? 0)
  );
  const safeTrackDurationSec = Math.max(
    8,
    Math.ceil(durationSec || (currentTrack?.durationMs ? currentTrack.durationMs / 1000 : 30))
  );

  const syncRangeFromPvSelection = (nextIndices: number[]) => {
    if (nextIndices.length === 0 || lines.length === 0) return;
    const sorted = [...nextIndices].sort((a, b) => a - b);
    const first = lines[sorted[0]];
    const lastIdx = sorted[sorted.length - 1];
    const last = lines[lastIdx];
    if (!first || !last) return;
    const userOff = (settings.visual.lyricOffsetMs ?? 0) + (trackLyricOffsetMs ?? 0);
    const sSec = Math.max(0, Number(lyricMsToAudioPosSec(first.startMs, lyrics, userOff).toFixed(2)));
    const nextLine = lastIdx + 1 < lines.length ? lines[lastIdx + 1] : null;
    const lastEndMs =
      typeof last.endMs === 'number' && last.endMs > last.startMs + 120
        ? last.endMs
        : nextLine && nextLine.startMs > last.startMs
          ? nextLine.startMs
          : last.startMs + 4000;
    const rawEndSec = Number(lyricMsToAudioPosSec(lastEndMs, lyrics, userOff).toFixed(2));
    const eSec = Math.min(safeTrackDurationSec, Math.max(sSec + 1, rawEndSec));
    setStartSec(sSec);
    setEndSec(Number(eSec.toFixed(2)));
  };

  const togglePvLyricIndex = (idx: number, shiftKey: boolean) => {
    setSelectedPvIndices((prev) => {
      let next: number[];
      if (shiftKey && lastPvClickIdxRef.current !== null) {
        const lo = Math.min(lastPvClickIdxRef.current, idx);
        const hi = Math.max(lastPvClickIdxRef.current, idx);
        const set = new Set(prev);
        for (let k = lo; k <= hi; k++) set.add(k);
        next = Array.from(set).sort((a, b) => a - b);
      } else if (prev.includes(idx)) {
        next = prev.filter((x) => x !== idx);
      } else {
        next = [...prev, idx].sort((a, b) => a - b);
      }
      lastPvClickIdxRef.current = idx;
      if (next.length > 0) {
        syncRangeFromPvSelection(next);
      }
      return next;
    });
  };

  useEffect(() => {
    if (!open) {
      setPreviewUrl('');
      return;
    }
    setPosterCreatedAt(new Date());
    setStageMode(settings.visual.startidePreset || 'nebula_vortex');
    const safeDur = Math.max(
      8,
      Math.round(durationSec || (currentTrack?.durationMs ? currentTrack.durationMs / 1000 : 30))
    );
    const initStart = loopA != null ? Math.floor(loopA) : 0;
    const initEnd =
      loopB != null && loopB > initStart + 1
        ? Math.ceil(loopB)
        : Math.min(safeDur, initStart + 15);
    setStartSec(initStart);
    setEndSec(Math.max(initStart + 3, initEnd));
    setSelectedPvIndices([]);
    lastPvClickIdxRef.current = null;

    if (lines.length > 0) {
      setSelectedIndices(lines.slice(0, Math.min(8, lines.length)).map((_, i) => i));
    } else {
      setSelectedIndices([]);
    }

    window.meloharbor
      .videoExportGetCapabilities()
      .then((c) => {
        setCaps(c);
        if (c.ffmpegAvailable && c.hasRawvideo && (c.hasH264Nvenc || c.hasLibx264)) {
          setFormat((prev) => (prev === 'mp4_fast' ? 'mp4_nvenc' : prev));
        }
      })
      .catch(() => {
        setCaps(null);
      });
  }, [open, currentTrack?.trackId]);

  // Listen to Channel B main-process export progress
  useEffect(() => {
    if (!open) return;
    const off = window.meloharbor.onEvent('videoExport:progress', (raw) => {
      const p = raw as VideoExportProgress;
      setExportProgress(p);
      if (p.phase === 'done' || p.phase === 'error' || p.phase === 'cancelled') {
        setExporting(false);
      }
    });
    return () => off();
  }, [open]);

  // Tab 1 Static Poster offscreen renderer (fresh canvas per invocation, zero overlap!)
  useEffect(() => {
    if (!open || activeTab !== 'poster') return;
    let cancelled = false;
    const seq = ++renderSeqRef.current;

    const renderCard = async () => {
      try {
        await ensureCustomFontLoadedById(settings.visual.lyricFontFamily);
        if (typeof document !== 'undefined' && document.fonts?.load) {
          await Promise.race([
            document.fonts.load(`500 38px ${lyricFontCss}`),
            new Promise((r) => window.setTimeout(r, 400)),
          ]).catch(() => undefined);
        }
      } catch {
        // Non-fatal fallback to system stack
      }
      if (cancelled || seq !== renderSeqRef.current) return;
      const canvas = document.createElement('canvas');

      const chosen =
        selectedIndices.length > 0
          ? selectedIndices.map((i) => lines[i]).filter(Boolean)
          : [{ text: currentTrack?.title || 'Aurune · 3D 空间声场', translation: '' }];

      const W = 900;
      const cardX = 64;
      const cardW = W - 128;
      const mainFontSize = chosen.length > 12 ? 30 : chosen.length > 7 ? 34 : 38;
      const lineStep = Math.round(mainFontSize * 1.48);

      const measureCanvas = document.createElement('canvas');
      const mCtx = measureCanvas.getContext('2d')!;
      mCtx.font = `500 ${mainFontSize}px ${lyricFontCss}`;

      const wrappedItems: Array<{ chunks: string[]; translation?: string }> = [];
      let totalLyricH = 0;
      for (const item of chosen) {
        const text = item.text || '';
        const chunks: string[] = [];
        let cur = '';
        for (const ch of text) {
          if (mCtx.measureText(cur + ch).width > cardW - 96) {
            chunks.push(cur);
            cur = ch;
          } else {
            cur += ch;
          }
        }
        if (cur) chunks.push(cur);
        wrappedItems.push({ chunks, translation: item.translation });
        totalLyricH += chunks.length * lineStep + (item.translation ? 34 : 0) + 16;
      }

      const headerZoneH = 440;
      const cardPaddingTop = 94;
      const footerZoneH = 176;
      const cardH = Math.max(460, cardPaddingTop + totalLyricH + footerZoneH);
      const H = Math.min(4400, Math.max(1260, headerZoneH + cardH + 74));

      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const bgGrad = ctx.createRadialGradient(
        W * 0.5,
        headerZoneH * 0.65,
        40,
        W * 0.5,
        H * 0.45,
        H * 0.85
      );
      bgGrad.addColorStop(0, '#1e1911');
      bgGrad.addColorStop(0.45, '#0b0907');
      bgGrad.addColorStop(1, '#000000');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      const drawSource = (src: CanvasImageSource, sw: number, sh: number, alpha = 0.78) => {
        if (sw <= 0 || sh <= 0) return;
        const scale = Math.max(W / sw, H / sh);
        const dw = sw * scale;
        const dh = sh * scale;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
        ctx.restore();
      };

      const imgSrc = customPosterBgUrl || currentCoverUrl;
      if (imgSrc) {
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            drawSource(img, img.naturalWidth, img.naturalHeight, customPosterBgUrl ? 0.85 : 0.62);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = imgSrc;
        });
      } else if (activeVideoRef && activeVideoRef.readyState >= 2 && activeVideoRef.videoWidth > 0) {
        drawSource(activeVideoRef, activeVideoRef.videoWidth, activeVideoRef.videoHeight, 0.75);
      }

      for (let i = 0; i < 240; i++) {
        const px = (i * 419) % W;
        const py = (i * 733) % H;
        const r = 0.85 + (i % 3) * 0.65;
        ctx.fillStyle =
          i % 3 === 0
            ? 'rgba(255, 255, 255, 0.52)'
            : i % 3 === 1
              ? 'rgba(220, 220, 226, 0.36)'
              : 'rgba(180, 180, 190, 0.28)';
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }

      const veil = ctx.createLinearGradient(0, 0, 0, H);
      veil.addColorStop(0, 'rgba(0, 0, 0, 0.2)');
      veil.addColorStop(0.35, 'rgba(0, 0, 0, 0.48)');
      veil.addColorStop(1, 'rgba(0, 0, 0, 0.92)');
      ctx.fillStyle = veil;
      ctx.fillRect(0, 0, W, H);

      if (currentCoverUrl) {
        await new Promise<void>((resolve) => {
          const cov = new Image();
          cov.crossOrigin = 'anonymous';
          cov.onload = () => {
            const cSize = 260;
            const cx = (W - cSize) / 2;
            const cy = 96;
            ctx.save();
            ctx.beginPath();
            ctx.roundRect(cx, cy, cSize, cSize, 26);
            ctx.clip();
            const sc = Math.max(cSize / cov.naturalWidth, cSize / cov.naturalHeight);
            ctx.drawImage(
              cov,
              cx + (cSize - cov.naturalWidth * sc) / 2,
              cy + (cSize - cov.naturalHeight * sc) / 2,
              cov.naturalWidth * sc,
              cov.naturalHeight * sc
            );
            ctx.restore();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.roundRect(cx, cy, cSize, cSize, 26);
            ctx.stroke();
            resolve();
          };
          cov.onerror = () => resolve();
          cov.src = currentCoverUrl;
        });
      }

      const cardY = headerZoneH;
      ctx.save();
      ctx.fillStyle = 'rgba(14, 12, 9, 0.52)';
      ctx.strokeStyle = 'rgba(230, 195, 122, 0.42)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, 28);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      const accentGrad = ctx.createLinearGradient(cardX + 48, 0, cardX + 120, 0);
      accentGrad.addColorStop(0, '#e6c37a');
      accentGrad.addColorStop(1, 'rgba(230, 195, 122, 0.25)');
      ctx.fillStyle = accentGrad;
      ctx.fillRect(cardX + 48, cardY + 46, 56, 3.5);

      // Top-right magazine-style creation date/time stamp (aligned cleanly opposite the left gold bar)
      if (timeStampMode !== 'off') {
        ctx.save();
        ctx.fillStyle = 'rgba(230, 195, 122, 0.84)';
        ctx.font = '500 20px "Segoe UI Variable Display", "Consolas", monospace';
        ctx.textAlign = 'right';
        ctx.fillText(
          formatPosterTimestamp(posterCreatedAt, timeStampMode),
          cardX + cardW - 48,
          cardY + 54
        );
        ctx.restore();
      }

      if (cancelled || seq !== renderSeqRef.current) return;

      const footerY = cardY + cardH - 80;
      ctx.save();
      ctx.beginPath();
      ctx.rect(cardX + 24, cardY + 68, cardW - 48, Math.max(80, footerY - cardY - 114));
      ctx.clip();

      let y = cardY + cardPaddingTop + 14;
      for (const item of wrappedItems) {
        ctx.fillStyle = '#ffffff';
        ctx.font = `500 ${mainFontSize}px ${lyricFontCss}`;
        for (const chunk of item.chunks) {
          ctx.fillText(chunk, cardX + 48, y);
          y += lineStep;
        }
        if (item.translation) {
          ctx.fillStyle = 'rgba(235, 235, 245, 0.65)';
          ctx.font = `400 21px ${lyricFontCss}`;
          ctx.fillText(item.translation.slice(0, 48), cardX + 48, y - 10);
          y += 30;
        }
        y += 14;
      }
      ctx.restore();

      ctx.fillStyle = 'rgba(230, 195, 122, 0.22)';
      ctx.fillRect(cardX + 48, footerY - 40, cardW - 96, 1.5);

      const maxFooterLeftW = cardW - 96 - 236;
      ctx.fillStyle = '#ffffff';
      ctx.font = `600 25px ${lyricFontCss}`;
      ctx.fillText(
        truncateCanvasText(ctx, `《${currentTrack?.title || 'Aurune'}》`, maxFooterLeftW),
        cardX + 48,
        footerY
      );

      ctx.fillStyle = 'rgba(235, 235, 245, 0.68)';
      ctx.font = `400 18px ${lyricFontCss}`;
      ctx.fillText(
        truncateCanvasText(
          ctx,
          `${currentTrack?.artist || 'Aurune'} · ${currentTrack?.album || '3D Spatial'}`,
          maxFooterLeftW
        ),
        cardX + 48,
        footerY + 32
      );

      ctx.save();
      ctx.translate(cardX + cardW - 210, footerY - 18);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 24);
      ctx.lineTo(12, 2);
      ctx.lineTo(22, 20);
      ctx.lineTo(29, 9);
      ctx.lineTo(38, 24);
      ctx.stroke();
      ctx.fillStyle = '#f5f5f7';
      ctx.font = '500 19px "Segoe UI Variable Display", sans-serif';
      ctx.fillText('AURUNE', 48, 21);
      ctx.restore();

      // Bottom-right subtle selected lyric timecode range (aligned symmetrically with artist·album)
      if (timeStampMode !== 'off' && selectedIndices.length > 0) {
        const timedChosen = selectedIndices
          .map((i) => lines[i])
          .filter((l): l is NonNullable<typeof l> => Boolean(l && typeof l.startMs === 'number' && Number.isFinite(l.startMs)));
        if (timedChosen.length > 0) {
          const firstMs = timedChosen[0].startMs;
          const lastItem = timedChosen[timedChosen.length - 1];
          const lastMs =
            typeof lastItem.endMs === 'number' && lastItem.endMs > firstMs
              ? lastItem.endMs
              : lastItem.startMs;
          const spanLabel =
            timedChosen.length > 1 || lastMs > firstMs + 1000
              ? `${formatLyricMmSs(firstMs)} – ${formatLyricMmSs(lastMs)}`
              : formatLyricMmSs(firstMs);
          ctx.save();
          ctx.fillStyle = 'rgba(230, 195, 122, 0.62)';
          ctx.font = '400 17px "Segoe UI Variable Display", "Consolas", monospace';
          ctx.textAlign = 'right';
          ctx.fillText(spanLabel, cardX + cardW - 48, footerY + 32);
          ctx.restore();
        }
      }

      if (cancelled || seq !== renderSeqRef.current) return;
      setPreviewUrl(canvas.toDataURL('image/png'));
    };

    void renderCard();
    return () => {
      cancelled = true;
    };
  }, [open, activeTab, selectedIndices, currentTrack, lines, currentCoverUrl, activeVideoRef, customPosterBgUrl, timeStampMode, posterCreatedAt, lyricFontCss]);

  const { shouldRender, isExiting } = useAnimatedPresence(open, 180);
  if (!shouldRender) return null;

  const toggleIndex = (idx: number) => {
    setSelectedIndices((prev) => {
      if (prev.includes(idx)) return prev.filter((x) => x !== idx);
      if (prev.length >= MAX_POSTER_LINES) {
        pushToast(`单张海报最多支持 ${MAX_POSTER_LINES} 句歌词`, 'info');
        return prev;
      }
      return [...prev, idx].sort((a, b) => a - b);
    });
  };

  const resolveTrackAudioUrlForPv = async (): Promise<string | null> => {
    if (!currentTrack) return null;
    try {
      if (currentTrack.source === 'local' && currentTrack.filePath) {
        return await window.meloharbor.toLocalMediaUrl(currentTrack.filePath);
      }
      const res = await window.meloharbor.providerResolveStream(currentTrack.trackId, 0);
      if (res?.url?.startsWith('local-priority://')) {
        const localId = res.url.replace('local-priority://', '');
        const all = await window.meloharbor.libraryListTracks({ source: 'local' });
        const match = all.tracks.find((t) => t.trackId === localId);
        if (match?.filePath) {
          return await window.meloharbor.toLocalMediaUrl(match.filePath);
        }
      }
      return res?.url ?? null;
    } catch {
      return null;
    }
  };

  /**
   * Channel A (Zero-FFmpeg Fast MP4):
   * Deterministic Canvas2D stream -> MediaRecorder (MP4/WebM) -> main process ISO BMFF `patchMp4Duration`.
   * Respects `includeAudio` (default false = silent video only; when true, mixes corresponding track audio slice).
   */
  const runChannelAFastExport = async () => {
    const clipDur = Math.max(2, Math.min(90, endSec - startSec));
    const width = aspectRatio === '9:16' ? 1080 : aspectRatio === '1:1' ? 1080 : 1920;
    const height = aspectRatio === '9:16' ? 1920 : aspectRatio === '1:1' ? 1080 : 1080;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const pvEffectiveLines =
      selectedPvIndices.length > 0
        ? selectedPvIndices.map((idx) => lines[idx]).filter((l): l is (typeof lines)[number] => Boolean(l))
        : lines;

    const videoStream = canvas.captureStream(fps);
    let audioCtx: AudioContext | null = null;
    let audioSource: AudioBufferSourceNode | null = null;
    let audioBufferDuration = 0;
    let audioAttached = false;
    let channelAAlignedStartSec = startSec;
    let channelAEffectiveOffsetMs = totalLyricOffsetMs;
    let channelAAppliedCorrMs = 0;

    if (includeAudio && currentTrack) {
      try {
        const audioUrl = await resolveTrackAudioUrlForPv();
        if (audioUrl) {
          const resp = await fetch(audioUrl);
          if (resp.ok) {
            const arrBuf = await resp.arrayBuffer();
            audioCtx = new AudioContext();
            const decoded = await audioCtx.decodeAudioData(arrBuf);
            audioBufferDuration = decoded.duration;
            // Automated vocal-onset alignment check on decoded PCM (matches Channel B auto-audit!)
            const relStarts = pvEffectiveLines
              .map((l) => (l.startMs + totalLyricOffsetMs) / 1000 - startSec)
              .filter((r) => Number.isFinite(r) && r >= -0.2 && r <= clipDur - 0.3);
            if (relStarts.length >= 2) {
              const marginSec = 3;
              const winStart = Math.max(0, startSec - marginSec);
              const winEnd = Math.min(decoded.duration, startSec + clipDur + marginSec);
              const sIdx = Math.floor(winStart * decoded.sampleRate);
              const eIdx = Math.min(decoded.length, Math.ceil(winEnd * decoded.sampleRate));
              if (eIdx - sIdx > decoded.sampleRate) {
                const leftSlice = decoded.getChannelData(0).subarray(sIdx, eIdx);
                const rightSlice =
                  decoded.numberOfChannels > 1 ? decoded.getChannelData(1).subarray(sIdx, eIdx) : null;
                const env = computeVocalProminenceEnvelope({
                  left: leftSlice,
                  right: rightSlice,
                  sampleRate: decoded.sampleRate,
                });
                const est = detectAudioLyricOffsetFromEnvelope({
                  envelope100Hz: env,
                  clipStartInEnvSec: startSec - winStart,
                  relativeLineStartsSec: relStarts,
                  maxSearchMs: 2500,
                });
                if (est.shouldApply && est.appliedDeltaMs !== 0) {
                  channelAAppliedCorrMs = est.appliedDeltaMs;
                  const candStart = startSec + est.appliedDeltaMs / 1000;
                  if (candStart >= 0) {
                    channelAAlignedStartSec = candStart;
                  } else {
                    channelAAlignedStartSec = 0;
                    channelAEffectiveOffsetMs = totalLyricOffsetMs + Math.round(candStart * 1000);
                  }
                }
              }
            }
            const dest = audioCtx.createMediaStreamDestination();
            audioSource = audioCtx.createBufferSource();
            audioSource.buffer = decoded;
            audioSource.connect(dest);
            for (const track of dest.stream.getAudioTracks()) {
              videoStream.addTrack(track);
            }
            audioAttached = true;
          }
        }
      } catch {
        audioAttached = false;
      }
      if (!audioAttached) {
        if (audioCtx) {
          void audioCtx.close().catch(() => {});
          audioCtx = null;
        }
        audioSource = null;
        pushToast('未获取到对应歌曲音频流，本次已自动导出纯画面无声 PV', 'info');
      }
    }

    const mimeCandidates = audioAttached
      ? [
          'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
          'video/mp4',
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm',
        ]
      : [
          'video/mp4;codecs=avc1.42E01E',
          'video/mp4',
          'video/webm;codecs=vp9',
          'video/webm',
        ];
    const pickedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
    const isMp4 = pickedMime.startsWith('video/mp4');
    const recorder = new MediaRecorder(videoStream, {
      mimeType: pickedMime,
      videoBitsPerSecond: 10_000_000,
      ...(audioAttached ? { audioBitsPerSecond: 192_000 } : {}),
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    channelACancelRef.current = false;
    setExporting(true);
    const totalFrames = Math.max(1, Math.round(clipDur * fps));
    setExportProgress({
      jobId: 'channel_a',
      phase: 'rendering',
      currentFrame: 0,
      totalFrames,
      percent: 0,
      etaSec: Math.round(clipDur),
      encoderUsed: isMp4 ? 'mediarecorder_mp4_fast' : 'mediarecorder_webm_fast',
      message: audioAttached
        ? '通道 A 免 FFmpeg 极速录制中（含对应歌曲音频）…'
        : '通道 A 免 FFmpeg 极速录制中（纯画面无声）…',
    });

    const stopPromise = new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: pickedMime }));
    });

    try {
      recorder.start(250);
      let audioStartCtxTime = 0;
      if (audioSource && audioCtx) {
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume();
        }
        const safeOffset = Math.max(0, Math.min(channelAAlignedStartSec, Math.max(0, audioBufferDuration - 0.1)));
        audioStartCtxTime = audioCtx.currentTime;
        audioSource.start(audioStartCtxTime, safeOffset, clipDur);
      }

      const started = performance.now();
      let renderedFrames = 0;
      await new Promise<void>((resolve) => {
        const drawStep = () => {
          if (channelACancelRef.current) {
            resolve();
            return;
          }
          const elapsedSec =
            audioAttached && audioCtx
              ? Math.max(0, audioCtx.currentTime - audioStartCtxTime)
              : (performance.now() - started) / 1000;
          const clampedElapsed = Math.min(clipDur, elapsedSec);
          const posMs = (startSec + clampedElapsed) * 1000;
          const effectiveMs = posMs + channelAEffectiveOffsetMs;
          const tSec = posMs / 1000;

          const bg = ctx.createRadialGradient(
            width * 0.5,
            height * 0.44,
            width * 0.05,
            width * 0.5,
            height * 0.5,
            Math.max(width, height) * 0.78
          );
          bg.addColorStop(0, '#18140d');
          bg.addColorStop(0.55, '#080705');
          bg.addColorStop(1, '#020203');
          ctx.fillStyle = bg;
          ctx.fillRect(0, 0, width, height);

          for (let i = 0; i < 140; i++) {
            const ang = (i + 1) * 2.39996 + tSec * 0.16;
            const rad = (0.12 + ((i * 59) % 100) / 115) * Math.min(width, height) * 0.6;
            const px = width * 0.5 + Math.cos(ang) * rad * (aspectRatio === '16:9' ? 1.35 : 0.9);
            const py = height * 0.5 + Math.sin(ang * 0.92) * rad;
            ctx.fillStyle = i % 3 === 0 ? 'rgba(230,195,122,0.52)' : 'rgba(255,250,242,0.34)';
            ctx.beginPath();
            ctx.arc(px, py, 1.8, 0, Math.PI * 2);
            ctx.fill();
          }

          let activeIdx = -1;
          for (let i = 0; i < pvEffectiveLines.length; i++) {
            if (pvEffectiveLines[i].startMs <= effectiveMs) activeIdx = i;
            else break;
          }
          const activeLine = activeIdx >= 0 ? pvEffectiveLines[activeIdx] : null;
          const nextLine =
            activeIdx + 1 >= 0 && activeIdx + 1 < pvEffectiveLines.length
              ? pvEffectiveLines[activeIdx + 1]
              : null;
          const scale = Math.min(width, height) / 1080;

          ctx.save();
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(230,195,122,0.78)';
          ctx.font = `500 ${Math.round(22 * scale)}px ${lyricFontCss}`;
          ctx.fillText(
            `${currentTrack?.title || 'Aurune'} · ${currentTrack?.artist || 'Aurune'}`,
            width * 0.5,
            aspectRatio === '9:16' ? height * 0.14 : height * 0.12
          );
          ctx.fillStyle = '#fffdf8';
          ctx.font = `600 ${Math.round(58 * scale)}px ${lyricFontCss}`;
          ctx.fillText(
            activeLine?.text || currentTrack?.title || 'Aurune',
            width * 0.5,
            height * 0.5,
            width * 0.8
          );
          if (nextLine) {
            ctx.fillStyle = 'rgba(232,224,210,0.44)';
            ctx.font = `400 ${Math.round(30 * scale)}px ${lyricFontCss}`;
            ctx.fillText(nextLine.text, width * 0.5, height * 0.5 + Math.round(92 * scale), width * 0.78);
          }
          ctx.restore();

          renderedFrames += 1;
          if (renderedFrames % 8 === 0 || elapsedSec >= clipDur) {
            const pct = Math.min(96, Math.round((clampedElapsed / clipDur) * 100));
            setExportProgress({
              jobId: 'channel_a',
              phase: 'rendering',
              currentFrame: Math.min(totalFrames, Math.round(clampedElapsed * fps)),
              totalFrames,
              percent: pct,
              etaSec: Math.max(0, Math.ceil(clipDur - clampedElapsed)),
              encoderUsed: isMp4 ? 'mediarecorder_mp4_fast' : 'mediarecorder_webm_fast',
              message: `通道 A 音画同步录制中：${clampedElapsed.toFixed(1)}s / ${clipDur.toFixed(1)}s`,
            });
          }

          if (elapsedSec >= clipDur) {
            resolve();
          } else {
            requestAnimationFrame(drawStep);
          }
        };
        requestAnimationFrame(drawStep);
      });

      recorder.stop();
    } finally {
      if (audioSource) {
        try {
          audioSource.stop();
        } catch {
          // already ended
        }
      }
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
      }
    }

    const blob = await stopPromise;
    if (channelACancelRef.current) {
      setExporting(false);
      setExportProgress(null);
      pushToast('已取消通道 A 视频导出', 'info');
      return;
    }

    setExportProgress({
      jobId: 'channel_a',
      phase: 'muxing',
      currentFrame: totalFrames,
      totalFrames,
      percent: 98,
      etaSec: 0,
      encoderUsed: 'mediarecorder_mp4_fast',
      message: '正在执行 ISO BMFF 时长 Box 回填（修复进度条拖动）…',
    });

    const bytes = new Uint8Array(await blob.arrayBuffer());
    const ext = isMp4 ? 'mp4' : 'webm';
    const res = await window.meloharbor.videoExportSaveFastMp4({
      bytes,
      durationSec: clipDur,
      defaultFileName: `${currentTrack?.title || 'Aurune-PV'}-${aspectRatio.replace(':', 'x')}.${ext}`,
    });
    setExporting(false);
    if (res.ok && res.outputPath) {
      setExportProgress({
        jobId: res.jobId,
        phase: 'done',
        currentFrame: totalFrames,
        totalFrames,
        percent: 100,
        etaSec: 0,
        encoderUsed: res.encoderUsed ?? 'mediarecorder_mp4_fast',
        message: `极速导出完成（${audioAttached ? '含对应音频' : '纯画面无声'}）：${res.outputPath}`,
      });
      pushToast(
        audioAttached
          ? `动态歌词 PV 已保存（含对应音频${channelAAppliedCorrMs !== 0 ? ` · 自动校准 ${channelAAppliedCorrMs > 0 ? '+' : ''}${channelAAppliedCorrMs}ms` : ''}）`
          : '动态歌词 PV 已保存（纯画面无声，已修复时长）',
        'success'
      );
    } else if (res.error && res.error !== '用户已取消保存') {
      setExportProgress(null);
      pushToast(`导出失败：${res.error}`, 'warn');
    } else {
      setExportProgress(null);
    }
  };

  const handleStartVideoExport = async () => {
    if (exporting) return;
    if (endSec <= startSec + 0.5) {
      pushToast('请确保结束时间大于开始时间至少 1 秒', 'warn');
      return;
    }

    if (format === 'mp4_fast') {
      await runChannelAFastExport();
      return;
    }

    setExporting(true);
    setExportProgress({
      jobId: 'pending',
      phase: 'preparing',
      currentFrame: 0,
      totalFrames: Math.round((endSec - startSec) * fps),
      percent: 2,
      etaSec: 10,
      encoderUsed: format,
      message: '请选择保存路径，即将启动离屏无丢帧渲染管线…',
    });
    const res = await window.meloharbor.videoExportStart({
      trackId: currentTrack?.trackId ?? '',
      format,
      aspectRatio,
      resolution,
      fps,
      stageMode,
      startSec,
      endSec,
      includeAudio,
      selectedLineIndices: selectedPvIndices.length > 0 ? selectedPvIndices : undefined,
      lyricOffsetMs: totalLyricOffsetMs,
      transparentBg: format === 'mov_alpha' || format === 'webm_alpha',
      showSafeGuides,
      themeAccent: settings.visual.themeAccent || '#e6c37a',
      lyricFontFamily: settings.visual.lyricFontFamily || 'system_sans',
      customFonts: settings.visual.customFonts,
    });
    setExporting(false);
    if (res.ok && res.outputPath) {
      pushToast(
        res.syncAudit?.summary
          ? `动态歌词 PV 已导出 (${res.encoderUsed}) · ${res.syncAudit.summary}`
          : `专业级动态歌词 PV 已导出 (${res.encoderUsed} · ${includeAudio ? '含对应音频' : '纯画面无声'})`,
        'success'
      );
    } else if (res.error && res.error !== '用户已取消保存') {
      pushToast(res.error, 'warn');
    }
  };

  const handleCancelExport = async () => {
    channelACancelRef.current = true;
    await window.meloharbor.videoExportCancel();
    setExporting(false);
  };

  const previewMeta = resolvePreviewAspectSize(aspectRatio);
  const pvFirstInRange = lines.find(
    (l) => l.startMs + totalLyricOffsetMs >= startSec * 1000 - 200
  );
  const previewLineText =
    (selectedPvIndices.length > 0 ? lines[selectedPvIndices[0]]?.text : pvFirstInRange?.text) ||
    lines[0]?.text ||
    currentTrack?.title ||
    'Aurune · 歌词 PV';

  return (
    <div
      data-testid="lyric-poster-modal"
      className={`mh-presence-scrim${isExiting ? ' is-exiting' : ''}`}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        background: 'rgba(0, 0, 0, 0.58)',
        backdropFilter: 'blur(16px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding:
          'calc(12px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(12px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
        boxSizing: 'border-box',
      }}
      onClick={() => !exporting && setOpen(false)}
    >
      <MeloGlass
        dense
        interactive={false}
        className={`mh-presence-modal${isExiting ? ' is-exiting' : ''}`}
        style={{
          width: 'min(920px, 100%)',
          maxHeight: 'min(90dvh, 100%)',
          padding: 'clamp(14px, 2.8vw, 22px)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          boxSizing: 'border-box',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Modal Header with Studio Tabs */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
            flexShrink: 0,
          }}
        >
          <div>
            <div style={{ fontSize: 18, fontWeight: 600, color: '#ffffff', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={16} color="#e6c37a" />
              {activeTab === 'poster'
                ? `Aurune 创作工坊 · 空间歌词海报卡（已选 ${selectedIndices.length} / 最多 ${MAX_POSTER_LINES} 句）`
                : 'Aurune 创作工坊 · 双通道动态歌词 PV 导出'}
            </div>
            <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginTop: 2 }}>
              {activeTab === 'poster'
                ? '自适应长海报排版 · 支持自定义导入海报背景图'
                : isMac
                  ? '确定性逐帧时钟 0 掉帧 · 支持 16:9 / 9:16 短视频安全区 / 1:1 · Apple VideoToolbox 硬编 & 透明 Alpha'
                  : '确定性逐帧时钟 0 掉帧 · 支持 16:9 / 9:16 短视频安全区 / 1:1 · RTX NVENC & 透明 Alpha'}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div
              style={{
                display: 'flex',
                gap: 4,
                padding: 3,
                borderRadius: 999,
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.12)',
              }}
            >
              <button
                data-testid="studio-tab-poster"
                className={`mh-btn ${activeTab === 'poster' ? 'mh-btn-gold' : 'mh-btn-ghost'}`}
                style={{ fontSize: 12, padding: '5px 12px', borderRadius: 999 }}
                onClick={() => !exporting && setActiveTab('poster')}
              >
                <ImageIcon size={13} /> 静态歌词海报卡
              </button>
              {pvExportModEnabled && (
                <button
                  data-testid="studio-tab-video"
                  className={`mh-btn ${activeTab === 'video' ? 'mh-btn-gold' : 'mh-btn-ghost'}`}
                  style={{ fontSize: 12, padding: '5px 12px', borderRadius: 999 }}
                  onClick={() => setActiveTab('video')}
                >
                  <Film size={13} /> 动态歌词 PV 导出
                </button>
              )}
            </div>
            <button className="mh-btn mh-btn-ghost" onClick={() => !exporting && setOpen(false)}>
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Scrollable Studio Body */}
        <div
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
        {/* TAB 1: STATIC LYRIC POSTER CARD */}
        {activeTab === 'poster' ? (
          <div className="mh-poster-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: 22, alignItems: 'start' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  className="mh-btn"
                  style={{ fontSize: 11, padding: '4px 10px' }}
                  onClick={() =>
                    setSelectedIndices(lines.slice(0, Math.min(MAX_POSTER_LINES, lines.length)).map((_, i) => i))
                  }
                >
                  全选（最多 {MAX_POSTER_LINES} 句）
                </button>
                <button
                  className="mh-btn"
                  style={{ fontSize: 11, padding: '4px 10px' }}
                  onClick={() => setSelectedIndices([])}
                >
                  清空选择
                </button>
                <button
                  className="mh-btn"
                  style={{ fontSize: 11, padding: '4px 10px' }}
                  onClick={async () => {
                    const picked = await window.meloharbor.pickFiles('image');
                    if (picked[0]) {
                      const url = await window.meloharbor.toLocalMediaUrl(picked[0]);
                      setCustomPosterBgUrl(url);
                    }
                  }}
                >
                  <ImagePlus size={12} color="#ffffff" /> 换海报背景图…
                </button>
                <button
                  data-testid="poster-time-mode-btn"
                  className={`mh-btn ${timeStampMode !== 'off' ? 'mh-btn-active' : ''}`}
                  style={{ fontSize: 11, padding: '4px 10px' }}
                  onClick={() => {
                    setTimeStampMode((prev) =>
                      prev === 'datetime' ? 'date' : prev === 'date' ? 'off' : 'datetime'
                    );
                    setPosterCreatedAt(new Date());
                  }}
                  title="切换海报时间戳显示：日期+时刻 / 仅日期 / 隐藏"
                >
                  <Clock size={12} color={timeStampMode !== 'off' ? 'var(--mh-accent)' : '#ffffff'} />{' '}
                  {timeStampMode === 'datetime'
                    ? '时间：日期+时刻'
                    : timeStampMode === 'date'
                      ? '时间：仅日期'
                      : '时间：已隐藏'}
                </button>
                {customPosterBgUrl && (
                  <button
                    className="mh-btn mh-btn-ghost"
                    style={{ fontSize: 11, padding: '4px 8px' }}
                    onClick={() => setCustomPosterBgUrl(null)}
                  >
                    恢复默认星空底
                  </button>
                )}
              </div>

              <div style={{ maxHeight: 420, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 5 }}>
                {lines.length === 0 ? (
                  <div style={{ fontSize: 13, color: 'var(--mh-text-muted)', padding: 12 }}>
                    当前曲目暂未加载歌词，将生成曲名与空间星海纪念海报卡。
                  </div>
                ) : (
                  lines.map((l, i) => {
                    const picked = selectedIndices.includes(i);
                    return (
                      <button
                        key={i}
                        onClick={() => toggleIndex(i)}
                        className={`mh-btn ${picked ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                        style={{ justifyContent: 'flex-start', textAlign: 'left', padding: '7px 12px' }}
                      >
                        <span style={{ opacity: 0.55, fontSize: 11, minWidth: 24 }}>{i + 1}</span>
                        <span style={{ flex: 1 }}>{l.text}</span>
                        {typeof l.startMs === 'number' && Number.isFinite(l.startMs) && (
                          <span style={{ opacity: 0.45, fontSize: 10.5, fontFamily: 'monospace' }}>
                            {formatLyricMmSs(l.startMs)}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
              <div
                style={{
                  width: 296,
                  height: 420,
                  overflowY: 'auto',
                  borderRadius: 16,
                  border: '1px solid rgba(255, 255, 255, 0.2)',
                  boxShadow: '0 14px 36px rgba(0,0,0,0.65)',
                  background: '#000000',
                }}
              >
                {previewUrl && (
                  <img
                    src={previewUrl}
                    alt="海报预览"
                    style={{ width: '100%', height: 'auto', display: 'block' }}
                  />
                )}
              </div>
              <div style={{ display: 'flex', gap: 10, width: '100%' }}>
                <button
                  className="mh-btn"
                  style={{ flex: 1 }}
                  onClick={async () => {
                    if (!previewUrl) return;
                    const ok = await window.meloharbor.copyDataUrlToClipboard(previewUrl);
                    pushToast(ok ? '歌词海报卡已复制到剪贴板' : '复制失败', ok ? 'success' : 'warn');
                  }}
                >
                  <Copy size={14} /> 复制剪贴板
                </button>
                <button
                  className="mh-btn mh-btn-gold"
                  style={{ flex: 1 }}
                  onClick={async () => {
                    if (!previewUrl) return;
                    const res = await window.meloharbor.saveDataUrlPng(
                      previewUrl,
                      `${currentTrack?.title || 'Aurune-歌词'}-海报卡.png`
                    );
                    if (res.saved) pushToast('歌词海报卡 PNG 已保存', 'success');
                  }}
                >
                  <Download size={14} /> 导出 PNG
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* TAB 2: DUAL-CHANNEL PV VIDEO EXPORT (T3.2 + E7) */
          <div
            data-testid="video-export-panel"
            className="mh-poster-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 340px',
              gap: 20,
              alignItems: 'start',
              paddingRight: 4,
            }}
          >
            {/* Left controls */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              {/* E7 Aspect Ratio */}
              <MicroGuideCard guideKey="video_export" compact />

              {/* Dynamic PV Lyric Selection (front-and-center, auto-aligns clip start/end & 1:1 A/V sync) */}
              <div
                data-testid="pv-lyric-selector"
                style={{
                  padding: 11,
                  borderRadius: 14,
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid rgba(255,255,255,0.09)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>
                    {selectedPvIndices.length > 0
                      ? `歌词片段选择（已选 ${selectedPvIndices.length} 句 · 已自动对齐时间）`
                      : '歌词片段选择（点选歌词自动对齐起止时间，支持 Shift 连选）'}
                  </span>
                  <div style={{ display: 'flex', gap: 5 }}>
                    <button
                      data-testid="pv-lyrics-select-chorus"
                      className="mh-btn"
                      style={{ fontSize: 10.5, padding: '3px 8px' }}
                      disabled={lines.length === 0}
                      onClick={() => {
                        const chorusIdx = lines
                          .map((l, idx) => (l.isChorus ? idx : -1))
                          .filter((idx) => idx >= 0);
                        const pick =
                          chorusIdx.length >= 2
                            ? chorusIdx.slice(0, 8)
                            : lines.slice(0, Math.min(6, lines.length)).map((_, i) => i);
                        setSelectedPvIndices(pick);
                        syncRangeFromPvSelection(pick);
                      }}
                    >
                      高潮 / 前6句
                    </button>
                    <button
                      data-testid="pv-lyrics-select-all"
                      className="mh-btn"
                      style={{ fontSize: 10.5, padding: '3px 8px' }}
                      disabled={lines.length === 0}
                      onClick={() => {
                        const all = lines.map((_, i) => i);
                        setSelectedPvIndices(all);
                        syncRangeFromPvSelection(all);
                      }}
                    >
                      全选整首
                    </button>
                    <button
                      data-testid="pv-lyrics-clear"
                      className="mh-btn mh-btn-ghost"
                      style={{ fontSize: 10.5, padding: '3px 8px' }}
                      disabled={selectedPvIndices.length === 0}
                      onClick={() => {
                        setSelectedPvIndices([]);
                        lastPvClickIdxRef.current = null;
                      }}
                    >
                      清空（按秒数）
                    </button>
                  </div>
                </div>

                <div style={{ maxHeight: 132, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {lines.length === 0 ? (
                    <div style={{ fontSize: 11.5, color: 'var(--mh-text-muted)', padding: '6px 4px' }}>
                      当前曲目暂未加载带时间戳歌词，将按起止秒数导出曲名空间 PV。
                    </div>
                  ) : (
                    lines.map((l, i) => {
                      const picked = selectedPvIndices.includes(i);
                      const effectiveStartMs = Math.max(0, l.startMs + totalLyricOffsetMs);
                      const inTimeWindow =
                        selectedPvIndices.length === 0 &&
                        effectiveStartMs >= startSec * 1000 - 150 &&
                        effectiveStartMs <= endSec * 1000 + 150;
                      return (
                        <button
                          key={`${l.startMs}_${i}`}
                          data-testid={`pv-lyric-row-${i}`}
                          data-selected={picked ? 'true' : 'false'}
                          onClick={(e) => togglePvLyricIndex(i, e.shiftKey)}
                          className={`mh-btn ${picked ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                          style={{
                            justifyContent: 'flex-start',
                            textAlign: 'left',
                            padding: '5px 10px',
                            fontSize: 12,
                            gap: 8,
                            border: picked
                              ? undefined
                              : inTimeWindow
                                ? '1px solid rgba(var(--mh-accent-rgb), 0.22)'
                                : '1px solid transparent',
                          }}
                        >
                          <span style={{ opacity: 0.5, fontSize: 10.5, minWidth: 20 }}>{i + 1}</span>
                          <span
                            style={{
                              fontSize: 10.5,
                              fontFamily: 'monospace',
                              color: picked ? 'var(--mh-accent)' : 'rgba(235,228,214,0.58)',
                              minWidth: 38,
                            }}
                          >
                            {formatLyricMmSs(effectiveStartMs)}
                          </span>
                          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {l.text}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div
                style={{
                  padding: 12,
                  borderRadius: 14,
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid rgba(255,255,255,0.09)',
                }}
              >
                <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginBottom: 8 }}>
                  构图比例（拓展 E7 短视频一键适配）
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                  {(
                    [
                      { id: '16:9', title: '16:9 横屏', sub: 'B站 / YouTube PV' },
                      { id: '9:16', title: '9:16 竖屏', sub: '抖音 / 小红书 / 视频号' },
                      { id: '1:1', title: '1:1 方形', sub: '社媒动态封面' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      data-testid={`export-aspect-${item.id.replace(':', '-')}`}
                      className={`mh-btn ${aspectRatio === item.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                      style={{
                        flexDirection: 'column',
                        alignItems: 'flex-start',
                        padding: '8px 10px',
                        gap: 2,
                        border:
                          aspectRatio === item.id
                            ? undefined
                            : '1px solid rgba(255,255,255,0.09)',
                      }}
                      onClick={() => setAspectRatio(item.id)}
                    >
                      <span style={{ fontSize: 13, fontWeight: 600 }}>{item.title}</span>
                      <span style={{ fontSize: 10, opacity: 0.72 }}>{item.sub}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Dual-Channel Output Format */}
              <div
                style={{
                  padding: 12,
                  borderRadius: 14,
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid rgba(255,255,255,0.09)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>输出通道与编码格式</span>
                  <span style={{ fontSize: 11, color: caps?.ffmpegAvailable ? '#8ef0b8' : 'var(--mh-mist)' }}>
                    {caps?.ffmpegAvailable
                      ? `本机 FFmpeg ${caps.ffmpegVersion || ''} ${
                          caps.hasH264VideoToolbox
                            ? '· VideoToolbox 硬编就绪'
                            : caps.hasH264Nvenc
                              ? '· NVENC 就绪'
                              : ''
                        }`
                      : '未检测到 FFmpeg（通道 A 仍可免依赖导出）'}
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {(
                    [
                      {
                        id: 'mp4_fast' as VideoExportFormat,
                        title: '通道 A · 极速 MP4',
                        sub: '免 FFmpeg · 自动 ISO BMFF 时长修复',
                        disabled: false,
                      },
                      {
                        id: 'mp4_nvenc' as VideoExportFormat,
                        title: caps?.hasH264VideoToolbox
                          ? '通道 B · VideoToolbox 硬编 MP4'
                          : caps?.hasH264Nvenc
                            ? '通道 B · RTX NVENC MP4'
                            : '通道 B · H.264 专业 MP4',
                        sub: '离屏逐帧直喂 FFmpeg · 0 掉帧导出（可选混音）',
                        disabled: !(caps?.ffmpegAvailable && caps.hasRawvideo),
                      },
                      {
                        id: 'mov_alpha' as VideoExportFormat,
                        title: '通道 B · 透明 Alpha MOV',
                        sub: 'ProRes 4444 (yuva444p10le) 剪映/PR',
                        disabled: !(caps?.ffmpegAvailable && caps.hasProresAlpha),
                      },
                      {
                        id: 'webm_alpha' as VideoExportFormat,
                        title: '通道 B · 透明 Alpha WebM',
                        sub: 'VP9 (yuva420p) 轻量透明叠加',
                        disabled: !(caps?.ffmpegAvailable && caps.hasVp9Alpha),
                      },
                    ]
                  ).map((item) => (
                    <button
                      key={item.id}
                      data-testid={`export-format-${item.id}`}
                      disabled={item.disabled}
                      className={`mh-btn ${format === item.id ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                      style={{
                        flexDirection: 'column',
                        alignItems: 'flex-start',
                        padding: '8px 10px',
                        gap: 2,
                        opacity: item.disabled ? 0.42 : 1,
                        border:
                          format === item.id
                            ? undefined
                            : '1px solid rgba(255,255,255,0.09)',
                      }}
                      onClick={() => !item.disabled && setFormat(item.id)}
                    >
                      <span style={{ fontSize: 12, fontWeight: 600 }}>{item.title}</span>
                      <span style={{ fontSize: 10, opacity: 0.72 }}>{item.sub}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Resolution / FPS / Stage Mode / A-B Clip Range */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 10,
                  padding: 12,
                  borderRadius: 14,
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid rgba(255,255,255,0.09)',
                }}
              >
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--mh-mist)' }}>
                  舞台视觉模式（19 套全支持）
                  <select
                    value={stageMode}
                    onChange={(e) => setStageMode(e.target.value as StartidePreset)}
                    style={{
                      background: 'rgba(12,12,16,0.9)',
                      color: '#fff',
                      border: '1px solid rgba(255,255,255,0.16)',
                      borderRadius: 8,
                      padding: '6px 8px',
                      fontSize: 12,
                    }}
                  >
                    {STAGE_MODE_MANIFEST.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>

                <div style={{ display: 'flex', gap: 8 }}>
                  <label style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--mh-mist)' }}>
                    清晰度
                    <select
                      value={resolution}
                      onChange={(e) => setResolution(e.target.value as VideoExportResolution)}
                      style={{
                        background: 'rgba(12,12,16,0.9)',
                        color: '#fff',
                        border: '1px solid rgba(255,255,255,0.16)',
                        borderRadius: 8,
                        padding: '6px 8px',
                        fontSize: 12,
                      }}
                    >
                      <option value="1080p">1080p 全高清</option>
                      <option value="4k">4K 超清</option>
                    </select>
                  </label>
                  <label style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--mh-mist)' }}>
                    帧率
                    <select
                      value={fps}
                      onChange={(e) => setFps(Number(e.target.value) === 30 ? 30 : 60)}
                      style={{
                        background: 'rgba(12,12,16,0.9)',
                        color: '#fff',
                        border: '1px solid rgba(255,255,255,0.16)',
                        borderRadius: 8,
                        padding: '6px 8px',
                        fontSize: 12,
                      }}
                    >
                      <option value={60}>60 fps</option>
                      <option value={30}>30 fps</option>
                    </select>
                  </label>
                </div>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--mh-mist)' }}>
                  片段起点 (秒)
                  <input
                    data-testid="export-start-sec"
                    type="number"
                    step="0.1"
                    min={0}
                    max={Math.max(10, Math.round(durationSec || 600))}
                    value={startSec}
                    onChange={(e) => setStartSec(Math.max(0, Number(e.target.value) || 0))}
                    style={{
                      background: 'rgba(12,12,16,0.9)',
                      color: '#fff',
                      border: '1px solid rgba(255,255,255,0.16)',
                      borderRadius: 8,
                      padding: '6px 8px',
                      fontSize: 12,
                    }}
                  />
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--mh-mist)' }}>
                  片段终点 (秒)
                  <input
                    data-testid="export-end-sec"
                    type="number"
                    step="0.1"
                    min={1}
                    max={Math.max(10, Math.round(durationSec || 600))}
                    value={endSec}
                    onChange={(e) => setEndSec(Math.max(startSec + 1, Number(e.target.value) || startSec + 10))}
                    style={{
                      background: 'rgba(12,12,16,0.9)',
                      color: '#fff',
                      border: '1px solid rgba(255,255,255,0.16)',
                      borderRadius: 8,
                      padding: '6px 8px',
                      fontSize: 12,
                    }}
                  />
                </label>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12,
                    color: includeAudio ? 'var(--mh-accent-soft)' : '#e5e5ea',
                    cursor: 'pointer',
                    padding: '6px 9px',
                    borderRadius: 10,
                    background: includeAudio
                      ? 'rgba(var(--mh-accent-rgb), 0.14)'
                      : 'rgba(255,255,255,0.03)',
                    border: includeAudio
                      ? '1px solid rgba(var(--mh-accent-rgb), 0.42)'
                      : '1px solid rgba(255,255,255,0.1)',
                  }}
                >
                  <input
                    data-testid="export-include-audio"
                    type="checkbox"
                    checked={includeAudio}
                    onChange={(e) => setIncludeAudio(e.target.checked)}
                  />
                  {includeAudio ? (
                    <Volume2 size={13} color="var(--mh-accent)" />
                  ) : (
                    <VolumeX size={13} color="rgba(229,229,234,0.65)" />
                  )}
                  <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.25 }}>
                    <span style={{ fontWeight: 500 }}>添加对应歌曲音频</span>
                    <span style={{ fontSize: 10, opacity: 0.72 }}>
                      {includeAudio ? `同步混入 ${startSec}s–${endSec}s 原曲片段` : '默认不加 · 导出纯画面无声 PV'}
                    </span>
                  </span>
                </label>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12,
                    color: '#e5e5ea',
                    cursor: 'pointer',
                    padding: '6px 9px',
                    borderRadius: 10,
                    background: 'rgba(255,255,255,0.03)',
                    border: '1px solid rgba(255,255,255,0.1)',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={showSafeGuides}
                    onChange={(e) => setShowSafeGuides(e.target.checked)}
                  />
                  9:16 抖音/小红书安全区辅助线
                </label>
              </div>

              {/* Export Progress Bar */}
              {exportProgress && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'rgba(230, 195, 122, 0.08)',
                    border: '1px solid rgba(230, 195, 122, 0.28)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#fff', marginBottom: 6 }}>
                    <span>{exportProgress.message}</span>
                    <span>{exportProgress.percent}%</span>
                  </div>
                  <div style={{ height: 5, borderRadius: 99, background: 'rgba(255,255,255,0.12)', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${exportProgress.percent}%`,
                        height: '100%',
                        background: 'linear-gradient(90deg, #e6c37a, #f8e3b0)',
                        transition: 'width 180ms ease',
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Right Live Composition Preview + CTA */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center', position: 'sticky', top: 0 }}>
              <div
                style={{
                  width: '100%',
                  minHeight: 350,
                  borderRadius: 16,
                  background: 'rgba(0,0,0,0.45)',
                  border: '1px solid rgba(255,255,255,0.12)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 14,
                  gap: 10,
                }}
              >
                <div
                  data-testid="video-aspect-preview"
                  data-aspect={aspectRatio}
                  style={{
                    position: 'relative',
                    width: previewMeta.w,
                    height: previewMeta.h,
                    borderRadius: 12,
                    overflow: 'hidden',
                    border: '1px solid rgba(230, 195, 122, 0.42)',
                    background:
                      format === 'mov_alpha' || format === 'webm_alpha'
                        ? 'repeating-conic-gradient(#1f2229 0% 25%, #14161b 0% 50%) 50% / 16px 16px'
                        : 'radial-gradient(circle at 50% 42%, #1e1911 0%, #090806 60%, #020203 100%)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: 14,
                    textAlign: 'center',
                  }}
                >
                  {aspectRatio === '9:16' && showSafeGuides && (
                    <div
                      data-testid="video-safe-guides"
                      style={{
                        position: 'absolute',
                        left: '6%',
                        top: '11%',
                        width: '76%',
                        height: '67%',
                        border: '1.5px dashed rgba(230, 195, 122, 0.48)',
                        borderRadius: 8,
                        pointerEvents: 'none',
                      }}
                    >
                      <span
                        style={{
                          position: 'absolute',
                          top: 4,
                          left: 6,
                          fontSize: 9,
                          color: 'rgba(230,195,122,0.82)',
                        }}
                      >
                        安全区
                      </span>
                    </div>
                  )}
                  <div style={{ fontSize: 10, color: '#e6c37a', opacity: 0.85, marginBottom: 8 }}>
                    {currentTrack?.title || 'Aurune 曲目'}
                  </div>
                  <div
                    style={{
                      fontSize: aspectRatio === '9:16' ? 14 : 16,
                      fontWeight: 600,
                      color: '#fffdf8',
                      textShadow: '0 0 14px rgba(230,195,122,0.55)',
                      lineHeight: 1.4,
                      maxWidth: '90%',
                    }}
                  >
                    {previewLineText}
                  </div>
                  <div style={{ fontSize: 9, color: 'rgba(255,255,255,0.45)', marginTop: 12, letterSpacing: '0.16em' }}>
                    AURUNE PV
                  </div>
                </div>
                <div
                  data-testid="video-export-audio-badge"
                  data-include-audio={includeAudio ? 'true' : 'false'}
                  data-selected-lyric-count={selectedPvIndices.length}
                  style={{ fontSize: 11, color: 'var(--mh-mist)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}
                >
                  <ShieldCheck size={12} color="#e6c37a" />
                  {previewMeta.label} · {fps}fps · {Number(Math.max(1, endSec - startSec).toFixed(1))}s
                  {selectedPvIndices.length > 0 ? ` · 已选 ${selectedPvIndices.length} 句` : ''} ·{' '}
                  <span style={{ color: includeAudio ? 'var(--mh-accent-soft)' : 'rgba(235,228,214,0.72)' }}>
                    {includeAudio ? '含对应音频' : '纯画面无声'}
                  </span>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 10, width: '100%' }}>
                {exporting ? (
                  <button
                    className="mh-btn"
                    style={{ flex: 1, borderColor: 'rgba(255,120,120,0.45)', color: '#ffb4b4' }}
                    onClick={handleCancelExport}
                  >
                    <Square size={13} /> 取消导出
                  </button>
                ) : (
                  <button
                    data-testid="video-export-start-btn"
                    className="mh-btn mh-btn-gold"
                    style={{ flex: 1 }}
                    onClick={handleStartVideoExport}
                  >
                    {exporting ? <Loader2 size={14} className="mh-spin" /> : <Film size={14} />}
                    开始导出动态歌词 PV
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        <ModSlotHost slot="lyric.tab" style={{ marginTop: 12 }} />
        </div>
      </MeloGlass>
    </div>
  );
};
