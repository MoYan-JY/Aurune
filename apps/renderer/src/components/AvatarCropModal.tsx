// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import React, { useEffect, useRef, useState } from 'react';
import { Check, RotateCcw, X, ZoomIn } from 'lucide-react';
import { MeloGlass } from '../glass/MeloGlass';

interface AvatarCropModalProps {
  imageSrc: string | null;
  onCancel: () => void;
  onConfirm: (croppedDataUrl: string) => Promise<void> | void;
}

const PREVIEW_SIZE = 240;
const EXPORT_SIZE = 256;

/**
 * Pure Canvas2D 1:1 Circular Avatar Cropper (Zero External Dependencies).
 * Supports pointer drag panning, mouse-wheel zooming, slider zoom (1.0x - 3.0x),
 * and exports a crisp 256x256 PNG DataURL.
 */
export const AvatarCropModal: React.FC<AvatarCropModalProps> = ({
  imageSrc,
  onCancel,
  onConfirm,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origOx: number; origOy: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origOx: 0,
    origOy: 0,
  });

  const [loaded, setLoaded] = useState(false);
  const [zoom, setZoom] = useState(1.1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!imageSrc) {
      imgRef.current = null;
      setLoaded(false);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      imgRef.current = img;
      setZoom(1.05);
      setOffset({ x: 0, y: 0 });
      setLoaded(true);
    };
    img.onerror = () => {
      if (!cancelled) setLoaded(false);
    };
    img.src = imageSrc;
    return () => {
      cancelled = true;
    };
  }, [imageSrc]);

  const drawToContext = (
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    canvasSize: number,
    withMask: boolean
  ) => {
    ctx.clearRect(0, 0, canvasSize, canvasSize);
    ctx.fillStyle = '#0a0908';
    ctx.fillRect(0, 0, canvasSize, canvasSize);

    const baseScale = Math.max(canvasSize / Math.max(1, img.naturalWidth), canvasSize / Math.max(1, img.naturalHeight));
    const scale = baseScale * zoom;
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    const ratio = canvasSize / PREVIEW_SIZE;
    const dx = (canvasSize - drawW) / 2 + offset.x * ratio;
    const dy = (canvasSize - drawH) / 2 + offset.y * ratio;

    ctx.save();
    if (!withMask) {
      // Clip exported avatar cleanly or keep full 1:1 square (CSS renders circular; 1:1 square works in both circle & rounded-rect slots)
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, dx, dy, drawW, drawH);
    ctx.restore();

    if (withMask) {
      // Darken corners outside circular aperture
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.56)';
      ctx.beginPath();
      ctx.rect(0, 0, canvasSize, canvasSize);
      ctx.arc(canvasSize / 2, canvasSize / 2, canvasSize * 0.46, 0, Math.PI * 2, true);
      ctx.fill('evenodd');

      ctx.strokeStyle = 'rgba(230, 195, 122, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(canvasSize / 2, canvasSize / 2, canvasSize * 0.46, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  };

  useEffect(() => {
    if (!loaded || !imgRef.current || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return;
    drawToContext(ctx, imgRef.current, PREVIEW_SIZE, true);
  }, [loaded, zoom, offset]);

  if (!imageSrc) return null;

  const handleConfirm = async () => {
    if (!imgRef.current || saving) return;
    setSaving(true);
    try {
      const out = document.createElement('canvas');
      out.width = EXPORT_SIZE;
      out.height = EXPORT_SIZE;
      const ctx = out.getContext('2d')!;
      drawToContext(ctx, imgRef.current, EXPORT_SIZE, false);
      const dataUrl = out.toDataURL('image/png');
      await onConfirm(dataUrl);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-testid="avatar-crop-modal"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 98,
        background: 'rgba(3, 5, 8, 0.74)',
        backdropFilter: 'blur(12px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
      onClick={onCancel}
    >
      <MeloGlass
        dense
        style={{ width: 340, padding: 20 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center' }}>
          <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ fontSize: 15, fontWeight: 600, color: '#fffdf8' }}>裁剪个人头像 (1:1)</div>
            <button className="mh-btn mh-btn-ghost" style={{ padding: 4 }} onClick={onCancel}>
              <X size={16} />
            </button>
          </div>

          <canvas
            ref={canvasRef}
            width={PREVIEW_SIZE}
            height={PREVIEW_SIZE}
            style={{
              width: PREVIEW_SIZE,
              height: PREVIEW_SIZE,
              borderRadius: 16,
              border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
              cursor: 'grab',
              touchAction: 'none',
            }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              dragRef.current = {
                active: true,
                startX: e.clientX,
                startY: e.clientY,
                origOx: offset.x,
                origOy: offset.y,
              };
            }}
            onPointerMove={(e) => {
              if (!dragRef.current.active) return;
              const dx = e.clientX - dragRef.current.startX;
              const dy = e.clientY - dragRef.current.startY;
              setOffset({
                x: Math.max(-160, Math.min(160, dragRef.current.origOx + dx)),
                y: Math.max(-160, Math.min(160, dragRef.current.origOy + dy)),
              });
            }}
            onPointerUp={() => {
              dragRef.current.active = false;
            }}
            onWheel={(e) => {
              e.preventDefault();
              setZoom((z) => Math.max(1, Math.min(3, Number((z - e.deltaY * 0.0012).toFixed(2)))));
            }}
          />

          <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8 }}>
            <ZoomIn size={14} color="var(--mh-accent)" />
            <input
              className="mh-slider"
              type="range"
              min={1}
              max={3}
              step={0.05}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
              style={{ flex: 1 }}
            />
            <span style={{ fontSize: 11, color: 'var(--mh-mist)', minWidth: 34, textAlign: 'right' }}>
              {zoom.toFixed(1)}x
            </span>
            <button
              className="mh-btn mh-btn-ghost"
              style={{ padding: 4 }}
              title="重置位置与缩放"
              onClick={() => {
                setZoom(1.05);
                setOffset({ x: 0, y: 0 });
              }}
            >
              <RotateCcw size={13} />
            </button>
          </div>

          <div style={{ fontSize: 11, color: 'var(--mh-mist)', textAlign: 'center' }}>
            拖动调整构图 · 滚轮或滑块缩放 · 输出 256×256 本地托管头像
          </div>

          <div style={{ width: '100%', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="mh-btn" style={{ fontSize: 12 }} onClick={onCancel}>
              取消
            </button>
            <button
              data-testid="avatar-crop-confirm-btn"
              className="mh-btn mh-btn-gold"
              style={{ fontSize: 12, padding: '6px 14px' }}
              disabled={!loaded || saving}
              onClick={() => void handleConfirm()}
            >
              <Check size={13} /> {saving ? '保存中…' : '确认裁剪并保存'}
            </button>
          </div>
        </div>
      </MeloGlass>
    </div>
  );
};
