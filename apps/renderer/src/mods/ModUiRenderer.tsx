// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  FileText,
  Globe,
  Headphones,
  Heart,
  Layers,
  Music,
  Pause,
  Play,
  Puzzle,
  Radio,
  RefreshCw,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Timer,
  Wand2,
  Zap,
} from 'lucide-react';
import type { ModCanvasCommand, ModIconName, ModUiNode } from '@meloharbor/shared';
import { RangeSlider } from '../components/RangeSlider';

export function renderModIcon(name?: ModIconName, size = 13): React.ReactNode {
  switch (name) {
    case 'sparkles':
      return <Sparkles size={size} />;
    case 'sliders':
      return <Sliders size={size} />;
    case 'music':
      return <Music size={size} />;
    case 'timer':
      return <Timer size={size} />;
    case 'radio':
      return <Radio size={size} />;
    case 'globe':
      return <Globe size={size} />;
    case 'layers':
      return <Layers size={size} />;
    case 'wand':
      return <Wand2 size={size} />;
    case 'file-text':
      return <FileText size={size} />;
    case 'headphones':
      return <Headphones size={size} />;
    case 'zap':
      return <Zap size={size} />;
    case 'heart':
      return <Heart size={size} />;
    case 'play':
      return <Play size={size} />;
    case 'pause':
      return <Pause size={size} />;
    case 'refresh':
      return <RefreshCw size={size} />;
    case 'search':
      return <Search size={size} />;
    case 'shield':
      return <Shield size={size} />;
    case 'puzzle':
    default:
      return <Puzzle size={size} />;
  }
}

const ModCanvas2DView: React.FC<{ width?: number; height: number; commands: ModCanvasCommand[] }> = ({
  width = 320,
  height,
  commands,
}) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cs = getComputedStyle(document.documentElement);
    const accent = cs.getPropertyValue('--mh-accent').trim() || '#e6c37a';
    const accentSoft = cs.getPropertyValue('--mh-accent-soft').trim() || '#f6e4bc';
    const text = cs.getPropertyValue('--mh-text').trim() || '#f7f4ee';
    const muted = cs.getPropertyValue('--mh-text-muted').trim() || 'rgba(235, 228, 214, 0.68)';

    const resolveColor = (c?: string): string => {
      if (!c || c === 'accent') return accent;
      if (c === 'accent-soft') return accentSoft;
      if (c === 'text') return text;
      if (c === 'muted') return muted;
      return c;
    };

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const traceRoundedRect = (x: number, y: number, w: number, h: number, rRaw?: number) => {
      const r = Math.max(0, Math.min(rRaw ?? 0, w * 0.5, h * 0.5));
      ctx.beginPath();
      if (r <= 0.1) {
        ctx.rect(x, y, w, h);
        return;
      }
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(x, y, w, h, r);
      } else {
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
      }
    };

    for (const cmd of commands) {
      ctx.save();
      if ('alpha' in cmd && typeof cmd.alpha === 'number') {
        ctx.globalAlpha = Math.max(0, Math.min(1, cmd.alpha));
      }
      if (cmd.op === 'clear') {
        ctx.clearRect(0, 0, width, height);
      } else if (cmd.op === 'rect') {
        traceRoundedRect(cmd.x, cmd.y, cmd.w, cmd.h, cmd.r);
        if (cmd.fill) {
          ctx.fillStyle = resolveColor(cmd.fill);
          ctx.fill();
        }
        if (cmd.stroke) {
          ctx.strokeStyle = resolveColor(cmd.stroke);
          ctx.stroke();
        }
      } else if (cmd.op === 'circle') {
        ctx.beginPath();
        ctx.arc(cmd.x, cmd.y, cmd.r, 0, Math.PI * 2);
        if (cmd.fill) {
          ctx.fillStyle = resolveColor(cmd.fill);
          ctx.fill();
        }
        if (cmd.stroke) {
          ctx.strokeStyle = resolveColor(cmd.stroke);
          ctx.stroke();
        }
      } else if (cmd.op === 'line') {
        ctx.beginPath();
        ctx.moveTo(cmd.x1, cmd.y1);
        ctx.lineTo(cmd.x2, cmd.y2);
        ctx.strokeStyle = resolveColor(cmd.stroke);
        ctx.lineWidth = cmd.width ?? 1.5;
        ctx.stroke();
      } else if (cmd.op === 'text') {
        ctx.fillStyle = resolveColor(cmd.fill ?? 'text');
        ctx.font = `500 ${cmd.size ?? 12}px system-ui, -apple-system, sans-serif`;
        ctx.textAlign = cmd.align ?? 'left';
        ctx.fillText(cmd.text, cmd.x, cmd.y);
      } else if (cmd.op === 'bars' && cmd.values.length > 0) {
        const gap = cmd.gap ?? 3;
        const n = cmd.values.length;
        const barW = Math.max(2, (cmd.w - gap * (n - 1)) / n);
        ctx.fillStyle = resolveColor(cmd.fill ?? 'accent');
        for (let i = 0; i < n; i++) {
          const v = Math.max(0, Math.min(1, cmd.values[i] ?? 0));
          const bh = Math.max(2, v * cmd.h);
          traceRoundedRect(cmd.x + i * (barW + gap), cmd.y + (cmd.h - bh), barW, bh, cmd.radius);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }, [width, height, commands]);

  return (
    <canvas
      ref={ref}
      style={{
        width: '100%',
        height,
        borderRadius: 12,
        display: 'block',
        background: 'rgba(255,255,255,0.03)',
      }}
    />
  );
};

class ModUiErrorBoundary extends React.Component<
  { modId: string; resetKey: unknown; children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { modId: string; resetKey: unknown; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }
  componentDidUpdate(prevProps: { modId: string; resetKey: unknown }): void {
    if (this.state.hasError && (prevProps.resetKey !== this.props.resetKey || prevProps.modId !== this.props.modId)) {
      this.setState({ hasError: false });
    }
  }
  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div
          className="mh-liquid-surface"
          style={{ padding: '8px 12px', borderRadius: 14, fontSize: 11, color: '#f5be95' }}
        >
          Mod ({this.props.modId}) 界面渲染异常，已被安全隔离。
        </div>
      );
    }
    return this.props.children;
  }
}

const ModControlledInput: React.FC<{
  label?: string;
  value: string;
  placeholder?: string;
  actionId: string;
  submitActionId?: string;
  onAction: (actionId: string, payload?: unknown) => void;
}> = ({ label, value, placeholder, actionId, submitActionId, onAction }) => {
  const [draft, setDraft] = useState(value);
  const composingRef = useRef(false);

  useEffect(() => {
    if (!composingRef.current) {
      setDraft(value);
    }
  }, [value]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (submitActionId) onAction(submitActionId, draft);
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
    >
      {label && <label style={{ fontSize: 11, color: 'var(--mh-mist)' }}>{label}</label>}
      <input
        type="text"
        value={draft}
        placeholder={placeholder}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={(e) => {
          composingRef.current = false;
          const v = e.currentTarget.value;
          setDraft(v);
          onAction(actionId, v);
        }}
        onChange={(e) => {
          const v = e.target.value;
          setDraft(v);
          if (!composingRef.current) {
            onAction(actionId, v);
          }
        }}
        style={{
          width: '100%',
          padding: '7px 11px',
          borderRadius: 12,
          background: 'rgba(255, 255, 255, 0.06)',
          border: '1px solid rgba(255, 255, 255, 0.14)',
          color: '#fffdf8',
          fontSize: 12,
          outline: 'none',
          boxSizing: 'border-box',
        }}
      />
    </form>
  );
};

export interface ModUiRendererProps {
  modId: string;
  node: ModUiNode;
  onAction: (actionId: string, payload?: unknown) => void;
}

const RenderNode: React.FC<{ node: ModUiNode; onAction: (actionId: string, payload?: unknown) => void }> = ({
  node,
  onAction,
}) => {
  switch (node.type) {
    case 'card': {
      const cls =
        node.glass === 'popover'
          ? 'mh-liquid-popover'
          : node.glass === 'subtle'
            ? ''
            : 'mh-liquid-surface';
      return (
        <div
          className={cls}
          style={{
            padding: '12px 14px',
            borderRadius: 18,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            ...(node.glass === 'subtle'
              ? {
                  background: 'rgba(255, 255, 255, 0.045)',
                  border: '1px solid rgba(255, 255, 255, 0.1)',
                }
              : {}),
          }}
        >
          {(node.title || node.badge) && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                {node.title && (
                  <div style={{ fontSize: 13, fontWeight: 600, color: '#fffdf8', letterSpacing: 0.2 }}>
                    {node.title}
                  </div>
                )}
                {node.subtitle && (
                  <div style={{ fontSize: 11, color: 'var(--mh-mist)', marginTop: 2 }}>{node.subtitle}</div>
                )}
              </div>
              {node.badge && (
                <span
                  style={{
                    fontSize: 10,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: 'rgba(var(--mh-accent-rgb), 0.18)',
                    border: '1px solid rgba(var(--mh-accent-rgb), 0.36)',
                    color: 'var(--mh-accent-soft)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {node.badge}
                </span>
              )}
            </div>
          )}
          {node.children.map((child, idx) => (
            <RenderNode key={idx} node={child} onAction={onAction} />
          ))}
        </div>
      );
    }
    case 'stack': {
      const justifyMap = { start: 'flex-start', between: 'space-between', end: 'flex-end' } as const;
      const alignMap = {
        start: 'flex-start',
        center: 'center',
        end: 'flex-end',
        stretch: 'stretch',
      } as const;
      return (
        <div
          style={{
            display: 'flex',
            flexDirection: node.direction === 'horizontal' ? 'row' : 'column',
            gap: node.gap ?? 8,
            alignItems: node.align ? alignMap[node.align] : undefined,
            justifyContent: node.justify ? justifyMap[node.justify] : undefined,
            flexWrap: node.wrap ? 'wrap' : undefined,
          }}
        >
          {node.children.map((child, idx) => (
            <RenderNode key={idx} node={child} onAction={onAction} />
          ))}
        </div>
      );
    }
    case 'grid':
      return (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(auto-fit, minmax(${node.columns && node.columns >= 3 ? 110 : 140}px, 1fr))`,
            gap: node.gap ?? 8,
          }}
        >
          {node.children.map((child, idx) => (
            <RenderNode key={idx} node={child} onAction={onAction} />
          ))}
        </div>
      );
    case 'text': {
      const styleMap = {
        title: { fontSize: 14, fontWeight: 600, color: '#fffdf8' },
        body: { fontSize: 12, color: 'rgba(255, 252, 244, 0.9)', lineHeight: 1.5 },
        muted: { fontSize: 11, color: 'var(--mh-mist)', lineHeight: 1.45 },
        accent: { fontSize: 12.5, fontWeight: 600, color: 'var(--mh-accent-soft)' },
        mono: {
          fontSize: 12,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          fontVariantNumeric: 'tabular-nums',
          color: '#fffdf8',
        },
      } as const;
      return (
        <div style={{ ...styleMap[node.variant ?? 'body'], textAlign: node.align ?? 'left' }}>
          {node.value}
        </div>
      );
    }
    case 'badge': {
      const toneStyles = {
        accent: { background: 'rgba(var(--mh-accent-rgb), 0.2)', color: 'var(--mh-accent-soft)' },
        success: { background: 'rgba(142, 240, 184, 0.16)', color: '#8ef0b8' },
        warn: { background: 'rgba(241, 165, 118, 0.2)', color: '#f5be95' },
        neutral: { background: 'rgba(255, 255, 255, 0.08)', color: 'var(--mh-text)' },
      } as const;
      return (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            padding: '2px 8px',
            borderRadius: 999,
            fontSize: 10.5,
            fontWeight: 500,
            ...toneStyles[node.tone ?? 'accent'],
          }}
        >
          {node.label}
        </span>
      );
    }
    case 'stat':
      return (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: 12,
            background: 'rgba(255, 255, 255, 0.045)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        >
          <div style={{ fontSize: 10.5, color: 'var(--mh-mist)' }}>{node.label}</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: '#fffdf8', fontVariantNumeric: 'tabular-nums', marginTop: 2 }}>
            {node.value}
          </div>
          {node.hint && <div style={{ fontSize: 10, color: 'var(--mh-accent-soft)', marginTop: 1 }}>{node.hint}</div>}
        </div>
      );
    case 'button': {
      const variantCls =
        node.variant === 'gold'
          ? 'mh-btn mh-btn-gold'
          : node.variant === 'active'
            ? 'mh-btn mh-btn-active'
            : node.variant === 'ghost'
              ? 'mh-btn mh-btn-ghost'
              : 'mh-btn';
      return (
        <button
          type="button"
          className={variantCls}
          disabled={node.disabled}
          onClick={() => onAction(node.actionId, node.payload)}
          style={{
            fontSize: node.size === 'sm' ? 11 : 12,
            padding: node.size === 'sm' ? '4px 10px' : '6px 13px',
            borderRadius: 999,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            minHeight: node.size === 'sm' ? 28 : 34,
          }}
        >
          {node.icon && renderModIcon(node.icon, node.size === 'sm' ? 12 : 13)}
          <span>{node.label}</span>
        </button>
      );
    }
    case 'toggle':
      return (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '6px 2px',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 12, color: '#fffdf8', fontWeight: 500 }}>{node.label}</div>
            {node.description && (
              <div style={{ fontSize: 10.5, color: 'var(--mh-mist)', marginTop: 1 }}>{node.description}</div>
            )}
          </div>
          <button
            type="button"
            className={`mh-btn ${node.checked ? 'mh-btn-active' : 'mh-btn-ghost'}`}
            style={{ fontSize: 11, padding: '4px 11px', borderRadius: 999, flexShrink: 0 }}
            onClick={() => onAction(node.actionId, !node.checked)}
          >
            {node.checked ? '已开启' : '已关闭'}
          </button>
        </div>
      );
    case 'slider':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--mh-mist)' }}>
            <span>{node.label}</span>
            <span style={{ color: 'var(--mh-accent-soft)', fontVariantNumeric: 'tabular-nums' }}>
              {node.value}
              {node.unit ?? ''}
            </span>
          </div>
          <RangeSlider
            min={node.min}
            max={node.max}
            step={node.step ?? 1}
            value={node.value}
            onChange={(e) => onAction(node.actionId, Number(e.target.value))}
          />
        </div>
      );
    case 'select':
      return (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontSize: 12, color: 'var(--mh-mist)' }}>{node.label}</span>
          <select
            value={node.value}
            onChange={(e) => onAction(node.actionId, e.target.value)}
            style={{
              padding: '5px 10px',
              borderRadius: 10,
              background: 'rgba(18, 16, 14, 0.72)',
              border: '1px solid rgba(var(--mh-accent-rgb), 0.32)',
              color: '#fffdf8',
              fontSize: 11.5,
              outline: 'none',
            }}
          >
            {node.options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      );
    case 'input':
      return (
        <ModControlledInput
          label={node.label}
          value={node.value}
          placeholder={node.placeholder}
          actionId={node.actionId}
          submitActionId={node.submitActionId}
          onAction={onAction}
        />
      );
    case 'progress': {
      const pct = Math.max(0, Math.min(100, (node.value / (node.max || 100)) * 100));
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {node.label && (
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--mh-mist)' }}>
              <span>{node.label}</span>
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>{Math.round(pct)}%</span>
            </div>
          )}
          <div
            style={{
              height: 6,
              borderRadius: 999,
              background: 'rgba(255, 255, 255, 0.1)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${pct}%`,
                height: '100%',
                borderRadius: 999,
                background: 'linear-gradient(90deg, rgba(var(--mh-accent-rgb), 0.72), var(--mh-accent-soft))',
                transition: 'width 200ms ease',
              }}
            />
          </div>
        </div>
      );
    }
    case 'list':
      if (node.items.length === 0) {
        return (
          <div style={{ fontSize: 11.5, color: 'var(--mh-mist)', padding: '6px 2px' }}>
            {node.emptyText || '暂无条目'}
          </div>
        );
      }
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          {node.items.map((item) => (
            <div
              key={item.id}
              onClick={
                item.actionId && (!item.actions || item.actions.length === 0)
                  ? () => onAction(item.actionId!, item.payload ?? item.id)
                  : undefined
              }
              style={{
                padding: '7px 10px',
                borderRadius: 12,
                background: 'rgba(255, 255, 255, 0.045)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                cursor: item.actionId && (!item.actions || item.actions.length === 0) ? 'pointer' : 'default',
              }}
            >
              <div
                onClick={item.actionId && item.actions && item.actions.length > 0 ? () => onAction(item.actionId!, item.payload ?? item.id) : undefined}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  minWidth: 0,
                  flex: 1,
                  cursor: item.actionId ? 'pointer' : 'default',
                }}
              >
                {item.thumbnailUrl && (
                  <img
                    src={item.thumbnailUrl}
                    alt={item.title}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 8,
                      objectFit: 'cover',
                      flexShrink: 0,
                      background: 'rgba(255, 255, 255, 0.06)',
                    }}
                  />
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12, fontWeight: 500, color: '#fffdf8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.title}
                  </div>
                  {item.subtitle && (
                    <div style={{ fontSize: 10.5, color: 'var(--mh-mist)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.subtitle}
                    </div>
                  )}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                {item.badge && (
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
                    {item.badge}
                  </span>
                )}
                {item.actions &&
                  item.actions.map((act, idx) => {
                    const cls =
                      act.variant === 'gold'
                        ? 'mh-btn mh-btn-gold'
                        : act.variant === 'active'
                          ? 'mh-btn mh-btn-active'
                          : act.variant === 'ghost'
                            ? 'mh-btn mh-btn-ghost'
                            : 'mh-btn';
                    return (
                      <button
                        key={act.id || `${act.actionId}_${idx}`}
                        type="button"
                        className={cls}
                        onClick={(e) => {
                          e.stopPropagation();
                          onAction(act.actionId, act.payload ?? item.payload ?? item.id);
                        }}
                        style={{
                          fontSize: 10.5,
                          padding: '3px 8px',
                          borderRadius: 999,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          minHeight: 24,
                        }}
                      >
                        {act.icon && renderModIcon(act.icon, 11)}
                        <span>{act.label}</span>
                      </button>
                    );
                  })}
              </div>
            </div>
          ))}
        </div>
      );
    case 'image':
      return (
        <img
          src={node.src}
          alt={node.alt || ''}
          loading="lazy"
          referrerPolicy="no-referrer"
          style={{
            display: 'block',
            width: node.width ? `${node.width}px` : '100%',
            maxWidth: '100%',
            height: node.height ? `${node.height}px` : 'auto',
            borderRadius: node.radius ?? 12,
            objectFit: node.fit ?? 'cover',
            background: 'rgba(255, 255, 255, 0.05)',
          }}
        />
      );
    case 'link': {
      const colorMap = {
        accent: 'var(--mh-accent-soft)',
        muted: 'var(--mh-mist)',
        default: '#fffdf8',
      } as const;
      return (
        <button
          type="button"
          className="mh-btn mh-btn-ghost"
          onClick={() => {
            if (!/^https:\/\//i.test(node.url)) return;
            if (window.meloharbor?.openExternalUrl) {
              void window.meloharbor.openExternalUrl(node.url);
            } else {
              window.open(node.url, '_blank', 'noopener,noreferrer');
            }
          }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            padding: '3px 8px',
            borderRadius: 8,
            fontSize: 11.5,
            color: colorMap[node.variant ?? 'accent'],
            textDecoration: 'underline',
            textUnderlineOffset: 3,
          }}
        >
          <span>{node.label}</span>
          <ExternalLink size={11} />
        </button>
      );
    }
    case 'tabs':
      return (
        <div
          role="tablist"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 6,
            padding: 4,
            borderRadius: 14,
            background: 'rgba(255, 255, 255, 0.04)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        >
          {node.tabs.map((tab) => {
            const active = tab.id === node.activeId;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={active ? 'mh-btn mh-btn-active' : 'mh-btn mh-btn-ghost'}
                onClick={() => onAction(node.actionId, tab.id)}
                style={{
                  fontSize: 11.5,
                  padding: '5px 11px',
                  borderRadius: 999,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontWeight: active ? 600 : 400,
                }}
              >
                <span>{tab.label}</span>
                {tab.badge && (
                  <span
                    style={{
                      fontSize: 9.5,
                      padding: '1px 5px',
                      borderRadius: 999,
                      background: 'rgba(255, 255, 255, 0.12)',
                    }}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      );
    case 'divider':
      return <div style={{ height: 1, background: 'rgba(255, 255, 255, 0.1)', margin: '2px 0' }} />;
    case 'canvas_2d':
      return <ModCanvas2DView width={node.width} height={node.height} commands={node.commands} />;
    default:
      return null;
  }
};

export const ModUiRenderer: React.FC<ModUiRendererProps> = ({ modId, node, onAction }) => {
  return (
    <ModUiErrorBoundary modId={modId} resetKey={node}>
      <RenderNode node={node} onAction={onAction} />
    </ModUiErrorBoundary>
  );
};
