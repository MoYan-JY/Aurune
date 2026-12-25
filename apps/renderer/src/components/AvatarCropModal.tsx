// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRetainedPresence } from '../hooks/useAnimatedPresence';
import { Check, RotateCcw, X, ZoomIn } from 'lucide-react';
import { MeloGlass } from '../glass/MeloGlass';
import { RangeSlider } from './RangeSlider';

interface AvatarCropModalProps {
  imageSrc: string | null;
  onCancel: () => void;
  onConfirm: (croppedDataUrl: string) => Promise<void> | void;
}

const PREVIEW_SIZE = 240;
const EXPORT_SIZE = 256;

function clampPanOffset(
  img: HTMLImageElement | null,
  zoomVal: number,
  ox: number,
  oy: number
): { x: number; y: number } {
  if (!img || !img.naturalWidth || !img.naturalHeight) return { x: 0, y: 0 };
  const baseScale = Math.max(
    PREVIEW_SIZE / Math.max(1, img.naturalWidth),
    PREVIEW_SIZE / Math.max(1, img.naturalHeight)
  );
  const drawW = img.naturalWidth * baseScale * zoomVal;
  const drawH = img.naturalHeight * baseScale * zoomVal;
  const maxX = Math.max(0, (drawW - PREVIEW_SIZE) / 2);
  const maxY = Math.max(0, (drawH - PREVIEW_SIZE) / 2);
  return {
    x: Math.max(-maxX, Math.min(maxX, ox)),
    y: Math.max(-maxY, Math.min(maxY, oy)),
  };
}

/**
 * Pure Canvas2D 1:1 Circular Avatar Cropper (Zero External Dependencies).
 * - At 1.0x zoom, the circular crop aperture is tangent to all 4 edges (0-crop fit for 1:1 images),
 *   matching the exported 256x256 square 100% WYSIWYG when rendered inside circular avatar slots.
 * - Supports pointer drag panning (clamped to image bounds), mouse-wheel zooming, and slider zoom (1.0x - 3.0x).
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
  const [zoom, setZoom] = useState(1);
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
      setZoom(1);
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
    withMask: boolean,
    pixelRatio = 1
  ) => {
    ctx.save();
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, canvasSize, canvasSize);
    ctx.fillStyle = '#0a0908';
    ctx.fillRect(0, 0, canvasSize, canvasSize);

    const baseScale = Math.max(canvasSize / Math.max(1, img.naturalWidth), canvasSize / Math.max(1, img.naturalHeight));
    const scale = baseScale * zoom;
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    const ratio = canvasSize / PREVIEW_SIZE;
    const clamped = clampPanOffset(img, zoom, offset.x, offset.y);
    const dx = (canvasSize - drawW) / 2 + clamped.x * ratio;
    const dy = (canvasSize - drawH) / 2 + clamped.y * ratio;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, dx, dy, drawW, drawH);

    if (withMask) {
      // Full-bleed circular aperture tangent to all 4 edges (radius = canvasSize / 2)
      // so 1.0x zoom on a 1:1 image achieves exact 0-crop WYSIWYG alignment.
      const half = canvasSize / 2;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.56)';
      ctx.beginPath();
      ctx.rect(0, 0, canvasSize, canvasSize);
      ctx.arc(half, half, half, 0, Math.PI * 2, true);
      ctx.fill('evenodd');

      ctx.strokeStyle = 'rgba(230, 195, 122, 0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(half, half, half - 1, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  };

  useEffect(() => {
    if (!loaded || !imgRef.current || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetPx = Math.round(PREVIEW_SIZE * dpr);
    if (canvas.width !== targetPx || canvas.height !== targetPx) {
      canvas.width = targetPx;
      canvas.height = targetPx;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawToContext(ctx, imgRef.current, PREVIEW_SIZE, true, dpr);
  }, [loaded, zoom, offset]);

  const applyZoom = (nextZoom: number) => {
    const z = Math.max(1, Math.min(3, Number(nextZoom.toFixed(2))));
    setZoom(z);
    setOffset((prev) => clampPanOffset(imgRef.current, z, prev.x, prev.y));
  };

  const handleConfirm = async () => {
    if (!imgRef.current || saving) return;
    setSaving(true);
    try {
      const out = document.createElement('canvas');
      out.width = EXPORT_SIZE;
      out.height = EXPORT_SIZE;
      const ctx = out.getContext('2d')!;
      drawToContext(ctx, imgRef.current, EXPORT_SIZE, false, 1);
      const dataUrl = out.toDataURL('image/png');
      await onConfirm(dataUrl);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!imageSrc) return;
    const win = window as unknown as { __auruneCloseAvatarCrop?: () => boolean };
    win.__auruneCloseAvatarCrop = () => {
      onCancel();
      return true;
    };
    return () => {
      delete win.__auruneCloseAvatarCrop;
    };
  }, [imageSrc, onCancel]);

  const { value: shownSrc, isExiting } = useRetainedPresence(imageSrc || null);
  if (!shownSrc || typeof document === 'undefined') return null;

  return createPortal(
    <div
      data-testid="avatar-crop-modal"
      className={`mh-presence-scrim${isExiting ? ' is-exiting' : ''}`}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 135,
        background: 'rgba(3, 5, 8, 0.78)',
        backdropFilter: 'blur(12px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding:
          'calc(12px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(12px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(12px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(12px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
        boxSizing: 'border-box',
      }}
      onClick={onCancel}
    >
      <MeloGlass
        dense
        interactive={false}
        className={`mh-presence-modal${isExiting ? ' is-exiting' : ''}`}
        style={{
          width: 340,
          maxWidth: '100%',
          maxHeight: 'min(90dvh, 100%)',
          padding: 'clamp(14px, 3vw, 20px)',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          boxSizing: 'border-box',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: '#fffdf8' }}>裁剪个人头像 (1:1)</div>
          <button className="mh-btn mh-btn-ghost" style={{ padding: 4 }} onClick={onCancel}>
            <X size={16} />
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            alignItems: 'center',
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-y',
          }}
        >

          <canvas
            ref={canvasRef}
            width={PREVIEW_SIZE}
            height={PREVIEW_SIZE}
            style={{
              width: 'min(240px, 44dvh, 100%)',
              height: 'min(240px, 44dvh, 100%)',
              aspectRatio: '1 / 1',
              borderRadius: 16,
              border: '1px solid rgba(var(--mh-accent-rgb), 0.34)',
              cursor: 'grab',
              touchAction: 'none',
              flexShrink: 0,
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
              setOffset(clampPanOffset(imgRef.current, zoom, dragRef.current.origOx + dx, dragRef.current.origOy + dy));
            }}
            onPointerUp={() => {
              dragRef.current.active = false;
            }}
            onWheel={(e) => {
              e.preventDefault();
              applyZoom(zoom - e.deltaY * 0.0012);
            }}
          />

          <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8 }}>
            <ZoomIn size={14} color="var(--mh-accent)" />
            <RangeSlider
              min={1}
              max={3}
              step={0.05}
              value={zoom}
              onChange={(e) => applyZoom(Number(e.target.value))}
              style={{ flex: 1 }}
            />
            <span style={{ fontSize: 11, color: 'var(--mh-mist)', minWidth: 34, textAlign: 'right' }}>
              {zoom.toFixed(1)}x
            </span>
            <button
              className="mh-btn mh-btn-ghost"
              style={{ padding: 4 }}
              title="重置为 1.0x 原图完整适配"
              onClick={() => {
                setZoom(1);
                setOffset({ x: 0, y: 0 });
              }}
            >
              <RotateCcw size={13} />
            </button>
          </div>

          <div style={{ fontSize: 11, color: 'var(--mh-mist)', textAlign: 'center' }}>
            1.0x 满幅 0 裁切 · 拖动调整构图 · 滚轮或滑块缩放 · 输出 256×256
          </div>
        </div>

        <div style={{ width: '100%', display: 'flex', justifyContent: 'flex-end', gap: 8, flexShrink: 0 }}>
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
      </MeloGlass>
    </div>,
    document.body
  );
};
