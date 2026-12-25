// SPDX-License-Identifier: GPL-3.0-only

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** "播放 (Space)" -> name "播放" + key "Space". Only real key names count, "删除 (3 首)" stays whole. */
export function splitTipShortcut(text: string): { label: string; keys: string[] } {
  const m = /^(.*?)\s*[（(]([^()（）]+)[)）]\s*$/.exec(text);
  if (!m || !m[1]) return { label: text, keys: [] };
  const raw = m[2].trim();
  const looksLikeKeys =
    /^(?:Ctrl|Alt|Shift|Cmd|Space|Esc|Enter|F\d{1,2}|[⌘⌥⇧⌃]+.*|[A-Z[\]?/])(?:\s*\+\s*(?:Ctrl|Alt|Shift|Space|Enter|F\d{1,2}|[A-Za-z0-9←→↑↓]))*$/.test(raw);
  return looksLikeKeys ? { label: m[1], keys: raw.split('+').map((k) => k.trim()) } : { label: text, keys: [] };
}

interface Tip {
  text: string;
  rect: { left: number; top: number; right: number; bottom: number };
}

const FIRST_DELAY_MS = 420;
/** Moving on to the next button shortly after a tip was shown opens its tip at once. */
const WARM_MS = 500;
const GAP = 9;

/**
 * One tooltip for the whole window. It takes over the native `title` of whatever is hovered or reached
 * with the keyboard, so every button gets the same tip without being changed.
 */
export const HoverTips: React.FC = () => {
  const [tip, setTip] = useState<Tip | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number; below: boolean } | null>(null);

  useEffect(() => {
    let host: HTMLElement | null = null;
    let text = '';
    let timer: number | null = null;
    let hiddenAt = -WARM_MS * 2;
    let visible = false;

    const stopTimer = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };
    const release = (now: number) => {
      stopTimer();
      // Give the title back, unless the app has set a new one meanwhile
      if (host && !host.hasAttribute('title')) host.setAttribute('title', text);
      host = null;
      if (visible) hiddenAt = now;
      visible = false;
      setTip(null);
    };
    const show = () => {
      if (!host || !host.isConnected) return;
      const r = host.getBoundingClientRect();
      if (r.width === 0) return;
      visible = true;
      setTip({ text, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } });
    };
    const take = (el: HTMLElement, now: number) => {
      release(now);
      const title = el.getAttribute('title')?.trim();
      if (!title) return;
      host = el;
      text = title;
      // Screen readers lose the title while the tip is up: keep the name on the element
      if (!el.hasAttribute('aria-label') && !el.textContent?.trim()) el.setAttribute('aria-label', title);
      el.removeAttribute('title');
      timer = window.setTimeout(show, now - hiddenAt < WARM_MS ? 40 : FIRST_DELAY_MS);
    };
    const find = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>('[title]') : null);

    const onOver = (e: PointerEvent) => {
      // No tips while something is being dragged
      if (e.pointerType === 'touch' || e.buttons !== 0) return;
      const el = find(e.target);
      if (el && el !== host) take(el, e.timeStamp);
      else if (!el && host && e.target instanceof Node && !host.contains(e.target)) release(e.timeStamp);
    };
    const onFocus = (e: FocusEvent) => {
      const el = find(e.target);
      if (el && el === e.target && el.matches(':focus-visible')) take(el, e.timeStamp);
    };
    const onEnd = (e: Event) => host && release(e.timeStamp - WARM_MS * 2);
    const onLeave = (e: PointerEvent) => {
      if (!e.relatedTarget && host) release(e.timeStamp);
    };

    document.addEventListener('pointerover', onOver, true);
    document.addEventListener('pointerout', onLeave, true);
    document.addEventListener('focusin', onFocus, true);
    document.addEventListener('focusout', onEnd, true);
    document.addEventListener('pointerdown', onEnd, true);
    document.addEventListener('wheel', onEnd, { capture: true, passive: true });
    document.addEventListener('keydown', onEnd, true);
    window.addEventListener('blur', onEnd);
    return () => {
      release(0);
      document.removeEventListener('pointerover', onOver, true);
      document.removeEventListener('pointerout', onLeave, true);
      document.removeEventListener('focusin', onFocus, true);
      document.removeEventListener('focusout', onEnd, true);
      document.removeEventListener('pointerdown', onEnd, true);
      document.removeEventListener('wheel', onEnd, true);
      document.removeEventListener('keydown', onEnd, true);
      window.removeEventListener('blur', onEnd);
    };
  }, []);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!tip || !el) {
      setPos(null);
      return;
    }
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const mid = (tip.rect.left + tip.rect.right) / 2;
    const below = tip.rect.top - h - GAP < 8;
    setPos({
      x: Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, mid - w / 2))),
      y: Math.round(below ? tip.rect.bottom + GAP : tip.rect.top - h - GAP),
      below,
    });
  }, [tip]);

  if (!tip || typeof document === 'undefined') return null;
  const { label, keys } = splitTipShortcut(tip.text);
  return createPortal(
    <div
      ref={boxRef}
      role="tooltip"
      data-testid="hover-tip"
      className={`mh-tip${pos ? ' is-placed' : ''}${pos?.below ? ' is-below' : ''}`}
      style={{ left: pos?.x ?? 0, top: pos?.y ?? 0 }}
    >
      <span>{label}</span>
      {keys.length > 0 && (
        <span className="mh-tip-keys">
          {keys.map((k) => (
            <kbd key={k}>{k}</kbd>
          ))}
        </span>
      )}
    </div>,
    document.body
  );
};
