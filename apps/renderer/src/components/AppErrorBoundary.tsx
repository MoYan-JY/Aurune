// SPDX-License-Identifier: GPL-3.0-only

import React from 'react';
import { usePlayerStore } from '../stores/usePlayerStore';

function formatErrorInfo(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return {
      message: error.message || error.name || 'Unknown Error',
      stack: error.stack,
    };
  }
  if (typeof error === 'string') {
    return { message: error };
  }
  try {
    return { message: JSON.stringify(error) };
  } catch {
    return { message: String(error) };
  }
}

const DIAG_DEDUPE_WINDOW_MS = 3000;
const DIAG_MAX_PER_MIN = 20;
const diagRecentByKey = new Map<string, number>();
let diagMinuteStart = 0;
let diagMinuteCount = 0;

export function reportRendererDiagnosticError(
  source: string,
  error: unknown,
  componentStack?: string
): void {
  const { message, stack } = formatErrorInfo(error);
  try {
    const now = Date.now();
    if (now - diagMinuteStart >= 60_000) {
      diagMinuteStart = now;
      diagMinuteCount = 0;
    }
    if (diagMinuteCount >= DIAG_MAX_PER_MIN) return;
    const dedupeKey = `${String(source || 'renderer').slice(0, 80)}|${message.slice(0, 160)}`;
    const prevAt = diagRecentByKey.get(dedupeKey) ?? 0;
    if (now - prevAt < DIAG_DEDUPE_WINDOW_MS) return;
    diagRecentByKey.set(dedupeKey, now);
    if (diagRecentByKey.size > 64) {
      const oldest = diagRecentByKey.keys().next().value;
      if (oldest !== undefined) diagRecentByKey.delete(oldest);
    }
    diagMinuteCount += 1;

    const route = typeof window !== 'undefined' ? window.location.hash || '/' : undefined;
    window.meloharbor?.diagnosticsReportRendererError?.({
      source: String(source || 'renderer').slice(0, 120),
      message: message.slice(0, 1200),
      stack: stack ? stack.slice(0, 2400) : undefined,
      componentStack: componentStack ? componentStack.slice(0, 1600) : undefined,
      route,
    });
  } catch {
    // Non-fatal
  }
}

function dismissBootSplashSafely(): void {
  try {
    const win = window as unknown as { __mhDismissSplash?: () => void };
    win.__mhDismissSplash?.();
    document.body?.classList?.remove('mh-booting');
  } catch {
    // Non-fatal
  }
}

interface RootErrorBoundaryState {
  error: Error | null;
  componentStack: string;
  copied: boolean;
}

/**
 * Absolute top-level React ErrorBoundary mounted around `<RootComponent />` in `main.tsx`.
 * Guarantees that no uncaught render/commit/lazy error can ever unmount `#root` into an
 * unrecoverable solid `#000000` black screen while audio keeps playing.
 */
export class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  RootErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null, componentStack: '', copied: false };
  }

  static getDerivedStateFromError(error: Error): Partial<RootErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    dismissBootSplashSafely();
    const compStack = info?.componentStack ?? '';
    this.setState({ componentStack: compStack });
    reportRendererDiagnosticError('RootErrorBoundary', error, compStack);
  }

  private handleRecover = (): void => {
    this.setState({ error: null, componentStack: '', copied: false });
  };

  private handleSafeStageRecover = (): void => {
    try {
      const store = usePlayerStore.getState();
      void store
        .updateVisualSettings({
          stageArchitecture: 'preset',
          startidePreset: 'minimal_still',
          qualityTier: 'still',
          autoStageMatch: false,
        })
        .catch(() => undefined);
    } catch {
      // Non-fatal
    }
    this.setState({ error: null, componentStack: '', copied: false });
  };

  private handleCopyDiagnostics = (): void => {
    const { error, componentStack } = this.state;
    const text = [
      `Aurune Renderer Error (${new Date().toISOString()})`,
      `Message: ${error?.message || String(error)}`,
      error?.stack ? `\nStack:\n${error.stack}` : '',
      componentStack ? `\nComponentStack:${componentStack}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    try {
      void navigator.clipboard?.writeText?.(text);
      this.setState({ copied: true });
    } catch {
      // ignore clipboard denial
    }
  };

  private handleReload = (): void => {
    try {
      window.location.reload();
    } catch {
      this.handleRecover();
    }
  };

  render(): React.ReactNode {
    const { error, componentStack, copied } = this.state;
    if (!error) {
      return this.props.children;
    }

    const snippet = [error.message || String(error), error.stack, componentStack]
      .filter(Boolean)
      .join('\n')
      .slice(0, 900);

    return (
      <div
        data-testid="root-error-fallback"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 99998,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding:
            'calc(14px + max(var(--mh-safe-top, 0px), env(safe-area-inset-top, 0px))) calc(14px + max(var(--mh-safe-right, 0px), env(safe-area-inset-right, 0px))) calc(14px + max(var(--mh-safe-bottom, 0px), env(safe-area-inset-bottom, 0px))) calc(14px + max(var(--mh-safe-left, 0px), env(safe-area-inset-left, 0px)))',
          boxSizing: 'border-box',
          background:
            'radial-gradient(circle at 50% 34%, rgba(230, 195, 122, 0.14) 0%, #0b0c10 52%, #050507 100%)',
          color: '#f6f1e6',
          fontFamily: "'Segoe UI Variable Display', 'Microsoft YaHei UI', system-ui, sans-serif",
          userSelect: 'text',
        }}
      >
        <div
          style={{
            width: 'min(620px, 100%)',
            maxHeight: 'min(90dvh, 100%)',
            borderRadius: 22,
            padding: 'clamp(16px, 3vw, 26px)',
            background: 'linear-gradient(155deg, rgba(24, 21, 18, 0.94), rgba(10, 10, 13, 0.96))',
            border: '1px solid rgba(230, 195, 122, 0.38)',
            boxShadow: '0 24px 64px rgba(0, 0, 0, 0.72)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            overflow: 'hidden',
            boxSizing: 'border-box',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                background: '#e6c37a',
                boxShadow: '0 0 14px rgba(230, 195, 122, 0.8)',
                flexShrink: 0,
              }}
            />
            <div style={{ fontSize: 17, fontWeight: 600, letterSpacing: 0.4, color: '#fff8e8' }}>
              Aurune 界面渲染遇到异常，已自动拦截黑屏保护
            </div>
          </div>

          <div style={{ fontSize: 13, lineHeight: 1.6, color: 'rgba(240, 232, 218, 0.78)', flexShrink: 0 }}>
            音频内核与播放状态保持完好，诊断记录已写入本地日志。你可以立即恢复界面，或切换到静谧安全舞台继续聆听。
          </div>

          <pre
            style={{
              margin: 0,
              padding: '10px 12px',
              borderRadius: 12,
              background: 'rgba(0, 0, 0, 0.46)',
              border: '1px solid rgba(255, 255, 255, 0.08)',
              color: '#f2c89b',
              fontSize: 11.5,
              lineHeight: 1.5,
              flex: '1 1 auto',
              minHeight: 56,
              maxHeight: 170,
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              WebkitOverflowScrolling: 'touch',
              touchAction: 'pan-y',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              fontFamily: 'Consolas, Menlo, monospace',
            }}
          >
            {snippet}
          </pre>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 4, flexShrink: 0 }}>
            <button
              type="button"
              data-testid="root-error-recover-btn"
              onClick={this.handleRecover}
              style={{
                padding: '8px 16px',
                borderRadius: 999,
                border: '1px solid rgba(230, 195, 122, 0.72)',
                background: 'linear-gradient(135deg, #e6c37a, #c79d4b)',
                color: '#120f0a',
                fontWeight: 600,
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              立即恢复界面
            </button>
            <button
              type="button"
              data-testid="root-error-safe-stage-btn"
              onClick={this.handleSafeStageRecover}
              style={{
                padding: '8px 15px',
                borderRadius: 999,
                border: '1px solid rgba(230, 195, 122, 0.42)',
                background: 'rgba(230, 195, 122, 0.14)',
                color: '#f8e6bd',
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              切换静谧安全舞台并恢复
            </button>
            <button
              type="button"
              data-testid="root-error-copy-btn"
              onClick={this.handleCopyDiagnostics}
              style={{
                padding: '8px 14px',
                borderRadius: 999,
                border: '1px solid rgba(255, 255, 255, 0.16)',
                background: 'rgba(255, 255, 255, 0.06)',
                color: '#ede5d8',
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              {copied ? '已复制诊断详情' : '复制诊断详情'}
            </button>
            <button
              type="button"
              data-testid="root-error-reload-btn"
              onClick={this.handleReload}
              style={{
                padding: '8px 14px',
                borderRadius: 999,
                border: '1px solid rgba(255, 255, 255, 0.16)',
                background: 'transparent',
                color: 'rgba(237, 229, 216, 0.8)',
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              重新加载窗口
            </button>
          </div>
        </div>
      </div>
    );
  }
}

interface SectionErrorBoundaryProps {
  label: string;
  resetKey?: string;
  compact?: boolean;
  silentFallback?: React.ReactNode;
  children: React.ReactNode;
}

interface SectionErrorBoundaryState {
  error: Error | null;
}

/**
 * Scoped ErrorBoundary isolating individual UI chrome zones (StageBackdrop, HeaderQuickSearch,
 * active Main Page, PlayerBar) so a localized fault NEVER blanks the rest of the window.
 */
export class SectionErrorBoundary extends React.Component<
  SectionErrorBoundaryProps,
  SectionErrorBoundaryState
> {
  constructor(props: SectionErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): SectionErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    reportRendererDiagnosticError(
      `SectionErrorBoundary:${this.props.label}`,
      error,
      info?.componentStack ?? undefined
    );
  }

  componentDidUpdate(prevProps: SectionErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  private handleReset = (): void => {
    this.setState({ error: null });
  };

  render(): React.ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }

    if (this.props.silentFallback !== undefined) {
      return this.props.silentFallback;
    }

    if (this.props.compact) {
      return (
        <div
          data-testid={`section-error-${this.props.label}`}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '5px 12px',
            borderRadius: 999,
            background: 'rgba(26, 20, 14, 0.88)',
            border: '1px solid rgba(230, 195, 122, 0.42)',
            color: '#f7e6bf',
            fontSize: 12,
            pointerEvents: 'auto',
          }}
        >
          <span>{this.props.label} 视图异常</span>
          <button
            type="button"
            onClick={this.handleReset}
            style={{
              padding: '2px 9px',
              borderRadius: 999,
              border: '1px solid rgba(230, 195, 122, 0.55)',
              background: 'rgba(230, 195, 122, 0.16)',
              color: '#fff6df',
              fontSize: 11.5,
              cursor: 'pointer',
            }}
          >
            重试
          </button>
        </div>
      );
    }

    return (
      <div
        data-testid={`section-error-${this.props.label}`}
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          pointerEvents: 'auto',
        }}
      >
        <div
          style={{
            maxWidth: 460,
            padding: '18px 22px',
            borderRadius: 18,
            background: 'rgba(16, 15, 19, 0.9)',
            border: '1px solid rgba(230, 195, 122, 0.36)',
            color: '#f6f1e6',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: 15, fontWeight: 600 }}>「{this.props.label}」渲染遇到临时异常</div>
          <div style={{ fontSize: 12, color: 'rgba(235, 226, 212, 0.74)', lineHeight: 1.5 }}>
            {this.state.error.message || '未知渲染错误'}
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 10, marginTop: 4 }}>
            <button
              type="button"
              onClick={this.handleReset}
              style={{
                padding: '6px 16px',
                borderRadius: 999,
                border: '1px solid rgba(230, 195, 122, 0.65)',
                background: 'rgba(230, 195, 122, 0.18)',
                color: '#fff8e8',
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              重新加载此区域
            </button>
          </div>
        </div>
      </div>
    );
  }
}
