// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useState } from 'react';
import { usePlayerStore } from '../stores/usePlayerStore';
import type { ToastNotice } from '../stores/slices/types';

const LEAVE_MS = 220;

type ShownToast = ToastNotice & { leaving?: boolean };

/** Keeps a toast on screen for its exit animation after the store has dropped it. */
export function mergeShownToasts(shown: ShownToast[], live: ToastNotice[]): ShownToast[] {
  const liveIds = new Set(live.map((t) => t.id));
  const shownIds = new Set(shown.map((t) => t.id));
  return [
    ...shown.map((t) => (liveIds.has(t.id) || t.leaving ? t : { ...t, leaving: true })),
    ...live.filter((t) => !shownIds.has(t.id)),
  ];
}

const ToastSlot: React.FC<{
  toast: ShownToast;
  onDismiss: (id: string) => void;
  onHold: (held: boolean) => void;
  onGone: (id: string) => void;
}> = ({ toast, onDismiss, onHold, onGone }) => {
  const { id, leaving } = toast;
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => onGone(id), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [id, leaving, onGone]);

  return (
    <div className={`mh-toast-slot${leaving ? ' is-leaving' : ''}`} aria-hidden={leaving || undefined}>
      <div>
        <div
          className="mh-liquid-surface mh-toast-pill"
          data-tone={toast.tone || 'info'}
          onClick={() => {
            onHold(false);
            onDismiss(id);
          }}
          onPointerEnter={(e) => e.pointerType !== 'touch' && !leaving && onHold(true)}
          onPointerLeave={(e) => e.pointerType !== 'touch' && !leaving && onHold(false)}
          style={{
            position: 'relative',
            overflow: 'hidden',
            pointerEvents: 'auto',
            padding: '9px 18px',
            borderRadius: 999,
            color: '#fffdf8',
            fontSize: 13,
            cursor: 'pointer',
          }}
        >
          {toast.message}
          {toast.action && (
            <button
              type="button"
              className="mh-toast-action"
              data-testid="toast-action"
              onClick={(e) => {
                e.stopPropagation();
                toast.action?.run();
                onHold(false);
                onDismiss(id);
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export const ToastList: React.FC = () => {
  const toasts = usePlayerStore((s) => s.toasts);
  const dismissToast = usePlayerStore((s) => s.dismissToast);
  const holdToasts = usePlayerStore((s) => s.holdToasts);
  const [shown, setShown] = useState<ShownToast[]>(toasts);

  useEffect(() => {
    setShown((prev) => mergeShownToasts(prev, toasts));
  }, [toasts]);

  const handleGone = React.useCallback((id: string) => {
    setShown((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return (
    <>
      {shown.map((t) => (
        <ToastSlot key={t.id} toast={t} onDismiss={dismissToast} onHold={holdToasts} onGone={handleGone} />
      ))}
    </>
  );
};
