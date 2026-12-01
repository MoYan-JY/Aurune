import React, { useEffect, useRef, useState } from 'react';
import { Copy, Download, X } from 'lucide-react';
import { MeloGlass } from '../glass/MeloGlass';
import { usePlayerStore } from '../stores/usePlayerStore';

/**
 * Lyric Poster Card Generator (T2.5):
 * Composites current stage visual (live video frame or harbor/cover art) + chosen lyric quotes
 * + MeloHarbor golden mountain-beacon seal into a crisp 900x1320 PNG card.
 */
export const LyricPosterModal: React.FC = () => {
  const open = usePlayerStore((s) => s.lyricPosterOpen);
  const setOpen = usePlayerStore((s) => s.setLyricPosterOpen);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const builtinAssets = usePlayerStore((s) => s.builtinAssets);
  const currentCoverUrl = usePlayerStore((s) => s.currentCoverUrl);
  const activeVideoRef = usePlayerStore((s) => s.activeVideoElementRef);
  const pushToast = usePlayerStore((s) => s.pushToast);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [selectedIndices, setSelectedIndices] = useState<number[]>([0, 1]);
  const [previewUrl, setPreviewUrl] = useState<string>('');

  const lines = lyrics?.lines ?? [];

  useEffect(() => {
    if (!open) return;
    if (lines.length > 0) {
      setSelectedIndices(lines.slice(0, Math.min(3, lines.length)).map((_, i) => i));
    } else {
      setSelectedIndices([]);
    }
  }, [open, currentTrack?.trackId]);

  useEffect(() => {
    if (!open) return;
    const renderCard = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const W = 900;
      const H = 1320;
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Deep cosmic spatial particle nebula background
      const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.34, 40, W * 0.5, H * 0.45, H * 0.78);
      bgGrad.addColorStop(0, '#13224a');
      bgGrad.addColorStop(0.45, '#081026');
      bgGrad.addColorStop(1, '#03050c');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      // Luminous cosmic particles drawn directly onto poster
      for (let i = 0; i < 240; i++) {
        const px = ((i * 397) % W);
        const py = ((i * 719) % (H * 0.65));
        const r = 1 + (i % 4) * 0.9;
        ctx.fillStyle = i % 3 === 0 ? 'rgba(124, 232, 255, 0.65)' : i % 3 === 1 ? 'rgba(167, 139, 250, 0.55)' : 'rgba(232, 246, 255, 0.72)';
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw live video frame OR album cover image if present
      const drawSource = (src: CanvasImageSource, sw: number, sh: number) => {
        if (sw <= 0 || sh <= 0) return;
        const scale = Math.max(W / sw, H / sh);
        const dw = sw * scale;
        const dh = sh * scale;
        ctx.save();
        ctx.globalAlpha = 0.72;
        ctx.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
        ctx.restore();
      };

      if (activeVideoRef && activeVideoRef.readyState >= 2 && activeVideoRef.videoWidth > 0) {
        drawSource(activeVideoRef, activeVideoRef.videoWidth, activeVideoRef.videoHeight);
      } else if (currentCoverUrl) {
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => {
            drawSource(img, img.naturalWidth, img.naturalHeight);
            resolve();
          };
          img.onerror = () => resolve();
          img.src = currentCoverUrl;
        });
      }

      // Atmospheric deep cosmic veil
      const veil = ctx.createLinearGradient(0, 0, 0, H);
      veil.addColorStop(0, 'rgba(3, 5, 14, 0.16)');
      veil.addColorStop(0.45, 'rgba(5, 9, 22, 0.42)');
      veil.addColorStop(1, 'rgba(3, 5, 12, 0.92)');
      ctx.fillStyle = veil;
      ctx.fillRect(0, 0, W, H);

      // Frosted quote glass card
      const cardX = 68;
      const cardY = 660;
      const cardW = W - 136;
      const cardH = 572;
      ctx.save();
      ctx.fillStyle = 'rgba(14, 24, 32, 0.62)';
      ctx.strokeStyle = 'rgba(124, 232, 255, 0.34)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, 28);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Quote golden accent bar
      ctx.fillStyle = '#7ce8ff';
      ctx.fillRect(cardX + 48, cardY + 54, 42, 4);

      // Selected lyrics typography
      const chosen =
        selectedIndices.length > 0
          ? selectedIndices.map((i) => lines[i]).filter(Boolean)
          : [{ text: currentTrack?.title || '港湾还亮着一盏灯', translation: '' }];

      ctx.fillStyle = '#f2f7ff';
      ctx.font = '500 40px "STZhongsong", "Songti SC", Georgia, serif';
      let y = cardY + 132;
      for (const item of chosen.slice(0, 4)) {
        const text = item.text || '';
        // Simple wrapping for long lines
        const chunks: string[] = [];
        let cur = '';
        for (const ch of text) {
          if (ctx.measureText(cur + ch).width > cardW - 96) {
            chunks.push(cur);
            cur = ch;
          } else {
            cur += ch;
          }
        }
        if (cur) chunks.push(cur);
        for (const c of chunks.slice(0, 2)) {
          ctx.fillText(c, cardX + 48, y);
          y += 58;
        }
        if (item.translation) {
          ctx.fillStyle = 'rgba(232, 236, 238, 0.72)';
          ctx.font = '400 22px "Microsoft YaHei UI", sans-serif';
          ctx.fillText(item.translation.slice(0, 42), cardX + 48, y - 16);
          y += 32;
          ctx.fillStyle = '#f2f7ff';
          ctx.font = '500 40px "STZhongsong", "Songti SC", Georgia, serif';
        }
        y += 12;
      }

      // Track meta + MeloHarbor mountain-beacon watermark at bottom
      const footerY = cardY + cardH - 68;
      ctx.fillStyle = 'rgba(124, 232, 255, 0.92)';
      ctx.font = '600 26px "Microsoft YaHei UI", sans-serif';
      ctx.fillText(`《${currentTrack?.title || '灯塔来信'}》`, cardX + 48, footerY);

      ctx.fillStyle = 'rgba(180, 203, 201, 0.85)';
      ctx.font = '400 19px "Microsoft YaHei UI", sans-serif';
      ctx.fillText(
        `${currentTrack?.artist || 'MeloHarbor'} · ${currentTrack?.album || '音栈'}`,
        cardX + 48,
        footerY + 34
      );

      // Golden Mountain-Beacon SVG Path on bottom-right
      ctx.save();
      ctx.translate(cardX + cardW - 188, footerY - 22);
      ctx.strokeStyle = '#7ce8ff';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 26);
      ctx.lineTo(13, 2);
      ctx.lineTo(24, 22);
      ctx.lineTo(31, 10);
      ctx.lineTo(40, 26);
      ctx.stroke();
      ctx.fillStyle = '#f5e9d2';
      ctx.font = '400 22px Georgia, serif';
      ctx.fillText('MeloHarbor', 48, 23);
      ctx.restore();

      setPreviewUrl(canvas.toDataURL('image/png'));
    };

    void renderCard();
  }, [open, selectedIndices, currentTrack, lines, builtinAssets, currentCoverUrl, activeVideoRef]);

  if (!open) return null;

  const toggleIndex = (idx: number) => {
    setSelectedIndices((prev) => {
      if (prev.includes(idx)) return prev.filter((x) => x !== idx);
      if (prev.length >= 4) return [...prev.slice(1), idx];
      return [...prev, idx].sort((a, b) => a - b);
    });
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        background: 'rgba(4, 9, 14, 0.7)',
        backdropFilter: 'blur(10px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
      onClick={() => setOpen(false)}
    >
      <MeloGlass
        dense
        style={{ width: 820, maxWidth: '94vw', maxHeight: '88vh', padding: 24 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <div style={{ fontSize: 19, fontWeight: 600, color: '#eef6ff' }}>音栈歌词海报卡</div>
            <div style={{ fontSize: 12, color: 'var(--mh-mist)', marginTop: 2 }}>
              融合当前海湾画面与金句（最多选 4 句）
            </div>
          </div>
          <button className="mh-btn mh-btn-ghost" onClick={() => setOpen(false)}>
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 310px', gap: 22, alignItems: 'start' }}>
          <div style={{ maxHeight: 460, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {lines.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--mh-text-muted)', padding: 12 }}>
                当前曲目为纯器乐，将生成含曲名与港湾画面的纪念海报卡。
              </div>
            ) : (
              lines.map((l, i) => {
                const picked = selectedIndices.includes(i);
                return (
                  <button
                    key={i}
                    onClick={() => toggleIndex(i)}
                    className={`mh-btn ${picked ? 'mh-btn-active' : 'mh-btn-ghost'}`}
                    style={{ justifyContent: 'flex-start', textAlign: 'left', padding: '8px 12px' }}
                  >
                    <span style={{ opacity: 0.55, fontSize: 11, minWidth: 22 }}>{i + 1}</span>
                    <span style={{ flex: 1 }}>{l.text}</span>
                  </button>
                );
              })
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
            <canvas ref={canvasRef} style={{ display: 'none' }} />
            {previewUrl && (
              <img
                src={previewUrl}
                alt="海报预览"
                style={{
                  width: 280,
                  height: 410,
                  objectFit: 'contain',
                  borderRadius: 14,
                  border: '1px solid rgba(124, 232, 255, 0.35)',
                  boxShadow: '0 14px 36px rgba(0,0,0,0.55)',
                }}
              />
            )}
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
