import React, { useEffect, useRef, useState } from 'react';
import { Copy, Download, ImagePlus, X } from 'lucide-react';
import { MeloGlass } from '../glass/MeloGlass';
import { usePlayerStore } from '../stores/usePlayerStore';

const MAX_POSTER_LINES = 20;

/**
 * Upgraded Lyric Poster Card Generator:
 * - Supports selecting up to 20 lyric lines (plus Select All / Clear / Pick 8)
 * - Dynamically scales vertical long-poster canvas height so ALL selected lines render crisp with zero clipping!
 * - Supports importing a custom poster background photo right inside the modal!
 */
export const LyricPosterModal: React.FC = () => {
  const open = usePlayerStore((s) => s.lyricPosterOpen);
  const setOpen = usePlayerStore((s) => s.setLyricPosterOpen);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const activeVideoRef = usePlayerStore((s) => s.activeVideoElementRef);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [customPosterBgUrl, setCustomPosterBgUrl] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const renderSeqRef = useRef(0);

  const lines = lyrics?.lines ?? [];

  useEffect(() => {
    if (!open) {
      setPreviewUrl('');
      return;
    }
    if (lines.length > 0) {
      setSelectedIndices(lines.slice(0, Math.min(8, lines.length)).map((_, i) => i));
    } else {
      setSelectedIndices([]);
    }
  }, [open, currentTrack?.trackId]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const seq = ++renderSeqRef.current;

    const renderCard = async () => {
      // Dedicated offscreen canvas per invocation guarantees async image loads can NEVER overlap!
      const canvas = document.createElement('canvas');

      const chosen =
        selectedIndices.length > 0
          ? selectedIndices.map((i) => lines[i]).filter(Boolean)
          : [{ text: currentTrack?.title || '音栈 MeloHarbor · 3D 空间声场', translation: '' }];

      const W = 900;
      const cardX = 64;
      const cardW = W - 128;
      const mainFontSize = chosen.length > 12 ? 30 : chosen.length > 7 ? 34 : 38;
      const lineStep = Math.round(mainFontSize * 1.48);

      // Measure required wrapped height dynamically so 1..20 lines NEVER collide with footer!
      const measureCanvas = document.createElement('canvas');
      const mCtx = measureCanvas.getContext('2d')!;
      mCtx.font = `500 ${mainFontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;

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

      // Pure Obsidian & Warm Champagne-Gold Poster Background
      const bgGrad = ctx.createRadialGradient(W * 0.5, headerZoneH * 0.65, 40, W * 0.5, H * 0.45, H * 0.85);
      bgGrad.addColorStop(0, '#1e1911');
      bgGrad.addColorStop(0.45, '#0b0907');
      bgGrad.addColorStop(1, '#000000');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      // Draw custom poster bg OR live video OR album cover art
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

      // Delicate monochrome starlight dust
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

      // Optional crisp rounded Album Cover inset at top of poster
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

      // Transparent Black-Gold Quote Card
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

      if (cancelled || seq !== renderSeqRef.current) return;

      // Footer Track Meta & MeloHarbor Monochrome Seal
      const footerY = cardY + cardH - 80;

      // Clip lyric block cleanly above footer separator so text can NEVER overlap the footer or escape card!
      ctx.save();
      ctx.beginPath();
      ctx.rect(cardX + 24, cardY + 64, cardW - 48, Math.max(80, footerY - cardY - 110));
      ctx.clip();

      let y = cardY + cardPaddingTop + 14;
      for (const item of wrappedItems) {
        ctx.fillStyle = '#ffffff';
        ctx.font = `500 ${mainFontSize}px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif`;
        for (const chunk of item.chunks) {
          ctx.fillText(chunk, cardX + 48, y);
          y += lineStep;
        }
        if (item.translation) {
          ctx.fillStyle = 'rgba(235, 235, 245, 0.65)';
          ctx.font = '400 21px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
          ctx.fillText(item.translation.slice(0, 48), cardX + 48, y - 10);
          y += 30;
        }
        y += 14;
      }
      ctx.restore();

      // Subtle champagne divider line between lyrics and track meta footer
      ctx.fillStyle = 'rgba(230, 195, 122, 0.22)';
      ctx.fillRect(cardX + 48, footerY - 40, cardW - 96, 1.5);

      ctx.fillStyle = '#ffffff';
      ctx.font = '600 25px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
      ctx.fillText(`《${currentTrack?.title || '音栈'}》`, cardX + 48, footerY);

      ctx.fillStyle = 'rgba(235, 235, 245, 0.68)';
      ctx.font = '400 18px "Segoe UI Variable Display", "Microsoft YaHei UI", sans-serif';
      ctx.fillText(
        `${currentTrack?.artist || 'MeloHarbor'} · ${currentTrack?.album || '3D Spatial'}`,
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
      ctx.fillText('MELOHARBOR', 48, 21);
      ctx.restore();

      if (cancelled || seq !== renderSeqRef.current) return;
      setPreviewUrl(canvas.toDataURL('image/png'));
    };

    void renderCard();
    return () => {
      cancelled = true;
    };
  }, [open, selectedIndices, currentTrack, lines, currentCoverUrl, activeVideoRef, customPosterBgUrl]);

  if (!open) return null;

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

  return (
    <div
      data-testid="lyric-poster-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        background: 'rgba(0, 0, 0, 0.56)',
        backdropFilter: 'blur(16px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
      onClick={() => setOpen(false)}
    >
      <MeloGlass
        dense
        style={{ width: 880, maxWidth: '94vw', maxHeight: '88vh', padding: 24 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div>
            <div style={{ fontSize: 19, fontWeight: 600, color: '#ffffff' }}>
              空间歌词海报卡（已选 {selectedIndices.length} / 最多 {MAX_POSTER_LINES} 句）
            </div>
            <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginTop: 2 }}>
              自适应长海报排版 · 支持自定义导入海报背景图
            </div>
          </div>
          <button className="mh-btn mh-btn-ghost" onClick={() => setOpen(false)}>
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: 22, alignItems: 'start' }}>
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

            <div style={{ maxHeight: 430, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 5 }}>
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
                height: 430,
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
                    `${currentTrack?.title || '音栈歌词'}-海报卡.png`
                  );
                  if (res.saved) pushToast('歌词海报卡 PNG 已保存', 'success');
                }}
              >
                <Download size={14} /> 导出 PNG
              </button>
            </div>
          </div>
        </div>
      </MeloGlass>
    </div>
  );
};
